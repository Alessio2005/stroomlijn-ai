import type { FastifyInstance } from 'fastify';
import {
  defineException,
  explainException,
  sortByUrgency,
  type BankBooking,
  type ExceptionCode,
  type FinancialAction,
  type ProposalNarrative,
} from '@stroomlijn/finance';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, parseLimit, requireUuid } from '../http/validate.js';
import { authOf, requireAuth } from '../auth/context.js';
import {
  findException,
  getReconciliationSettings,
  listExceptions,
  weeklyBookedSummary,
  type ExceptionRow,
} from '../repositories/finance.js';
import {
  findFinancialApproval,
  deferApproval,
  listApprovalsForExceptions,
  listExecutions,
  listFinancialApprovals,
  listJobs,
  listSyncRuns,
  listAuditForSubject,
  listVerifications,
  recordAudit,
  type FinancialApprovalRow,
} from '../repositories/integration.js';
import { approveAction, rejectAction } from '../finance/services/execute.js';
import { resolveBookingSettings } from '../finance/services/propose.js';
import type { Services } from '../services.js';

/**
 * De reconciliatie-API: uitzonderingen, goedkeuringen en de operationele blik.
 *
 * Twee regels bepalen de vorm van dit bestand.
 *
 * **1. Een request-handler schrijft nooit naar een extern systeem.** Goedkeuren
 * legt het besluit vast en zet werk in de wachtrij; de worker boekt. Een
 * browser die midden in het verzoek wegklikt mag geen onbekende toestand bij
 * Exact achterlaten.
 *
 * **2. Een uitzondering vertelt zichzelf.** Wat de API teruggeeft is niet de
 * databaserij maar het volledige verhaal: wat er gebeurde, waarom, welk bewijs,
 * wat het voorstel is en wat er verandert. Een wachtrij die alleen codes toont
 * verplaatst het werk naar de klant in plaats van het weg te nemen.
 */

/**
 * De inhoud van een financiële goedkeuring, zoals `proposeAction` hem wegschreef.
 *
 * De payload is `jsonb` en dus vanuit het typesysteem gezien `unknown`. Dat is
 * geen tekortkoming maar de werkelijkheid: er kunnen rijen in staan die door een
 * oudere versie van de code zijn geschreven, van vóór het bestaan van `booking`
 * en `narrative`. Vandaar dat alles hieronder optioneel is en de presentatie
 * `null` teruggeeft in plaats van te klappen — een wachtrij die niet laadt is
 * erger dan een wachtrij waarin één kaart minder detail toont.
 */
interface ApprovalPayload {
  readonly action?: FinancialAction;
  readonly expectedOutstanding?: { amount: number; currency: string } | null;
  readonly idempotencyKey?: string;
  readonly stateSnapshot?: unknown;
}

/**
 * Het voorstel zoals de goedkeurder het moet zien.
 *
 * Dit is het antwoord op "wat gebeurt er als ik op akkoord klik", en het is
 * bewust uitgebreider dan een titel met een bedrag. Een wachtrij die alleen
 * "€ 96,71 boeken — akkoord?" toont, leert de gebruiker binnen een week om
 * zonder te lezen te klikken; dan is de goedkeuringsstap een formaliteit
 * geworden en heeft begeleide modus niets meer opgeleverd.
 *
 * De vijf velden van `narrative` staan er daarom los in: wat er gebeurde,
 * waarom, met welk bewijs, wat wij voorstellen, en wat het risico is als het
 * voorstel fout is.
 */
function presentProposedAction(approval: FinancialApprovalRow): Record<string, unknown> {
  const payload = (approval.payload ?? {}) as ApprovalPayload;
  const action = payload.action;
  const booking: BankBooking | undefined = action?.booking;
  const narrative: ProposalNarrative | undefined = action?.narrative;

  return {
    approvalId: approval.id,
    title: approval.title,
    // Dit is de motivering van de beleidsregel — waarom er een mens bij moet.
    // Zonder waarom klikt iemand na de derde keer op accorderen zonder te kijken.
    why: approval.description,
    status: approval.status,
    requestedAt: approval.requested_at,
    decidedAt: approval.decided_at,
    deferredUntil: approval.deferred_until,

    kind: action?.kind ?? null,
    amount: action?.amount ?? null,
    target: action === undefined ? null : `${action.target.system}/${action.target.resource}`,
    basis: action?.basis ?? [],
    summary: action?.summary ?? approval.title,
    irreversible: action?.irreversible ?? null,
    idempotencyKey: payload.idempotencyKey ?? null,

    // De boeking zelf: dagboek, tegenrekening, debet- en creditregels, en de
    // openstaande post waar hij op afletterd. Zonder dit staat er "geld naar
    // Exact" op het scherm en dat is geen vraag waar iemand ja op kan zeggen.
    booking:
      booking === undefined
        ? null
        : {
            bankJournalCode: booking.bankJournalCode,
            suspenseGLAccount: booking.suspenseGLAccount,
            matchedOpenItemId: booking.matchedOpenItemId,
            matchedOpenItemReference: booking.matchedOpenItemReference,
            valueDate: booking.valueDate,
            lines: booking.lines.map((line) => ({
              side: line.side,
              accountRole: line.accountRole,
              account: line.account,
              amount: line.amount,
              description: line.description,
              openItemId: line.openItemId,
              openItemReference: line.openItemReference,
            })),
          },

    explanation:
      narrative === undefined
        ? null
        : {
            whatHappened: narrative.whatHappened,
            why: narrative.why,
            evidence: narrative.evidence,
            proposedAction: narrative.proposedAction,
            risk: narrative.risk,
          },

    // Wat de worker vlak vóór het boeken opnieuw controleert, en de context
    // eromheen. Bij een mislukte hervalidatie is de vraag "wat was er anders",
    // en die is niet te beantwoorden met alleen een bedrag.
    revalidation: {
      expectedOutstanding: payload.expectedOutstanding ?? null,
      stateSnapshot: payload.stateSnapshot ?? null,
    },
  };
}

/** Vertaalt een uitzonderingsrij naar wat de gebruiker moet zien. */
function presentException(row: ExceptionRow): Record<string, unknown> {
  // De definitie komt uit het domein en niet uit de database: uitleg en
  // toegestane oplossingen horen bij de code, niet bij het voorval.
  let definition: ReturnType<typeof defineException> | null = null;
  try {
    definition = defineException(row.code as ExceptionCode);
  } catch {
    // Een code die het domein niet kent hoort niet te bestaan, maar mag de
    // wachtrij niet laten klappen — dan ziet de klant niets meer in plaats van
    // één rare regel.
    definition = null;
  }

  const impact =
    row.impact_amount === null || row.impact_currency === null
      ? null
      : { amount: Number(row.impact_amount), currency: row.impact_currency };

  /**
   * Probleem, oorzaak, actie en gevolg -- met de bedragen en datums van dít
   * voorval erin.
   *
   * `title` en `whatHappened` horen bij de code en zijn daarom algemeen. Ze
   * blijven bestaan voor wie ze al uitleest, maar wat de wachtrij bruikbaar
   * maakt zijn deze vier: ze noemen welke facturen, van welke klant, voor
   * hoeveel, en wat er gebeurt als iemand niets doet.
   *
   * Faalt dit, dan valt de UI terug op de algemene uitleg. Dat is zichtbaar
   * minder goed en dus iets om op te lossen -- niet iets om te verbergen.
   */
  let narrative: ReturnType<typeof explainException> | null = null;
  try {
    narrative = explainException({
      code: row.code as ExceptionCode,
      impact: impact === null ? null : { amount: impact.amount, currency: impact.currency },
      evidence: Array.isArray(row.evidence) ? (row.evidence as { label: string; value: string }[]) : [],
      detectedAt: row.detected_at,
    });
  } catch {
    narrative = null;
  }

  return {
    id: row.id,
    code: row.code,
    severity: row.severity,
    status: row.status,
    subject: { type: row.subject_type, id: row.subject_id },
    impact,
    title: definition?.title ?? row.code,
    whatHappened: definition?.explanation ?? null,
    probleem: narrative?.probleem ?? definition?.title ?? null,
    oorzaak: narrative?.oorzaak ?? definition?.explanation ?? null,
    actie: narrative?.actie ?? null,
    gevolg: narrative?.gevolg ?? null,
    allowedResolutions: definition?.allowedResolutions ?? [],
    autoResolvable: definition?.autoResolvable ?? false,
    evidence: row.evidence,
    approvalId: row.approval_id,
    detectedAt: row.detected_at,
    resolvedAt: row.resolved_at,
    resolution: row.resolution,
  };
}

export function registerReconciliationRoutes(app: FastifyInstance, services: Services): void {
  const { database, authenticator } = services;

  /* ------------------------------------------------------------------------ */
  /*  Uitzonderingen                                                           */
  /* ------------------------------------------------------------------------ */

  app.get('/api/reconciliation/exceptions', {
    preHandler: requireAuth(authenticator, 'approvals:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = request.query as { status?: unknown; cursor?: unknown; limit?: unknown };
      const limit = parseLimit(query.limit, 50, 200);
      const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'open';
      const cursor = typeof query.cursor === 'string' && query.cursor !== '' ? query.cursor : null;

      return database.withTenant(auth.tenantId, async (tx) => {
        const page = await listExceptions(tx, auth.tenantId, { status, cursor, limit });

        // Eén extra query voor de hele pagina, niet één per rij. Zonder dit weet
        // de lijst niet wélke uitzonderingen een knop hebben, en dan moet de
        // gebruiker ze stuk voor stuk openen om daarachter te komen.
        const approvals = await listApprovalsForExceptions(
          tx,
          auth.tenantId,
          page.items.map((row) => row.id),
        );
        const byException = new Map<string, FinancialApprovalRow>();
        for (const approval of approvals) {
          if (approval.exception_id === null) continue;
          // De query sorteert nieuwste eerst; de eerste die we zien wint, zodat
          // een heropend voorstel het oude niet laat winnen.
          if (!byException.has(approval.exception_id)) byException.set(approval.exception_id, approval);
        }

        /**
         * Waarom er misschien geen voorstellen zijn.
         *
         * Zonder bankdagboek en tegenrekening slaat `resolveBookingSettings`
         * het voorstellen over. Dat is de juiste keuze -- die twee waarden
         * volgen uit het rekeningschema van de klant en er is geen zinnige
         * standaard -- maar tot nu toe was het een *stille* keuze: de
         * uitzonderingen stonden er wel, de knoppen niet, en niets vertelde
         * waarom. Dat is de ergste vorm: het lijkt alsof het product niets doet.
         */
        const settings = await getReconciliationSettings(tx, auth.tenantId);
        const setup = resolveBookingSettings({
          bankJournalCode: settings.exact_bank_journal_code,
          suspenseGLAccount: settings.exact_suspense_gl_account,
        });

        return {
          items: page.items.map((row) => {
            const approval = byException.get(row.id);
            return {
              ...presentException(row),
              proposedAction: approval === undefined ? null : presentProposedAction(approval),
            };
          }),
          nextCursor: page.nextCursor,
          setup: {
            complete: setup.ok,
            reason: setup.ok ? null : setup.reason,
          },
          // Voor de lege staat: "geen items" zegt niets, "47 betalingen
          // verwerkt deze week" zegt of het product werkt of stilstaat.
          lastWeek: await weeklyBookedSummary(tx),
        };
      });
    },
  });

  app.get('/api/reconciliation/exceptions/:id', {
    preHandler: requireAuth(authenticator, 'approvals:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'uitzondering-id');

      return database.withTenant(auth.tenantId, async (tx) => {
        const row = await findException(tx, auth.tenantId, id);
        if (row === undefined) throw ApiError.notFound('Deze uitzondering bestaat niet');

        const approval = row.approval_id === null ? undefined : await findFinancialApproval(tx, auth.tenantId, row.approval_id);
        // Het auditspoor is wat "wat is hier eerder gebeurd" beantwoordt zonder
        // dat iemand in productie-SQL hoeft te duiken.
        const history = await listAuditForSubject(tx, auth.tenantId, `exception:${id}`, 50);

        return {
          ...presentException(row),
          proposedAction: approval === undefined ? null : presentProposedAction(approval),
          auditHistory: history.map((entry) => ({
            action: entry.action,
            actorType: entry.actor_type,
            at: entry.created_at,
            metadata: entry.metadata,
          })),
        };
      });
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Goedkeuringen                                                            */
  /* ------------------------------------------------------------------------ */

  app.get('/api/reconciliation/approvals', {
    preHandler: requireAuth(authenticator, 'approvals:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const query = request.query as { status?: unknown; limit?: unknown };
      const limit = parseLimit(query.limit, 50, 200);
      const status = typeof query.status === 'string' && query.status !== '' ? query.status : 'pending';

      const rows = await database.withTenant(auth.tenantId, (tx) =>
        listFinancialApprovals(tx, auth.tenantId, { status, limit }),
      );

      // `id` blijft naast `approvalId` staan: bestaande clients lezen `id`, en
      // een veld weghalen om een naam netter te maken is geen verbetering die
      // een gebroken scherm waard is.
      return rows.map((row) => ({ id: row.id, exceptionId: row.exception_id, ...presentProposedAction(row) }));
    },
  });

  /**
   * Goedkeuren.
   *
   * De handler doet precies zes dingen en boekt er geen: huidige stand laden,
   * rechten controleren, geldigheid controleren, besluit vastleggen, uitvoering
   * inplannen, status teruggeven. De hervalidatie tegen het externe systeem
   * gebeurt bewust *niet* hier maar in de worker, vlak vóór het boeken — het gat
   * tussen goedkeuren en boeken is nu juist waar de wereld verschuift.
   */
  app.post('/api/reconciliation/approvals/:id/approve', {
    preHandler: requireAuth(authenticator, 'approvals:write'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'goedkeuring-id');
      const body = asObject(request.body ?? {});
      const note = optionalString(body, 'note', { maxLength: 2000 }) ?? null;
      const traceId = String(request.id);

      const result = await approveAction(database, auth.tenantId, id, auth.actorId, note, traceId);

      if (!result.ok) {
        if (result.code === 'NOT_FOUND') throw ApiError.notFound(result.detail);
        if (result.code === 'ALREADY_DECIDED') throw ApiError.conflict(result.detail);
        throw ApiError.badRequest(result.detail);
      }

      // 202: aangenomen, nog niet uitgevoerd. Dat is de eerlijke status —
      // 200 zou suggereren dat er geboekt is, en dat is niet zo.
      reply.code(202);
      return { status: 'queued', jobId: result.jobId, detail: result.detail };
    },
  });

  app.post('/api/reconciliation/approvals/:id/reject', {
    preHandler: requireAuth(authenticator, 'approvals:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'goedkeuring-id');
      const body = asObject(request.body ?? {});
      const note = optionalString(body, 'note', { maxLength: 2000 }) ?? null;

      const result = await rejectAction(database, auth.tenantId, id, auth.actorId, note, String(request.id));
      if (!result.ok) {
        if (result.code === 'NOT_FOUND') throw ApiError.notFound(result.detail);
        throw ApiError.conflict(result.detail);
      }
      return { status: 'rejected', detail: result.detail };
    },
  });

  /**
   * Uitstellen.
   *
   * Een echte uitkomst, geen afwijzing. Zonder deze knop kiest een goedkeurder
   * tussen fout goedkeuren en fout afwijzen wanneer hij het simpelweg nog niet
   * weet — en dan wint "goedkeuren", want dat voelt productief.
   */
  app.post('/api/reconciliation/approvals/:id/defer', {
    preHandler: requireAuth(authenticator, 'approvals:write'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'goedkeuring-id');
      const body = asObject(request.body ?? {});
      const rawUntil = optionalString(body, 'until', { maxLength: 40 });

      const until = rawUntil === undefined ? new Date(Date.now() + 24 * 3_600_000) : new Date(rawUntil);
      if (Number.isNaN(until.getTime())) throw ApiError.badRequest('Ongeldige datum voor "until"');
      if (until.getTime() <= Date.now()) throw ApiError.badRequest('Uitstellen naar het verleden heeft geen effect');

      const ok = await database.withTenant(auth.tenantId, async (tx) => {
        const deferred = await deferApproval(tx, auth.tenantId, id, until, auth.actorId);
        if (deferred) {
          await recordAudit(tx, auth.tenantId, {
            actorType: 'user',
            actorId: auth.actorId,
            action: 'finance.approval.deferred',
            subject: `approval:${id}`,
            metadata: { until: until.toISOString() },
          });
        }
        return deferred;
      });

      if (!ok) throw ApiError.conflict('Deze goedkeuring staat niet meer open');
      return { status: 'deferred', until };
    },
  });

  /* ------------------------------------------------------------------------ */
  /*  Operationele blik                                                        */
  /* ------------------------------------------------------------------------ */

  /**
   * Eén scherm dat "wat is er gebeurd" beantwoordt zonder productie-SQL.
   *
   * Bewust achter `audit:read` en niet achter een gewone leesscope: hier staan
   * foutmeldingen van connectoren in, en die zijn diagnostisch nuttig maar niet
   * bedoeld voor elke gebruiker.
   */
  app.get('/api/reconciliation/operations', {
    preHandler: requireAuth(authenticator, 'audit:read'),
    handler: async (request) => {
      const auth = authOf(request);

      return database.withTenant(auth.tenantId, async (tx) => {
        const [syncs, jobs, executions, pendingApprovals, openExceptions] = await Promise.all([
          listSyncRuns(tx, auth.tenantId, { limit: 10 }),
          listJobs(tx, auth.tenantId, { limit: 20 }),
          listExecutions(tx, auth.tenantId, { limit: 20 }),
          listFinancialApprovals(tx, auth.tenantId, { status: 'pending', limit: 100 }),
          listExceptions(tx, auth.tenantId, { status: 'open', limit: 100 }),
        ]);

        return {
          syncs: syncs.map((run) => ({
            id: run.id,
            system: run.system,
            resource: run.resource,
            state: run.state,
            trigger: run.trigger,
            recordsSeen: run.records_seen,
            recordsIngested: run.records_ingested,
            recordsDuplicate: run.records_duplicate,
            recordsRejected: run.records_rejected,
            error: run.error_detail,
            traceId: run.trace_id,
            startedAt: run.started_at,
            finishedAt: run.finished_at,
          })),
          jobs: jobs.map((job) => ({
            id: job.id,
            kind: job.kind,
            state: job.state,
            attempt: job.attempt,
            maxAttempts: job.max_attempts,
            runAfter: job.run_after,
            lastError: job.last_error,
            traceId: job.trace_id,
          })),
          executions: executions.map((row) => ({
            id: row.id,
            kind: row.action_kind,
            summary: row.summary,
            status: row.status,
            amount: { amount: Number(row.amount), currency: row.currency },
            target: `${row.target_system}/${row.target_resource}`,
            policyRule: row.policy_rule_id,
            detail: row.detail,
            externalId: row.external_id,
            traceId: row.trace_id,
            reservedAt: row.reserved_at,
          })),
          counts: {
            approvalsPending: pendingApprovals.length,
            exceptionsOpen: openExceptions.items.length,
            // `indeterminate` apart geteld: dit is het getal waar een operator
            // 's ochtends als eerste naar hoort te kijken. Elk exemplaar is een
            // boeking waarvan we niet weten of hij bestaat.
            executionsIndeterminate: executions.filter((row) => row.status === 'indeterminate').length,
            jobsDeadLettered: jobs.filter((job) => job.state === 'dead_letter').length,
          },
        };
      });
    },
  });

  /** Het volledige spoor van één uitvoering, inclusief terugleespogingen. */
  app.get('/api/reconciliation/executions/:id/trace', {
    preHandler: requireAuth(authenticator, 'audit:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'uitvoering-id');

      return database.withTenant(auth.tenantId, async (tx) => {
        const rows = await listExecutions(tx, auth.tenantId, { limit: 200 });
        const execution = rows.find((row) => row.id === id);
        if (execution === undefined) throw ApiError.notFound('Deze uitvoering bestaat niet');

        const [verifications, audit] = await Promise.all([
          listVerifications(tx, auth.tenantId, id),
          listAuditForSubject(tx, auth.tenantId, `execution:${id}`, 100),
        ]);

        return {
          execution: {
            id: execution.id,
            kind: execution.action_kind,
            summary: execution.summary,
            status: execution.status,
            amount: { amount: Number(execution.amount), currency: execution.currency },
            policyRule: execution.policy_rule_id,
            policyReason: execution.policy_reason,
            detail: execution.detail,
            externalId: execution.external_id,
            idempotencyKey: execution.idempotency_key,
            traceId: execution.trace_id,
          },
          verifications: verifications.map((entry) => ({
            attempt: entry.attempt,
            outcome: entry.outcome,
            detail: entry.detail,
            at: entry.verified_at,
          })),
          audit: audit.map((entry) => ({
            action: entry.action,
            actorType: entry.actor_type,
            at: entry.created_at,
            metadata: entry.metadata,
          })),
        };
      });
    },
  });
}

/** Herexporteert voor tests: de sortering die de wachtrij gebruikt. */
export { sortByUrgency };
