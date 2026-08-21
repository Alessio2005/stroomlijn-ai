import {
  MollieSettlementsConnector,
  classifyMollieFailure,
  type MollieSettlement,
  type MollieSettlementChargeback,
  type MollieSettlementPayment,
  type MollieSettlementRefund,
} from '@stroomlijn/connectors';
import { MoneyError, money, negate, parseMoney, parseMoneyRounded, type Money } from '@stroomlijn/finance';
import type { PayoutLineInput, PaymentInput, RefundInput, PayoutInput } from '../../repositories/finance.js';
import {
  EMPTY_BATCH,
  type CanonicalBatch,
  type FinancialConnector,
  type HealthResult,
  type RejectedRecord,
  type SyncPage,
  type SyncRequest,
} from '../ports.js';

/**
 * Mollie → canoniek.
 *
 * Dit is de plek waar Mollie's vorm ophoudt te bestaan. Wat hierboven uitkomt
 * heet `Payout`, `Payment` en `Refund` en draagt nergens meer het woord
 * "settlement". Eén regel bepaalt de rest van dit bestand:
 *
 *   **een bedrag wordt hier `Money`, en nergens anders.**
 *
 * Mollie levert bedragen als string met twee decimalen — bewust, om precies de
 * afrondingsfout te vermijden die een float introduceert. `parseMoney` houdt dat
 * contract in stand: van string rechtstreeks naar minor units, zonder ooit een
 * `Number` met een komma aan te raken.
 *
 * De tweede regel gaat over sluiten. Een uitbetaling waarvan de regels niet
 * optellen tot het uitbetaalde bedrag is een inleesfout, geen boekhoudkundige
 * uitzondering. Deze adapter **dicht dat gat niet** met een restpost. Dat is
 * verleidelijk — het zou elke uitbetaling laten sluiten — en het zou de
 * invariant precies zijn waarde ontnemen. Zie `buildPayoutLines`.
 */

const SYSTEM = 'mollie' as const;

export const MOLLIE_RESOURCES = ['settlements'] as const;

/* -------------------------------------------------------------------------- */
/*  Hulpjes                                                                    */
/* -------------------------------------------------------------------------- */

function toMoney(amount: { currency: string; value: string }): Money {
  return parseMoney(amount.value, amount.currency);
}

function toDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Vertaalt Mollie's betaalstatus naar de canonieke status.
 *
 * `open` en `pending` vallen allebei op `pending`: het onderscheid dat Mollie
 * maakt (aangemaakt versus in behandeling) heeft geen boekhoudkundige betekenis.
 * Een onbekende status wordt bewust *niet* stilzwijgend `pending` — dan zou een
 * nieuwe Mollie-status jarenlang als "in behandeling" doorsijpelen zonder dat
 * iemand het merkt.
 */
function toPaymentStatus(status: string): PaymentInput['status'] | null {
  switch (status) {
    case 'open':
    case 'pending':
      return 'pending';
    case 'authorized':
      return 'authorized';
    case 'paid':
      return 'paid';
    case 'failed':
      return 'failed';
    case 'expired':
      return 'expired';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

/**
 * Haalt een kanaalreferentie uit Mollie's metadata.
 *
 * **Onvertrouwde invoer.** Dit is vrije data die het verkoopkanaal meegaf en die
 * bij sommige betaalmethodes door de betaler beïnvloed kan worden. Er wordt hier
 * dus alleen gelezen en getypecheckt — nooit geïnterpreteerd, en nooit
 * ongescheiden aan een taalmodel gegeven.
 *
 * De sleutels staan in volgorde van betrouwbaarheid. Meer sleutels toevoegen is
 * verleidelijk maar gevaarlijk: hoe ruimer we zoeken, hoe groter de kans dat we
 * iets als ordernummer aanmerken dat het niet is, en een valse koppeling is
 * erger dan geen koppeling.
 */
function extractChannelReference(metadata: unknown): string | null {
  if (typeof metadata === 'string') {
    const trimmed = metadata.trim();
    return trimmed === '' ? null : trimmed.slice(0, 200);
  }
  if (typeof metadata !== 'object' || metadata === null) return null;
  const record = metadata as Record<string, unknown>;
  for (const key of ['order_id', 'orderId', 'order_number', 'orderNumber', 'invoice_id', 'reference']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200);
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Kosten uit de periodestructuur                                             */
/* -------------------------------------------------------------------------- */

/**
 * Trekt de transactiekosten uit `settlement.periods`.
 *
 * Mollie bouwt dit op als `periods[jaar][maand]` met daarin `costs` en
 * `revenue`. Elke kostenpost heeft een `amountNet`, `amountVat` en `amountGross`.
 * Wij nemen **bruto**, want dat is wat er daadwerkelijk van de uitbetaling af
 * ging; netto en btw apart boeken is een keuze van de boekhouding en niet van
 * de ingestie.
 *
 * Alles wordt hier defensief gelezen. Deze structuur is diep genest en
 * gedeeltelijk ongedocumenteerd in zijn randgevallen; één ontbrekend veld mag
 * niet de hele uitbetaling laten mislukken.
 *
 * ============================================================================
 * VIER DECIMALEN — DE FOUT DIE HIER TOT 2026-08-21 IN ZAT
 * ============================================================================
 *
 * **Mollie levert de bedragen binnen `periods` met vier decimalen.** Zijn eigen
 * OpenAPI-specificatie toont `"86.1000"`, `"0.3500"` en `"2.5410"`, terwijl het
 * uitbetaalde bedrag bovenaan er twee heeft — logisch, want een vaste kost van
 * €0,35 per transactie maal zes met 21 % btw is nu eenmaal €0,4410 aan btw.
 *
 * Deze functie gaf die waarden rechtstreeks aan `parseMoney`. Die weigert méér
 * decimalen dan de valuta kent — terecht, want afkappen laat geld verdwijnen —
 * en de `catch` hieronder sloeg de regel dan **over**. Gevolg bij een échte
 * afrekening: elke transactiekostenregel valt weg. Niet een halve cent, maar het
 * hele bedrag, en elke uitbetaling klapt op de balanscontrole.
 *
 * Niemand merkte het, omdat het corpus zijn bedragen met twee decimalen
 * genereert (`toMollieAmount(..., exponent = 2)`). Een fixture die uit dezelfde
 * lezing komt als de code kan die lezing niet tegenspreken. Mollie's eigen
 * specificatie kan dat wel, en deed het via `scripts/contract-mollie.ts`.
 *
 * Sinds die dag wordt er **expliciet afgerond** met `parseMoneyRounded` — half
 * weg van nul — en wat er afgaat komt in de omschrijving van de regel te staan.
 * Weggeronde centen horen zichtbaar te zijn; dat is precies wat `parseMoney`
 * bedoelde met "rond bovenstrooms expliciet af".
 */
function extractCostLines(settlement: MollieSettlement): PayoutLineInput[] {
  const lines: PayoutLineInput[] = [];
  const periods = settlement.periods;
  if (typeof periods !== 'object' || periods === null) return lines;

  for (const [year, months] of Object.entries(periods as Record<string, unknown>)) {
    if (typeof months !== 'object' || months === null) continue;
    for (const [month, period] of Object.entries(months as Record<string, unknown>)) {
      if (typeof period !== 'object' || period === null) continue;
      const costs = (period as Record<string, unknown>)['costs'];
      if (!Array.isArray(costs)) continue;

      for (const cost of costs) {
        if (typeof cost !== 'object' || cost === null) continue;
        const entry = cost as Record<string, unknown>;
        const gross = entry['amountGross'];
        if (typeof gross !== 'object' || gross === null) continue;
        const grossRecord = gross as Record<string, unknown>;
        const value = grossRecord['value'];
        const currency = grossRecord['currency'];
        if (typeof value !== 'string' || typeof currency !== 'string') continue;

        try {
          const afgerond = parseMoneyRounded(value, currency);
          if (afgerond.value.amount === 0) continue;
          const method = typeof entry['method'] === 'string' ? entry['method'] : 'onbekend';
          const description = typeof entry['description'] === 'string' ? entry['description'] : 'Transactiekosten';
          // Is er werkelijk iets weggerond, dan staat dat in de omschrijving.
          // Een cent die verdwijnt zonder dat iemand kan zien waarheen, is
          // precies wat dit product bij een klant weghaalt.
          const restNoot = afgerond.rounded ? ` [afgerond van ${afgerond.original}]` : '';
          lines.push({
            kind: 'fee',
            // Kosten gaan van de uitbetaling af. Mollie levert ze als positief
            // bedrag; het teken hoort bij de richting ten opzichte van de
            // uitbetaling en wordt hier dus expliciet gezet.
            amount: negate(afgerond.value),
            relatedExternalId: null,
            description: `${description} (${method}, ${year}-${month})${restNoot}`.slice(0, 500),
          });
        } catch (error) {
          if (!(error instanceof MoneyError)) throw error;
          // Een onleesbaar kostenbedrag mag de uitbetaling niet laten klappen,
          // maar hem ook niet stilzwijgend laten sluiten. Door de regel over te
          // slaan blijft het verschil zichtbaar en klapt de balanscontrole —
          // wat precies het gedrag is dat we willen.
        }
      }
    }
  }
  return lines;
}

/* -------------------------------------------------------------------------- */
/*  Uitbetalingsregels                                                         */
/* -------------------------------------------------------------------------- */

interface SettlementBundle {
  readonly settlement: MollieSettlement;
  readonly payments: readonly MollieSettlementPayment[];
  readonly refunds: readonly MollieSettlementRefund[];
  readonly chargebacks: readonly MollieSettlementChargeback[];
}

/**
 * Bouwt de regels van een uitbetaling.
 *
 * Elke regel verwijst naar een concreet bronrecord, of is een kostenpost uit de
 * periodestructuur. Er wordt **geen sluitpost** toegevoegd wanneer het niet
 * optelt.
 *
 * Dat laatste is de belangrijkste beslissing in dit bestand en gaat tegen de
 * intuïtie in. Het zou eenvoudig zijn om het verschil als `adjustment` weg te
 * schrijven, en dan sluit alles altijd. Maar dan zegt `balanced_at` niets meer,
 * en een échte inleesfout — een gemiste pagina crediteringen, een nieuwe
 * kostensoort die we niet kennen — wordt onzichtbaar geboekt als "correctie".
 * Bij honderden posten per uitbetaling is dat een verschil dat niemand later nog
 * kan verklaren.
 *
 * Sluit het niet, dan blijft `balanced_at` leeg en levert dat een
 * PAYOUT_UNBALANCED-uitzondering op. Dat is hinderlijk, en dat is de goede kant
 * om op te falen.
 */
function buildPayoutLines(bundle: SettlementBundle, rejected: RejectedRecord[]): PayoutLineInput[] {
  const lines: PayoutLineInput[] = [];

  for (const payment of bundle.payments) {
    try {
      // `settlementAmount` is wat er in déze uitbetaling terechtkwam; `amount`
      // is wat de klant betaalde. Bij een valutaverschil lopen die uiteen, en
      // dan is alleen de eerste relevant voor het sluiten van de uitbetaling.
      const amount = toMoney(payment.settlementAmount ?? payment.amount);
      lines.push({
        kind: 'payment',
        amount,
        relatedExternalId: payment.id,
        description: payment.description?.slice(0, 500) ?? null,
      });
    } catch (error) {
      rejected.push({
        externalId: payment.id,
        reason: `Bedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  for (const refund of bundle.refunds) {
    try {
      const amount = toMoney(refund.settlementAmount ?? refund.amount);
      lines.push({
        kind: 'refund',
        // Mollie levert crediteringen in een settlement al negatief. Wij maken
        // het teken expliciet in plaats van erop te vertrouwen: het absolute
        // bedrag met een vast teken is voorspelbaar, de bron niet.
        amount: amount.amount > 0 ? negate(amount) : amount,
        relatedExternalId: refund.paymentId ?? refund.id,
        description: refund.description?.slice(0, 500) ?? null,
      });
    } catch (error) {
      rejected.push({
        externalId: refund.id,
        reason: `Bedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  for (const chargeback of bundle.chargebacks) {
    try {
      const amount = toMoney(chargeback.settlementAmount ?? chargeback.amount);
      lines.push({
        kind: 'chargeback',
        amount: amount.amount > 0 ? negate(amount) : amount,
        relatedExternalId: chargeback.paymentId ?? chargeback.id,
        description: 'Chargeback',
      });
    } catch (error) {
      rejected.push({
        externalId: chargeback.id,
        reason: `Bedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  lines.push(...extractCostLines(bundle.settlement));
  return lines;
}

/* -------------------------------------------------------------------------- */
/*  Normalisatie van een hele settlement                                       */
/* -------------------------------------------------------------------------- */

export function normalizeSettlement(bundle: SettlementBundle): {
  batch: CanonicalBatch;
  rejected: readonly RejectedRecord[];
} {
  const rejected: RejectedRecord[] = [];
  const { settlement } = bundle;

  let payoutAmount: Money;
  try {
    payoutAmount = toMoney(settlement.amount);
  } catch (error) {
    return {
      batch: EMPTY_BATCH,
      rejected: [
        {
          externalId: settlement.id,
          reason: `Uitbetalingsbedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  const lines = buildPayoutLines(bundle, rejected);
  const settledAt = toDate(settlement.settledAt) ?? toDate(settlement.createdAt);
  if (settledAt === null) {
    return {
      batch: EMPTY_BATCH,
      rejected: [
        {
          externalId: settlement.id,
          reason: 'Geen bruikbare datum (settledAt noch createdAt). Zonder datum is er geen periode te bepalen.',
        },
      ],
    };
  }

  const payout: PayoutInput = {
    provider: SYSTEM,
    externalId: settlement.id,
    amount: payoutAmount,
    // Het bankkenmerk is wat de ondernemer op zijn afschrift ziet. Zonder dat
    // valt de uitbetaling niet terug te vinden, dus het id is een slechte maar
    // noodzakelijke terugval.
    reference: settlement.reference ?? settlement.id,
    paidOutAt: settledAt,
    periodStart: null,
    periodEnd: null,
    lines,
    raw: settlement,
  };

  const payments: PaymentInput[] = [];
  for (const payment of bundle.payments) {
    const status = toPaymentStatus(payment.status);
    if (status === null) {
      rejected.push({
        externalId: payment.id,
        reason:
          `Onbekende betaalstatus '${payment.status}'. Deze is bewust niet geraden — ` +
          `een nieuwe status van Mollie hoort op te vallen, niet weg te sijpelen.`,
      });
      continue;
    }
    try {
      const occurredAt = toDate(payment.createdAt) ?? settledAt;
      payments.push({
        provider: SYSTEM,
        externalId: payment.id,
        status,
        amount: toMoney(payment.amount),
        description: payment.description?.slice(0, 1000) ?? null,
        channelReference: extractChannelReference(payment.metadata),
        method: payment.method ?? null,
        paidAt: toDate(payment.paidAt),
        occurredAt,
        raw: payment,
      });
    } catch (error) {
      rejected.push({
        externalId: payment.id,
        reason: `Bedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const refunds: RefundInput[] = [];
  for (const refund of bundle.refunds) {
    if (refund.paymentId === undefined) {
      rejected.push({
        externalId: refund.id,
        reason: 'Creditering zonder paymentId; niet te koppelen aan een betaling.',
      });
      continue;
    }
    try {
      const amount = toMoney(refund.amount);
      refunds.push({
        provider: SYSTEM,
        externalId: refund.id,
        paymentExternalId: refund.paymentId,
        // Het canonieke model wil crediteringen positief: de richting zit in het
        // feit dát het een creditering is, niet in het teken. Een negatieve
        // creditering is een dubbele ontkenning waar ooit iemand overheen leest.
        amount: amount.amount < 0 ? negate(amount) : amount,
        reason: refund.description?.slice(0, 500) ?? null,
        occurredAt: toDate(refund.createdAt) ?? settledAt,
        raw: refund,
      });
    } catch (error) {
      rejected.push({
        externalId: refund.id,
        reason: `Bedrag onleesbaar: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return {
    batch: { orders: [], payouts: [payout], payments, refunds, openItems: [] },
    rejected,
  };
}

/* -------------------------------------------------------------------------- */
/*  De adapter                                                                 */
/* -------------------------------------------------------------------------- */

export interface MollieAdapterOptions {
  readonly connector: MollieSettlementsConnector;
  /**
   * Hoeveel settlements per aanroep volledig uitgewerkt worden.
   *
   * Bewust laag. Eén settlement kost minstens vier requests (settlement,
   * betalingen, crediteringen, chargebacks) en bij honderden betalingen groeit
   * dat met de paginering mee. Een sync die te veel in één keer wil doen loopt
   * tegen de rate limit aan en moet dan alsnog hervatten — dan liever kleinere
   * happen die netjes afronden.
   */
  readonly settlementsPerBatch?: number;
}

export class MollieAdapter implements FinancialConnector {
  readonly system = SYSTEM;
  readonly resources = MOLLIE_RESOURCES;

  private readonly connector: MollieSettlementsConnector;
  private readonly settlementsPerBatch: number;

  constructor(options: MollieAdapterOptions) {
    this.connector = options.connector;
    this.settlementsPerBatch = Math.max(1, options.settlementsPerBatch ?? 3);
  }

  async health(): Promise<HealthResult> {
    const result = await this.connector.health();
    return {
      ok: result.ok,
      detail: result.detail,
      // Een mislukte gezondheidscontrole op de Settlements API is bijna altijd
      // een scope-probleem: de sleutel werkt wel, maar mist `settlements.read`.
      // Dat vraagt om opnieuw koppelen en niet om geduld.
      needsReconnect: !result.ok,
    };
  }

  async sync(resource: string, request: SyncRequest): Promise<SyncPage> {
    if (resource !== 'settlements') {
      throw new Error(`MollieAdapter kent resource '${resource}' niet. Beschikbaar: ${this.resources.join(', ')}.`);
    }

    const rejected: RejectedRecord[] = [];
    const payouts: PayoutInput[] = [];
    const payments: PaymentInput[] = [];
    const refunds: RefundInput[] = [];

    let cursor = request.cursor;
    let pagesFetched = 0;
    let recordsSeen = 0;
    let completeThrough: Date | null = null;

    const maxPages = Math.max(1, Math.min(request.maxPages, this.settlementsPerBatch));

    for (let page = 0; page < maxPages; page += 1) {
      const listed = await this.connector.listSettlements(cursor);
      pagesFetched += 1;

      for (const settlement of listed.items) {
        recordsSeen += 1;

        // Een settlement die nog open staat kan nog aangevuld worden. Hem nu
        // vastleggen levert een uitbetaling op die morgen niet meer klopt, en
        // een uitzondering die vanzelf weer verdwijnt — het soort ruis dat
        // ervoor zorgt dat iemand stopt met kijken.
        if (settlement.status !== 'paidout') {
          rejected.push({
            externalId: settlement.id,
            reason: `Status '${settlement.status}': nog niet uitbetaald, dus nog niet definitief.`,
          });
          continue;
        }

        const bundle = await this.loadBundle(settlement);
        const normalized = normalizeSettlement(bundle);
        payouts.push(...normalized.batch.payouts);
        payments.push(...normalized.batch.payments);
        refunds.push(...normalized.batch.refunds);
        rejected.push(...normalized.rejected);

        const settledAt = toDate(settlement.settledAt);
        if (settledAt !== null && (completeThrough === null || settledAt > completeThrough)) {
          completeThrough = settledAt;
        }
      }

      cursor = listed.nextCursor;
      if (cursor === null) break;
    }

    return {
      batch: { orders: [], payouts, payments, refunds, openItems: [] },
      rejected,
      nextCursor: cursor,
      pagesFetched,
      recordsSeen,
      completeThrough,
    };
  }

  /**
   * Haalt alle onderdelen van één settlement op.
   *
   * De drie lijsten worden volledig doorgepagineerd. Dat is bewust géén
   * begrensde lus zoals bij de settlements zelf: een half opgehaalde lijst
   * crediteringen levert een uitbetaling op die niet sluit, en dat is een
   * verzonnen uitzondering. Hier is volledigheid belangrijker dan een strak
   * requestbudget.
   */
  private async loadBundle(settlement: MollieSettlement): Promise<SettlementBundle> {
    const payments: MollieSettlementPayment[] = [];
    const refunds: MollieSettlementRefund[] = [];
    const chargebacks: MollieSettlementChargeback[] = [];

    // Een ruime maar eindige bovengrens. Zonder harde stop zou een leverancier
    // die per ongeluk altijd een `next` teruggeeft ons oneindig laten draaien.
    const MAX_PAGES = 200;

    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await this.connector.listSettlementPayments(settlement.id, cursor);
      payments.push(...result.items);
      cursor = result.nextCursor;
      if (cursor === null) break;
    }

    cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await this.connector.listSettlementRefunds(settlement.id, cursor);
      refunds.push(...result.items);
      cursor = result.nextCursor;
      if (cursor === null) break;
    }

    cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await this.connector.listSettlementChargebacks(settlement.id, cursor);
      chargebacks.push(...result.items);
      cursor = result.nextCursor;
      if (cursor === null) break;
    }

    return { settlement, payments, refunds, chargebacks };
  }
}

/** Herexporteert de classificatie zodat de sync-engine hem kan gebruiken. */
export { classifyMollieFailure };

/** Alleen voor tests: bouwt een bundel zonder netwerk. */
export function bundleForTest(
  settlement: MollieSettlement,
  payments: readonly MollieSettlementPayment[] = [],
  refunds: readonly MollieSettlementRefund[] = [],
  chargebacks: readonly MollieSettlementChargeback[] = [],
): SettlementBundle {
  return { settlement, payments, refunds, chargebacks };
}

/** Handig in tests en in de operationele console. */
export function zeroEuro(): Money {
  return money(0, 'EUR');
}
