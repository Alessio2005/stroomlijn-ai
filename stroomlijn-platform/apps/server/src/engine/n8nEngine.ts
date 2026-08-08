import type { N8nClient } from '../n8n/client.js';
import type { WorkflowRow } from '../repositories/operations.js';
import type {
  DeliverWebhookInput,
  EngineExecutionSummary,
  EngineWorkflowState,
  TriggerOutcome,
  WorkflowEngine,
} from './port.js';

/**
 * De bestaande motor, achter de nieuwe poort.
 *
 * Hier verandert bewust geen gedrag. Alles wat vandaag draait — de webhooks van
 * Mollie en Moneybird, de executiesynchronisatie, het aan- en uitzetten van
 * workflows — moet na deze taak precies hetzelfde doen. Deze adapter is een
 * vertaallaag en niets meer; de logica zit nog steeds in `N8nClient`.
 *
 * Wat wél verandert is wie hem aanroept: niet meer de routes rechtstreeks, maar
 * de motorkeuze op basis van `workflows.engine`.
 */
export class N8nEngine implements WorkflowEngine {
  readonly id = 'n8n' as const;
  readonly label = 'n8n (afgeschermd)';
  readonly reportsExecutionsItself = false;

  private readonly client: N8nClient;

  constructor(client: N8nClient) {
    this.client = client;
  }

  async health(): Promise<{ ok: boolean; detail: string }> {
    return this.client.health();
  }

  async describe(workflow: WorkflowRow): Promise<EngineWorkflowState | null> {
    if (workflow.engine_workflow_id === null) return null;
    const summary = await this.client.getWorkflow(workflow.engine_workflow_id);
    return { active: summary.active, updatedAt: summary.updatedAt };
  }

  async setActive(workflow: WorkflowRow, active: boolean): Promise<void> {
    if (workflow.engine_workflow_id === null) {
      throw new Error('Deze workflow heeft geen id in de motor');
    }
    if (active) await this.client.activateWorkflow(workflow.engine_workflow_id);
    else await this.client.deactivateWorkflow(workflow.engine_workflow_id);
  }

  /**
   * Zet de levering ongewijzigd door.
   *
   * n8n meldt bij een webhook géén executie-id — dat ontstaat pas in de worker.
   * Vandaar `engineExecutionId: null`: de koppeling wordt achteraf gelegd door
   * `POST /api/executions/sync`.
   */
  async deliverWebhook(input: DeliverWebhookInput): Promise<TriggerOutcome> {
    const path = input.endpoint.engine_webhook_path;
    if (path === null) {
      return {
        status: 'error',
        engineExecutionId: null,
        finished: true,
        errorMessage: 'Dit endpoint heeft geen doelpad in de motor',
        forwardStatus: null,
      };
    }

    const result = await this.client.forwardWebhook({
      path,
      method: input.delivery.method,
      headers: input.delivery.headers,
      rawBody: input.delivery.rawBody,
      query: input.delivery.query,
    });

    const accepted = result.status >= 200 && result.status < 300;
    return {
      status: accepted ? 'queued' : 'error',
      engineExecutionId: null,
      finished: !accepted,
      errorMessage: accepted ? null : `Motor gaf HTTP ${result.status}`,
      forwardStatus: result.status,
    };
  }

  async listExecutions(workflow: WorkflowRow, limit: number): Promise<readonly EngineExecutionSummary[]> {
    if (workflow.engine_workflow_id === null) return [];
    const page = await this.client.listExecutions({ workflowId: workflow.engine_workflow_id, limit });
    return page.items.map((item) => ({
      id: item.id,
      status: item.status,
      startedAt: item.startedAt,
      stoppedAt: item.stoppedAt,
    }));
  }
}
