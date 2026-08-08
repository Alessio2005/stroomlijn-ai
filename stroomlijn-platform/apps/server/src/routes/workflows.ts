import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalBoolean, optionalNumber, optionalString, parseLimit, requireString, requireUuid } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { writeAudit } from '../repositories/identity.js';
import {
  claimExecution,
  getExecution,
  getWorkflow,
  listExecutions,
  listWorkflows,
  roiSummary,
  syncExecutionFromEngine,
  updateWorkflow,
  upsertWorkflow,
  type ExecutionStatus,
} from '../repositories/operations.js';
import type { Services } from '../services.js';

/**
 * Workflows, executies en ROI.
 *
 * De klant ziet hier een projectie van wat er in de motor gebeurt, nooit de
 * motor zelf. Koppelen van een n8n-workflow aan een tenant is een expliciete
 * beheerhandeling: zonder die koppeling bestaat een workflow voor het dashboard
 * simpelweg niet, en kan hij dus ook niet per ongeluk bij de verkeerde klant
 * opduiken.
 */

/** Vertaalt n8n's status naar het vocabulaire van het dashboard. */
export function mapEngineStatus(status: string): ExecutionStatus {
  switch (status) {
    case 'success':
      return 'success';
    case 'error':
    case 'crashed':
    case 'failed':
      return 'error';
    case 'canceled':
      return 'canceled';
    case 'waiting':
      return 'waiting';
    case 'running':
    case 'new':
      return 'running';
    default:
      return 'queued';
  }
}

const TERMINAL_STATUSES = new Set(['success', 'error', 'canceled']);

export function registerWorkflowRoutes(app: FastifyInstance, services: Services): void {
  const { database, n8n, authenticator } = services;

  app.get('/api/workflows', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const includeArchived = (request.query as { includeArchived?: unknown }).includeArchived === 'true';
      const rows = await database.withTenant(auth.tenantId, (tx) => listWorkflows(tx, includeArchived));
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        active: row.active,
        archived: row.archived,
        minutesSavedPerRun: Number(row.minutes_saved_per_run),
        hourlyRateEur: Number(row.hourly_rate_eur),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    },
  });

  app.get('/api/workflows/:id', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'workflow-id');
      const row = await database.withTenant(auth.tenantId, (tx) => getWorkflow(tx, id));
      if (row === undefined) throw ApiError.notFound('Workflow bestaat niet');

      // Live status uit de motor; mislukt dat, dan tonen we de laatst bekende
      // stand in plaats van de hele pagina te laten vallen.
      let engine: { active: boolean; updatedAt: string | undefined } | null = null;
      try {
        const summary = await n8n.getWorkflow(row.n8n_workflow_id);
        engine = { active: summary.active, updatedAt: summary.updatedAt };
      } catch (error) {
        request.log.warn({ err: error, workflowId: row.id }, 'kon live status niet ophalen');
      }

      return {
        id: row.id,
        name: row.name,
        description: row.description,
        active: row.active,
        archived: row.archived,
        minutesSavedPerRun: Number(row.minutes_saved_per_run),
        hourlyRateEur: Number(row.hourly_rate_eur),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        engine,
      };
    },
  });

  /** Koppelt een bestaande n8n-workflow aan deze tenant. */
  app.post('/api/workflows', {
    preHandler: requireAuth(authenticator, 'workflows:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const n8nWorkflowId = requireString(body, 'n8nWorkflowId', { maxLength: 64 });
      const description = optionalString(body, 'description', { maxLength: 2000 }) ?? '';

      const summary = await n8n.getWorkflow(n8nWorkflowId);
      const row = await database.withTenant(auth.tenantId, async (tx) => {
        const created = await upsertWorkflow(tx, {
          tenantId: auth.tenantId,
          n8nWorkflowId,
          name: optionalString(body, 'name', { maxLength: 200 }) ?? summary.name,
          description,
          active: summary.active,
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'workflow.link',
          subject: created.id,
          metadata: { n8nWorkflowId },
        });
        return created;
      });

      return reply.code(201).send({ id: row.id, name: row.name, active: row.active });
    },
  });

  app.patch('/api/workflows/:id', {
    preHandler: requireAuth(authenticator, 'workflows:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'workflow-id');
      const body = asObject(request.body);

      const existing = await database.withTenant(auth.tenantId, (tx) => getWorkflow(tx, id));
      if (existing === undefined) throw ApiError.notFound('Workflow bestaat niet');

      const active = optionalBoolean(body, 'active');
      if (active !== undefined && active !== existing.active) {
        // De motor is leidend voor het aan/uit-zetten; onze administratie volgt.
        if (active) await n8n.activateWorkflow(existing.n8n_workflow_id);
        else await n8n.deactivateWorkflow(existing.n8n_workflow_id);
      }

      const updated = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await updateWorkflow(tx, id, {
          ...(optionalString(body, 'name', { maxLength: 200 }) === undefined
            ? {}
            : { name: optionalString(body, 'name', { maxLength: 200 }) as string }),
          ...(optionalString(body, 'description', { maxLength: 2000 }) === undefined
            ? {}
            : { description: optionalString(body, 'description', { maxLength: 2000 }) as string }),
          ...(active === undefined ? {} : { active }),
          ...(optionalBoolean(body, 'archived') === undefined
            ? {}
            : { archived: optionalBoolean(body, 'archived') as boolean }),
          ...(optionalNumber(body, 'minutesSavedPerRun', { min: 0, max: 100_000 }) === undefined
            ? {}
            : { minutesSavedPerRun: optionalNumber(body, 'minutesSavedPerRun', { min: 0, max: 100_000 }) as number }),
          ...(optionalNumber(body, 'hourlyRateEur', { min: 0, max: 100_000 }) === undefined
            ? {}
            : { hourlyRateEur: optionalNumber(body, 'hourlyRateEur', { min: 0, max: 100_000 }) as number }),
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'workflow.update',
          subject: id,
          metadata: { active },
        });
        return row;
      });
      if (updated === undefined) throw ApiError.notFound('Workflow bestaat niet');

      return {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        active: updated.active,
        archived: updated.archived,
        minutesSavedPerRun: Number(updated.minutes_saved_per_run),
        hourlyRateEur: Number(updated.hourly_rate_eur),
      };
    },
  });

  /* -------------------------------- Executies ------------------------------- */

  app.get('/api/executions', {
    preHandler: requireAuth(authenticator, 'executions:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = request.query as { workflowId?: unknown; status?: unknown; limit?: unknown };
      const limit = parseLimit(query.limit, 50, 500);
      const workflowId = query.workflowId === undefined ? undefined : requireUuid(query.workflowId, 'workflowId');
      const status = typeof query.status === 'string' && query.status !== '' ? query.status : undefined;

      const rows = await database.withTenant(auth.tenantId, (tx) =>
        listExecutions(tx, { ...(workflowId ? { workflowId } : {}), ...(status ? { status } : {}), limit }),
      );
      return rows.map((row) => ({
        id: row.id,
        workflowId: row.workflow_id,
        workflowName: row.workflow_name,
        status: row.status,
        mode: row.mode,
        source: row.source,
        errorMessage: row.error_message,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        durationMs: row.duration_ms,
      }));
    },
  });

  app.get('/api/executions/:id', {
    preHandler: requireAuth(authenticator, 'executions:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'executie-id');
      const row = await database.withTenant(auth.tenantId, (tx) => getExecution(tx, id));
      if (row === undefined) throw ApiError.notFound('Executie bestaat niet');
      return {
        id: row.id,
        workflowId: row.workflow_id,
        workflowName: row.workflow_name,
        status: row.status,
        mode: row.mode,
        source: row.source,
        errorMessage: row.error_message,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        durationMs: row.duration_ms,
        engineExecutionId: row.n8n_execution_id,
      };
    },
  });

  /**
   * Haalt de eindstatus van lopende executies op bij de motor.
   *
   * n8n meldt zelf niets terug; het Control Plane haalt op. Alleen workflows van
   * déze tenant worden bevraagd — de motor krijgt nooit een open vraag als
   * "geef alle executies".
   */
  app.post('/api/executions/sync', {
    preHandler: requireAuth(authenticator, 'executions:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const workflows = await database.withTenant(auth.tenantId, (tx) => listWorkflows(tx, false));
      let updated = 0;
      let claimed = 0;
      let inspected = 0;

      for (const workflow of workflows) {
        const page = await n8n.listExecutions({ workflowId: workflow.n8n_workflow_id, limit: 100 });
        inspected += page.items.length;

        // Oudste eerst, zodat het koppelen aan onze eigen records in dezelfde
        // volgorde loopt als waarin ze zijn aangemaakt.
        const ordered = [...page.items].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));

        for (const execution of ordered) {
          const status = mapEngineStatus(execution.status);
          const finished = TERMINAL_STATUSES.has(status);
          const errorMessage = status === 'error' ? 'De motor meldde een mislukte executie' : null;

          const engineStartedAt = execution.startedAt ?? null;
          const engineStoppedAt = execution.stoppedAt ?? null;

          const changed = await database.withTenant(auth.tenantId, (tx) =>
            syncExecutionFromEngine(tx, {
              n8nExecutionId: execution.id,
              status,
              finished,
              errorMessage,
              engineStartedAt,
              engineStoppedAt,
            }),
          );
          if (changed > 0) {
            updated += changed;
            continue;
          }

          // Nog niet gekoppeld: bind hem aan het record dat bij ontvangst van
          // de webhook is aangemaakt.
          const boundTo = await database.withTenant(auth.tenantId, (tx) =>
            claimExecution(tx, {
              workflowId: workflow.id,
              n8nExecutionId: execution.id,
              status,
              finished,
              errorMessage,
              engineStartedAt,
              engineStoppedAt,
            }),
          );
          if (boundTo !== undefined) claimed += 1;
        }
      }

      return { inspected, updated, claimed };
    },
  });

  /* ----------------------------------- ROI ---------------------------------- */

  app.get('/api/roi', {
    preHandler: requireAuth(authenticator, 'executions:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const days = parseLimit((request.query as { days?: unknown }).days, 30, 365);
      const rows = await database.withTenant(auth.tenantId, (tx) => roiSummary(tx, days));

      const perWorkflow = rows.map((row) => ({
        workflowId: row.workflow_id,
        workflowName: row.workflow_name,
        runs: Number(row.runs),
        successes: Number(row.successes),
        failures: Number(row.failures),
        minutesSaved: Number(row.minutes_saved),
        euroSaved: Number(row.euro_saved),
        averageDurationMs: row.avg_duration_ms === null ? null : Number(row.avg_duration_ms),
      }));

      return {
        periodDays: days,
        totals: {
          runs: perWorkflow.reduce((sum, row) => sum + row.runs, 0),
          successes: perWorkflow.reduce((sum, row) => sum + row.successes, 0),
          failures: perWorkflow.reduce((sum, row) => sum + row.failures, 0),
          minutesSaved: Number(perWorkflow.reduce((sum, row) => sum + row.minutesSaved, 0).toFixed(2)),
          euroSaved: Number(perWorkflow.reduce((sum, row) => sum + row.euroSaved, 0).toFixed(2)),
        },
        workflows: perWorkflow,
      };
    },
  });
}
