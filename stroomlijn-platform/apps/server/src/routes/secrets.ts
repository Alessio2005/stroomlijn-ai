import { getOAuth2Provider } from '@stroomlijn/connectors';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, requireOneOf, requireString, requireUuid } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { writeAudit } from '../repositories/identity.js';
import {
  deleteCredential,
  deleteOAuthConnection,
  getOAuthConnection,
  listCredentials,
  listOAuthConnections,
  upsertCredential,
} from '../repositories/secrets.js';
import { vaultAad } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * Geheimen en koppelingen.
 *
 * Eén regel geldt overal in dit bestand: een geheim gaat er wel in, maar nooit
 * meer uit. Er is geen enkele route die een opgeslagen waarde teruggeeft — ook
 * niet aan een beheerder. Wie iets kwijt is, zet een nieuwe waarde.
 */

export function registerSecretRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, vault, oauth, authenticator } = services;

  /* ------------------------------- Credentials ------------------------------ */

  app.get('/api/credentials', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const rows = await database.withTenant(auth.tenantId, (tx) => listCredentials(tx));
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        description: row.description,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    },
  });

  app.put('/api/credentials/:name', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const name = String((request.params as { name?: unknown }).name ?? '');
      if (!/^[a-zA-Z0-9._-]{1,120}$/.test(name)) {
        throw ApiError.badRequest('De naam mag alleen letters, cijfers, punt, koppelteken en underscore bevatten');
      }
      const body = asObject(request.body);
      const value = requireString(body, 'value', { maxLength: 8192 });
      const kind = optionalString(body, 'kind') ?? 'secret';
      if (!['secret', 'api_key', 'webhook_secret'].includes(kind)) {
        throw ApiError.badRequest('kind moet secret, api_key of webhook_secret zijn');
      }

      const row = await database.withTenant(auth.tenantId, async (tx) => {
        const stored = await upsertCredential(tx, {
          tenantId: auth.tenantId,
          name,
          kind,
          secretBox: vault.encrypt(value, vaultAad(auth.tenantId, 'credential', name)),
          description: optionalString(body, 'description', { maxLength: 500 }) ?? '',
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'credential.upsert',
          subject: name,
          metadata: { kind },
        });
        return stored;
      });

      return { id: row.id, name: row.name, kind: row.kind, updatedAt: row.updated_at };
    },
  });

  app.delete('/api/credentials/:name', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const name = String((request.params as { name?: unknown }).name ?? '');
      const removed = await database.withTenant(auth.tenantId, async (tx) => {
        const ok = await deleteCredential(tx, name);
        if (ok) {
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: auth.actorType,
            actorId: auth.actorId,
            action: 'credential.delete',
            subject: name,
          });
        }
        return ok;
      });
      if (!removed) throw ApiError.notFound('Credential bestaat niet');
      return reply.code(204).send();
    },
  });

  /* ---------------------------------- OAuth2 -------------------------------- */

  app.get('/api/oauth/providers', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async () =>
      oauth.listProviders().map((provider) => ({
        ...provider,
        redirectUri: oauth.redirectUri(provider.id),
      })),
  });

  app.get('/api/oauth/connections', {
    preHandler: requireAuth(authenticator, 'credentials:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const rows = await database.withTenant(auth.tenantId, (tx) => listOAuthConnections(tx));
      return rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        label: row.label,
        externalAccountId: row.external_account_id,
        scopes: row.scopes,
        status: row.status,
        expiresAt: row.expires_at,
        lastRefreshedAt: row.last_refreshed_at,
        lastError: row.last_error,
        createdAt: row.created_at,
      }));
    },
  });

  /** Stap 1 van de autorisatie: de klant krijgt een URL naar de leverancier. */
  app.post('/api/oauth/:provider/authorize', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const providerId = requireOneOf(
        { provider: (request.params as { provider?: unknown }).provider },
        'provider',
        ['moneybird', 'exactonline'],
      );
      const body = request.body === undefined || request.body === null ? {} : asObject(request.body);
      const label = optionalString(body, 'label', { maxLength: 120 }) ?? getOAuth2Provider(providerId).label;

      const result = await oauth.startAuthorization({
        tenantId: auth.tenantId,
        providerId,
        label,
        userId: auth.actorType === 'user' ? auth.actorId : null,
      });

      await database.withTenant(auth.tenantId, (tx) =>
        writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'oauth.authorize_started',
          subject: providerId,
          metadata: { label },
        }),
      );

      return result;
    },
  });

  /**
   * Stap 2: de leverancier stuurt de klant hierheen terug. Bewust zonder
   * authenticatie — de klant komt van een externe site en heeft geen
   * Authorization-header bij zich. De eenmalige `state` is het bewijs.
   */
  app.get('/api/oauth/callback/:provider', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const providerId = String((request.params as { provider?: unknown }).provider ?? '');
      const query = request.query as { code?: unknown; state?: unknown; error?: unknown; error_description?: unknown };

      if (typeof query.error === 'string' && query.error !== '') {
        const description = typeof query.error_description === 'string' ? query.error_description : '';
        return reply
          .code(400)
          .type('text/html; charset=utf-8')
          .send(callbackPage(false, `De koppeling is afgebroken: ${query.error} ${description}`.trim()));
      }
      if (typeof query.code !== 'string' || typeof query.state !== 'string') {
        return reply
          .code(400)
          .type('text/html; charset=utf-8')
          .send(callbackPage(false, 'De leverancier stuurde geen geldige autorisatiecode terug.'));
      }

      try {
        const result = await oauth.completeAuthorization({
          providerId,
          code: query.code,
          state: query.state,
        });
        await database.withTenant(result.tenantId, (tx) =>
          writeAudit(tx, {
            tenantId: result.tenantId,
            actorType: 'system',
            actorId: null,
            action: 'oauth.connected',
            subject: result.connectionId,
            metadata: { provider: result.provider, label: result.label },
          }),
        );
        return reply
          .type('text/html; charset=utf-8')
          .send(callbackPage(true, `${result.label} is gekoppeld. U kunt dit venster sluiten.`));
      } catch (error) {
        request.log.warn({ err: error, providerId }, 'oauth-callback mislukte');
        const message = error instanceof Error ? error.message : 'Onbekende fout';
        return reply.code(400).type('text/html; charset=utf-8').send(callbackPage(false, message));
      }
    },
  });

  app.post('/api/oauth/connections/:id/refresh', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'koppeling-id');
      const row = await oauth.refresh(auth.tenantId, id);
      await database.withTenant(auth.tenantId, (tx) =>
        writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'oauth.refreshed',
          subject: id,
        }),
      );
      return {
        id: row.id,
        provider: row.provider,
        status: row.status,
        expiresAt: row.expires_at,
        lastRefreshedAt: row.last_refreshed_at,
      };
    },
  });

  app.delete('/api/oauth/connections/:id', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'koppeling-id');

      const removed = await database.withTenant(auth.tenantId, async (tx) => {
        const connection = await getOAuthConnection(tx, id);
        if (connection === undefined) return null;
        const ok = await deleteOAuthConnection(tx, id);
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'oauth.disconnected',
          subject: id,
          metadata: { provider: connection.provider },
        });
        return ok ? connection : null;
      });
      if (removed === null) throw ApiError.notFound('Koppeling bestaat niet');

      // De servicesleutel in n8n hoort niet langer te bestaan dan de koppeling.
      if (removed.n8n_credential_id !== null) {
        try {
          await services.n8n.deleteCredential(removed.n8n_credential_id);
        } catch (error) {
          request.log.warn({ err: error, id }, 'opruimen van de motor-credential mislukte');
        }
      }
      return reply.code(204).send();
    },
  });

  /** Interne servicesleutel voor de motor, gekoppeld aan één verbinding. */
  app.post('/api/oauth/connections/:id/link-engine', {
    preHandler: requireAuth(authenticator, 'credentials:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'koppeling-id');

      const connection = await database.withTenant(auth.tenantId, (tx) => getOAuthConnection(tx, id));
      if (connection === undefined) throw ApiError.notFound('Koppeling bestaat niet');

      const credentialId = await services.n8n.createCredential({
        name: `stroomlijn-${connection.provider}-${connection.id.slice(0, 8)}`,
        // Vaste header-auth: de motor krijgt uitsluitend het interne
        // servicetoken. Het klanttoken voegt het Control Plane pas toe in de
        // uitgaande call.
        type: 'httpHeaderAuth',
        data: { name: 'X-Stroomlijn-Internal-Token', value: config.internalToken },
      });

      await database.withTenant(auth.tenantId, async (tx) => {
        await tx.execute('UPDATE oauth_connections SET n8n_credential_id = $2, updated_at = now() WHERE id = $1', [
          id,
          credentialId,
        ]);
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'oauth.engine_linked',
          subject: id,
          metadata: { credentialId },
        });
      });

      return {
        connectionId: id,
        engineCredentialId: credentialId,
        proxyBaseUrl: `${config.publicBaseUrl}/internal/connectors/${id}`,
      };
    },
  });
}

/** Sobere afsluitpagina voor de OAuth-callback; geen scripts, geen tracking. */
function callbackPage(success: boolean, message: string): string {
  const escaped = message.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[char] ?? char;
  });
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${success ? 'Koppeling gelukt' : 'Koppeling mislukt'} — Stroomlijn</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0a0a0b; color:#f5f5f6;
         font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
  main { max-width:32rem; padding:2.5rem; border:1px solid rgba(255,255,255,.08); border-radius:16px;
         background:rgba(18,18,20,.82); text-align:center; }
  h1 { font-size:1.25rem; margin:0 0 .75rem; font-weight:600; }
  p { margin:0; color:#a1a1aa; line-height:1.6; }
  .mark { font-size:2rem; margin-bottom:1rem; }
</style>
</head>
<body>
  <main>
    <div class="mark">${success ? '✓' : '✕'}</div>
    <h1>${success ? 'Koppeling gelukt' : 'Koppeling mislukt'}</h1>
    <p>${escaped}</p>
  </main>
</body>
</html>`;
}
