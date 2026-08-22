import { KvkConnector, ViesConnector, normalizeKvkNumber } from '@stroomlijn/connectors';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, parseLimit, requireOneOf, requireString, requireUuid } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { listAudit, listAuditActions, writeAudit } from '../repositories/identity.js';
import {
  decideApproval,
  getApproval,
  getExecution,
  getWorkflow,
  listApprovals,
  updateExecutionStatus,
} from '../repositories/operations.js';
import type { Services } from '../services.js';

/**
 * Goedkeuringen, auditlog en verrijking bij intake.
 *
 * Een goedkeuring is de menselijke rem op een geautomatiseerd proces: een
 * workflow wacht, iemand kijkt ernaar, en pas daarna gaat hij verder. De
 * beslissing wordt eerst vastgelegd en pas daarna aan de motor doorgegeven —
 * andersom zou een mislukte terugkoppeling betekenen dat niemand meer weet wie
 * wat besloot.
 */

export function registerCollaborationRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, engines, authenticator, fetch: httpFetch } = services;

  app.get('/api/approvals', {
    preHandler: requireAuth(authenticator, 'approvals:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = request.query as { status?: unknown; limit?: unknown };
      const limit = parseLimit(query.limit, 50, 200);
      const status = typeof query.status === 'string' && query.status !== '' ? query.status : undefined;

      const rows = await database.withTenant(auth.tenantId, (tx) => listApprovals(tx, status, limit));
      return rows.map((row) => ({
        id: row.id,
        workflowId: row.workflow_id,
        title: row.title,
        description: row.description,
        payload: row.payload,
        status: row.status,
        requestedAt: row.requested_at,
        decidedAt: row.decided_at,
        decidedBy: row.decided_by,
        // LOW-02: de UUID alleen zei niemand iets. Naam en e-mailadres komen uit
        // dezelfde tenant en zijn `null` als de gebruiker verwijderd is.
        decidedByName: row.decided_by_name,
        decidedByEmail: row.decided_by_email,
        decisionNote: row.decision_note,
      }));
    },
  });

  app.post('/api/approvals/:id/decide', {
    preHandler: requireAuth(authenticator, 'approvals:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'goedkeuring-id');
      const body = asObject(request.body);
      const decision = requireOneOf(body, 'decision', ['approved', 'rejected']);
      const note = optionalString(body, 'note', { maxLength: 2000 }) ?? '';

      const decided = await database.withTenant(auth.tenantId, async (tx) => {
        const existing = await getApproval(tx, id);
        if (existing === undefined) throw ApiError.notFound('Goedkeuring bestaat niet');
        const row = await decideApproval(tx, { id, status: decision, decidedBy: auth.actorId, note });
        if (row === undefined) {
          throw ApiError.conflict(`Deze goedkeuring is al afgehandeld (${existing.status})`);
        }
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: `approval.${decision}`,
          subject: id,
          metadata: { note },
        });
        return row;
      });

      // De motor wachtte op deze beslissing; hervatten mag falen zonder dat de
      // vastgelegde beslissing verloren gaat.
      let resumed: boolean | null = null;

      /**
       * Eigen motor: de run staat als tussenstand in de database. Hervatten is
       * hier geen HTTP-call naar een ander proces maar het oppakken van die
       * stand — waardoor het ook werkt als de server tussendoor herstart is.
       */
      if (decided.execution_id !== null) {
        const context = await database.withTenant(auth.tenantId, async (tx) => {
          const execution = await getExecution(tx, decided.execution_id as string);
          if (execution === undefined || execution.workflow_id === null) return undefined;
          const workflow = await getWorkflow(tx, execution.workflow_id);
          if (workflow === undefined || workflow.engine !== 'stroomlijn') return undefined;
          if (execution.resume_state === null || execution.resume_state === undefined) return undefined;
          return { execution, workflow };
        });

        if (context !== undefined) {
          try {
            const outcome = await engines.stroomlijn.resume({
              tenantId: auth.tenantId,
              workflow: context.workflow,
              executionId: context.execution.id,
              state: context.execution.resume_state as never,
              payload: { status: decision, note, decidedBy: auth.actorId, approvalId: id },
            });
            await database.withTenant(auth.tenantId, (tx) =>
              updateExecutionStatus(tx, context.execution.id, {
                status: outcome.status,
                ...(outcome.errorMessage === null ? {} : { errorMessage: outcome.errorMessage }),
                finished: outcome.finished,
              }),
            );
            resumed = outcome.status !== 'error';
          } catch (error) {
            request.log.error({ err: error, approvalId: id }, 'hervatten van de eigen motor mislukte');
            resumed = false;
          }
          return { id: decided.id, status: decided.status, decidedAt: decided.decided_at, workflowResumed: resumed };
        }
      }

      if (decided.resume_url !== null) {
        try {
          const response = await httpFetch(decided.resume_url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ decision, note, decidedBy: auth.actorId, approvalId: id }),
            signal: AbortSignal.timeout(config.outboundRequestTimeoutMs),
          });
          resumed = response.ok;
        } catch (error) {
          request.log.error({ err: error, approvalId: id }, 'hervatten van de workflow mislukte');
          resumed = false;
        }
      }

      return { id: decided.id, status: decided.status, decidedAt: decided.decided_at, workflowResumed: resumed };
    },
  });

  /**
   * Het logboek.
   *
   * Alleen-lezen, en daarom niet achter de admin-rol maar achter `audit:read`.
   * Filteren gebeurt in de query en niet in het dashboard: met alleen de laatste
   * paar honderd regels in de browser zou "alles van vorige week" een antwoord
   * geven dat er betrouwbaar uitziet maar het niet is.
   */
  app.get('/api/audit', {
    preHandler: requireAuth(authenticator, 'audit:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = request.query as { limit?: unknown; action?: unknown; actorId?: unknown; since?: unknown };
      const limit = parseLimit(query.limit, 100, 500);
      const action = typeof query.action === 'string' && query.action !== '' ? query.action : undefined;
      const actorId = query.actorId === undefined || query.actorId === '' ? undefined : requireUuid(query.actorId, 'actorId');
      const since = typeof query.since === 'string' && query.since !== '' ? query.since : undefined;
      if (since !== undefined && Number.isNaN(Date.parse(since))) {
        throw ApiError.badRequest('"since" moet een datum zijn (ISO-8601)');
      }

      const { rows, actions } = await database.withTenant(auth.tenantId, async (tx) => ({
        rows: await listAudit(tx, {
          limit,
          ...(action === undefined ? {} : { action }),
          ...(actorId === undefined ? {} : { actorId }),
          ...(since === undefined ? {} : { since }),
        }),
        actions: await listAuditActions(tx),
      }));

      return {
        // De lijst met soorten handelingen komt mee zodat het filter kan tonen
        // wat er écht in dit logboek staat, in plaats van een vaste lijst die
        // bij elke nieuwe route achterloopt.
        actions,
        entries: rows.map((row) => ({
          id: row.id,
          actorType: row.actor_type,
          actorId: row.actor_id,
          actorEmail: row.actor_email,
          actorName: row.actor_name,
          action: row.action,
          subject: row.subject,
          metadata: row.metadata,
          createdAt: row.created_at,
        })),
      };
    },
  });

  /* -------------------------- Verrijking bij intake ------------------------- */

  /**
   * KVK-verrijking. De sleutel komt uit de omgeving: het is Stroomlijns eigen
   * abonnement, niet dat van de klant.
   */
  app.post('/api/enrichment/kvk', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: async (request) => {
      if (config.kvkApiKey === undefined) {
        throw new ApiError(503, 'not_configured', 'Er is geen KVK-sleutel geconfigureerd (STROOMLIJN_KVK_API_KEY)');
      }
      const body = asObject(request.body);
      const kvkNummer = optionalString(body, 'kvkNummer', { maxLength: 20 });
      const naam = optionalString(body, 'naam', { maxLength: 200 });
      if (kvkNummer === undefined && naam === undefined) {
        throw ApiError.badRequest('Geef "kvkNummer" of "naam" op');
      }

      const connector = new KvkConnector({
        apiKey: config.kvkApiKey,
        ...(config.kvkBaseUrl === undefined ? {} : { baseUrl: config.kvkBaseUrl }),
        http: { fetch: httpFetch },
      });

      if (kvkNummer !== undefined) {
        const normalized = normalizeKvkNumber(kvkNummer);
        if (normalized === undefined) throw ApiError.badRequest('Dit is geen geldig KVK-nummer');
        const [profiel, zoek] = await Promise.all([
          connector.basisprofiel(normalized),
          connector.zoeken({ kvkNummer: normalized }),
        ]);
        return { kvkNummer: normalized, profiel, vestigingen: zoek.resultaten };
      }

      const zoek = await connector.zoeken({ naam: naam as string });
      return { totaal: zoek.totaal, resultaten: zoek.resultaten };
    },
  });

  /** Btw-nummercontrole via VIES; het bewijsnummer wordt teruggegeven. */
  app.post('/api/enrichment/vies', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: async (request) => {
      const body = asObject(request.body);
      const vatNumber = requireString(body, 'vatNumber', { maxLength: 32 });
      const result = await new ViesConnector({ http: { fetch: httpFetch } }).check(vatNumber);
      return {
        vatNumber: `${result.countryCode}${result.vatNumber}`,
        valid: result.valid,
        name: result.name,
        address: result.address,
        requestDate: result.requestDate,
        requestIdentifier: result.requestIdentifier,
      };
    },
  });
}
