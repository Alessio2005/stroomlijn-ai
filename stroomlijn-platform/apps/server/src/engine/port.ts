import type { ExecutionStatus, WebhookEndpointRow, WorkflowRow } from '../repositories/operations.js';

/**
 * De poort naar een executiemotor.
 *
 * Dit koppelvlak is de kern van taak 2. Zolang het Control Plane rechtstreeks
 * met `N8nClient` praatte, zat n8n in de routes, in de repositories én in het
 * databaseschema — en was "van motor wisselen" een herschrijving. Met deze
 * poort is het een implementatie erbij.
 *
 * Twee motoren draaien naast elkaar, per workflow gekozen:
 *
 *  - `n8n` — de afgeschermde motor. Blijft draaien voor alles wat Stroomlijn
 *    zélf heeft ingericht. Dat mag onder de Sustainable Use License: n8n is
 *    hier een intern gereedschap, geen product dat we aanbieden.
 *  - `stroomlijn` — de eigen motor uit `@stroomlijn/engine`. Voor alles wat een
 *    klant zelf samenstelt. Daar mág n8n niet voor gebruikt worden.
 *
 * De poort praat in termen van óns model (executie-id, status) en nooit in
 * termen van een specifieke motor. Wat er hieronder gebeurt — een HTTP-hop naar
 * een ander proces, of een run in dit proces — merkt de aanroeper niet.
 */

export type EngineId = 'n8n' | 'stroomlijn';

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
  /** De gekoppelde workflow. `null` bij een n8n-endpoint dat alleen een pad kent. */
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
   * n8n doet dat niet: die moet bevraagd worden (`POST /api/executions/sync`).
   * De eigen motor draait in dit proces en schrijft zijn eigen stand weg, dus
   * daar is pollen zinloos — en zou het bovendien dubbeltellingen opleveren bij
   * de verbruiksfacturatie.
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
