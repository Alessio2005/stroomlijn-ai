import type { WorkflowRow } from '../repositories/operations.js';
import { N8nEngine } from './n8nEngine.js';
import { StroomlijnEngine } from './stroomlijnEngine.js';
import type { EngineId, WorkflowEngine } from './port.js';

export { N8nEngine } from './n8nEngine.js';
export {
  StroomlijnEngine,
  buildTriggerPayload,
  isAllowedHttpTarget,
  truncateOutput,
  type EngineLogger,
  type StroomlijnEngineDependencies,
} from './stroomlijnEngine.js';
export {
  TERMINAL_STATUSES,
  mapEngineStatus,
  type DeliverWebhookInput,
  type EngineExecutionSummary,
  type EngineId,
  type EngineWorkflowState,
  type TriggerOutcome,
  type WebhookDelivery,
  type WorkflowEngine,
} from './port.js';

/**
 * Welke motor voert wát uit.
 *
 * De keuze staat per workflow in de database (`workflows.engine`) en nergens
 * anders. Geen omgevingsvariabele, geen vlag per tenant: dat maakt migreren een
 * kwestie van rijen omzetten in plaats van een moment waarop alles tegelijk
 * over moet. Een klant kan tijdens de overgang workflows op beide motoren
 * hebben draaien zonder daar iets van te merken.
 */
export class Engines {
  readonly n8n: N8nEngine;
  readonly stroomlijn: StroomlijnEngine;

  constructor(n8n: N8nEngine, stroomlijn: StroomlijnEngine) {
    this.n8n = n8n;
    this.stroomlijn = stroomlijn;
  }

  byId(id: EngineId): WorkflowEngine {
    return id === 'stroomlijn' ? this.stroomlijn : this.n8n;
  }

  /**
   * De motor van deze workflow.
   *
   * `null` betekent: een webhook-endpoint dat alleen een pad kent en geen
   * gekoppelde workflow. Dat is de oude n8n-inrichting, en die blijft werken.
   */
  for(workflow: WorkflowRow | null): WorkflowEngine {
    return this.byId(workflow?.engine ?? 'n8n');
  }

  all(): readonly WorkflowEngine[] {
    return [this.n8n, this.stroomlijn];
  }
}
