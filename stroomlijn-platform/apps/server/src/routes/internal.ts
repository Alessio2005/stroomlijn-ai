import { getOAuth2Provider } from '@stroomlijn/connectors';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, requireString, requireUuid } from '../http/validate.js';
import { writeAudit } from '../repositories/identity.js';
import { createApproval, getWorkflowByN8nId } from '../repositories/operations.js';
import { getOAuthConnection } from '../repositories/secrets.js';
import { secretsEqual } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * De binnenkant: routes die alleen de executiemotor aanroept.
 *
 * n8n authenticeert zich met één statisch servicetoken (`httpHeaderAuth` in de
 * motor). Die routes staan bewust niet onder `/api`, zodat ze in de reverse
 * proxy in één regel afgeschermd kunnen worden van het publieke internet.
 *
 * **De connector-proxy is het hart van de token-injectie.** Een workflow roept
 * `/internal/connectors/{koppeling}/…` aan; het Control Plane haalt daar een
 * vers access token bij, ververst het zo nodig, en zet het pas op het laatste
 * moment op de uitgaande call. Gevolg: klanttokens staan nergens in n8n, en
 * intrekken of roteren werkt onmiddellijk zonder één workflow aan te raken.
 */

/** Waar een koppeling naartoe mag praten. Alles daarbuiten wordt geweigerd. */
const PROVIDER_HOSTS: Readonly<Record<string, string>> = {
  moneybird: 'https://moneybird.com',
  exactonline: 'https://start.exactonline.nl',
};

function providerBaseUrl(provider: string, externalAccountId: string | null, override: string | undefined): string {
  const root = (override ?? PROVIDER_HOSTS[provider] ?? '').replace(/\/$/, '');
  if (root === '') {
    throw ApiError.badRequest(`Er is geen bekende API-basis voor "${provider}"`);
  }
  if (provider === 'moneybird') {
    if (externalAccountId === null) {
      throw ApiError.conflict('Deze Moneybird-koppeling heeft nog geen administratie; koppel opnieuw.');
    }
    return `${root}/api/v2/${encodeURIComponent(externalAccountId)}`;
  }
  if (provider === 'exactonline') {
    if (externalAccountId === null) {
      throw ApiError.conflict('Deze Exact Online-koppeling heeft nog geen divisie; koppel opnieuw.');
    }
    return `${root}/api/v1/${encodeURIComponent(externalAccountId)}`;
  }
  return root;
}

const BLOCKED_FORWARD_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'authorization',
  'x-stroomlijn-internal-token',
  'cookie',
  'accept-encoding',
]);

export function registerInternalRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, oauth, fetch: httpFetch } = services;

  function assertInternalCaller(request: FastifyRequest): void {
    const presented = request.headers['x-stroomlijn-internal-token'];
    const token = Array.isArray(presented) ? presented[0] : presented;
    if (typeof token !== 'string' || !secretsEqual(token, config.internalToken)) {
      throw ApiError.unauthorized('Ongeldig servicetoken');
    }
  }

  /**
   * Een workflow vraagt om menselijke goedkeuring. De `resumeUrl` is n8n's
   * eigen resume-adres van de wachtende node; het Control Plane roept die aan
   * zodra iemand in het dashboard beslist.
   */
  app.post('/internal/approvals', {
    config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      assertInternalCaller(request);
      const body = asObject(request.body);
      const tenantId = requireUuid(body['tenantId'], 'tenantId');
      const title = requireString(body, 'title', { maxLength: 200 });
      const description = optionalString(body, 'description', { maxLength: 4000 }) ?? '';
      const resumeUrl = optionalString(body, 'resumeUrl', { maxLength: 2048 });
      const n8nWorkflowId = optionalString(body, 'n8nWorkflowId', { maxLength: 64 });
      const payload = body['payload'];

      const approval = await database.withTenant(tenantId, async (tx) => {
        const workflow = n8nWorkflowId === undefined ? undefined : await getWorkflowByN8nId(tx, n8nWorkflowId);
        const created = await createApproval(tx, {
          tenantId,
          workflowId: workflow?.id ?? null,
          executionId: null,
          title,
          description,
          payload:
            typeof payload === 'object' && payload !== null && !Array.isArray(payload)
              ? (payload as Readonly<Record<string, unknown>>)
              : {},
          resumeUrl: resumeUrl ?? null,
          expiresAt: null,
        });
        await writeAudit(tx, {
          tenantId,
          actorType: 'system',
          actorId: null,
          action: 'approval.requested',
          subject: created.id,
          metadata: { title },
        });
        return created;
      });

      return reply.code(201).send({ approvalId: approval.id, status: approval.status });
    },
  });

  /**
   * Uitgaande proxy met token-injectie.
   *
   * Alles onder `/internal/connectors/{id}/…` gaat één-op-één naar de API van de
   * leverancier, met het verse access token erop. De motor kent alleen dit
   * adres; de leverancier ziet een normale, geautoriseerde call.
   */
  app.route({
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    url: '/internal/connectors/:connectionId/*',
    config: { rateLimit: { max: 1200, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      assertInternalCaller(request);
      const connectionId = requireUuid((request.params as { connectionId?: unknown }).connectionId, 'koppeling-id');
      const suffix = (request.params as Record<string, string>)['*'] ?? '';

      // De koppeling wijst zelf de tenant aan; die lookup kan niet binnen een
      // tenant-context omdat de motor geen tenant meestuurt.
      const owner = await database.withSystem((tx) =>
        tx.queryOne<{ tenant_id: string }>('SELECT tenant_id FROM oauth_connections WHERE id = $1', [connectionId]),
      );
      if (owner === undefined) throw ApiError.notFound('Koppeling bestaat niet');

      const connection = await database.withTenant(owner.tenant_id, (tx) => getOAuthConnection(tx, connectionId));
      if (connection === undefined) throw ApiError.notFound('Koppeling bestaat niet');

      const provider = getOAuth2Provider(connection.provider);
      const client = config.oauthClients[provider.id];
      const base = providerBaseUrl(
        connection.provider,
        connection.external_account_id,
        client?.apiBaseUrlOverride,
      );

      const { accessToken, tokenType } = await oauth.getAccessToken(owner.tenant_id, connectionId);

      const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '';
      const target = `${base}/${suffix.replace(/^\/+/, '')}${query === '' ? '' : `?${query}`}`;

      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue;
        if (BLOCKED_FORWARD_HEADERS.has(key.toLowerCase())) continue;
        headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      headers.set('authorization', `${tokenType} ${accessToken}`);

      const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
      const rawBody = request.rawBody ?? Buffer.alloc(0);

      let response: Response;
      try {
        response = await httpFetch(target, {
          method: request.method,
          headers,
          ...(hasBody && rawBody.length > 0 ? { body: new Uint8Array(rawBody) } : {}),
          signal: AbortSignal.timeout(config.n8nRequestTimeoutMs),
        });
      } catch (error) {
        request.log.error({ err: error, provider: connection.provider }, 'uitgaande call mislukte');
        return reply.code(502).send({
          error: { code: 'upstream_unreachable', message: `${provider.label} was niet bereikbaar` },
        });
      }

      const payload = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get('content-type');
      if (contentType !== null) void reply.header('content-type', contentType);
      // Rate-limit-informatie doorgeven, zodat een workflow zelf kan afremmen.
      for (const name of ['x-ratelimit-remaining', 'x-ratelimit-minutely-remaining', 'retry-after']) {
        const value = response.headers.get(name);
        if (value !== null) void reply.header(name, value);
      }
      return reply.code(response.status).send(payload);
    },
  });
}
