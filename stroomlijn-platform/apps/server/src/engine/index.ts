import type { WorkflowRow } from '../repositories/operations.js';
import { StroomlijnEngine } from './stroomlijnEngine.js';
import type { EngineId, WorkflowEngine } from './port.js';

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
 * Een workflow verwijst naar een motor die dit platform niet kent.
 *
 * Dit kan één ding betekenen: de rij komt van vóór migratie 011 en stond op de
 * verwijderde motor. Dat is geen programmeerfout en geen storing, maar een
 * gegeven dat niet meer uitvoerbaar is — en dat verdient een eigen type, zodat
 * de HTTP-laag er een begrijpelijk antwoord van kan maken in plaats van een
 * generieke 500.
 */
export class UnknownEngineError extends Error {
  readonly engineId: string;

  constructor(engineId: string) {
    super(
      `Deze workflow staat op motor '${engineId}', en die bestaat niet meer. ` +
        'Maak de workflow opnieuw aan in de editor; de oude definitie stond in een externe motor die is verwijderd.',
    );
    this.name = 'UnknownEngineError';
    this.engineId = engineId;
  }
}

/**
 * Welke motor voert wát uit.
 *
 * Tot migratie 011 waren dit er twee en stond de keuze per workflow in
 * `workflows.engine`. Er is er nu één, en `engine` mag nog maar één waarde
 * aannemen — de kolom en deze klasse blijven bestaan omdat ze de plek zijn waar
 * een tweede motor ooit weer bij kan, niet omdat er iets te kiezen valt.
 *
 * Wat hier bewust wég is, is de terugval. `for()` koos vroeger de externe motor
 * wanneer een rij geen motor noemde; dat maakte van een onbekende waarde
 * stilzwijgend een uitvoering op de verkeerde motor. Nu is het een fout met een
 * naam.
 */
export class Engines {
  readonly stroomlijn: StroomlijnEngine;

  constructor(stroomlijn: StroomlijnEngine) {
    this.stroomlijn = stroomlijn;
  }

  byId(id: EngineId): WorkflowEngine {
    if (id !== 'stroomlijn') throw new UnknownEngineError(String(id));
    return this.stroomlijn;
  }

  /**
   * De motor van deze workflow.
   *
   * `null` — een webhook-endpoint zonder gekoppelde workflow — is sinds 011
   * geen geldige stand meer. Zulke endpoints wezen naar een pad in de
   * verwijderde motor; ze kunnen niet meer afgeleverd worden, en dat hoort de
   * aanroeper te merken.
   */
  for(workflow: WorkflowRow | null): WorkflowEngine {
    if (workflow === null) throw new UnknownEngineError('geen workflow gekoppeld');
    return this.byId(workflow.engine);
  }

  all(): readonly WorkflowEngine[] {
    return [this.stroomlijn];
  }
}
