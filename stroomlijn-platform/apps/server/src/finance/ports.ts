import type { FinancialAction, Money, SourceSystem } from '@stroomlijn/finance';
import type { OrderInput, PayoutInput, OpenItemInput, PaymentInput, RefundInput } from '../repositories/finance.js';

/**
 * De poorten waarlangs het financiële domein met de buitenwereld praat.
 *
 * Deze interfaces staan hier — aan de kant van de *toepassing* — en niet in het
 * connectorpakket. Dat is opzet: een poort hoort bij wie hem gebruikt, niet bij
 * wie hem invult. Het connectorpakket weet daardoor niets van reconciliatie, en
 * dat is precies de scheiding die AGENTS.md eist:
 *
 *   *als een connector toevoegen betekent dat de matching-engine moet veranderen,
 *   dan is het canonieke model fout.*
 *
 * De omgekeerde toets geldt hier: als een connector moet weten wat een
 * uitzondering is, is deze grens lek.
 *
 * Een adapter (Mollie, Exact) doet vier dingen en verder niets:
 *  - authenticeren en zijn eigen gezondheid melden;
 *  - ophalen, met cursor, en normaliseren naar canonieke invoer;
 *  - schrijven, met een idempotentiesleutel;
 *  - zijn eigen fouten classificeren.
 *
 * Wat een adapter *niet* doet: matchen, beleid toepassen, uitzonderingen maken,
 * of beslissen of iets opnieuw geprobeerd mag worden buiten de classificatie om.
 */

/* -------------------------------------------------------------------------- */
/*  Gezondheid                                                                 */
/* -------------------------------------------------------------------------- */

export interface HealthResult {
  readonly ok: boolean;
  /** In de taal van de gebruiker: dit belandt in het koppelingenscherm. */
  readonly detail: string;
  /**
   * Vraagt dit om actie van de klant (opnieuw koppelen), of is het een storing
   * die vanzelf overgaat? Het verschil bepaalt of we blijven proberen.
   */
  readonly needsReconnect: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Ophalen                                                                    */
/* -------------------------------------------------------------------------- */

export interface SyncRequest {
  /** Waar we gebleven waren. `null` = vanaf het begin. */
  readonly cursor: string | null;
  /** Hoeveel pagina's deze aanroep maximaal mag ophalen. */
  readonly maxPages: number;
}

/**
 * Genormaliseerde records, klaar om weggeschreven te worden.
 *
 * Bewust vier aparte lijsten in plaats van één polymorfe: de ingestielaag moet
 * per soort weten welke repository hij aanroept, en een discriminated union zou
 * daar alleen een switch aan toevoegen.
 */
export interface CanonicalBatch {
  /**
   * Verkooporders. Toegevoegd 2026-08-20 met de Shopify-connector; `canonical_orders`
   * bestond al sinds migratie 006 maar had geen kanaal dat hem vulde.
   */
  readonly orders: readonly OrderInput[];
  readonly payouts: readonly PayoutInput[];
  readonly payments: readonly PaymentInput[];
  readonly refunds: readonly RefundInput[];
  readonly openItems: readonly OpenItemInput[];
}

export const EMPTY_BATCH: CanonicalBatch = Object.freeze({
  orders: Object.freeze([]),
  payouts: Object.freeze([]),
  payments: Object.freeze([]),
  refunds: Object.freeze([]),
  openItems: Object.freeze([]),
});

/**
 * Een record dat we niet konden normaliseren.
 *
 * Dit is géén exceptie die de sync laat klappen. Eén onleesbaar record tussen
 * duizend goede mag de andere 999 niet tegenhouden — maar het mag ook niet
 * stilletjes verdwijnen, want dan mist er geld en weet niemand waarom. Het komt
 * dus terug als een telbaar, benoemd geweigerd record.
 */
export interface RejectedRecord {
  readonly externalId: string;
  readonly reason: string;
}

export interface SyncPage {
  readonly batch: CanonicalBatch;
  readonly rejected: readonly RejectedRecord[];
  /** `null` = er is niets meer. Bewaar dit als de nieuwe cursor. */
  readonly nextCursor: string | null;
  readonly pagesFetched: number;
  /** Hoeveel bronrecords er langskwamen, inclusief geweigerde. */
  readonly recordsSeen: number;
  /**
   * Tot welk moment we nu zeker weten alles te hebben. Uit te leggen aan een
   * mens, in tegenstelling tot de leveranciersspecifieke cursor.
   */
  readonly completeThrough: Date | null;
}

/* -------------------------------------------------------------------------- */
/*  Schrijven                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * De uitkomst van één schrijfpoging.
 *
 * Dit is hetzelfde type dat `GuardedExecutionEngine` uit Fase 3 al consumeert,
 * inclusief `certain`. Dat veld is het verschil tussen "het is niet gelukt" en
 * "we weten niet of het gelukt is", en dat verschil bepaalt of opnieuw proberen
 * veilig is. Zonder dat onderscheid wordt `indeterminate` een dode letter.
 */
export interface WriteAttempt {
  readonly ok: boolean;
  readonly externalId: string | null;
  readonly detail: string;
  readonly retryable: boolean;
  readonly certain: boolean;
}

/**
 * Wat we bij het teruglezen aantroffen.
 *
 * `divergent` bestaat apart van `confirmed` omdat "er staat iets, maar niet wat
 * wij bedoelden" nooit automatisch gecorrigeerd mag worden. Dat is per definitie
 * iets voor een mens.
 */
export interface ReadBackResult {
  readonly outcome: 'confirmed' | 'absent' | 'divergent' | 'inconclusive';
  readonly externalId: string | null;
  readonly observedAmount: Money | null;
  readonly detail: string;
}

/* -------------------------------------------------------------------------- */
/*  De poort                                                                   */
/* -------------------------------------------------------------------------- */

export interface FinancialConnector {
  readonly system: SourceSystem;
  /** Welke soorten records deze connector kan leveren. */
  readonly resources: readonly string[];

  health(): Promise<HealthResult>;

  /** Eén hap werk. De sync-engine roept dit herhaald aan tot `nextCursor` null is. */
  sync(resource: string, request: SyncRequest): Promise<SyncPage>;
}

/**
 * Connectoren die ook kunnen schrijven.
 *
 * Apart van `FinancialConnector` omdat lezen en schrijven verschillende risico's
 * dragen: een leesconnector kan zonder meer aangezet worden, een schrijfconnector
 * niet. Het typesysteem hoort dat verschil te kennen.
 */
export interface WritingConnector extends FinancialConnector {
  /**
   * Voert de actie uit. De sleutel gaat mee als `Idempotency-Key` én wordt in
   * de omschrijving verwerkt, zodat `readBack` hem terug kan vinden — dat is de
   * enige betrouwbare manier om na een time-out vast te stellen wat er gebeurde.
   */
  execute(action: FinancialAction, idempotencyKey: string): Promise<WriteAttempt>;

  /**
   * Kijkt of de actie aan de andere kant is aangekomen.
   *
   * Dit is de enige toegestane reactie op `indeterminate`. Nooit blind opnieuw
   * proberen: dat is hoe één betaling twee keer geboekt wordt.
   */
  readBack(action: FinancialAction, idempotencyKey: string): Promise<ReadBackResult>;
}

export function isWritingConnector(connector: FinancialConnector): connector is WritingConnector {
  return typeof (connector as Partial<WritingConnector>).execute === 'function';
}
