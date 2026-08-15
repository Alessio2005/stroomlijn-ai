import { describe, expect, it } from 'vitest';
import type { OpenItem, Payment, Payout } from '../src/canonical.js';
import { matchPaymentToOpenItem } from '../src/matching.js';
import { money, parseMoney } from '../src/money.js';
import { assertBookingBalances, bookingTotal, BookingError } from '../src/booking.js';
import { proposalIdempotencyKey } from '../src/execution.js';
import { PolicyEngine } from '../src/policy.js';
import { ProposalError, buildProposal, subjectRefFor, type ProposalInput } from '../src/proposals.js';

/**
 * Gouden tests voor de brug van uitzondering naar voorstel.
 *
 * Wat hier bewezen wordt is niet dat er een voorstel uitkomt — dat is het
 * makkelijke deel. Het gaat om drie eigenschappen waar echt geld aan hangt:
 *
 *  1. **De boeking sluit.** Debet en credit zijn gelijk, in één valuta, met
 *     positieve bedragen. Een voorstel dat niet sluit zou pas door Exact
 *     geweigerd worden — ná de goedkeuring, als de gebruiker al akkoord is
 *     gegaan met iets wat niet kon.
 *  2. **De sleutel is deterministisch en onderscheidend.** Twee keer hetzelfde
 *     voorstel levert dezelfde sleutel op (geen dubbele boeking), maar twee
 *     verschillende betalingen van hetzelfde bedrag niet (geen verdwenen
 *     boeking). Die tweede eis is de reden dat de standaardsleutel hier niet
 *     volstond.
 *  3. **Er wordt niet geraden.** Zonder dagboek en tegenrekening komt er geen
 *     voorstel, en een EXACT_MATCH zonder openstaande post is een fout en geen
 *     lege boeking.
 */

const RETRIEVED = new Date('2026-03-01T10:00:00Z');
const TENANT = '11111111-1111-1111-1111-111111111111';
const NOW = new Date('2026-03-02T08:00:00Z');

const SETTINGS = {
  ledger: 'exactonline' as const,
  bankJournalCode: '90',
  suspenseGLAccount: '1600',
};

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay-1',
    tenantId: TENANT,
    provider: 'mollie',
    source: { system: 'mollie', externalId: 'tr_abc123', retrievedAt: RETRIEVED },
    status: 'paid',
    amount: parseMoney('121.00', 'EUR'),
    description: 'Bestelling F2026-1023',
    channelReference: 'F2026-1023',
    method: 'ideal',
    paidAt: new Date('2026-03-01T09:30:00Z'),
    createdAt: new Date('2026-03-01T09:29:00Z'),
    ...overrides,
  };
}

function openItem(overrides: Partial<OpenItem> = {}): OpenItem {
  return {
    id: 'item-1',
    tenantId: TENANT,
    ledger: 'exactonline',
    source: { system: 'exactonline', externalId: 'guid-1', retrievedAt: RETRIEVED },
    kind: 'sales_invoice',
    reference: 'F2026-1023',
    amount: parseMoney('121.00', 'EUR'),
    outstanding: parseMoney('121.00', 'EUR'),
    issuedAt: new Date('2026-02-28T09:00:00Z'),
    dueAt: null,
    customerReference: null,
    ...overrides,
  };
}

function payout(overrides: Partial<Payout> = {}): Payout {
  return {
    id: 'payout-1',
    tenantId: TENANT,
    provider: 'mollie',
    source: { system: 'mollie', externalId: 'stl_1', retrievedAt: RETRIEVED },
    amount: parseMoney('118.10', 'EUR'),
    reference: '1234567.2603.01',
    paidOutAt: new Date('2026-03-02T04:00:00Z'),
    periodStart: null,
    periodEnd: null,
    lines: [
      {
        id: 'line-1',
        kind: 'payment',
        amount: parseMoney('121.00', 'EUR'),
        relatedExternalId: 'tr_abc123',
        description: null,
      },
      { id: 'line-2', kind: 'fee', amount: parseMoney('-2.90', 'EUR'), relatedExternalId: null, description: 'Kosten' },
    ],
    ...overrides,
  };
}

function exactMatchInput(overrides: Partial<ProposalInput> = {}): ProposalInput {
  const item = openItem();
  const pay = payment();
  return {
    tenantId: TENANT,
    trigger: 'EXACT_MATCH',
    payment: pay,
    payout: payout(),
    openItem: item,
    match: matchPaymentToOpenItem(pay, [item]),
    exceptionId: null,
    settlementLineId: 'line-1',
    settings: SETTINGS,
    now: NOW,
    ...overrides,
  };
}

function unmatchedInput(overrides: Partial<ProposalInput> = {}): ProposalInput {
  const pay = payment({ channelReference: null, description: 'iDEAL betaling' });
  return {
    tenantId: TENANT,
    trigger: 'PAYMENT_WITHOUT_OPEN_ITEM',
    payment: pay,
    payout: payout(),
    openItem: null,
    match: matchPaymentToOpenItem(pay, []),
    exceptionId: '22222222-2222-2222-2222-222222222222',
    settlementLineId: 'line-1',
    settings: SETTINGS,
    now: NOW,
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*  CODE 1 — EXACT_MATCH                                                       */
/* -------------------------------------------------------------------------- */

describe('CODE 1 — EXACT_MATCH wordt een bankboeking', () => {
  it('levert een book_bank_transaction op het ingestelde grootboek', () => {
    const proposal = buildProposal(exactMatchInput());

    expect(proposal.trigger).toBe('EXACT_MATCH');
    expect(proposal.action.kind).toBe('book_bank_transaction');
    expect(proposal.action.tenantId).toBe(TENANT);
    expect(proposal.action.amount).toEqual(money(12_100, 'EUR'));
    expect(proposal.action.target).toEqual({ system: 'exactonline', resource: 'F2026-1023' });
  });

  it('draagt het dagboek, de tegenrekening en de gematchte post in de boeking', () => {
    const booking = buildProposal(exactMatchInput()).action.booking;
    if (booking === undefined) throw new Error('voorstel zonder boeking');

    expect(booking.bankJournalCode).toBe('90');
    expect(booking.suspenseGLAccount).toBe('1600');
    expect(booking.matchedOpenItemId).toBe('item-1');
    expect(booking.matchedOpenItemReference).toBe('F2026-1023');
  });

  it('boekt debet op de bank en credit op de tegenrekening', () => {
    const booking = buildProposal(exactMatchInput()).action.booking;
    if (booking === undefined) throw new Error('voorstel zonder boeking');

    const debit = booking.lines.filter((line) => line.side === 'debit');
    const credit = booking.lines.filter((line) => line.side === 'credit');

    expect(debit).toHaveLength(1);
    expect(debit[0]?.accountRole).toBe('bank_journal');
    expect(debit[0]?.account).toBe('90');

    expect(credit).toHaveLength(1);
    expect(credit[0]?.accountRole).toBe('suspense_gl');
    expect(credit[0]?.account).toBe('1600');
    // De creditregel draagt de factuur; zonder dat is achteraf niet te zien
    // waarvoor er tegengeboekt is.
    expect(credit[0]?.openItemReference).toBe('F2026-1023');
  });

  it('sluit: debet is gelijk aan credit', () => {
    const booking = buildProposal(exactMatchInput()).action.booking;
    if (booking === undefined) throw new Error('voorstel zonder boeking');

    expect(() => assertBookingBalances(booking)).not.toThrow();
    expect(bookingTotal(booking, 'debit', 'EUR')).toEqual(bookingTotal(booking, 'credit', 'EUR'));
    expect(bookingTotal(booking, 'debit', 'EUR')).toEqual(money(12_100, 'EUR'));
  });

  it('legt het openstaande bedrag vast zodat de worker kan hervalideren', () => {
    // Zonder vastgelegd te hebben wát we verwachtten aan te treffen, is "het
    // bedrag is veranderd" niet aan te tonen en is de hervalidatie een
    // formaliteit.
    const proposal = buildProposal(exactMatchInput());
    expect(proposal.expectedOutstanding).toEqual(money(12_100, 'EUR'));
  });

  it('neemt een momentopname van de toestand mee', () => {
    const { snapshot } = buildProposal(exactMatchInput());

    expect(snapshot.paymentExternalId).toBe('tr_abc123');
    expect(snapshot.paymentStatus).toBe('paid');
    expect(snapshot.openItemReference).toBe('F2026-1023');
    expect(snapshot.openItemOutstanding).toEqual({ amount: 12_100, currency: 'EUR' });
    expect(snapshot.payoutReference).toBe('1234567.2603.01');
    expect(snapshot.settlementLineId).toBe('line-1');
    expect(snapshot.matchTier).toBe('exact');
    expect(snapshot.capturedAt).toBe(NOW.toISOString());
  });

  it('draagt de vijf velden die de goedkeurder nodig heeft', () => {
    const narrative = buildProposal(exactMatchInput()).action.narrative;
    if (narrative === undefined) throw new Error('voorstel zonder toelichting');

    expect(narrative.whatHappened).toContain('F2026-1023');
    expect(narrative.why).toContain('REF_EXACT');
    expect(narrative.proposedAction).toContain('dagboek 90');
    expect(narrative.proposedAction).toContain('1600');
    // Het risico staat er niet voor de vorm: een wachtrij die alleen vertelt wat
    // er goed gaat, leert de gebruiker om zonder te lezen te klikken.
    expect(narrative.risk).not.toBe('');
    expect(narrative.evidence.length).toBeGreaterThan(3);
  });

  it('zegt met zoveel woorden dat het afletteren hierna nog moet gebeuren', () => {
    // De REST-koppeling kan bankboekingen maken maar niet afletteren
    // (ADR-P4-002). Dat verzwijgen zou een belofte zijn die de connector niet
    // waarmaakt.
    const narrative = buildProposal(exactMatchInput()).action.narrative;
    expect(narrative?.proposedAction).toMatch(/afletteren/i);
  });

  it('gaat in begeleide modus langs een mens', () => {
    const proposal = buildProposal(exactMatchInput());
    const decision = new PolicyEngine().decide(proposal.action);

    expect(decision.outcome).toBe('require_approval');
    expect(decision.ruleId).toBe('POL-005-supervised-mode');
  });
});

/* -------------------------------------------------------------------------- */
/*  CODE 2 — PAYMENT_WITHOUT_OPEN_ITEM                                         */
/* -------------------------------------------------------------------------- */

describe('CODE 2 — betaling zonder openstaande post', () => {
  it('boekt het volledige bedrag naar de tussenrekening', () => {
    const booking = buildProposal(unmatchedInput()).action.booking;
    if (booking === undefined) throw new Error('voorstel zonder boeking');

    expect(booking.matchedOpenItemId).toBeNull();
    expect(booking.matchedOpenItemReference).toBeNull();

    const credit = booking.lines.filter((line) => line.side === 'credit');
    expect(credit).toHaveLength(1);
    expect(credit[0]?.account).toBe('1600');
    expect(credit[0]?.amount).toEqual(money(12_100, 'EUR'));
    expect(credit[0]?.openItemId).toBeNull();
  });

  it('sluit ook zonder openstaande post', () => {
    const booking = buildProposal(unmatchedInput()).action.booking;
    if (booking === undefined) throw new Error('voorstel zonder boeking');
    expect(() => assertBookingBalances(booking)).not.toThrow();
  });

  it('heeft geen doelresource, want er is geen factuur', () => {
    const proposal = buildProposal(unmatchedInput());
    expect(proposal.action.target.resource).toBe('');
  });

  it('hervalideert nergens op — een verwachting verzinnen zou erger zijn', () => {
    // Bij een onbekende ontvangst een verwacht openstaand bedrag opgeven, zou de
    // hervalidatie laten slagen op een aanname. Dan is hij een formaliteit.
    const proposal = buildProposal(unmatchedInput());
    expect(proposal.expectedOutstanding).toBeNull();
  });

  it('zegt in de toelichting dat er geen factuur gevonden is', () => {
    const narrative = buildProposal(unmatchedInput()).action.narrative;
    if (narrative === undefined) throw new Error('voorstel zonder toelichting');

    expect(narrative.whatHappened).toMatch(/geen post open/i);
    expect(narrative.proposedAction).toMatch(/géén factuur afgeletterd|geen factuur afgeletterd/i);
    expect(narrative.proposedAction).toMatch(/tussenrekening 1600/);
    // De gebruiker moet niet zelf hoeven afleiden dat "akkoord" hier niet
    // betekent dat er iets is afgehandeld.
    expect(narrative.proposedAction).toMatch(/met de hand/i);
  });

  it('benoemt dat de tussenrekening oploopt als risico', () => {
    const narrative = buildProposal(unmatchedInput()).action.narrative;
    expect(narrative?.risk).toMatch(/1600/);
    expect(narrative?.risk).toMatch(/periodeafsluiting/i);
  });

  it('blijft verwijzen naar de uitzondering waar het uit voortkomt', () => {
    const proposal = buildProposal(unmatchedInput());
    expect(proposal.exceptionId).toBe('22222222-2222-2222-2222-222222222222');
  });

  it('gaat in begeleide modus langs een mens', () => {
    const decision = new PolicyEngine().decide(buildProposal(unmatchedInput()).action);
    expect(decision.outcome).toBe('require_approval');
  });
});

/* -------------------------------------------------------------------------- */
/*  Idempotentie                                                               */
/* -------------------------------------------------------------------------- */

describe('Idempotentie van voorstellen', () => {
  it('geeft twee keer dezelfde uitkomst dezelfde sleutel', () => {
    // Dit is de eigenschap die een dubbele boeking tegenhoudt: de reconciliatie
    // draait opnieuw na een crash en er ontstaat geen tweede voorstel.
    const first = buildProposal(exactMatchInput());
    const second = buildProposal(exactMatchInput({ now: new Date('2026-06-01T00:00:00Z') }));
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
  });

  it('overleeft een nieuwe revisie van dezelfde betaling', () => {
    // `canonical_payments` maakt van elke revisie een nieuwe rij met een nieuw
    // id. Zat dat id in de sleutel, dan zou een bijgewerkte omschrijving een
    // tweede voorstel voor hetzelfde geld opleveren — en in begeleide modus
    // staan er dan twee goed te keuren kaarten voor één betaling.
    const base = exactMatchInput();
    const revised = exactMatchInput({
      payment: payment({ id: 'pay-1-rev2', description: 'Bestelling F2026-1023 (bijgewerkt)' }),
    });
    expect(buildProposal(revised).idempotencyKey).toBe(buildProposal(base).idempotencyKey);
  });

  it('geeft twee verschillende onbekende betalingen van hetzelfde bedrag verschillende sleutels', () => {
    // Precies de reden dat `idempotencyKeyFor` hier niet volstaat: zonder
    // doelresource zouden deze twee op één sleutel botsen, en dan is er geen
    // dubbele boeking voorkomen maar een echte boeking verdwenen.
    const first = buildProposal(unmatchedInput());
    const second = buildProposal(
      unmatchedInput({
        payment: payment({
          id: 'pay-2',
          channelReference: null,
          source: { system: 'mollie', externalId: 'tr_xyz789', retrievedAt: RETRIEVED },
        }),
      }),
    );

    expect(first.action.amount).toEqual(second.action.amount);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  it('verandert wanneer het bedrag verandert', () => {
    // Een gecorrigeerd bedrag is een ándere boeking en moet dus wél door.
    const base = buildProposal(exactMatchInput());
    const corrected = buildProposal(
      exactMatchInput({
        payment: payment({ amount: parseMoney('121.01', 'EUR') }),
        openItem: openItem({ outstanding: parseMoney('121.01', 'EUR'), amount: parseMoney('121.01', 'EUR') }),
      }),
    );
    expect(corrected.idempotencyKey).not.toBe(base.idempotencyKey);
  });

  it('verandert niet door een andere samenvatting of toelichting', () => {
    // Presentatie hoort niet in de sleutel: anders maakt een herformulering van
    // de tekst een dubbele boeking mogelijk.
    const proposal = buildProposal(exactMatchInput());
    const recomputed = proposalIdempotencyKey({
      tenantId: TENANT,
      subjectRef: subjectRefFor(payment()),
      actionKind: 'book_bank_transaction',
      amount: money(12_100, 'EUR'),
      targetId: 'F2026-1023',
    });
    expect(recomputed).toBe(proposal.idempotencyKey);
  });

  it('houdt twee tenants uit elkaar', () => {
    const other = buildProposal(exactMatchInput({ tenantId: '33333333-3333-3333-3333-333333333333' }));
    expect(other.idempotencyKey).not.toBe(buildProposal(exactMatchInput()).idempotencyKey);
  });
});

/* -------------------------------------------------------------------------- */
/*  Weigeren is ook een uitkomst                                               */
/* -------------------------------------------------------------------------- */

describe('Wanneer er geen voorstel te maken valt', () => {
  it('stelt niets voor zonder bankdagboek', () => {
    // Boeken op een dagboek dat wij verzonnen hebben is erger dan niet boeken.
    expect(() =>
      buildProposal(exactMatchInput({ settings: { ...SETTINGS, bankJournalCode: '' } })),
    ).toThrowError(ProposalError);
  });

  it('stelt niets voor zonder tegenrekening', () => {
    try {
      buildProposal(exactMatchInput({ settings: { ...SETTINGS, suspenseGLAccount: '   ' } }));
      throw new Error('had moeten gooien');
    } catch (error) {
      expect(error).toBeInstanceOf(ProposalError);
      expect((error as ProposalError).code).toBe('BOOKING_SETTINGS_INCOMPLETE');
    }
  });

  it('weigert een EXACT_MATCH zonder openstaande post', () => {
    // Een match zonder tegenhanger is geen match. Dit stil doorlaten zou een
    // boeking zonder tegenrekening opleveren.
    try {
      buildProposal(exactMatchInput({ openItem: null }));
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as ProposalError).code).toBe('MISSING_OPEN_ITEM');
    }
  });

  it('weigert een bedrag van nul', () => {
    try {
      buildProposal(unmatchedInput({ payment: payment({ amount: money(0, 'EUR'), channelReference: null }) }));
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as ProposalError).code).toBe('NON_POSITIVE_PAYMENT');
    }
  });

  it('weigert een negatief bedrag', () => {
    try {
      buildProposal(unmatchedInput({ payment: payment({ amount: money(-500, 'EUR'), channelReference: null }) }));
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as ProposalError).code).toBe('NON_POSITIVE_PAYMENT');
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  De invariant van de boeking zelf                                           */
/* -------------------------------------------------------------------------- */

describe('Een boeking sluit, of hij bestaat niet', () => {
  const line = (side: 'debit' | 'credit', amount: number, currency = 'EUR') => ({
    side,
    accountRole: side === 'debit' ? ('bank_journal' as const) : ('suspense_gl' as const),
    account: side === 'debit' ? '90' : '1600',
    amount: money(amount, currency),
    description: 'test',
    openItemId: null,
    openItemReference: null,
  });

  it('weigert een boeking waarvan debet en credit verschillen', () => {
    expect(() =>
      assertBookingBalances({
        bankJournalCode: '90',
        suspenseGLAccount: '1600',
        matchedOpenItemId: null,
        matchedOpenItemReference: null,
        valueDate: '2026-03-01',
        lines: [line('debit', 12_100), line('credit', 12_000)],
      }),
    ).toThrowError(/sluit niet/i);
  });

  it('weigert gemengde valuta', () => {
    try {
      assertBookingBalances({
        bankJournalCode: '90',
        suspenseGLAccount: '1600',
        matchedOpenItemId: null,
        matchedOpenItemReference: null,
        valueDate: '2026-03-01',
        lines: [line('debit', 12_100), line('credit', 12_100, 'USD')],
      });
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as BookingError).code).toBe('BOOKING_MIXED_CURRENCY');
    }
  });

  it('weigert een regel met een negatief bedrag', () => {
    // De richting hoort in `side` te zitten. Een negatief bedrag met een
    // debetzijde is dubbelop, en er is altijd wel iemand die het één keer te
    // vaak omdraait.
    try {
      assertBookingBalances({
        bankJournalCode: '90',
        suspenseGLAccount: '1600',
        matchedOpenItemId: null,
        matchedOpenItemReference: null,
        valueDate: '2026-03-01',
        lines: [line('debit', -12_100), line('credit', -12_100)],
      });
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as BookingError).code).toBe('BOOKING_NON_POSITIVE_LINE');
    }
  });

  it('weigert een boeking zonder regels', () => {
    try {
      assertBookingBalances({
        bankJournalCode: '90',
        suspenseGLAccount: '1600',
        matchedOpenItemId: null,
        matchedOpenItemReference: null,
        valueDate: '2026-03-01',
        lines: [],
      });
      throw new Error('had moeten gooien');
    } catch (error) {
      expect((error as BookingError).code).toBe('BOOKING_NO_LINES');
    }
  });
});
