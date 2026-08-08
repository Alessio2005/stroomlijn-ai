import { GraphError } from '@stroomlijn/engine';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import {
  asObject,
  optionalBoolean,
  optionalNumber,
  optionalString,
  parseLimit,
  requireString,
  requireUuid,
} from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { TERMINAL_STATUSES, mapEngineStatus } from '../engine/index.js';
import { writeAudit } from '../repositories/identity.js';
import {
  claimExecution,
  createWorkflowWithGraph,
  getExecution,
  getWorkflow,
  listExecutionSteps,
  listExecutions,
  listWorkflows,
  roiSummary,
  syncExecutionFromEngine,
  updateWorkflow,
  updateWorkflowGraph,
  upsertWorkflow,
  type WorkflowRow,
} from '../repositories/operations.js';
import type { Services } from '../services.js';

/**
 * Workflows, executies en ROI.
 *
 * De klant ziet hier een projectie van wat er in de motor gebeurt, nooit de
 * motor zelf. Sinds taak 2 zijn er twee motoren, en die keuze staat per
 * workflow in de database:
 *
 *  - een workflow die Stroomlijn in n8n heeft ingericht, wordt hier *gekoppeld*
 *    (`engineWorkflowId`);
 *  - een workflow die de klant zelf samenstelt, wordt hier *aangemaakt*
 *    (`graph`) en draait op de eigen motor.
 *
 * De routes eronder zijn voor beide gelijk. Wie het uitvoert, bepaalt
 * `services.engines.for(workflow)`.
 */

export { mapEngineStatus } from '../engine/index.js';

/** Vorm van een workflow zoals het dashboard hem verwacht. */
function present(row: WorkflowRow): Record<string, unknown> {
  return {
    id: row.id,
    engine: row.engine,
    name: row.name,
    description: row.description,
    active: row.active,
    archived: row.archived,
    editable: row.engine === 'stroomlijn',
    minutesSavedPerRun: Number(row.minutes_saved_per_run),
    hourlyRateEur: Number(row.hourly_rate_eur),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function registerWorkflowRoutes(app: FastifyInstance, services: Services): void {
  const { database, engines, authenticator } = services;

  app.get('/api/workflows', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const includeArchived = (request.query as { includeArchived?: unknown }).includeArchived === 'true';
      const rows = await database.withTenant(auth.tenantId, (tx) => listWorkflows(tx, includeArchived));
      return rows.map(present);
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
        engine = await engines.for(row).describe(row);
      } catch (error) {
        request.log.warn({ err: error, workflowId: row.id }, 'kon live status niet ophalen');
      }

      return { ...present(row), engineState: engine, engine: row.engine };
    },
  });

  /**
   * Maakt een workflow aan of koppelt er een.
   *
   * `graph` → eigen motor, de klant is eigenaar van de inhoud.
   * `engineWorkflowId` → n8n, Stroomlijn heeft hem ingericht.
   */
  app.post('/api/workflows', {
    preHandler: requireAuth(authenticator, 'workflows:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const description = optionalString(body, 'description', { maxLength: 2000 }) ?? '';
      const name = optionalString(body, 'name', { maxLength: 200 });

      if (body['graph'] !== undefined) {
        const inspection = inspectOrFail(services, body['graph']);
        const blocking = inspection.issues.filter((issue) => issue.severity === 'error');
        if (blocking.length > 0) {
          throw ApiError.badRequest(`De workflow is nog niet compleet: ${blocking[0]?.message ?? ''}`);
        }
        if (name === undefined) throw ApiError.badRequest('Geef de workflow een naam');

        const row = await database.withTenant(auth.tenantId, async (tx) => {
          const created = await createWorkflowWithGraph(tx, {
            tenantId: auth.tenantId,
            name,
            description,
            graph: inspection.graph,
          });
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: auth.actorType,
            actorId: auth.actorId,
            action: 'workflow.create',
            subject: created.id,
            metadata: { engine: 'stroomlijn', nodes: inspection.graph.nodes.length },
          });
          return created;
        });
        return reply.code(201).send({ ...present(row), issues: inspection.issues });
      }

      const engineWorkflowId = requireString(body, 'engineWorkflowId', { maxLength: 64 });
      const summary = await services.n8n.getWorkflow(engineWorkflowId);
      const row = await database.withTenant(auth.tenantId, async (tx) => {
        const created = await upsertWorkflow(tx, {
          tenantId: auth.tenantId,
          engineWorkflowId,
          name: name ?? summary.name,
          description,
          active: summary.active,
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'workflow.link',
          subject: created.id,
          metadata: { engine: 'n8n', engineWorkflowId },
        });
        return created;
      });

      return reply.code(201).send({ id: row.id, name: row.name, active: row.active, engine: row.engine });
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
        // Bij de eigen motor betekent "aanzetten" ook: de graaf moet kloppen.
        try {
          await engines.for(existing).setActive(existing, active);
        } catch (error) {
          if (error instanceof GraphError) {
            throw ApiError.badRequest(`Deze workflow kan niet aan: ${error.message}`);
          }
          throw error;
        }
      }

      const name = optionalString(body, 'name', { maxLength: 200 });
      const description = optionalString(body, 'description', { maxLength: 2000 });
      const archived = optionalBoolean(body, 'archived');
      const minutesSavedPerRun = optionalNumber(body, 'minutesSavedPerRun', { min: 0, max: 100_000 });
      const hourlyRateEur = optionalNumber(body, 'hourlyRateEur', { min: 0, max: 100_000 });

      const updated = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await updateWorkflow(tx, id, {
          ...(name === undefined ? {} : { name }),
          ...(description === undefined ? {} : { description }),
          ...(active === undefined ? {} : { active }),
          ...(archived === undefined ? {} : { archived }),
          ...(minutesSavedPerRun === undefined ? {} : { minutesSavedPerRun }),
          ...(hourlyRateEur === undefined ? {} : { hourlyRateEur }),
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

      return present(updated);
    },
  });

  /* --------------------------------- Grafen --------------------------------- */

  app.get('/api/workflows/:id/graph', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'workflow-id');
      const row = await database.withTenant(auth.tenantId, (tx) => getWorkflow(tx, id));
      if (row === undefined) throw ApiError.notFound('Workflow bestaat niet');
      if (row.engine !== 'stroomlijn') {
        throw ApiError.conflict('Deze workflow draait op de afgeschermde motor en heeft hier geen graaf');
      }
      const inspection = inspectOrFail(services, row.graph);
      return { graph: inspection.graph, issues: inspection.issues, updatedAt: row.graph_updated_at };
    },
  });

  /**
   * Slaat een gewijzigde graaf op.
   *
   * Waarschuwingen blokkeren niet — een half afgemaakte workflow moet je kunnen
   * bewaren. Fouten wél: een graaf die niet uit te voeren is, hoort niet in de
   * database te komen, want dan faalt hij pas bij de eerste echte webhook.
   */
  app.put('/api/workflows/:id/graph', {
    preHandler: requireAuth(authenticator, 'workflows:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'workflow-id');
      const body = asObject(request.body);
      const inspection = inspectOrFail(services, body['graph'] ?? body);
      const blocking = inspection.issues.filter((issue) => issue.severity === 'error');
      if (blocking.length > 0) {
        throw ApiError.badRequest(`De workflow is nog niet compleet: ${blocking[0]?.message ?? ''}`);
      }

      const updated = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await updateWorkflowGraph(tx, id, inspection.graph);
        if (row === undefined) return undefined;
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'workflow.graph.update',
          subject: id,
          metadata: { nodes: inspection.graph.nodes.length, edges: inspection.graph.edges.length },
        });
        return row;
      });
      if (updated === undefined) {
        throw ApiError.notFound('Er is geen workflow van de eigen motor met dit id');
      }

      return { ...present(updated), issues: inspection.issues };
    },
  });

  /** De catalogus voor de editor: wat mag een klant op het canvas zetten. */
  app.get('/api/engine/nodes', {
    preHandler: requireAuth(authenticator, 'workflows:read'),
    handler: async () => ({ nodes: engines.stroomlijn.nodeCatalogue() }),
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
        engineExecutionId: row.engine_execution_id,
      };
    },
  });

  /**
   * De stappen van één executie.
   *
   * Alleen de eigen motor vult dit; n8n houdt zijn uitvoerdetails voor zich.
   * Dat is meteen het meest zichtbare voordeel van de overstap voor de klant:
   * bij een mislukte run staat er nu bij wélke stap het misging.
   */
  app.get('/api/executions/:id/steps', {
    preHandler: requireAuth(authenticator, 'executions:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'executie-id');
      const rows = await database.withTenant(auth.tenantId, async (tx) => {
        const execution = await getExecution(tx, id);
        if (execution === undefined) throw ApiError.notFound('Executie bestaat niet');
        return listExecutionSteps(tx, id);
      });
      return rows.map((row) => ({
        sequence: row.sequence,
        nodeId: row.node_id,
        nodeName: row.node_name,
        nodeType: row.node_type,
        status: row.status,
        attempts: row.attempts,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        durationMs: row.duration_ms,
        output: row.output,
        error: row.error,
      }));
    },
  });

  /**
   * Haalt de eindstatus van lopende executies op bij de motor.
   *
   * Alleen voor motoren die niets terugmelden — dat is n8n. Workflows op de
   * eigen motor worden overgeslagen: die stand staat er al, en ze meenemen zou
   * bij de verbruiksfacturatie tot dubbeltellingen leiden.
   */
  app.post('/api/executions/sync', {
    preHandler: requireAuth(authenticator, 'executions:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const workflows = await database.withTenant(auth.tenantId, (tx) => listWorkflows(tx, false));
      let updated = 0;
      let claimed = 0;
      let inspected = 0;
      let skipped = 0;

      for (const workflow of workflows) {
        const engine = engines.for(workflow);
        if (engine.reportsExecutionsItself) {
          skipped += 1;
          continue;
        }

        const items = await engine.listExecutions(workflow, 100);
        inspected += items.length;

        // Oudste eerst, zodat het koppelen aan onze eigen records in dezelfde
        // volgorde loopt als waarin ze zijn aangemaakt.
        const ordered = [...items].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));

        for (const execution of ordered) {
          const status = mapEngineStatus(execution.status);
          const finished = TERMINAL_STATUSES.has(status);
          const errorMessage = status === 'error' ? 'De motor meldde een mislukte executie' : null;

          const engineStartedAt = execution.startedAt ?? null;
          const engineStoppedAt = execution.stoppedAt ?? null;

          const changed = await database.withTenant(auth.tenantId, (tx) =>
            syncExecutionFromEngine(tx, {
              engineExecutionId: execution.id,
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
              engineExecutionId: execution.id,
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

      return { inspected, updated, claimed, skipped };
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

/** Zet een `GraphError` om in een nette 400 in plaats van een 500. */
function inspectOrFail(services: Services, value: unknown): ReturnType<Services['engines']['stroomlijn']['inspectGraph']> {
  try {
    return services.engines.stroomlijn.inspectGraph(value);
  } catch (error) {
    if (error instanceof GraphError) throw ApiError.badRequest(error.message);
    throw error;
  }
}
