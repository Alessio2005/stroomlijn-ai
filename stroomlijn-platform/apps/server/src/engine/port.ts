import type { ExecutionStatus, WebhookEndpointRow, WorkflowRow } from '../repositories/operations.js';

/**
 * De poort naar een executiemotor.
 *
 * Dit koppelvlak is er gekomen toen het Control Plane nog rechtstreeks met een
 * externe motor praatte: die zat toen in de routes, in de repositories én in
 * het databaseschema, en "van motor wisselen" was daardoor een herschrijving.
 *
 * Sinds migratie 011 is er nog één implementatie — `StroomlijnEngine`, de eigen
 * motor uit `@stroomlijn/engine`, die in dit proces draait. De poort blijft
 * bestaan omdat hij zijn werk nog steeds doet: de routes praten in termen van
 * óns model (executie-id, status) en niet in termen van een motor. Wat er
 * hieronder gebeurt, merkt de aanroeper niet.
 */

export type EngineId = 'stroomlijn';

export interface EngineWorkflowState {
  readonly active: boolean;
  readonly updatedAt: string | undefined;
}

export interface EngineExecutionSummary {
  readonly id: string;
  readonly status: string;
  readonly startedAt: string | undefined;
  readonly stoppedAt: string | undefined;
}

/** Een binnengekomen webhook, precies zoals hij binnenkwam. */
export interface WebhookDelivery {
  readonly method: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  /**
   * De ruwe bytes. Niet opnieuw serialiseren: elke HMAC is over precies deze
   * bytes berekend, en de ingress heeft die handtekening al gecontroleerd.
   */
  readonly rawBody: Buffer;
  readonly query: string;
}

/** Wat er na het aanbieden in `executions` moet komen te staan. */
export interface TriggerOutcome {
  readonly status: ExecutionStatus;
  readonly engineExecutionId: string | null;
  readonly finished: boolean;
  readonly errorMessage: string | null;
  /** HTTP-status van de motor; `null` wanneer er geen HTTP-hop was. */
  readonly forwardStatus: number | null;
}

export interface DeliverWebhookInput {
  readonly tenantId: string;
  readonly endpoint: WebhookEndpointRow;
  /** De gekoppelde workflow. Sinds migratie 011 verplicht; zie `Engines.for`. */
  readonly workflow: WorkflowRow | null;
  /** Het executierecord dat de ingress al heeft weggeschreven. */
  readonly executionId: string;
  readonly delivery: WebhookDelivery;
}

export interface WorkflowEngine {
  readonly id: EngineId;
  readonly label: string;
  /**
   * Meldt deze motor zijn executies zelf terug?
   *
   * De eigen motor draait in dit proces en schrijft zijn eigen stand weg, dus
   * pollen is er zinloos — en zou bij de verbruiksfacturatie bovendien
   * dubbeltellingen opleveren. Het veld blijft bestaan omdat een motor die
   * buiten dit proces draait die eigenschap niet heeft, en `POST
   * /api/executions/sync` daar dan wél iets te doen zou hebben.
   */
  readonly reportsExecutionsItself: boolean;

  health(): Promise<{ readonly ok: boolean; readonly detail: string }>;

  /** Live stand bij de motor; `null` wanneer de motor het niet weet. */
  describe(workflow: WorkflowRow): Promise<EngineWorkflowState | null>;

  setActive(workflow: WorkflowRow, active: boolean): Promise<void>;

  deliverWebhook(input: DeliverWebhookInput): Promise<TriggerOutcome>;

  listExecutions(workflow: WorkflowRow, limit: number): Promise<readonly EngineExecutionSummary[]>;
}

/** Vertaalt de status van een motor naar het vocabulaire van het dashboard. */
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

export const TERMINAL_STATUSES: ReadonlySet<ExecutionStatus> = new Set<ExecutionStatus>([
  'success',
  'error',
  'canceled',
]);
