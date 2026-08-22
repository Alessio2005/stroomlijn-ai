import type { Tx } from '../db/pool.js';

/**
 * Workflows, executies, webhook-endpoints, webhook-gebeurtenissen, goedkeuringen
 * en ROI. Alles hier draait binnen een tenant-context; RLS zorgt dat een query
 * zonder die context nul rijen oplevert in plaats van andermans werk.
 */

/* -------------------------------------------------------------------------- */
/*  Workflows                                                                  */
/* -------------------------------------------------------------------------- */

export type EngineId = 'stroomlijn';

export interface WorkflowRow {
  id: string;
  tenant_id: string;
  /** Wie deze workflow uitvoert. Sinds migratie 011 altijd de eigen motor. */
  engine: EngineId;
  /**
   * Historisch id uit de externe motor die tot Fase 6 naast het platform
   * draaide. Altijd NULL voor alles wat sindsdien is aangemaakt; blijft staan
   * als audit-spoor tot een latere migratie hem opruimt.
   */
  engine_workflow_id: string | null;
  /** Nodegraaf voor de motor: { version, nodes, edges }. Sinds 011 verplicht. */
  graph: unknown;
  graph_updated_at: Date | null;
  name: string;
  description: string;
  active: boolean;
  archived: boolean;
  minutes_saved_per_run: string;
  hourly_rate_eur: string;
  created_at: Date;
  updated_at: Date;
}

export async function listWorkflows(tx: Tx, includeArchived: boolean): Promise<readonly WorkflowRow[]> {
  return tx.query<WorkflowRow>(
    `SELECT * FROM workflows
      WHERE ($1::boolean OR NOT archived)
      ORDER BY name`,
    [includeArchived],
  );
}

export async function getWorkflow(tx: Tx, id: string): Promise<WorkflowRow | undefined> {
  return tx.queryOne<WorkflowRow>('SELECT * FROM workflows WHERE id = $1', [id]);
}

export async function getWorkflowByEngineId(tx: Tx, engineWorkflowId: string): Promise<WorkflowRow | undefined> {
  return tx.queryOne<WorkflowRow>('SELECT * FROM workflows WHERE engine_workflow_id = $1', [engineWorkflowId]);
}

/**
 * Maakt een workflow op de eigen motor aan.
 *
 * Sinds Fase 6 de enige manier waarop een workflow ontstaat. De variant
 * ernaast koppelde een definitie die al in een externe motor bestond; die
 * motor is weg, en daarmee die route ook.
 */
export async function createWorkflowWithGraph(
  tx: Tx,
  input: {
    tenantId: string;
    name: string;
    description?: string;
    graph: unknown;
  },
): Promise<WorkflowRow> {
  const row = await tx.queryOne<WorkflowRow>(
    `INSERT INTO workflows (tenant_id, engine, name, description, active, graph, graph_updated_at)
     VALUES ($1, 'stroomlijn', $2, COALESCE($3, ''), false, $4::jsonb, now())
     RETURNING *`,
    [input.tenantId, input.name, input.description ?? null, JSON.stringify(input.graph)],
  );
  if (row === undefined) throw new Error('Workflow aanmaken leverde geen rij op');
  return row;
}

export async function updateWorkflowGraph(tx: Tx, id: string, graph: unknown): Promise<WorkflowRow | undefined> {
  return tx.queryOne<WorkflowRow>(
    `UPDATE workflows
        SET graph = $2::jsonb, graph_updated_at = now(), updated_at = now()
      WHERE id = $1 AND engine = 'stroomlijn'
      RETURNING *`,
    [id, JSON.stringify(graph)],
  );
}

export async function updateWorkflow(
  tx: Tx,
  id: string,
  patch: {
    name?: string;
    description?: string;
    active?: boolean;
    archived?: boolean;
    minutesSavedPerRun?: number;
    hourlyRateEur?: number;
  },
): Promise<WorkflowRow | undefined> {
  return tx.queryOne<WorkflowRow>(
    `UPDATE workflows
        SET name = COALESCE($2, name),
            description = COALESCE($3, description),
            active = COALESCE($4, active),
            archived = COALESCE($5, archived),
            minutes_saved_per_run = COALESCE($6, minutes_saved_per_run),
            hourly_rate_eur = COALESCE($7, hourly_rate_eur),
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [
      id,
      patch.name ?? null,
      patch.description ?? null,
      patch.active ?? null,
      patch.archived ?? null,
      patch.minutesSavedPerRun ?? null,
      patch.hourlyRateEur ?? null,
    ],
  );
}

/* -------------------------------------------------------------------------- */
/*  Executies                                                                  */
/* -------------------------------------------------------------------------- */

export interface ExecutionRow {
  id: string;
  tenant_id: string;
  workflow_id: string | null;
  engine_execution_id: string | null;
  status: string;
  mode: string;
  source: string;
  error_message: string | null;
  /** Tussenstand van een onderbroken run; alleen gevuld bij status 'waiting'. */
  resume_state: unknown;
  started_at: Date;
  finished_at: Date | null;
  duration_ms: number | null;
}

export type ExecutionStatus =
  | 'accepted'
  | 'queued'
  | 'running'
  | 'success'
  | 'error'
  | 'canceled'
  | 'waiting'
  | 'rejected';

export async function createExecution(
  tx: Tx,
  input: {
    tenantId: string;
    workflowId: string | null;
    status: ExecutionStatus;
    mode: string;
    source: string;
    engineExecutionId?: string | null;
    errorMessage?: string | null;
  },
): Promise<ExecutionRow> {
  const row = await tx.queryOne<ExecutionRow>(
    `INSERT INTO executions (tenant_id, workflow_id, status, mode, source, engine_execution_id, error_message)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      input.tenantId,
      input.workflowId,
      input.status,
      input.mode,
      input.source,
      input.engineExecutionId ?? null,
      input.errorMessage ?? null,
    ],
  );
  if (row === undefined) throw new Error('Executie vastleggen leverde geen rij op');
  return row;
}

export async function updateExecutionStatus(
  tx: Tx,
  id: string,
  patch: {
    status?: ExecutionStatus;
    engineExecutionId?: string | null;
    errorMessage?: string | null;
    finished?: boolean;
  },
): Promise<void> {
  await tx.execute(
    `UPDATE executions
        SET status = COALESCE($2, status),
            engine_execution_id = COALESCE($3, engine_execution_id),
            error_message = COALESCE($4, error_message),
            finished_at = CASE WHEN $5::boolean THEN now() ELSE finished_at END,
            duration_ms = CASE WHEN $5::boolean
                               THEN (EXTRACT(EPOCH FROM (now() - started_at)) * 1000)::integer
                               ELSE duration_ms END,
            updated_at = now()
      WHERE id = $1`,
    [id, patch.status ?? null, patch.engineExecutionId ?? null, patch.errorMessage ?? null, patch.finished ?? false],
  );
}

export interface ExecutionListRow extends ExecutionRow {
  workflow_name: string | null;
}

export async function listExecutions(
  tx: Tx,
  filter: { workflowId?: string; status?: string; limit: number },
): Promise<readonly ExecutionListRow[]> {
  return tx.query<ExecutionListRow>(
    `SELECT e.*, w.name AS workflow_name
       FROM executions e
       LEFT JOIN workflows w ON w.id = e.workflow_id
      WHERE ($1::uuid IS NULL OR e.workflow_id = $1::uuid)
        AND ($2::text IS NULL OR e.status = $2::text)
      ORDER BY e.started_at DESC
      LIMIT $3`,
    [filter.workflowId ?? null, filter.status ?? null, filter.limit],
  );
}

export async function getExecution(tx: Tx, id: string): Promise<ExecutionListRow | undefined> {
  return tx.queryOne<ExecutionListRow>(
    `SELECT e.*, w.name AS workflow_name
       FROM executions e LEFT JOIN workflows w ON w.id = e.workflow_id
      WHERE e.id = $1`,
    [id],
  );
}

/* -------------------------------------------------------------------------- */
/*  Stappen en tussenstand — alleen de eigen motor vult deze                    */
/* -------------------------------------------------------------------------- */

export interface ExecutionStepRow {
  id: string;
  execution_id: string;
  sequence: number;
  node_id: string;
  node_name: string;
  node_type: string;
  status: string;
  attempts: number;
  started_at: Date;
  finished_at: Date;
  duration_ms: number;
  output: unknown;
  error: string | null;
}

export interface ExecutionStepInput {
  readonly nodeId: string;
  readonly nodeName: string;
  readonly nodeType: string;
  readonly status: string;
  readonly attempts: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly output: unknown;
  readonly error: string | null;
}

/**
 * Schrijft de stappen van een run weg.
 *
 * `startSequence` maakt hervatten mogelijk zonder de volgnummers te laten
 * botsen: na een goedkeuring telt de tweede helft van de run door waar de
 * eerste ophield. De unieke index op (execution_id, sequence) bewaakt dat.
 *
 * Eén INSERT met `unnest` in plaats van een lus: bij een graaf van dertig nodes
 * scheelt dat dertig round-trips, en de stappen komen zo in één transactie
 * binnen — half opgeslagen stappen bestaan dus niet.
 */
export async function appendExecutionSteps(
  tx: Tx,
  input: {
    tenantId: string;
    executionId: string;
    startSequence: number;
    steps: readonly ExecutionStepInput[];
  },
): Promise<number> {
  if (input.steps.length === 0) return 0;
  return tx.execute(
    `INSERT INTO execution_steps
       (tenant_id, execution_id, sequence, node_id, node_name, node_type, status,
        attempts, started_at, finished_at, duration_ms, output, error)
     SELECT $1, $2, step.sequence,
            step.node_id, step.node_name, step.node_type, step.status, step.attempts,
            step.started_at::timestamptz, step.finished_at::timestamptz, step.duration_ms,
            -- Een overgeslagen of onderbroken stap heeft geen uitvoer. In JSON
            -- is dat een null, en jsonb_to_recordset maakt daar SQL NULL van --
            -- terwijl de kolom de jsonb-waarde null moet bevatten.
            COALESCE(step.output, 'null'::jsonb), step.error
       FROM jsonb_to_recordset($3::jsonb)
              AS step(sequence integer, node_id text, node_name text, node_type text, status text,
                      attempts integer, started_at text, finished_at text, duration_ms integer,
                      output jsonb, error text)`,
    [
      input.tenantId,
      input.executionId,
      JSON.stringify(
        input.steps.map((step, index) => ({
          sequence: input.startSequence + index,
          node_id: step.nodeId,
          node_name: step.nodeName,
          node_type: step.nodeType,
          status: step.status,
          attempts: step.attempts,
          started_at: step.startedAt,
          finished_at: step.finishedAt,
          duration_ms: step.durationMs,
          output: step.output ?? null,
          error: step.error,
        })),
      ),
    ],
  );
}

export async function countExecutionSteps(tx: Tx, executionId: string): Promise<number> {
  const row = await tx.queryOne<{ total: string }>(
    'SELECT count(*)::text AS total FROM execution_steps WHERE execution_id = $1',
    [executionId],
  );
  return Number(row?.total ?? '0');
}

export async function listExecutionSteps(tx: Tx, executionId: string): Promise<readonly ExecutionStepRow[]> {
  return tx.query<ExecutionStepRow>(
    'SELECT * FROM execution_steps WHERE execution_id = $1 ORDER BY sequence',
    [executionId],
  );
}

export async function setExecutionResumeState(tx: Tx, executionId: string, state: unknown): Promise<void> {
  await tx.execute('UPDATE executions SET resume_state = $2::jsonb, updated_at = now() WHERE id = $1', [
    executionId,
    state === null || state === undefined ? null : JSON.stringify(state),
  ]);
}

/* -------------------------------------------------------------------------- */
/*  Webhook-endpoints en -gebeurtenissen                                       */
/* -------------------------------------------------------------------------- */

export interface WebhookEndpointRow {
  id: string;
  tenant_id: string;
  slug: string;
  source: string;
  /** Doelpad in de externe motor; NULL wanneer het endpoint een eigen workflow start. */
  engine_webhook_path: string | null;
  workflow_id: string | null;
  signing_secret_box: string | null;
  require_signature: boolean;
  active: boolean;
  created_at: Date;
}

/**
 * Opzoeken op slug gebeurt vóórdat er een tenant-context is: de slug ís de
 * tenant-aanwijzing. Deze query draait daarom over de systeempool en is de
 * enige plek waar dat voor operationele data gebeurt.
 */
export async function findWebhookEndpointBySlug(tx: Tx, slug: string): Promise<WebhookEndpointRow | undefined> {
  return tx.queryOne<WebhookEndpointRow>(
    `SELECT e.* FROM webhook_endpoints e
       JOIN tenants t ON t.id = e.tenant_id
      WHERE e.slug = $1 AND e.active AND t.status = 'active'`,
    [slug],
  );
}

export async function listWebhookEndpoints(tx: Tx): Promise<readonly WebhookEndpointRow[]> {
  return tx.query<WebhookEndpointRow>('SELECT * FROM webhook_endpoints ORDER BY created_at DESC');
}

export async function createWebhookEndpoint(
  tx: Tx,
  input: {
    tenantId: string;
    slug: string;
    source: string;
    engineWebhookPath: string | null;
    workflowId: string | null;
    signingSecretBox: string | null;
    requireSignature: boolean;
  },
): Promise<WebhookEndpointRow> {
  const row = await tx.queryOne<WebhookEndpointRow>(
    `INSERT INTO webhook_endpoints
       (tenant_id, slug, source, engine_webhook_path, workflow_id, signing_secret_box, require_signature)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      input.tenantId,
      input.slug,
      input.source,
      input.engineWebhookPath,
      input.workflowId,
      input.signingSecretBox,
      input.requireSignature,
    ],
  );
  if (row === undefined) throw new Error('Webhook-endpoint aanmaken leverde geen rij op');
  return row;
}

export async function deleteWebhookEndpoint(tx: Tx, id: string): Promise<boolean> {
  return (await tx.execute('DELETE FROM webhook_endpoints WHERE id = $1', [id])) > 0;
}

export interface WebhookEventRow {
  id: string;
  tenant_id: string;
  endpoint_id: string | null;
  execution_id: string | null;
  source: string;
  http_method: string;
  signature_status: string;
  signature_reason: string | null;
  idempotency_key: string | null;
  body_sha256: string;
  body_bytes: number;
  received_at: Date;
  forwarded_at: Date | null;
  forward_status: number | null;
  forward_error: string | null;
}

export async function recordWebhookEvent(
  tx: Tx,
  input: {
    tenantId: string;
    endpointId: string | null;
    executionId: string | null;
    source: string;
    httpMethod: string;
    signatureStatus: 'valid' | 'invalid' | 'absent' | 'not_required';
    signatureReason: string | null;
    idempotencyKey: string | null;
    bodySha256: string;
    bodyBytes: number;
    headers: Readonly<Record<string, string>>;
  },
): Promise<WebhookEventRow> {
  const row = await tx.queryOne<WebhookEventRow>(
    `INSERT INTO webhook_events
       (tenant_id, endpoint_id, execution_id, source, http_method, signature_status, signature_reason,
        idempotency_key, body_sha256, body_bytes, headers)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
     RETURNING *`,
    [
      input.tenantId,
      input.endpointId,
      input.executionId,
      input.source,
      input.httpMethod,
      input.signatureStatus,
      input.signatureReason,
      input.idempotencyKey,
      input.bodySha256,
      input.bodyBytes,
      JSON.stringify(input.headers),
    ],
  );
  if (row === undefined) throw new Error('Webhook-gebeurtenis vastleggen leverde geen rij op');
  return row;
}

export async function markWebhookForwarded(
  tx: Tx,
  id: string,
  result: { status: number | null; error: string | null },
): Promise<void> {
  await tx.execute(
    'UPDATE webhook_events SET forwarded_at = now(), forward_status = $2, forward_error = $3 WHERE id = $1',
    [id, result.status, result.error],
  );
}

/** Bestaat er al een verwerkte gebeurtenis met deze idempotency-key? */
export async function findWebhookEventByIdempotencyKey(
  tx: Tx,
  source: string,
  key: string,
): Promise<WebhookEventRow | undefined> {
  return tx.queryOne<WebhookEventRow>(
    'SELECT * FROM webhook_events WHERE source = $1 AND idempotency_key = $2',
    [source, key],
  );
}

export async function listWebhookEvents(tx: Tx, limit: number): Promise<readonly WebhookEventRow[]> {
  return tx.query<WebhookEventRow>(
    'SELECT * FROM webhook_events ORDER BY received_at DESC LIMIT $1',
    [limit],
  );
}

/* -------------------------------------------------------------------------- */
/*  Goedkeuringen                                                              */
/* -------------------------------------------------------------------------- */

export interface ApprovalRow {
  id: string;
  tenant_id: string;
  workflow_id: string | null;
  execution_id: string | null;
  title: string;
  description: string;
  payload: Record<string, unknown>;
  status: string;
  resume_url: string | null;
  requested_at: Date;
  expires_at: Date | null;
  decided_at: Date | null;
  decided_by: string | null;
  /**
   * De naam en het e-mailadres van wie besloot, opgezocht bij het uitlezen.
   *
   * LOW-02 in `audit.md`: de API gaf hier een kale UUID terug. Een goedkeuring
   * is de enige plek in het product waar een mens verantwoordelijkheid neemt
   * voor een financiële handeling, en "besloten door
   * `8f14e45f-ceea-467a-9f4b-0b3d2a1c9e77`" is geen verantwoording — het is een
   * sleutel die je pas kunt nazoeken als je bij de database kunt.
   *
   * `null` wanneer de gebruiker verwijderd is: `decided_by` is
   * `ON DELETE SET NULL`, en dan is er niets meer op te zoeken. Het besluit
   * blijft staan; alleen de naam is weg.
   */
  decided_by_name: string | null;
  decided_by_email: string | null;
  decision_note: string | null;
}

export async function createApproval(
  tx: Tx,
  input: {
    tenantId: string;
    workflowId: string | null;
    executionId: string | null;
    title: string;
    description: string;
    payload: Readonly<Record<string, unknown>>;
    resumeUrl: string | null;
    expiresAt: Date | null;
  },
): Promise<ApprovalRow> {
  const row = await tx.queryOne<ApprovalRow>(
    `INSERT INTO approvals (tenant_id, workflow_id, execution_id, title, description, payload, resume_url, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
     RETURNING *`,
    [
      input.tenantId,
      input.workflowId,
      input.executionId,
      input.title,
      input.description,
      JSON.stringify(input.payload),
      input.resumeUrl,
      input.expiresAt,
    ],
  );
  if (row === undefined) throw new Error('Goedkeuring aanmaken leverde geen rij op');
  return row;
}

export async function listApprovals(tx: Tx, status: string | undefined, limit: number): Promise<readonly ApprovalRow[]> {
  return tx.query<ApprovalRow>(
    // De join staat binnen de tenant-transactie, dus row level security op
    // `users` geldt gewoon: een beslisser van een andere klant is hier
    // onzichtbaar, en dat is precies goed.
    `SELECT a.*, u.display_name AS decided_by_name, u.email AS decided_by_email
       FROM approvals a
       LEFT JOIN users u ON u.id = a.decided_by
      WHERE ($1::text IS NULL OR a.status = $1::text)
      ORDER BY a.requested_at DESC LIMIT $2`,
    [status ?? null, limit],
  );
}

export async function getApproval(tx: Tx, id: string): Promise<ApprovalRow | undefined> {
  return tx.queryOne<ApprovalRow>('SELECT * FROM approvals WHERE id = $1', [id]);
}

/** Beslist alleen wanneer de goedkeuring nog open staat — voorkomt dubbel beslissen. */
export async function decideApproval(
  tx: Tx,
  input: { id: string; status: 'approved' | 'rejected'; decidedBy: string; note: string },
): Promise<ApprovalRow | undefined> {
  return tx.queryOne<ApprovalRow>(
    `UPDATE approvals
        SET status = $2, decided_at = now(), decided_by = $3, decision_note = $4
      WHERE id = $1 AND status = 'pending'
      RETURNING *`,
    [input.id, input.status, input.decidedBy, input.note],
  );
}

/* -------------------------------------------------------------------------- */
/*  ROI                                                                        */
/* -------------------------------------------------------------------------- */

export interface RoiRow {
  workflow_id: string | null;
  workflow_name: string | null;
  runs: string;
  successes: string;
  failures: string;
  minutes_saved: string;
  euro_saved: string;
  avg_duration_ms: string | null;
}

/**
 * ROI is bewust rekenkundig eenvoudig en volledig navolgbaar: aantal geslaagde
 * runs × bespaarde minuten × uurtarief. Geen schatting, geen weging — de klant
 * kan het narekenen op zijn eigen executielijst.
 */
export async function roiSummary(tx: Tx, sinceDays: number): Promise<readonly RoiRow[]> {
  return tx.query<RoiRow>(
    `SELECT w.id AS workflow_id,
            w.name AS workflow_name,
            count(e.id)::text AS runs,
            count(*) FILTER (WHERE e.status = 'success')::text AS successes,
            count(*) FILTER (WHERE e.status = 'error')::text AS failures,
            ROUND(count(*) FILTER (WHERE e.status = 'success') * w.minutes_saved_per_run, 2)::text AS minutes_saved,
            ROUND(count(*) FILTER (WHERE e.status = 'success') * w.minutes_saved_per_run / 60.0 * w.hourly_rate_eur, 2)::text AS euro_saved,
            ROUND(avg(e.duration_ms))::text AS avg_duration_ms
       FROM workflows w
       LEFT JOIN executions e
              ON e.workflow_id = w.id
             AND e.started_at >= now() - make_interval(days => $1)
      WHERE NOT w.archived
      GROUP BY w.id, w.name, w.minutes_saved_per_run, w.hourly_rate_eur
      ORDER BY 7 DESC NULLS LAST, w.name`,
    [sinceDays],
  );
}
