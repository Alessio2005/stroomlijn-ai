/**
 * De vorm van een voorgestelde boeking.
 *
 * Dit bestand bestaat omdat `FinancialAction` tot nu toe alleen een *bedrag* en
 * een *samenvatting* droeg. Dat is genoeg om beleid op toe te passen, maar niet
 * genoeg om aan een boekhouder te laten zien wat er precies gaat gebeuren — en
 * al helemaal niet genoeg om het achteraf te kunnen verantwoorden. "€ 96,71 naar
 * Exact" is geen boeking; "€ 96,71 debet op dagboek BNK, € 96,71 credit op
 * 1600 tussenrekening, tegen factuur 20260042" is er wel een.
 *
 * Drie regels bepalen de vorm hieronder.
 *
 *  1. **Een boeking sluit, of hij bestaat niet.** `assertBookingBalances` gooit
 *     wanneer debet en credit niet gelijk zijn. Een half voorstel mag nooit in
 *     de wachtrij belanden: daar wordt het namelijk goedgekeurd, en dán pas
 *     geweigerd door Exact — met een uitzondering die niemand kan plaatsen.
 *  2. **De richting zit in de regel, niet in het teken van het bedrag.** Elk
 *     bedrag hier is positief. Een negatief bedrag met een `debit`-zijde is
 *     dubbelop en er is altijd wel iemand die het één keer te vaak omdraait.
 *  3. **De rekening draagt haar rol.** `accountRole` zegt of dit het dagboek of
 *     de tegenrekening is. Zonder dat is een boeking een lijst getallen waar de
 *     lezer zelf de betekenis bij moet verzinnen.
 *
 * Er staat hier bewust géén leverancier in. Een `BankBooking` is een *intentie*
 * in het canonieke model; hoe Exact Online daar een `BankEntry` van maakt, is
 * het probleem van de adapter en van niemand anders.
 */

import type { Money } from './money.js';
import { equals as moneyEquals, isPositive, formatMoney, sum, zero } from './money.js';
import type { Evidence } from './exceptions.js';

/* -------------------------------------------------------------------------- */
/*  Regels                                                                     */
/* -------------------------------------------------------------------------- */

export type BookingSide = 'debit' | 'credit';

/**
 * Waarvoor deze rekening in de boeking staat.
 *
 * Bewust een gesloten verzameling en geen vrije tekst: hierop wordt in de UI
 * gefilterd ("welk deel gaat naar de tussenrekening?") en dat moet telbaar zijn.
 */
export type BookingAccountRole =
  /** Het bankdagboek waarin de mutatie landt. */
  | 'bank_journal'
  /** De tussen-/tegenrekening waar het bedrag tegenaan geboekt wordt. */
  | 'suspense_gl';

export interface BookingLine {
  readonly side: BookingSide;
  readonly accountRole: BookingAccountRole;
  /** Dagboekcode of grootboeknummer, zoals de klant het in zijn pakket kent. */
  readonly account: string;
  /** Altijd positief. De richting zit in `side`. */
  readonly amount: Money;
  readonly description: string;
  /** De openstaande post die deze regel afletterd, wanneer die er is. */
  readonly openItemId: string | null;
  readonly openItemReference: string | null;
}

export interface BankBooking {
  readonly bankJournalCode: string;
  readonly suspenseGLAccount: string;
  /** `null` betekent: er is geen openstaande post gevonden om op af te letteren. */
  readonly matchedOpenItemId: string | null;
  readonly matchedOpenItemReference: string | null;
  readonly lines: readonly BookingLine[];
  /** Boekdatum als `YYYY-MM-DD`. Een datum en geen tijdstip: een boeking heeft geen uur. */
  readonly valueDate: string;
}

/* -------------------------------------------------------------------------- */
/*  Toelichting voor de mens die op 'akkoord' moet klikken                     */
/* -------------------------------------------------------------------------- */

/**
 * De vijf vragen die een goedkeurder stelt, in de volgorde waarin hij ze stelt.
 *
 * `risk` staat er niet voor de vorm. Een wachtrij die alleen vertelt wat er goed
 * gaat, leert de gebruiker binnen een week om zonder te lezen op akkoord te
 * klikken. Wat er misgaat als dit voorstel fout is, hoort in beeld te staan op
 * hetzelfde moment als de knop.
 */
export interface ProposalNarrative {
  readonly whatHappened: string;
  readonly why: string;
  readonly evidence: readonly Evidence[];
  readonly proposedAction: string;
  readonly risk: string;
}

/* -------------------------------------------------------------------------- */
/*  Invarianten                                                                */
/* -------------------------------------------------------------------------- */

export class BookingError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'BookingError';
    this.code = code;
  }
}

/** Het totaal van één zijde. Lege zijde geeft nul in de valuta van de boeking. */
export function bookingTotal(booking: BankBooking, side: BookingSide, currency: string): Money {
  const amounts = booking.lines.filter((line) => line.side === side).map((line) => line.amount);
  return amounts.length === 0 ? zero(currency) : sum(amounts, currency);
}

/**
 * De valuta van de boeking. Gemengde valuta is geen boeking maar een vraag om
 * een koers, en die verzinnen we niet — vandaar dat het hier knalt.
 */
export function bookingCurrency(booking: BankBooking): string {
  const first = booking.lines[0];
  if (first === undefined) {
    throw new BookingError('BOOKING_NO_LINES', 'Een boeking zonder regels boekt niets.');
  }
  const mixed = booking.lines.find((line) => line.amount.currency !== first.amount.currency);
  if (mixed !== undefined) {
    throw new BookingError(
      'BOOKING_MIXED_CURRENCY',
      `De boeking staat in ${first.amount.currency} maar een regel staat in ${mixed.amount.currency}. ` +
        `Omrekenen vraagt een koers, en welke koers op welk moment geldt is een boekhoudkundig besluit.`,
    );
  }
  return first.amount.currency;
}

/**
 * Controleert of het voorstel een boeking ís.
 *
 * Vier dingen, en alle vier omdat ze in de praktijk misgaan:
 *
 *  - geen regels → er valt niets te boeken;
 *  - gemengde valuta → zie boven;
 *  - een bedrag van nul of negatief → de richting is dubbel geadministreerd;
 *  - debet ≠ credit → Exact weigert dit, maar pas ná de goedkeuring. Dan is de
 *    gebruiker al akkoord gegaan met iets wat niet kon, en dat kost vertrouwen
 *    dat je niet terugkrijgt met een foutmelding.
 */
export function assertBookingBalances(booking: BankBooking): void {
  const currency = bookingCurrency(booking);

  const wrong = booking.lines.find((line) => !isPositive(line.amount));
  if (wrong !== undefined) {
    throw new BookingError(
      'BOOKING_NON_POSITIVE_LINE',
      `Regel op ${wrong.account} heeft bedrag ${formatMoney(wrong.amount)} ${wrong.amount.currency}. ` +
        `Elk bedrag in een boeking is positief; de richting hoort in 'side' te staan.`,
    );
  }

  const debit = bookingTotal(booking, 'debit', currency);
  const credit = bookingTotal(booking, 'credit', currency);
  if (!moneyEquals(debit, credit)) {
    throw new BookingError(
      'BOOKING_UNBALANCED',
      `De boeking sluit niet: debet ${formatMoney(debit)} tegen credit ${formatMoney(credit)} ${currency}. ` +
        `Verschil ${debit.amount - credit.amount} minor units. Een voorstel dat niet sluit hoort de ` +
        `wachtrij niet te halen — daar wordt het goedgekeurd en pas daarna geweigerd.`,
    );
  }
}

/** Het bedrag waar de boeking over gaat: het totaal van de debetzijde. */
export function bookingAmount(booking: BankBooking): Money {
  return bookingTotal(booking, 'debit', bookingCurrency(booking));
}
