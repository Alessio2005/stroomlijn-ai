import type { Tx } from '../db/pool.js';

/**
 * Persistentie voor de integratielaag: syncs, cursors, wachtrij, webhooks en
 * de verificatie van uitgevoerde schrijfacties.
 *
 * De rode draad is dezelfde als bij `finance.ts` — geen transactie openen, geen
 * SQL naar buiten laten lekken — met één extra regel die hier zwaarder weegt:
 *
 * **Een cursor beweegt nooit in een andere transactie dan de records waar hij
 * over gaat.** Alle functies krijgen daarom een `Tx` mee, en de sync-engine
 * roept `advanceCursor` aan in dezelfde transactie als `upsertPayment`. Zie
 * ADR-P4-005; het alternatief slaat stille gaten in financiële data.
 */

/* -------------------------------------------------------------------------- */
/*  Sync-runs                                                                  */
/* -------------------------------------------------------------------------- */

export type SyncState = 'not_started' | 'running' | 'paused' | 'succeeded' | 'failed' | 'partial';
export type SyncTrigger = 'manual' | 'schedule' | 'webhook' | 'backfill';

export interface SyncRunRow {
  id: string;
  system: string;
  resource: string;
  state: SyncState;
  trigger: SyncTrigger;
  cursor_before: string | null;
  cursor_after: string | null;
  pages_fetched: number;
  records_seen: number;
  records_ingested: number;
  records_duplicate: number;
  records_rejected: number;
  error_kind: string | null;
  error_detail: string | null;
  trace_id: string | null;
  started_at: Date;
  finished_at: Date | null;
  heartbeat_at: Date;
}

export interface SyncCounters {
  readonly pagesFetched: number;
  readonly recordsSeen: number;
  readonly recordsIngested: number;
  readonly recordsDuplicate: number;
  readonly recordsRejected: number;
}

export const EMPTY_COUNTERS: SyncCounters = Object.freeze({
  pagesFetched: 0,
  recordsSeen: 0,
  recordsIngested: 0,
  recordsDuplicate: 0,
  recordsRejected: 0,
});

export async function startSyncRun(
  tx: Tx,
  tenantId: string,
  input: {
    system: string;
    resource: string;
    trigger: SyncTrigger;
    cursorBefore: string | null;
    connectionId: string | null;
    traceId: string;
  },
): Promise<string> {
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO sync_runs (tenant_id, connection_id, system, resource, state, trigger, cursor_before, trace_id)
     VALUES ($1, $2, $3, $4, 'running', $5, $6, $7)
     RETURNING id`,
    [tenantId, input.connectionId, input.system, input.resource, input.trigger, input.cursorBefore, input.traceId],
  );
  if (row === undefined) throw new Error('INSERT sync_runs gaf geen rij terug');
  return row.id;
}

/**
 * Hartslag van een lopende sync.
 *
 * Zonder dit blijft een sync waarvan het proces omviel voor eeuwig `running`
 * staan, en dan pakt niemand hem ooit op — niet de scheduler (want er loopt er
 * al een) en niet een mens (want hij ziet er bezig uit). `sync_runs_stale_idx`
 * bestaat om precies die te vinden.
 */
export async function heartbeatSyncRun(tx: Tx, tenantId: string, runId: string, counters: SyncCounters): Promise<void> {
  await tx.execute(
    `UPDATE sync_runs
        SET heartbeat_at = now(), pages_fetched = $3, records_seen = $4,
            records_ingested = $5, records_duplicate = $6, records_rejected = $7
      WHERE tenant_id = $1 AND id = $2 AND state = 'running'`,
    [
      tenantId,
      runId,
      counters.pagesFetched,
      counters.recordsSeen,
      counters.recordsIngested,
      counters.recordsDuplicate,
      counters.recordsRejected,
    ],
  );
}

export async function finishSyncRun(
  tx: Tx,
  tenantId: string,
  runId: string,
  input: {
    state: 'succeeded' | 'failed' | 'partial';
    cursorAfter: string | null;
    counters: SyncCounters;
    errorKind?: string | null;
    errorDetail?: string | null;
  },
): Promise<void> {
  await tx.execute(
    `UPDATE sync_runs
        SET state = $3, cursor_after = $4, finished_at = now(), heartbeat_at = now(),
            pages_fetched = $5, records_seen = $6, records_ingested = $7,
            records_duplicate = $8, records_rejected = $9,
            error_kind = $10, error_detail = $11
      WHERE tenant_id = $1 AND id = $2`,
    [
      tenantId,
      runId,
      input.state,
      input.cursorAfter,
      input.counters.pagesFetched,
      input.counters.recordsSeen,
      input.counters.recordsIngested,
      input.counters.recordsDuplicate,
      input.counters.recordsRejected,
      input.errorKind ?? null,
      // De foutmelding kan een URL met querystring bevatten. Afkappen op een
      // ruime lengte houdt hem bruikbaar zonder dat een lange respons de rij
      // opblaast.
      input.errorDetail?.slice(0, 4000) ?? null,
    ],
  );
}

/** Syncs die zeggen te lopen maar hun hartslag hebben laten vallen. */
export async function findStaleSyncRuns(
  tx: Tx,
  tenantId: string,
  olderThanMs: number,
): Promise<readonly { id: string; system: string; resource: string }[]> {
  return tx.query<{ id: string; system: string; resource: string }>(
    `SELECT id, system, resource FROM sync_runs
      WHERE tenant_id = $1 AND state = 'running'
        AND heartbeat_at < now() - make_interval(secs => $2)
      ORDER BY heartbeat_at ASC`,
    [tenantId, Math.max(1, Math.round(olderThanMs / 1000))],
  );
}

export async function listSyncRuns(
  tx: Tx,
  tenantId: string,
  options: { system?: string; limit?: number } = {},
): Promise<readonly SyncRunRow[]> {
  return tx.query<SyncRunRow>(
    `SELECT id, system, resource, state, trigger, cursor_before, cursor_after,
            pages_fetched, records_seen, records_ingested, records_duplicate,
            records_rejected, error_kind, error_detail, trace_id,
            started_at, finished_at, heartbeat_at
       FROM sync_runs
      WHERE tenant_id = $1 AND ($2::text IS NULL OR system = $2)
      ORDER BY started_at DESC, id DESC
      LIMIT $3`,
    [tenantId, options.system ?? null, Math.min(200, Math.max(1, options.limit ?? 25))],
  );
}

/* -------------------------------------------------------------------------- */
/*  Cursors                                                                    */
/* -------------------------------------------------------------------------- */

export interface CursorRow {
  cursor: string | null;
  complete_through: Date | null;
  last_success_at: Date | null;
  consecutive_failures: number;
}

export async function readCursor(
  tx: Tx,
  tenantId: string,
  system: string,
  resource: string,
): Promise<CursorRow | undefined> {
  return tx.queryOne<CursorRow>(
    `SELECT cursor, complete_through, last_success_at, consecutive_failures
       FROM sync_cursors WHERE tenant_id = $1 AND system = $2 AND resource = $3`,
    [tenantId, system, resource],
  );
}

/**
 * Zet de cursor vooruit.
 *
 * **Roep dit aan in dezelfde transactie als de records die de cursor afdekt, en
 * als laatste.** Dan is er geen toestand waarin de cursor voortgang claimt die
 * de data niet ondersteunt. Een crash verliest hooguit een pagina, en die wordt
 * gewoon opnieuw opgehaald — dat is veilig, want ingestie is idempotent op
 * (tenant, provider, extern id).
 */
export async function advanceCursor(
  tx: Tx,
  tenantId: string,
  system: string,
  resource: string,
  input: { cursor: string | null; completeThrough: Date | null; runId: string | null },
): Promise<void> {
  await tx.execute(
    `INSERT INTO sync_cursors (tenant_id, system, resource, cursor, complete_through, last_run_id,
                               last_success_at, consecutive_failures, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now(), 0, now())
     ON CONFLICT (tenant_id, system, resource) DO UPDATE
       SET cursor               = EXCLUDED.cursor,
           complete_through     = coalesce(EXCLUDED.complete_through, sync_cursors.complete_through),
           last_run_id          = EXCLUDED.last_run_id,
           last_success_at      = now(),
           consecutive_failures = 0,
           updated_at           = now()`,
    [tenantId, system, resource, input.cursor, input.completeThrough, input.runId],
  );
}

/**
 * Telt een mislukking op.
 *
 * De cursor blijft staan waar hij stond. Dat is het punt: een mislukte sync mag
 * nooit voortgang claimen. Het teruggegeven aantal opeenvolgende mislukkingen
 * bepaalt of de koppeling op `error` gaat — eindeloos hameren met een
 * ingetrokken token levert alleen een geblokkeerd account op.
 */
export async function recordSyncFailure(
  tx: Tx,
  tenantId: string,
  system: string,
  resource: string,
  runId: string | null,
): Promise<number> {
  const row = await tx.queryOne<{ consecutive_failures: number }>(
    `INSERT INTO sync_cursors (tenant_id, system, resource, last_run_id, consecutive_failures, updated_at)
     VALUES ($1, $2, $3, $4, 1, now())
     ON CONFLICT (tenant_id, system, resource) DO UPDATE
       SET consecutive_failures = sync_cursors.consecutive_failures + 1,
           last_run_id          = EXCLUDED.last_run_id,
           updated_at           = now()
     RETURNING consecutive_failures`,
    [tenantId, system, resource, runId],
  );
  return row?.consecutive_failures ?? 1;
}

/* -------------------------------------------------------------------------- */
/*  Wachtrij                                                                   */
/* -------------------------------------------------------------------------- */

export type JobState = 'queued' | 'running' | 'succeeded' | 'retrying' | 'failed' | 'dead_letter';

export interface JobRow {
  id: string;
  tenant_id: string;
  kind: string;
  payload: Record<string, unknown>;
  state: JobState;
  attempt: number;
  max_attempts: number;
  run_after: Date;
  last_error: string | null;
  trace_id: string | null;
  created_at: Date;
}

export interface EnqueueInput {
  readonly kind: string;
  readonly payload: Record<string, unknown>;
  readonly dedupeKey?: string | null;
  readonly runAfter?: Date;
  readonly priority?: number;
  readonly maxAttempts?: number;
  readonly traceId?: string | null;
}

export interface EnqueueResult {
  readonly id: string;
  /** `false` = er stond al een identieke job open; er is niets bijgekomen. */
  readonly created: boolean;
}

/**
 * Zet werk klaar.
 *
 * De ontdubbeling zit in een unieke index en niet in een `SELECT` vooraf, want
 * die verliest van gelijktijdigheid: twee webhooks die tegelijk binnenkomen zien
 * allebei "nog niets in de wachtrij" en plannen allebei in. `ON CONFLICT DO
 * NOTHING` plus een tweede lezing is de enige variant die dat wél dichthoudt.
 */
export async function enqueueJob(tx: Tx, tenantId: string, input: EnqueueInput): Promise<EnqueueResult> {
  const inserted = await tx.queryOne<{ id: string }>(
    `INSERT INTO job_queue (tenant_id, kind, payload, dedupe_key, run_after, priority, max_attempts, trace_id)
     VALUES ($1, $2, $3, $4, coalesce($5, now()), $6, $7, $8)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      tenantId,
      input.kind,
      JSON.stringify(input.payload),
      input.dedupeKey ?? null,
      input.runAfter ?? null,
      input.priority ?? 100,
      input.maxAttempts ?? 5,
      input.traceId ?? null,
    ],
  );
  if (inserted !== undefined) return { id: inserted.id, created: true };

  const existing = await tx.queryOne<{ id: string }>(
    `SELECT id FROM job_queue
      WHERE tenant_id = $1 AND dedupe_key = $2 AND state IN ('queued', 'running', 'retrying')
      ORDER BY created_at DESC LIMIT 1`,
    [tenantId, input.dedupeKey ?? null],
  );
  if (existing === undefined) {
    throw new Error(
      `Job ${input.kind} kon niet ingepland worden en er staat ook geen bestaande job open. ` +
        `Dit hoort niet te kunnen; onderzoek de unieke index job_queue_dedupe_idx.`,
    );
  }
  return { id: existing.id, created: false };
}

/**
 * Claimt één job.
 *
 * `FOR UPDATE SKIP LOCKED` is het hele mechanisme: meerdere workers kunnen
 * tegelijk claimen zonder op elkaar te wachten en zonder dezelfde job te pakken.
 *
 * De `locked_until`-lease vangt het geval waarin een worker sterft terwijl hij
 * een job vasthoudt. Verloopt de lease, dan mag een ander hem oppakken — en
 * daarom moet elke job idempotent zijn, want de vorige worker kan al halverwege
 * geweest zijn.
 *
 * **Let op:** dit draait bewust *niet* onder `withTenant`. Een worker weet vooraf
 * niet welke tenant er werk heeft. De query loopt daarom als systeem, en de
 * teruggegeven `tenant_id` is precies de context waarmee de uitvoering daarna
 * wél binnen `withTenant` gebeurt.
 */
export async function claimJob(
  tx: Tx,
  workerId: string,
  options: { kinds?: readonly string[]; leaseMs?: number } = {},
): Promise<JobRow | undefined> {
  const leaseSeconds = Math.max(5, Math.round((options.leaseMs ?? 300_000) / 1000));
  return tx.queryOne<JobRow>(
    `UPDATE job_queue
        SET state        = 'running',
            attempt      = attempt + 1,
            locked_by    = $1,
            locked_until = now() + make_interval(secs => $2),
            started_at   = coalesce(started_at, now())
      WHERE id = (
        SELECT id FROM job_queue
         WHERE state IN ('queued', 'retrying')
           AND run_after <= now()
           AND ($3::text[] IS NULL OR kind = ANY($3))
         ORDER BY priority ASC, run_after ASC, created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
      )
      RETURNING id, tenant_id, kind, payload, state, attempt, max_attempts,
                run_after, last_error, trace_id, created_at`,
    [workerId, leaseSeconds, options.kinds === undefined ? null : [...options.kinds]],
  );
}

/**
 * Geeft de leases van één worker terug bij een nette afsluiting.
 *
 * Het verschil met `reclaimExpiredJobs` is het wachten. Die ruimt op ná het
 * verlopen van de lease, en die staat standaard op vijf minuten -- terecht,
 * want een worker die even niets zegt is niet meteen dood. Maar bij een
 * geplande herstart weten we wél dat hij weggaat, en dan is vijf minuten
 * stilstand per instantie precies de reden dat een rollende deploy voelt als
 * een storing.
 *
 * Wordt aangeroepen nadat de lus is gestopt en de lopende job is afgerond, dus
 * normaal gesproken staat er niets meer open. Hij bestaat voor het geval dat
 * wél zo is: een handler die halverwege afbrak, een verbinding die wegviel
 * tussen het afronden en het wegschrijven.
 */
export async function releaseWorkerLeases(tx: Tx, workerId: string): Promise<number> {
  return tx.execute(
    `UPDATE job_queue
        SET state = CASE WHEN attempt >= max_attempts THEN 'dead_letter' ELSE 'retrying' END,
            locked_by = NULL,
            locked_until = NULL,
            last_error = coalesce(last_error, 'De worker is netjes afgesloten voordat deze job af was.'),
            run_after = now()
      WHERE state = 'running' AND locked_by = $1`,
    [workerId],
  );
}

/** Jobs waarvan de lease verliep terwijl ze 'running' stonden: dode workers. */
export async function reclaimExpiredJobs(tx: Tx): Promise<number> {
  return tx.execute(
    `UPDATE job_queue
        SET state = CASE WHEN attempt >= max_attempts THEN 'dead_letter' ELSE 'retrying' END,
            locked_by = NULL,
            locked_until = NULL,
            last_error = coalesce(last_error, 'De worker liet zijn lease verlopen; waarschijnlijk is het proces omgevallen.'),
            run_after = now()
      WHERE state = 'running' AND locked_until < now()`,
  );
}

export async function completeJob(tx: Tx, jobId: string): Promise<void> {
  await tx.execute(
    `UPDATE job_queue
        SET state = 'succeeded', locked_by = NULL, locked_until = NULL, finished_at = now()
      WHERE id = $1`,
    [jobId],
  );
}

/**
 * Markeert een job als mislukt.
 *
 * `dead_letter` en niet `failed` zodra het aantal pogingen op is: een job die
 * definitief niet lukt moet blijven staan om onderzocht te worden, niet
 * verdwijnen. Het onderscheid met `failed` is dat `failed` voor niet-herhaalbare
 * fouten is — de job is beoordeeld en gaat niet meer opnieuw.
 */
export async function failJob(
  tx: Tx,
  jobId: string,
  input: { error: string; retryable: boolean; runAfter: Date },
): Promise<JobState> {
  const row = await tx.queryOne<{ state: JobState }>(
    `UPDATE job_queue
        SET state = CASE
                      WHEN NOT $2 THEN 'failed'
                      WHEN attempt >= max_attempts THEN 'dead_letter'
                      ELSE 'retrying'
                    END,
            locked_by = NULL,
            locked_until = NULL,
            last_error = $3,
            run_after = $4,
            finished_at = CASE WHEN NOT $2 OR attempt >= max_attempts THEN now() ELSE NULL END
      WHERE id = $1
      RETURNING state`,
    [jobId, input.retryable, input.error.slice(0, 4000), input.runAfter],
  );
  return row?.state ?? 'failed';
}

export async function listJobs(
  tx: Tx,
  tenantId: string,
  options: { state?: JobState; limit?: number } = {},
): Promise<readonly JobRow[]> {
  return tx.query<JobRow>(
    `SELECT id, tenant_id, kind, payload, state, attempt, max_attempts,
            run_after, last_error, trace_id, created_at
       FROM job_queue
      WHERE tenant_id = $1 AND ($2::text IS NULL OR state = $2)
      ORDER BY created_at DESC, id DESC
      LIMIT $3`,
    [tenantId, options.state ?? null, Math.min(200, Math.max(1, options.limit ?? 50))],
  );
}

/* -------------------------------------------------------------------------- */
/*  Connector-gebeurtenissen (webhooks)                                        */
/* -------------------------------------------------------------------------- */

export interface ConnectorEventInput {
  readonly system: string;
  readonly externalEventId: string;
  readonly eventType: string;
  readonly resourceKind: string;
  readonly resourceId: string;
  readonly signatureStatus: 'valid' | 'invalid' | 'absent' | 'not_required';
  readonly bodySha256: string;
  readonly payload: unknown;
}

export interface ConnectorEventResult {
  readonly id: string;
  /** `false` = deze gebeurtenis kenden we al. Niet opnieuw verwerken. */
  readonly created: boolean;
}

/**
 * Legt een inkomende gebeurtenis vast en ontdubbelt hem.
 *
 * Leveranciers sturen dezelfde webhook meerdere keren — dat is hun manier om
 * levering te garanderen, niet een storing. De unieke constraint op
 * (tenant, systeem, gebeurtenis-id, body-hash) maakt daar één rij van.
 *
 * De body-hash zit in de sleutel omdat een leverancier dezelfde resource kan
 * melden met een *gewijzigde* inhoud. Dezelfde melding twee keer is een
 * duplicaat; een andere melding over dezelfde resource is nieuw nieuws.
 */
export async function recordConnectorEvent(
  tx: Tx,
  tenantId: string,
  input: ConnectorEventInput,
): Promise<ConnectorEventResult> {
  const inserted = await tx.queryOne<{ id: string }>(
    `INSERT INTO connector_events
       (tenant_id, system, external_event_id, event_type, resource_kind, resource_id,
        signature_status, body_sha256, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id, system, external_event_id, body_sha256) DO NOTHING
     RETURNING id`,
    [
      tenantId,
      input.system,
      input.externalEventId,
      input.eventType,
      input.resourceKind,
      input.resourceId,
      input.signatureStatus,
      input.bodySha256,
      JSON.stringify(input.payload ?? {}),
    ],
  );
  if (inserted !== undefined) return { id: inserted.id, created: true };

  const existing = await tx.queryOne<{ id: string }>(
    `SELECT id FROM connector_events
      WHERE tenant_id = $1 AND system = $2 AND external_event_id = $3 AND body_sha256 = $4`,
    [tenantId, input.system, input.externalEventId, input.bodySha256],
  );
  if (existing === undefined) throw new Error('connector_events: geen rij na conflict — onderzoek de unieke constraint');
  return { id: existing.id, created: false };
}

export async function markConnectorEvent(
  tx: Tx,
  tenantId: string,
  eventId: string,
  state: 'queued' | 'processed' | 'ignored' | 'failed',
  detail: string | null,
  jobId: string | null = null,
): Promise<void> {
  await tx.execute(
    `UPDATE connector_events
        SET state = $3, detail = $4, job_id = coalesce($5, job_id),
            processed_at = CASE WHEN $3 IN ('processed', 'ignored', 'failed') THEN now() ELSE processed_at END
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, eventId, state, detail?.slice(0, 2000) ?? null, jobId],
  );
}

/* -------------------------------------------------------------------------- */
/*  Uitvoeringen en verificatie                                                */
/* -------------------------------------------------------------------------- */

export interface ExecutionRow {
  id: string;
  idempotency_key: string;
  action_kind: string;
  target_system: string;
  target_resource: string;
  amount: string;
  currency: string;
  summary: string;
  status: string;
  policy_rule_id: string;
  policy_reason: string;
  detail: string;
  external_id: string | null;
  approval_id: string | null;
  exception_id: string | null;
  attempt: number;
  trace_id: string | null;
  expected_outstanding: string | null;
  reserved_at: Date;
  completed_at: Date | null;
}

export async function findExecutionByKey(
  tx: Tx,
  tenantId: string,
  key: string,
): Promise<ExecutionRow | undefined> {
  return tx.queryOne<ExecutionRow>(
    `SELECT id, idempotency_key, action_kind, target_system, target_resource, amount, currency,
            summary, status, policy_rule_id, policy_reason, detail, external_id, approval_id,
            exception_id, attempt, trace_id, expected_outstanding, reserved_at, completed_at
       FROM financial_executions WHERE tenant_id = $1 AND idempotency_key = $2`,
    [tenantId, key],
  );
}

export interface ReserveExecutionInput {
  readonly idempotencyKey: string;
  readonly actionKind: string;
  readonly targetSystem: string;
  readonly targetResource: string;
  readonly amount: number;
  readonly currency: string;
  readonly summary: string;
  readonly status: string;
  readonly policyRuleId: string;
  readonly policyReason: string;
  readonly approvalId: string | null;
  readonly exceptionId: string | null;
  readonly jobId: string | null;
  readonly traceId: string | null;
  readonly expectedOutstanding: number | null;
}

/**
 * Legt vast dát we gaan proberen, vóór de externe aanroep.
 *
 * De unieke index op (tenant, idempotency_key) is wat een dubbele boeking
 * daadwerkelijk tegenhoudt. Een controle in de applicatie zou hier verliezen van
 * twee workers die tegelijk dezelfde goedgekeurde actie oppakken.
 */
export async function reserveExecution(
  tx: Tx,
  tenantId: string,
  input: ReserveExecutionInput,
): Promise<{ id: string; created: boolean }> {
  const inserted = await tx.queryOne<{ id: string }>(
    `INSERT INTO financial_executions
       (tenant_id, idempotency_key, action_kind, target_system, target_resource, amount, currency,
        summary, status, policy_rule_id, policy_reason, approval_id, exception_id, job_id,
        trace_id, expected_outstanding)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [
      tenantId,
      input.idempotencyKey,
      input.actionKind,
      input.targetSystem,
      input.targetResource,
      input.amount,
      input.currency,
      input.summary,
      input.status,
      input.policyRuleId,
      input.policyReason,
      input.approvalId,
      input.exceptionId,
      input.jobId,
      input.traceId,
      input.expectedOutstanding,
    ],
  );
  if (inserted !== undefined) return { id: inserted.id, created: true };

  const existing = await findExecutionByKey(tx, tenantId, input.idempotencyKey);
  if (existing === undefined) throw new Error('financial_executions: geen rij na conflict');
  return { id: existing.id, created: false };
}

export async function completeExecution(
  tx: Tx,
  tenantId: string,
  key: string,
  input: { status: string; detail: string; externalId: string | null; nextAttemptAt?: Date | null },
): Promise<void> {
  await tx.execute(
    `UPDATE financial_executions
        SET status = $3, detail = $4, external_id = coalesce($5, external_id),
            next_attempt_at = $6,
            completed_at = CASE WHEN $3 IN ('retrying', 'pending', 'awaiting_approval') THEN NULL ELSE now() END
      WHERE tenant_id = $1 AND idempotency_key = $2`,
    [tenantId, key, input.status, input.detail.slice(0, 4000), input.externalId, input.nextAttemptAt ?? null],
  );
}

export async function listExecutions(
  tx: Tx,
  tenantId: string,
  options: { status?: string; limit?: number } = {},
): Promise<readonly ExecutionRow[]> {
  return tx.query<ExecutionRow>(
    `SELECT id, idempotency_key, action_kind, target_system, target_resource, amount, currency,
            summary, status, policy_rule_id, policy_reason, detail, external_id, approval_id,
            exception_id, attempt, trace_id, expected_outstanding, reserved_at, completed_at
       FROM financial_executions
      WHERE tenant_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY reserved_at DESC, id DESC
      LIMIT $3`,
    [tenantId, options.status ?? null, Math.min(200, Math.max(1, options.limit ?? 50))],
  );
}

/** Uitvoeringen waarvan we niet weten of de andere kant ze uitvoerde. */
export async function listIndeterminateExecutions(
  tx: Tx,
  tenantId: string,
  limit = 50,
): Promise<readonly ExecutionRow[]> {
  return listExecutions(tx, tenantId, { status: 'indeterminate', limit });
}

export type VerificationOutcome = 'confirmed' | 'absent' | 'divergent' | 'inconclusive';

export async function recordVerification(
  tx: Tx,
  tenantId: string,
  input: {
    executionId: string;
    attempt: number;
    outcome: VerificationOutcome;
    externalId: string | null;
    observedAmount: number | null;
    observedCurrency: string | null;
    detail: string;
  },
): Promise<string> {
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO execution_verifications
       (tenant_id, execution_id, attempt, outcome, external_id, observed_amount, observed_currency, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      tenantId,
      input.executionId,
      input.attempt,
      input.outcome,
      input.externalId,
      input.observedAmount,
      input.observedCurrency,
      input.detail.slice(0, 4000),
    ],
  );
  if (row === undefined) throw new Error('INSERT execution_verifications gaf geen rij terug');
  return row.id;
}

export async function listVerifications(
  tx: Tx,
  tenantId: string,
  executionId: string,
): Promise<readonly { outcome: VerificationOutcome; detail: string; verified_at: Date; attempt: number }[]> {
  return tx.query<{ outcome: VerificationOutcome; detail: string; verified_at: Date; attempt: number }>(
    `SELECT outcome, detail, verified_at, attempt
       FROM execution_verifications
      WHERE tenant_id = $1 AND execution_id = $2
      ORDER BY attempt DESC, verified_at DESC`,
    [tenantId, executionId],
  );
}

/* -------------------------------------------------------------------------- */
/*  Goedkeuringen                                                              */
/* -------------------------------------------------------------------------- */

export interface FinancialApprovalRow {
  id: string;
  title: string;
  description: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  exception_id: string | null;
  requested_at: Date;
  decided_at: Date | null;
  decided_by: string | null;
  decision_note: string | null;
  deferred_until: Date | null;
}

export async function createFinancialApproval(
  tx: Tx,
  tenantId: string,
  input: { title: string; description: string; payload: unknown; exceptionId: string | null; expiresAt: Date | null },
): Promise<string> {
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO approvals (tenant_id, title, description, payload, kind, exception_id, expires_at)
     VALUES ($1, $2, $3, $4, 'financial', $5, $6)
     RETURNING id`,
    [tenantId, input.title, input.description, JSON.stringify(input.payload ?? {}), input.exceptionId, input.expiresAt],
  );
  if (row === undefined) throw new Error('INSERT approvals gaf geen rij terug');
  return row.id;
}

export async function listFinancialApprovals(
  tx: Tx,
  tenantId: string,
  options: { status?: string; limit?: number } = {},
): Promise<readonly FinancialApprovalRow[]> {
  return tx.query<FinancialApprovalRow>(
    `SELECT id, title, description, payload, status, exception_id, requested_at,
            decided_at, decided_by, decision_note, deferred_until
       FROM approvals
      WHERE tenant_id = $1 AND kind = 'financial'
        AND ($2::text IS NULL OR status = $2)
        -- Uitgestelde goedkeuringen horen niet in de wachtrij tot hun moment
        -- daar is. Anders is 'uitstellen' hetzelfde als niets doen.
        AND (deferred_until IS NULL OR deferred_until <= now() OR status <> 'pending')
      ORDER BY requested_at ASC, id ASC
      LIMIT $3`,
    [tenantId, options.status ?? null, Math.min(200, Math.max(1, options.limit ?? 50))],
  );
}

/**
 * De goedkeuringen die bij een reeks uitzonderingen horen.
 *
 * Bestaat zodat de uitzonderingenlijst in één extra query kan tonen wélke
 * uitzonderingen een voorstel hebben. Het alternatief — per rij een losse query —
 * is bij een pagina van 200 uitzonderingen 200 queries, en dat is precies het
 * soort N+1 dat pas in productie opvalt.
 *
 * Lege lijst erin geeft lege lijst eruit, zonder de database aan te raken.
 */
export async function listApprovalsForExceptions(
  tx: Tx,
  tenantId: string,
  exceptionIds: readonly string[],
): Promise<readonly FinancialApprovalRow[]> {
  if (exceptionIds.length === 0) return [];
  return tx.query<FinancialApprovalRow>(
    `SELECT id, title, description, payload, status, exception_id, requested_at,
            decided_at, decided_by, decision_note, deferred_until
       FROM approvals
      WHERE tenant_id = $1 AND kind = 'financial' AND exception_id = ANY($2::uuid[])
      ORDER BY requested_at DESC, id DESC`,
    [tenantId, exceptionIds],
  );
}

export async function findFinancialApproval(
  tx: Tx,
  tenantId: string,
  id: string,
): Promise<FinancialApprovalRow | undefined> {
  return tx.queryOne<FinancialApprovalRow>(
    `SELECT id, title, description, payload, status, exception_id, requested_at,
            decided_at, decided_by, decision_note, deferred_until
       FROM approvals WHERE tenant_id = $1 AND id = $2 AND kind = 'financial'`,
    [tenantId, id],
  );
}

/**
 * Beslist over een goedkeuring.
 *
 * De voorwaarde `status = 'pending'` staat in de UPDATE zelf. Twee goedkeurders
 * die tegelijk klikken leveren daarmee één beslissing op in plaats van twee die
 * elkaar overschrijven — en bij geld is "wie was het laatst" geen acceptabel
 * antwoord op "wie heeft dit goedgekeurd".
 */
export async function decideApproval(
  tx: Tx,
  tenantId: string,
  id: string,
  input: { status: 'approved' | 'rejected'; userId: string; note: string | null },
): Promise<boolean> {
  const changed = await tx.execute(
    `UPDATE approvals
        SET status = $3, decided_at = now(), decided_by = $4, decision_note = $5
      WHERE tenant_id = $1 AND id = $2 AND kind = 'financial' AND status = 'pending'`,
    [tenantId, id, input.status, input.userId, input.note],
  );
  return changed === 1;
}

export async function deferApproval(
  tx: Tx,
  tenantId: string,
  id: string,
  until: Date,
  userId: string,
): Promise<boolean> {
  const changed = await tx.execute(
    `UPDATE approvals
        SET deferred_until = $3, decision_note = coalesce(decision_note, '') || $4
      WHERE tenant_id = $1 AND id = $2 AND kind = 'financial' AND status = 'pending'`,
    [tenantId, id, until, `\nUitgesteld door ${userId} tot ${until.toISOString()}.`],
  );
  return changed === 1;
}

/* -------------------------------------------------------------------------- */
/*  Audit                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Schrijft een regel in het bestaande `audit_log`.
 *
 * Bewust geen aparte financiële audittabel: één spoor per tenant is één plek om
 * te kijken. `metadata` draagt de correlatie-ids (trace, execution, job) zodat
 * "waarom is dit misgegaan" uit één zoekopdracht te beantwoorden is.
 */
export async function recordAudit(
  tx: Tx,
  tenantId: string,
  input: {
    actorType: 'user' | 'api_key' | 'system' | 'webhook';
    actorId: string | null;
    action: string;
    subject: string | null;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await tx.execute(
    `INSERT INTO audit_log (tenant_id, actor_type, actor_id, action, subject, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [tenantId, input.actorType, input.actorId, input.action, input.subject, JSON.stringify(input.metadata)],
  );
}

export async function listAuditForSubject(
  tx: Tx,
  tenantId: string,
  subject: string,
  limit = 50,
): Promise<readonly { action: string; actor_type: string; actor_id: string | null; metadata: unknown; created_at: Date }[]> {
  return tx.query<{ action: string; actor_type: string; actor_id: string | null; metadata: unknown; created_at: Date }>(
    `SELECT action, actor_type, actor_id, metadata, created_at
       FROM audit_log
      WHERE tenant_id = $1 AND subject = $2
      ORDER BY created_at DESC, id DESC
      LIMIT $3`,
    [tenantId, subject, Math.min(200, Math.max(1, limit))],
  );
}
