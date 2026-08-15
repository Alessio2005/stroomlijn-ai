/**
 * De brug van uitzondering naar voorstel.
 *
 * Tot dit bestand bestond, eindigde de keten halverwege. De matching-engine
 * stelde vast wat er aan de hand was, de uitzonderingen belandden netjes in de
 * database, en daar hield het op: er kwam geen voorstel uit, dus er stond geen
 * knop in de wachtrij, dus er gebeurde niets. Een uitzondering zónder voorstel
 * is een klacht, geen product — de klant kon net zo goed een export naar Excel
 * hebben gekregen.
 *
 * Dit bestand vertaalt een reconciliatie-uitkomst naar een `FinancialAction` die
 * langs beleid kan. Het is **puur**: geen database, geen connector, geen klok
 * behalve de meegegeven `now`. Dat is geen dogma maar een testbaarheidseis — dit
 * is de code die bepaalt op welke grootboekrekening het geld van een klant
 * belandt, en die wil je in milliseconden kunnen controleren.
 *
 * Twee uitkomsten worden hier ondersteund, en ze verschillen op precies één punt:
 * of er een openstaande post is om tegenaan te boeken.
 *
 *  - **EXACT_MATCH** — de betaling hoort aantoonbaar bij factuur X. Het voorstel
 *    boekt de bank en zet de tegenboeking op de tussenrekening, mét de factuur
 *    erbij zodat het afletteren erna een administratieve handeling is en geen
 *    zoektocht.
 *  - **PAYMENT_WITHOUT_OPEN_ITEM** — er is geld binnen waar geen factuur bij
 *    hoort. Het voorstel boekt hetzelfde bedrag naar de tussenrekening, en de
 *    toelichting zegt met zoveel woorden dat er niets afgeletterd wordt en dat
 *    dit later met de hand moet.
 *
 * **Waarom beide `book_bank_transaction` zijn en niet `reconcile_payment`.**
 * Afletteren kan Exact Online alleen via de XML-API (ADR-P4-002); de REST-API
 * die wij gebruiken kent alleen bankboekingen. Een voorstel van het soort
 * `reconcile_payment` maken zou een belofte zijn die de connector niet kan
 * waarmaken — de goedkeurder klikt akkoord en de worker meldt daarna dat het
 * niet ondersteund wordt. Het voorstel zegt daarom wat er écht gebeurt, en de
 * toelichting zegt wat er níet gebeurt.
 */

import type { Money } from './money.js';
import { formatMoneyHuman, isPositive } from './money.js';
import type { LedgerSystem, OpenItem, Payment, Payout } from './canonical.js';
import type { Evidence } from './exceptions.js';
import { evidence, moneyEvidence } from './exceptions.js';
import type { MatchResult } from './matching.js';
import type { BankBooking, BookingLine, ProposalNarrative } from './booking.js';
import { assertBookingBalances, BookingError } from './booking.js';
import type { FinancialAction } from './policy.js';
import { proposalIdempotencyKey } from './execution.js';

/* -------------------------------------------------------------------------- */
/*  Wat er binnenkomt                                                          */
/* -------------------------------------------------------------------------- */

/**
 * De twee reconciliatie-uitkomsten waar een voorstel uit volgt.
 *
 * Bewust een gesloten verzameling, net als `ExceptionCode`: een nieuw soort
 * voorstel is een productbeslissing en hoort hier zichtbaar bij te komen.
 */
export type ProposalTrigger =
  /** De betaling matcht deterministisch op een openstaande post. */
  | 'EXACT_MATCH'
  /** Er is geld binnengekomen waar geen openstaande post bij hoort. */
  | 'PAYMENT_WITHOUT_OPEN_ITEM';

/**
 * De boekingsinstellingen van de tenant.
 *
 * Deze twee waarden hebben **geen standaard**. Ze volgen uit het rekeningschema
 * van de klant, en boeken op een rekening die wij verzonnen hebben is erger dan
 * niet boeken. `buildProposal` gooit dan ook wanneer ze ontbreken; de
 * aanroepende laag hoort dat op te vangen als "nog niet ingericht" en niet als
 * "iets ging stuk".
 */
export interface TenantBookingSettings {
  readonly ledger: LedgerSystem;
  readonly bankJournalCode: string;
  readonly suspenseGLAccount: string;
}

/**
 * De toestand zoals wij hem zagen op het moment van voorstellen.
 *
 * Dit is geen logging maar functionaliteit: de worker hervalideert vlak vóór het
 * boeken tegen deze momentopname. Zonder vastgelegd te hebben wát we verwachtten
 * aan te treffen, is "het bedrag is veranderd" niet aan te tonen en wordt de
 * hervalidatie een formaliteit.
 */
export interface ProposalSnapshot {
  readonly capturedAt: string;
  readonly paymentId: string;
  readonly paymentExternalId: string;
  readonly paymentStatus: string;
  readonly paymentAmount: { readonly amount: number; readonly currency: string };
  readonly paidAt: string | null;
  readonly payoutId: string;
  readonly payoutReference: string;
  readonly settlementLineId: string | null;
  readonly openItemId: string | null;
  readonly openItemReference: string | null;
  readonly openItemOutstanding: { readonly amount: number; readonly currency: string } | null;
  readonly matchTier: string | null;
  readonly matchRules: readonly string[];
}

export interface ProposalInput {
  readonly tenantId: string;
  readonly trigger: ProposalTrigger;
  readonly payment: Payment;
  readonly payout: Payout;
  /** Verplicht bij EXACT_MATCH, moet `null` zijn bij PAYMENT_WITHOUT_OPEN_ITEM. */
  readonly openItem: OpenItem | null;
  readonly match: MatchResult<OpenItem> | null;
  /** De uitzondering waar dit uit voortkomt, wanneer er een is. Alleen voor herkomst. */
  readonly exceptionId: string | null;
  /** De regel op de uitbetaling die deze betaling droeg, wanneer bekend. */
  readonly settlementLineId: string | null;
  readonly settings: TenantBookingSettings;
  readonly now?: Date;
}

/* -------------------------------------------------------------------------- */
/*  Wat eruit komt                                                             */
/* -------------------------------------------------------------------------- */

export interface Proposal {
  readonly trigger: ProposalTrigger;
  readonly action: FinancialAction;
  /** Deterministisch afgeleid. Twee keer voorstellen levert dezelfde sleutel op. */
  readonly idempotencyKey: string;
  /**
   * Wat de hervalidatie moet aantreffen. `null` betekent: deze actie heeft geen
   * externe voorwaarde — er is geen openstaande post om tegen te toetsen.
   */
  readonly expectedOutstanding: Money | null;
  readonly exceptionId: string | null;
  readonly snapshot: ProposalSnapshot;
}

export class ProposalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProposalError';
    this.code = code;
  }
}

/* -------------------------------------------------------------------------- */
/*  Hulpstukken                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Een verwijzing naar het onderwerp die **revisies overleeft**.
 *
 * Niet `payment.id`: elke revisie van een betaling is een nieuwe rij met een
 * nieuw id, en dan zou een bijgewerkte omschrijving een tweede voorstel voor
 * hetzelfde geld opleveren. Het externe id van de PSP verandert niet.
 */
export function subjectRefFor(payment: Payment): string {
  return `payment:${payment.provider}:${payment.source.externalId}`;
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function requireSettings(settings: TenantBookingSettings): void {
  if (settings.bankJournalCode.trim() === '' || settings.suspenseGLAccount.trim() === '') {
    throw new ProposalError(
      'BOOKING_SETTINGS_INCOMPLETE',
      'Er is geen bankdagboek en/of tegenrekening ingesteld. Die twee volgen uit het rekeningschema van ' +
        'de klant en hebben geen zinnige standaard — boeken op een rekening die wij verzonnen hebben is ' +
        'erger dan niet boeken. Er wordt daarom geen voorstel gemaakt tot dit is ingericht.',
    );
  }
}

function commonEvidence(input: ProposalInput): Evidence[] {
  const { payment, payout } = input;
  return [
    moneyEvidence('Ontvangen bedrag', payment.amount),
    evidence('Betaald op', (payment.paidAt ?? payment.createdAt).toISOString().slice(0, 10)),
    evidence('Betaalkenmerk', payment.source.externalId),
    evidence('Omschrijving', payment.description ?? '(leeg)'),
    evidence('Kanaalreferentie', payment.channelReference ?? '(leeg)'),
    evidence('Uitbetaling', payout.reference),
    moneyEvidence('Uitbetaald op de bank', payout.amount),
  ];
}

function snapshotOf(input: ProposalInput, now: Date): ProposalSnapshot {
  const { payment, payout, openItem, match } = input;
  return Object.freeze({
    capturedAt: now.toISOString(),
    paymentId: payment.id,
    paymentExternalId: payment.source.externalId,
    paymentStatus: payment.status,
    paymentAmount: { amount: payment.amount.amount, currency: payment.amount.currency },
    paidAt: payment.paidAt === null ? null : payment.paidAt.toISOString(),
    payoutId: payout.id,
    payoutReference: payout.reference,
    settlementLineId: input.settlementLineId,
    openItemId: openItem?.id ?? null,
    openItemReference: openItem?.reference ?? null,
    openItemOutstanding:
      openItem === null || openItem === undefined
        ? null
        : { amount: openItem.outstanding.amount, currency: openItem.outstanding.currency },
    matchTier: match?.tier ?? null,
    matchRules: Object.freeze([...(match?.rules ?? [])]),
  });
}

/* -------------------------------------------------------------------------- */
/*  CODE 1 — EXACT_MATCH                                                       */
/* -------------------------------------------------------------------------- */

/**
 * De betaling hoort aantoonbaar bij een openstaande post.
 *
 * De boeking heeft twee regels en niet één, ook al maakt de Exact-adapter er
 * uiteindelijk één bankboekingsregel van. Dat is bewust: wat de goedkeurder ziet
 * moet een boeking zijn die sluit, met een debet- en een creditkant, want dat is
 * de taal waarin hij denkt. Eén regel met een teken eraan is een programmeursvorm.
 */
function bookingForExactMatch(input: ProposalInput, openItem: OpenItem, now: Date): BankBooking {
  const { payment, settings } = input;
  const lines: BookingLine[] = [
    {
      side: 'debit',
      accountRole: 'bank_journal',
      account: settings.bankJournalCode,
      amount: payment.amount,
      description: `Ontvangst ${payment.source.externalId} via ${payment.provider}`,
      openItemId: null,
      openItemReference: null,
    },
    {
      side: 'credit',
      accountRole: 'suspense_gl',
      account: settings.suspenseGLAccount,
      amount: payment.amount,
      description: `Tegenboeking factuur ${openItem.reference}`,
      openItemId: openItem.id,
      openItemReference: openItem.reference,
    },
  ];

  return Object.freeze({
    bankJournalCode: settings.bankJournalCode,
    suspenseGLAccount: settings.suspenseGLAccount,
    matchedOpenItemId: openItem.id,
    matchedOpenItemReference: openItem.reference,
    lines: Object.freeze(lines),
    valueDate: isoDate(payment.paidAt ?? payment.createdAt ?? now),
  });
}

function narrativeForExactMatch(input: ProposalInput, openItem: OpenItem): ProposalNarrative {
  const { payment, match, settings } = input;
  const rules = match?.rules ?? [];

  return Object.freeze({
    whatHappened:
      `Er is ${formatMoneyHuman(payment.amount)} binnengekomen dat exact aansluit op factuur ` +
      `${openItem.reference}. Het bedrag stond nog volledig open.`,
    why:
      rules.length === 0
        ? 'De koppeling is vastgesteld op bedrag en factuurnummer.'
        : `De koppeling is vastgesteld op ${rules.join(', ')}. Er is geen schatting gebruikt: elke regel ` +
          `die hier staat, vuurde of vuurde niet — er zit geen betrouwbaarheidsgetal tussen.`,
    evidence: Object.freeze([
      ...commonEvidence(input),
      evidence('Openstaande post', openItem.reference),
      moneyEvidence('Openstaand bedrag', openItem.outstanding),
      evidence('Gematcht op', rules.length === 0 ? '(geen regels vastgelegd)' : rules.join(', ')),
      ...(match?.explanations ?? []).map((item) => evidence(item.rule, item.detail)),
    ]),
    proposedAction:
      `Bankboeking in dagboek ${settings.bankJournalCode}: ${formatMoneyHuman(payment.amount)} debet op de ` +
      `bank, ${formatMoneyHuman(payment.amount)} credit op tegenrekening ${settings.suspenseGLAccount}, met ` +
      `factuur ${openItem.reference} als kenmerk. Het daadwerkelijk afletteren van de factuur gebeurt ` +
      `hierna in Exact — de REST-koppeling kan bankboekingen maken maar niet afletteren (ADR-P4-002).`,
    risk:
      `Als deze koppeling fout is, staat de ontvangst op de tussenrekening met een verwijzing naar de ` +
      `verkeerde factuur. Dat is zichtbaar en met een tegenboeking te herstellen, maar factuur ` +
      `${openItem.reference} blijft dan ten onrechte openstaan richting de klant. Vlak vóór het boeken ` +
      `controleert Stroomlijn nog of er ${formatMoneyHuman(openItem.outstanding)} openstaat; is dat ` +
      `inmiddels anders, dan gaat het voorstel niet door en krijgt u het opnieuw voorgelegd.`,
  });
}

/* -------------------------------------------------------------------------- */
/*  CODE 2 — PAYMENT_WITHOUT_OPEN_ITEM                                         */
/* -------------------------------------------------------------------------- */

/**
 * Er is geld binnen waar geen factuur bij hoort.
 *
 * De boeking is dezelfde vorm, maar zonder openstaande post aan de creditkant.
 * De toelichting zegt dat met zoveel woorden — dit is precies het geval waarin
 * "akkoord" níet betekent dat er iets is afgehandeld, en dat mag de gebruiker
 * niet zelf hoeven af te leiden.
 */
function bookingForUnmatched(input: ProposalInput, now: Date): BankBooking {
  const { payment, settings } = input;
  const lines: BookingLine[] = [
    {
      side: 'debit',
      accountRole: 'bank_journal',
      account: settings.bankJournalCode,
      amount: payment.amount,
      description: `Ontvangst ${payment.source.externalId} via ${payment.provider} (geen factuur gevonden)`,
      openItemId: null,
      openItemReference: null,
    },
    {
      side: 'credit',
      accountRole: 'suspense_gl',
      account: settings.suspenseGLAccount,
      amount: payment.amount,
      description: `Nog te verklaren ontvangst — handmatig af te letteren`,
      openItemId: null,
      openItemReference: null,
    },
  ];

  return Object.freeze({
    bankJournalCode: settings.bankJournalCode,
    suspenseGLAccount: settings.suspenseGLAccount,
    matchedOpenItemId: null,
    matchedOpenItemReference: null,
    lines: Object.freeze(lines),
    valueDate: isoDate(payment.paidAt ?? payment.createdAt ?? now),
  });
}

function narrativeForUnmatched(input: ProposalInput): ProposalNarrative {
  const { payment, settings } = input;

  return Object.freeze({
    whatHappened:
      `Er is ${formatMoneyHuman(payment.amount)} binnengekomen via ${payment.provider}, maar er staat in ` +
      `de boekhouding geen post open waar dit bedrag op afgeletterd kan worden.`,
    why:
      'Geen enkele openstaande post kwam overeen op factuurnummer of bedrag. In de praktijk betekent dat ' +
      'meestal één van drie dingen: de factuur is nog niet aangemaakt, hij is al handmatig afgeboekt, of ' +
      'de betaling draagt geen herkenbaar kenmerk. Er is bewust niet geraden — een verkeerde koppeling is ' +
      'stiller en schadelijker dan geen koppeling.',
    evidence: Object.freeze([
      ...commonEvidence(input),
      evidence('Openstaande post gevonden', 'Nee'),
      evidence('Tegenrekening', settings.suspenseGLAccount),
    ]),
    proposedAction:
      `Bankboeking in dagboek ${settings.bankJournalCode}: ${formatMoneyHuman(payment.amount)} debet op de ` +
      `bank, ${formatMoneyHuman(payment.amount)} credit op tussenrekening ${settings.suspenseGLAccount}. ` +
      `Er wordt géén factuur afgeletterd — dat kan niet, want er is er geen. Na akkoord staat het bedrag ` +
      `op de tussenrekening en moet het daar later met de hand van af, zodra duidelijk is waar het bij hoort.`,
    risk:
      `Het saldo van tussenrekening ${settings.suspenseGLAccount} loopt op zolang deze ontvangsten niet ` +
      `verklaard zijn. Dat is geen fout maar wel werk dat blijft liggen, en bij de periodeafsluiting moet ` +
      `de rekening leeg zijn. Niets boeken is hier het alternatief, en dan sluit het bankafschrift niet ` +
      `aan — dat is de duurdere van de twee.`,
  });
}

/* -------------------------------------------------------------------------- */
/*  De brug                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Zet één reconciliatie-uitkomst om in een voorstel.
 *
 * Gooit een `ProposalError` wanneer er geen voorstel te maken valt. Dat is geen
 * defensief programmeren maar de bedoeling: de aanroeper hoort het verschil te
 * zien tussen "er is niets voor te stellen" en "er is per ongeluk niets
 * voorgesteld". De eerste is een toestand met een uitleg, de tweede is een bug.
 */
export function buildProposal(input: ProposalInput): Proposal {
  const now = input.now ?? new Date();
  const { payment, settings } = input;

  requireSettings(settings);

  if (!isPositive(payment.amount)) {
    throw new ProposalError(
      'NON_POSITIVE_PAYMENT',
      `De betaling staat op ${payment.amount.amount} ${payment.amount.currency}. Een voorstel met een ` +
        `bedrag van nul of negatief hoort niet te bestaan: de richting van een boeking zit in het soort ` +
        `actie, niet in het teken van het bedrag.`,
    );
  }

  const booking =
    input.trigger === 'EXACT_MATCH'
      ? bookingForExactMatch(input, requireOpenItem(input), now)
      : bookingForUnmatched(input, now);

  const narrative =
    input.trigger === 'EXACT_MATCH'
      ? narrativeForExactMatch(input, requireOpenItem(input))
      : narrativeForUnmatched(input);

  // Sluit de boeking? Zo nee, dan stopt het hier en niet bij de goedkeurder.
  try {
    assertBookingBalances(booking);
  } catch (error) {
    if (error instanceof BookingError) {
      throw new ProposalError(error.code, error.message);
    }
    throw error;
  }

  // Het doel. Bij een match is dat het factuurnummer, want daarop hervalideert
  // de worker (`findReceivableByInvoiceNumber`). Zonder match is er geen doel,
  // en dan is een lege resource eerlijker dan een verzonnen kenmerk.
  const targetResource = booking.matchedOpenItemReference ?? '';

  const summary =
    input.trigger === 'EXACT_MATCH'
      ? `Bankboeking ${formatMoneyHuman(payment.amount)} tegen factuur ${booking.matchedOpenItemReference ?? ''}`
      : `Bankboeking ${formatMoneyHuman(payment.amount)} naar tussenrekening ${settings.suspenseGLAccount} ` +
        `(geen factuur gevonden)`;

  const basis: string[] = [
    `trigger:${input.trigger}`,
    ...(input.match === null ? [] : [`tier:${input.match.tier}`]),
    ...(input.match?.rules ?? []).map((rule) => `rule:${rule}`),
    `payout:${input.payout.reference}`,
  ];

  const action: FinancialAction = Object.freeze({
    kind: 'book_bank_transaction' as const,
    tenantId: input.tenantId,
    target: Object.freeze({ system: settings.ledger, resource: targetResource }),
    amount: payment.amount,
    basis: Object.freeze(basis),
    summary,
    // Een bankboeking is met een tegenboeking terug te draaien. Dat maakt hem
    // niet vrijblijvend — in begeleide modus gaat hij nog steeds langs een mens —
    // maar `irreversible` moet waar zijn wat het beweert, anders is POL-003
    // decoratie.
    irreversible: false,
    booking,
    narrative,
  });

  const idempotencyKey = proposalIdempotencyKey({
    tenantId: input.tenantId,
    subjectRef: subjectRefFor(payment),
    actionKind: action.kind,
    amount: action.amount,
    targetId: targetResource,
  });

  return Object.freeze({
    trigger: input.trigger,
    action,
    idempotencyKey,
    // Alleen bij een match is er iets om tegen te hervalideren. Bij een
    // onbekende ontvangst een verwachting verzinnen zou de hervalidatie laten
    // slagen op een aanname, en dat is erger dan hem overslaan.
    expectedOutstanding: input.trigger === 'EXACT_MATCH' ? requireOpenItem(input).outstanding : null,
    exceptionId: input.exceptionId,
    snapshot: snapshotOf(input, now),
  });
}

function requireOpenItem(input: ProposalInput): OpenItem {
  if (input.openItem === null) {
    throw new ProposalError(
      'MISSING_OPEN_ITEM',
      'EXACT_MATCH zonder openstaande post. Een match zonder tegenhanger is geen match.',
    );
  }
  return input.openItem;
}
