import { createHash } from 'node:crypto';
import {
  getWebhookSpec,
  moneybirdWebhookIdempotencyKey,
  parseMollieWebhookBody,
  verifyWebhookSignature,
} from '@stroomlijn/connectors';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/errors.js';
import { redactHeaders } from '../http/rawBody.js';
import {
  asObject,
  optionalBoolean,
  optionalString,
  parseLimit,
  requireOneOf,
  requireUuid,
} from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { webhooks as webhookMetric } from '../observability/metrics.js';
import { writeAudit } from '../repositories/identity.js';
import {
  createExecution,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  findWebhookEndpointBySlug,
  getWorkflow,
  listWebhookEndpoints,
  listWebhookEvents,
  markWebhookForwarded,
  recordWebhookEvent,
  updateExecutionStatus,
  type WebhookEndpointRow,
} from '../repositories/operations.js';
import { generateWebhookSlug } from '../security/tokens.js';
import { vaultAad } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * Webhook-ingress: de enige poort van buiten naar de motor.
 *
 * De volgorde is bewust:
 *  1. endpoint opzoeken op de ondoorzichtige slug — die bepaalt de tenant;
 *  2. handtekening controleren over de **ruwe bytes**;
 *  3. dubbele levering afvangen op de idempotency-key;
 *  4. executie en gebeurtenis **direct wegschrijven**, vóór het antwoord;
 *  5. `202 Accepted` terugsturen;
 *  6. daarna pas doorzetten naar de motor, met alle headers en de originele bytes.
 *
 * Stap 4 vóór stap 5 is het punt waar het om draait: als het doorzetten
 * mislukt, is de ontvangst nog steeds vastgelegd en zichtbaar in het dashboard.
 * Een verloren webhook is dan een zichtbaar probleem in plaats van stilte.
 */

const WEBHOOK_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

type SignatureStatus = 'valid' | 'invalid' | 'absent' | 'not_required';

interface VerificationOutcome {
  readonly status: SignatureStatus;
  readonly reason: string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

/**
 * Bepaalt de idempotentiesleutel van deze levering.
 * Moneybird zet er zelf een op elke push; Mollie identificeert de resource in
 * de body; verder valt het terug op de standaardheader.
 */
export function extractIdempotencyKey(
  source: string,
  headers: Readonly<Record<string, string | string[] | undefined>>,
  rawBody: Buffer,
  contentType: string | undefined,
): string | undefined {
  const flat: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    flat[key] = Array.isArray(value) ? value[0] : value;
  }

  if (source === 'moneybird') {
    const fromHeader = moneybirdWebhookIdempotencyKey(flat);
    if (fromHeader !== undefined) return fromHeader;
  }
  if (source === 'mollie') {
    try {
      const body = parseMollieWebhookBody(rawBody, contentType);
      // Een betaling kan meerdere statuswijzigingen sturen; de hash van de body
      // onderscheidt die van een letterlijke herhaling van dezelfde levering.
      const digest = createHash('sha256').update(rawBody).digest('hex').slice(0, 16);
      return `${body.kind === 'resource' ? body.id : (body.id ?? 'event')}:${digest}`;
    } catch {
      return undefined;
    }
  }

  for (const [key, value] of Object.entries(flat)) {
    if (key.toLowerCase() === 'idempotency-key' && value !== undefined && value !== '') return value;
  }
  return undefined;
}

export function registerWebhookRoutes(app: FastifyInstance, services: Services): void {
  const { database, vault, engines, authenticator } = services;

  function verify(endpoint: WebhookEndpointRow, request: FastifyRequest, rawBody: Buffer): VerificationOutcome {
    const spec = getWebhookSpec(endpoint.source);
    if (spec === undefined || !endpoint.require_signature) {
      return { status: 'not_required', reason: null };
    }
    if (endpoint.signing_secret_box === null) {
      return { status: 'absent', reason: 'Er is geen ondertekeningsgeheim ingesteld voor dit endpoint' };
    }

    const secret = vault.decrypt(
      endpoint.signing_secret_box,
      vaultAad(endpoint.tenant_id, 'webhook-secret', endpoint.id),
    );
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      headers[key] = Array.isArray(value) ? value[0] : value;
    }

    const result = verifyWebhookSignature(spec, { rawBody, headers, secret });
    return result.valid ? { status: 'valid', reason: null } : { status: 'invalid', reason: result.reason };
  }

  app.route({
    method: [...WEBHOOK_METHODS],
    url: '/api/webhooks/:slug',
    config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const rawBody = request.rawBody ?? Buffer.alloc(0);

      // De slug ís de tenant-aanwijzing; deze ene lookup gaat daarom buiten
      // tenant-context. Alles daarna draait binnen `withTenant`.
      const endpoint = await database.withSystem((tx) => findWebhookEndpointBySlug(tx, slug));
      if (endpoint === undefined) {
        // Geen detail prijsgeven over bestaande of ingetrokken endpoints.
        return reply.code(404).send({ error: { code: 'not_found', message: 'Onbekend webhook-adres' } });
      }

      const outcome = verify(endpoint, request, rawBody);
      const contentType = request.headers['content-type'];
      const idempotencyKey = extractIdempotencyKey(
        endpoint.source,
        request.headers,
        rawBody,
        typeof contentType === 'string' ? contentType : undefined,
      );
      const bodySha256 = createHash('sha256').update(rawBody).digest('hex');

      if (outcome.status === 'invalid' || outcome.status === 'absent') {
        await database.withTenant(endpoint.tenant_id, async (tx) => {
          await recordWebhookEvent(tx, {
            tenantId: endpoint.tenant_id,
            endpointId: endpoint.id,
            executionId: null,
            source: endpoint.source,
            httpMethod: request.method,
            signatureStatus: outcome.status,
            signatureReason: outcome.reason,
            // Geen unieke sleutel opslaan: een geweigerde levering mag een
            // latere, geldige levering met dezelfde sleutel niet blokkeren.
            idempotencyKey: null,
            bodySha256,
            bodyBytes: rawBody.length,
            headers: redactHeaders(request.headers),
          });
          await writeAudit(tx, {
            tenantId: endpoint.tenant_id,
            actorType: 'webhook',
            actorId: endpoint.id,
            action: 'webhook.rejected',
            subject: endpoint.source,
            metadata: { reason: outcome.reason },
            ipAddress: request.ip === '' ? null : request.ip,
          });
        });
        // Een piek hierin betekent óf een verkeerd ingesteld geheim bij de
        // leverancier, óf iemand die probeert er een naar binnen te duwen.
        webhookMetric.inc({ source: endpoint.source, outcome: 'rejected' });
        request.log.warn({ slug, source: endpoint.source, reason: outcome.reason }, 'webhook geweigerd');
        return reply.code(401).send({
          error: { code: 'invalid_signature', message: 'De handtekening van deze webhook klopt niet' },
        });
      }

      // Een endpoint zonder gekoppelde workflow wees naar een pad in de externe
      // motor die tot Fase 6 naast het platform draaide (DEC-008). Die motor is
      // er niet meer, dus dit endpoint kan zijn levering nergens meer heen
      // brengen.
      //
      // Deze controle staat bewust *na* de handtekeningcontrole. Ervoor zou hij
      // aan iedere anonieme beller vertellen welke endpoints in welke toestand
      // verkeren, en dat is precies het soort detail dat de 404 hierboven ook
      // niet prijsgeeft.
      //
      // Hier weigeren en niet verderop stukgaan: zouden we `202` geven en pas
      // daarna ontdekken dat er geen motor is, dan denkt de leverancier dat het
      // gelukt is, stuurt hij niets opnieuw, en staat het verlies alleen bij ons
      // in een foutrecord. `410` zegt tegen elke webhook-implementatie hetzelfde:
      // stop met opnieuw proberen, dit adres komt niet terug.
      if (endpoint.workflow_id === null) {
        webhookMetric.inc({ source: endpoint.source, outcome: 'rejected' });
        request.log.warn({ slug, source: endpoint.source }, 'webhook-endpoint zonder workflow - motor bestaat niet meer');
        return reply.code(410).send({
          error: {
            code: 'endpoint_without_workflow',
            message:
              'Dit webhook-adres hoorde bij een workflow in een externe motor die niet meer bestaat. ' +
              'Maak in het dashboard een nieuwe workflow en koppel daar een nieuw webhook-adres aan.',
          },
        });
      }

      let recorded: { executionId: string; eventId: string };
      try {
        recorded = await database.withTenant(endpoint.tenant_id, async (tx) => {
          const execution = await createExecution(tx, {
            tenantId: endpoint.tenant_id,
            workflowId: endpoint.workflow_id,
            status: 'accepted',
            mode: 'webhook',
            source: endpoint.source,
          });
          const event = await recordWebhookEvent(tx, {
            tenantId: endpoint.tenant_id,
            endpointId: endpoint.id,
            executionId: execution.id,
            source: endpoint.source,
            httpMethod: request.method,
            signatureStatus: outcome.status,
            signatureReason: null,
            idempotencyKey: idempotencyKey ?? null,
            bodySha256,
            bodyBytes: rawBody.length,
            headers: redactHeaders(request.headers),
          });
          return { executionId: execution.id, eventId: event.id };
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        webhookMetric.inc({ source: endpoint.source, outcome: 'duplicate' });
        request.log.info({ slug, idempotencyKey }, 'webhook al eerder verwerkt — genegeerd');
        return reply.code(200).send({ accepted: true, duplicate: true });
      }

      const { executionId, eventId } = recorded;
      webhookMetric.inc({ source: endpoint.source, outcome: 'accepted' });

      // Antwoord nú. De leverancier wacht niet op onze motor; hij wacht op de
      // bevestiging dat wij het hebben.
      void reply.code(202).send({ accepted: true, executionId });

      const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '';
      try {
        // De workflow is hierboven al verplicht gesteld; bestaat de rij niet,
        // dan geeft `engines.for(null)` een UnknownEngineError en belandt dat
        // als leesbare fout op de executie in plaats van als stilte.
        const workflow =
          (await database.withTenant(endpoint.tenant_id, (tx) =>
            getWorkflow(tx, endpoint.workflow_id as string),
          )) ?? null;

        const outcome = await engines.for(workflow).deliverWebhook({
          tenantId: endpoint.tenant_id,
          endpoint,
          workflow,
          executionId,
          delivery: { method: request.method, headers: request.headers, rawBody, query },
        });

        await database.withTenant(endpoint.tenant_id, async (tx) => {
          await markWebhookForwarded(tx, eventId, {
            status: outcome.forwardStatus,
            error: outcome.errorMessage,
          });
          await updateExecutionStatus(tx, executionId, {
            status: outcome.status,
            ...(outcome.engineExecutionId === null ? {} : { engineExecutionId: outcome.engineExecutionId }),
            ...(outcome.errorMessage === null ? {} : { errorMessage: outcome.errorMessage }),
            finished: outcome.finished,
          });
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        request.log.error({ err: error, slug }, 'doorzetten naar de motor mislukte');
        await database.withTenant(endpoint.tenant_id, async (tx) => {
          await markWebhookForwarded(tx, eventId, { status: null, error: message.slice(0, 500) });
          await updateExecutionStatus(tx, executionId, {
            status: 'error',
            errorMessage: `Doorzetten mislukte: ${message}`.slice(0, 500),
            finished: true,
          });
        });
      }
      return reply;
    },
  });

  /* --------------------------- Beheer van endpoints -------------------------- */

  app.get('/api/webhook-endpoints', {
    preHandler: requireAuth(authenticator, 'webhooks:manage'),
    handler: async (request) => {
      const auth = authOf(request);
      const endpoints = await database.withTenant(auth.tenantId, (tx) => listWebhookEndpoints(tx));
      return endpoints.map((endpoint) => ({
        id: endpoint.id,
        slug: endpoint.slug,
        url: `${services.config.publicBaseUrl}/api/webhooks/${endpoint.slug}`,
        source: endpoint.source,
        engineWebhookPath: endpoint.engine_webhook_path,
        workflowId: endpoint.workflow_id,
        requireSignature: endpoint.require_signature,
        hasSigningSecret: endpoint.signing_secret_box !== null,
        active: endpoint.active,
        createdAt: endpoint.created_at,
      }));
    },
  });

  app.post('/api/webhook-endpoints', {
    preHandler: requireAuth(authenticator, 'webhooks:manage'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const source = requireOneOf(body, 'source', ['mollie', 'moneybird', 'stripe', 'exactonline', 'generic']);
      const engineWebhookPath = optionalString(body, 'engineWebhookPath', { maxLength: 512 });
      const workflowId = optionalString(body, 'workflowId');
      const signingSecret = optionalString(body, 'signingSecret', { maxLength: 512 });
      const requireSignature = optionalBoolean(body, 'requireSignature') ?? getWebhookSpec(source) !== undefined;

      // Een workflow is verplicht. Tot Fase 6 mocht hier ook alleen een pad in
      // de externe motor staan; die motor is verwijderd (DEC-008) en zo'n
      // endpoint zou dus vanaf het eerste moment onbezorgbaar zijn. Een API die
      // je iets laat aanmaken dat nooit kan werken, verplaatst het probleem naar
      // het moment waarop er echt geld binnenkomt.
      if (workflowId === undefined) {
        throw ApiError.badRequest(
          'Geef "workflowId" op: een webhook-adres levert af bij een workflow, en zonder workflow komt de levering nergens aan.',
        );
      }

      if (requireSignature && signingSecret === undefined) {
        throw ApiError.badRequest(
          'Zonder ondertekeningsgeheim kan de echtheid van deze webhook niet worden vastgesteld. ' +
            'Geef "signingSecret" op, of zet "requireSignature" bewust op false.',
        );
      }

      const slug = generateWebhookSlug();
      const endpoint = await database.withTenant(auth.tenantId, async (tx) => {
        if (workflowId !== undefined) {
          const workflow = await getWorkflow(tx, requireUuid(workflowId, 'workflowId'));
          if (workflow === undefined) throw ApiError.notFound('Workflow bestaat niet');
        }
        const created = await createWebhookEndpoint(tx, {
          tenantId: auth.tenantId,
          slug,
          source,
          engineWebhookPath: engineWebhookPath ?? null,
          workflowId: workflowId ?? null,
          // De AAD wordt pas ná het invoegen definitief (hij bevat het id), dus
          // eerst zonder geheim invoegen en daarna verzegelen.
          signingSecretBox: null,
          requireSignature,
        });
        if (signingSecret !== undefined) {
          const box = vault.encrypt(signingSecret, vaultAad(auth.tenantId, 'webhook-secret', created.id));
          await tx.execute('UPDATE webhook_endpoints SET signing_secret_box = $2 WHERE id = $1', [created.id, box]);
        }
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'webhook_endpoint.create',
          subject: created.id,
          metadata: { source, requireSignature },
        });
        return created;
      });

      return reply.code(201).send({
        id: endpoint.id,
        slug: endpoint.slug,
        url: `${services.config.publicBaseUrl}/api/webhooks/${endpoint.slug}`,
        source: endpoint.source,
        requireSignature,
      });
    },
  });

  app.delete('/api/webhook-endpoints/:id', {
    preHandler: requireAuth(authenticator, 'webhooks:manage'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'endpoint-id');
      const removed = await database.withTenant(auth.tenantId, async (tx) => {
        const ok = await deleteWebhookEndpoint(tx, id);
        if (ok) {
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: auth.actorType,
            actorId: auth.actorId,
            action: 'webhook_endpoint.delete',
            subject: id,
          });
        }
        return ok;
      });
      if (!removed) throw ApiError.notFound('Webhook-endpoint bestaat niet');
      return reply.code(204).send();
    },
  });

  app.get('/api/webhook-events', {
    preHandler: requireAuth(authenticator, 'webhooks:manage'),
    handler: async (request) => {
      const auth = authOf(request);
      const limit = parseLimit((request.query as { limit?: unknown }).limit, 50, 500);
      const events = await database.withTenant(auth.tenantId, (tx) => listWebhookEvents(tx, limit));
      return events.map((event) => ({
        id: event.id,
        source: event.source,
        method: event.http_method,
        signatureStatus: event.signature_status,
        signatureReason: event.signature_reason,
        idempotencyKey: event.idempotency_key,
        bodyBytes: event.body_bytes,
        receivedAt: event.received_at,
        forwardedAt: event.forwarded_at,
        forwardStatus: event.forward_status,
        forwardError: event.forward_error,
        executionId: event.execution_id,
      }));
    },
  });
}
