/**
 * Het canonieke transactiemodel.
 *
 * Eén regel bepaalt de vorm van alles hieronder: **geen enkele leverancier komt
 * in de kern voor.** Er is geen `shopifyOrderId`, geen `mollieSettlementId` en
 * geen `exactInvoiceGuid`. Er is een `Order` met een `channel`, een `Payout`
 * met een `provider`, en een `externalId` die betekenisloos is voor de
 * matchingregels.
 *
 * Waarom dat de moeite waard is, ondanks dat er vandaag maar één kanaal
 * bestaat: het assortiment gaat naar Amazon en bol.com. Als "order" ergens
 * Shopify's vorm heeft aangenomen, is elk nieuw kanaal een verbouwing van de
 * matching-engine in plaats van een nieuwe connector. AGENTS.md zegt het
 * andersom en strenger: *als een connector toevoegen betekent dat de
 * matching-engine moet veranderen, dan is het canonieke model fout.*
 *
 * Drie eigenschappen die overal gelden:
 *
 *  1. **Bronrecords zijn onveranderlijk.** Een correctie is een nieuw record,
 *     nooit een overschrijving. Zonder dat is een audit trail een mening.
 *  2. **Bedragen zijn `Money`.** Nooit een number, nooit een string.
 *  3. **Een order is optioneel.** Onder DEC-007 kan de eerste versie
 *     uitbetaling-naar-openstaande-post zijn, zónder webshopkoppeling. Het
 *     model moet dat aankunnen zonder lege verplichte velden.
 */

import type { Money } from './money.js';

/* -------------------------------------------------------------------------- */
/*  Dimensies — hier komen nieuwe leveranciers binnen, en nergens anders       */
/* -------------------------------------------------------------------------- */

/** Waar de verkoop vandaan komt. Uitbreidbaar zonder één regel matchinglogica. */
export type SalesChannel = 'shopify' | 'amazon' | 'bol' | 'woocommerce' | 'manual';

/** Wie het geld int en uitbetaalt. */
export type PaymentProvider = 'mollie' | 'stripe' | 'adyen' | 'paypal';

/** Waar de boekhouding staat. */
export type LedgerSystem = 'exactonline' | 'moneybird' | 'eboekhouden' | 'snelstart';

export type SourceSystem = SalesChannel | PaymentProvider | LedgerSystem | 'bank';

/**
 * Verwijzing naar het record zoals de leverancier het kent.
 *
 * Bewust een apart type en geen kaal string-veld: bij het onderzoeken van een
 * uitzondering is de eerste vraag altijd "waar kwam dit vandaan en wanneer
 * hebben we het opgehaald", en dat moet aan het record zelf hangen.
 */
export interface SourceRef {
  readonly system: SourceSystem;
  /** Het id in dat systeem. Betekenisloos voor de matchingregels. */
  readonly externalId: string;
  /** Wanneer wij het ophaalden — niet wanneer het daar ontstond. */
  readonly retrievedAt: Date;
}

/* -------------------------------------------------------------------------- */
/*  Verkoop                                                                    */
/* -------------------------------------------------------------------------- */

export type OrderStatus = 'open' | 'fulfilled' | 'cancelled' | 'partially_refunded' | 'refunded';

export interface OrderLine {
  readonly lineId: string;
  readonly description: string;
  readonly quantity: number;
  /** Prijs per stuk, exclusief btw. */
  readonly unitPriceExclVat: Money;
  /** Btw over de hele regel. Bewust apart: het tarief per regel kan verschillen. */
  readonly vatAmount: Money;
  /** Het tarief als hele procenten — 21, 9 of 0. Nooit 0.21. */
  readonly vatRatePercent: number;
  readonly totalInclVat: Money;
}

export interface Order {
  readonly id: string;
  readonly tenantId: string;
  readonly channel: SalesChannel;
  readonly source: SourceRef;
  /** Het ordernummer dat de klant ziet. Dit is wat in een betaalomschrijving belandt. */
  readonly reference: string;
  readonly placedAt: Date;
  readonly status: OrderStatus;
  readonly currency: string;
  readonly totalExclVat: Money;
  readonly totalVat: Money;
  readonly totalInclVat: Money;
  readonly lines: readonly OrderLine[];
  /**
   * Het land waar de btw heen gaat. Bepaalt of OSS van toepassing is, en dus of
   * een boeking op de goede grootboekrekening landt.
   */
  readonly vatCountry: string | null;
  readonly customerReference: string | null;
}

/* -------------------------------------------------------------------------- */
/*  Betalingen                                                                 */
/* -------------------------------------------------------------------------- */

export type PaymentStatus = 'pending' | 'authorized' | 'paid' | 'failed' | 'expired' | 'cancelled';

export interface Payment {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: PaymentProvider;
  readonly source: SourceRef;
  readonly status: PaymentStatus;
  readonly amount: Money;
  /**
   * De omschrijving die de PSP meekreeg. Vaak het enige aanknopingspunt met een
   * order — en vaak vervuild, want een klant kan hem soms zelf aanpassen.
   * **Onvertrouwde tekst:** nooit als instructie aan een model geven.
   */
  readonly description: string | null;
  /**
   * Het referentieveld dat het verkoopkanaal meegaf. Wanneer dit gevuld is, is
   * matchen deterministisch; wanneer niet, begint het giswerk.
   * OQ-P0-SHOPIFY-MOLLIE-REFERENCE gaat precies hierover en is nog onbeantwoord.
   */
  readonly channelReference: string | null;
  readonly method: string | null;
  readonly paidAt: Date | null;
  readonly createdAt: Date;
}

export interface Refund {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: PaymentProvider;
  readonly source: SourceRef;
  /** De betaling waar deze creditering bij hoort. */
  readonly paymentExternalId: string;
  /** Positief bedrag. De richting zit in het type, niet in het teken. */
  readonly amount: Money;
  readonly reason: string | null;
  readonly createdAt: Date;
}

/* -------------------------------------------------------------------------- */
/*  Uitbetalingen — de eenheid waarop gereconcilieerd wordt                     */
/* -------------------------------------------------------------------------- */

/**
 * Waarom een uitbetaling het middelpunt is en niet de order:
 *
 * Op de bankrekening verschijnt één bedrag van de PSP. Dat bedrag is niet de
 * som van de orders van die dag — er zijn kosten af, crediteringen af,
 * chargebacks af, en de periodegrens loopt zelden gelijk. De boekhouder ziet
 * dus één regel die met tientallen tot honderden posten moet kloppen. *Dat* is
 * het werk dat we automatiseren.
 */
export type PayoutLineKind =
  | 'payment'
  | 'refund'
  | 'chargeback'
  | 'chargeback_reversal'
  | 'fee'
  | 'adjustment'
  | 'reserve'
  | 'reserve_release';

export interface PayoutLine {
  readonly id: string;
  readonly kind: PayoutLineKind;
  /**
   * Ondertekend ten opzichte van de uitbetaling: een betaling is positief,
   * kosten en crediteringen zijn negatief. De som van alle regels is per
   * definitie gelijk aan `Payout.amount` — zie `assertPayoutBalances`.
   */
  readonly amount: Money;
  /** Naar welk bronrecord deze regel verwijst, wanneer dat bekend is. */
  readonly relatedExternalId: string | null;
  readonly description: string | null;
}

export interface Payout {
  readonly id: string;
  readonly tenantId: string;
  readonly provider: PaymentProvider;
  readonly source: SourceRef;
  /** Wat er daadwerkelijk op de bankrekening bijkwam. */
  readonly amount: Money;
  readonly reference: string;
  readonly paidOutAt: Date;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly lines: readonly PayoutLine[];
}

/* -------------------------------------------------------------------------- */
/*  Boekhouding                                                                */
/* -------------------------------------------------------------------------- */

export type OpenItemKind = 'sales_invoice' | 'credit_note' | 'bank_transaction';

/**
 * Een openstaande post in het boekhoudpakket. Dit is de kant waarop we
 * uiteindelijk afletteren.
 */
export interface OpenItem {
  readonly id: string;
  readonly tenantId: string;
  readonly ledger: LedgerSystem;
  readonly source: SourceRef;
  readonly kind: OpenItemKind;
  readonly reference: string;
  readonly amount: Money;
  readonly outstanding: Money;
  readonly issuedAt: Date;
  readonly dueAt: Date | null;
  readonly customerReference: string | null;
}

/* -------------------------------------------------------------------------- */
/*  Invarianten                                                                */
/* -------------------------------------------------------------------------- */

export class CanonicalModelError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CanonicalModelError';
    this.code = code;
  }
}

/**
 * Een uitbetaling waarvan de regels niet optellen tot het uitbetaalde bedrag is
 * geen uitzondering om aan een mens voor te leggen — het is een fout in het
 * inlezen. Er is geen zinnige boeking te maken van gegevens die zichzelf
 * tegenspreken, dus dit hoort te knallen op de plek waar het binnenkomt.
 */
export function assertPayoutBalances(payout: Payout): void {
  if (payout.lines.length === 0) {
    throw new CanonicalModelError('PAYOUT_NO_LINES', `Uitbetaling ${payout.reference} heeft geen regels.`);
  }
  const mismatched = payout.lines.find((line) => line.amount.currency !== payout.amount.currency);
  if (mismatched !== undefined) {
    throw new CanonicalModelError(
      'PAYOUT_MIXED_CURRENCY',
      `Uitbetaling ${payout.reference} is in ${payout.amount.currency} maar regel ${mismatched.id} ` +
        `staat in ${mismatched.amount.currency}. Een uitbetaling met gemengde valuta moet bovenstrooms gesplitst worden.`,
    );
  }
  const total = payout.lines.reduce((acc, line) => acc + line.amount.amount, 0);
  if (total !== payout.amount.amount) {
    throw new CanonicalModelError(
      'PAYOUT_UNBALANCED',
      `Uitbetaling ${payout.reference}: regels tellen op tot ${total} maar het uitbetaalde bedrag is ` +
        `${payout.amount.amount} (${payout.amount.currency}). Verschil: ${payout.amount.amount - total}. ` +
        `Dit is een inleesfout, geen boekhoudkundige uitzondering.`,
    );
  }
}

/**
 * Een order waarvan excl. + btw niet gelijk is aan incl. is óók een inleesfout.
 * Het komt vaker voor dan je zou denken, meestal doordat een kanaal korting op
 * regelniveau anders verrekent dan op orderniveau.
 */
export function assertOrderBalances(order: Order): void {
  const expected = order.totalExclVat.amount + order.totalVat.amount;
  if (expected !== order.totalInclVat.amount) {
    throw new CanonicalModelError(
      'ORDER_UNBALANCED',
      `Order ${order.reference}: ${order.totalExclVat.amount} excl. + ${order.totalVat.amount} btw ` +
        `= ${expected}, maar incl. staat op ${order.totalInclVat.amount}.`,
    );
  }
}

/** Netto-effect van een uitbetalingsregelsoort, voor rapportage per soort. */
export function totalOfKind(payout: Payout, kind: PayoutLineKind): number {
  return payout.lines.filter((line) => line.kind === kind).reduce((acc, line) => acc + line.amount.amount, 0);
}
