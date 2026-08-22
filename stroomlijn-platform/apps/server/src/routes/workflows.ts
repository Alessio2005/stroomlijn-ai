import { GraphError } from '@stroomlijn/engine';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import {
  asObject,
  optionalBoolean,
  optionalNumber,
  optionalString,
  parseLimit,
  requireUuid,
} from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import { writeAudit } from '../repositories/identity.js';
import {
  createWorkflowWithGraph,
  getExecution,
  getWorkflow,
  listExecutionSteps,
  listExecutions,
  listWorkflows,
  roiSummary,
  updateWorkflow,
  updateWorkflowGraph,
  type WorkflowRow,
} from '../repositories/operations.js';
import type { Services } from '../services.js';

/**
 * Workflows, executies en ROI.
 *
 * De klant ziet hier een projectie van wat de motor doet, nooit de motor zelf.
 *
 * Tot Fase 6 stonden hier twee motoren naast elkaar en kon een workflow ook
 * *gekoppeld* worden aan een definitie die elders al bestond. Die tweede motor
 * is verwijderd (DEC-008); een workflow ontstáát nu altijd hier, uit een graaf
 * die de klant zelf samenstelt.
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
   * Maakt een workflow aan.
   *
   * Alleen uit een `graph`: de klant is eigenaar van de inhoud. De oude
   * `engineWorkflowId`-variant koppelde een definitie uit een externe motor en
   * krijgt hieronder een 410 in plaats van stilte, zodat een bestaande
   * integratie leest waaróm het niet meer werkt.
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

      if (body['engineWorkflowId'] !== undefined) {
        throw ApiError.gone(
          'Een workflow koppelen aan een externe motor kan niet meer. Stuur een `graph` mee; ' +
            'de workflow wordt dan hier aangemaakt en draait op de motor van het platform.',
        );
      }
      throw ApiError.badRequest('Geef een `graph` mee — dat is de inhoud van de workflow.');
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
        /**
         * Wat er veranderde, en wat het wás — [LOW-04](../../../../docs/00_meta/audit.md).
         *
         * Hier stond alleen `{ active }`. Elke andere wijziging verdween
         * spoorloos, en twee daarvan zijn geen cosmetiek:
         * `minutes_saved_per_run` en `hourly_rate_eur` voeden de ROI-berekening
         * die de klant op zijn facturatiescherm ziet. Iemand die die getallen
         * verhoogt, verandert wat het product over zichzelf beweert — en tot nu
         * toe was daar geen enkel spoor van.
         *
         * Oude én nieuwe waarde, want "gewijzigd naar 45" zonder te weten wat
         * het was, beantwoordt de vraag niet die iemand achteraf stelt. Alleen
         * de velden die werkelijk meekwamen: een audit vol `undefined` leest
         * niemand meer.
         */
        const gewijzigd: Record<string, { van: unknown; naar: unknown }> = {};
        const noteer = (veld: string, nieuw: unknown, oud: unknown): void => {
          if (nieuw === undefined || nieuw === oud) return;
          gewijzigd[veld] = { van: oud, naar: nieuw };
        };
        /**
         * Getallen komen als string uit `pg` (numeric), en als number uit de
         * body. Zonder deze omzetting is `45 !== '45'` en meldt de audit een
         * wijziging bij elk verzoek dat het veld gewoon meestuurt. Een spoor vol
         * niet-wijzigingen is een spoor dat niemand meer leest, en dan is LOW-04
         * alleen van vorm veranderd.
         */
        const alsGetal = (waarde: unknown): number | undefined => {
          const n = Number(waarde);
          return Number.isFinite(n) ? n : undefined;
        };

        noteer('name', name, existing.name);
        noteer('description', description, existing.description);
        noteer('active', active, existing.active);
        noteer('archived', archived, existing.archived);
        noteer('minutesSavedPerRun', minutesSavedPerRun, alsGetal(existing.minutes_saved_per_run));
        noteer('hourlyRateEur', hourlyRateEur, alsGetal(existing.hourly_rate_eur));

        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'workflow.update',
          subject: id,
          metadata: { gewijzigd, velden: Object.keys(gewijzigd) },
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
   * De externe motor die hier tot Fase 6 naast stond hield zijn uitvoerdetails
   * voor zich. Dit is het meest zichtbare voordeel van de overstap voor de
   * klant: bij een mislukte run staat er nu bij wélke stap het misging.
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
   * Deze route bestond voor een motor die buiten dit proces draaide en zijn
   * executies niet terugmeldde: het Control Plane moest hem periodiek
   * bevragen. Die motor is er niet meer. De eigen motor draait hier en schrijft
   * zijn stand meteen weg, dus er valt niets op te halen.
   *
   * De route blijft bestaan, en blijft `200` geven met dezelfde velden. Wie hem
   * in een cron heeft staan, hoeft niets te veranderen en krijgt geen fout op
   * een zondagochtend; `skipped` telt gewoon de workflows die geen synchronisatie
   * nodig hebben. Weghalen kan later, als besluit op zichzelf.
   */
  app.post('/api/executions/sync', {
    preHandler: requireAuth(authenticator, 'executions:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const workflows = await database.withTenant(auth.tenantId, (tx) => listWorkflows(tx, false));

      // Zou er ooit weer een motor bijkomen die níet zelf terugmeldt, dan valt
      // hij hier op in plaats van stil te blijven.
      const teBevragen = workflows.filter((workflow) => !engines.for(workflow).reportsExecutionsItself);
      if (teBevragen.length > 0) {
        request.log.warn(
          { workflows: teBevragen.length },
          'workflows op een motor die zijn executies niet zelf terugmeldt — synchronisatie is niet ingericht',
        );
      }

      return { inspected: 0, updated: 0, claimed: 0, skipped: workflows.length - teBevragen.length };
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
