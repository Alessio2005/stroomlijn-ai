import { describe, expect, it } from 'vitest';
import { assertPayoutBalances, CanonicalModelError, money, type Payout } from '@stroomlijn/finance';
import { bundleForTest, normalizeSettlement } from '../src/finance/adapters/mollie.js';
import { normalizeReceivable, toExactAmount } from '../src/finance/adapters/exact.js';
import type { MollieSettlement } from '@stroomlijn/connectors';

/**
 * Gouden tests voor de ingestielaag.
 *
 * Dit is de grens waar de vorm van een leverancier ophoudt te bestaan. Twee
 * eigenschappen worden hier bewezen en ze zijn allebei niet-onderhandelbaar:
 *
 *  1. **Een uitbetaling sluit, of hij sluit aantoonbaar niet.** Er wordt nooit
 *     een sluitpost verzonnen om het te laten kloppen. Dat is verleidelijk en
 *     het zou de invariant precies zijn waarde ontnemen.
 *  2. **Een onleesbaar record kost geen andere records.** Eén rare regel tussen
 *     duizend goede mag de andere 999 niet tegenhouden, maar mag ook niet
 *     stilzwijgend verdwijnen.
 */

const BASE: MollieSettlement = {
  id: 'stl_test',
  reference: '1234567.2604.01',
  createdAt: '2026-04-01T00:00:00+00:00',
  settledAt: '2026-04-03T00:00:00+00:00',
  status: 'paidout',
  amount: { currency: 'EUR', value: '0.00' },
  balanceId: 'bal_1',
  periods: {},
};

function payment(id: string, value: string, settlement?: string, metadata: unknown = null) {
  return {
    id,
    status: 'paid',
    amount: { currency: 'EUR', value },
    settlementAmount: settlement === undefined ? undefined : { currency: 'EUR', value: settlement },
    description: `Betaling ${id}`,
    method: 'ideal',
    createdAt: '2026-04-01T10:00:00+00:00',
    paidAt: '2026-04-01T10:00:00+00:00',
    metadata,
  };
}

function refund(id: string, paymentId: string, value: string, settlement?: string) {
  return {
    id,
    paymentId,
    amount: { currency: 'EUR', value },
    settlementAmount: settlement === undefined ? undefined : { currency: 'EUR', value: settlement },
    description: 'Creditering',
    createdAt: '2026-04-02T10:00:00+00:00',
  };
}

/**
 * Bouwt een uitbetaling en geeft hem terug als canoniek `Payout`.
 *
 * De ingestielaag levert een `PayoutInput` — dat is wat er de database in gaat
 * en het mist de velden die de database toekent (`id`, `tenantId`, `source`).
 * Om `assertPayoutBalances` uit het domein te kunnen aanroepen worden die hier
 * ingevuld. Bewust in de test en niet in de adapter: de adapter hoort geen id's
 * te verzinnen die de database uitdeelt.
 */
function payoutFrom(
  settlement: MollieSettlement,
  payments: Parameters<typeof bundleForTest>[1] = [],
  refunds: Parameters<typeof bundleForTest>[2] = [],
  chargebacks: Parameters<typeof bundleForTest>[3] = [],
) {
  const result = normalizeSettlement(bundleForTest(settlement, payments, refunds, chargebacks));
  const input = result.batch.payouts[0];
  expect(input).toBeDefined();

  const payout: Payout = {
    id: 'payout-under-test',
    tenantId: 'tenant-under-test',
    provider: 'mollie',
    source: { system: 'mollie', externalId: settlement.id, retrievedAt: new Date() },
    amount: input!.amount,
    reference: input!.reference,
    paidOutAt: input!.paidOutAt,
    periodStart: input!.periodStart,
    periodEnd: input!.periodEnd,
    lines: input!.lines.map((line, index) => ({
      id: `line-${index}`,
      kind: line.kind,
      amount: line.amount,
      relatedExternalId: line.relatedExternalId,
      description: line.description,
    })),
  };

  return { payout, result };
}

describe('Mollie → canoniek: uitbetalingen', () => {
  it('sluit wanneer betalingen en kosten samen het uitbetaalde bedrag vormen', () => {
    // Twee betalingen van €100, elk €0,29 kosten → €199,42 uitbetaald.
    const settlement: MollieSettlement = {
      ...BASE,
      amount: { currency: 'EUR', value: '199.42' },
      periods: {
        '2026': {
          '04': {
            costs: [
              {
                description: 'iDEAL',
                method: 'ideal',
                count: 2,
                // Vier decimalen: dat is hoe Mollie het binnen `periods` levert.
                amountNet: { currency: 'EUR', value: '0.5800' },
                amountVat: { currency: 'EUR', value: '0.0000' },
                amountGross: { currency: 'EUR', value: '0.5800' },
              },
            ],
          },
        },
      },
    };

    const { payout } = payoutFrom(settlement, [payment('tr_1', '100.00'), payment('tr_2', '100.00')], [], []);

    expect(payout.amount).toEqual(money(19_942, 'EUR'));
    // De invariant uit het domein moet hier gewoon doorlopen.
    expect(() => assertPayoutBalances(payout)).not.toThrow();

    const fees = payout.lines.filter((line) => line.kind === 'fee');
    expect(fees).toHaveLength(1);
    // Kosten gaan van de uitbetaling af; het teken wordt expliciet gezet.
    expect(fees[0]?.amount.amount).toBe(-58);
  });

  /**
   * Het geval waar tot 2026-08-21 elke echte afrekening op stukliep.
   *
   * Mollie's eigen specificatie toont binnen `periods` bedragen als
   * `"2.5410"` — zes iDEAL-transacties à €0,35 met 21 % btw. `parseMoney`
   * weigert vier decimalen, de adapter ving die weigering op, en de kostenregel
   * werd **overgeslagen**. Bij een echte afrekening verdween dus het hele
   * kostenbedrag en klapte elke uitbetaling op de balanscontrole.
   *
   * De fixture hierboven had `'0.58'` — twee decimalen — en kon het dus niet
   * zien. Deze test heeft het bedrag uit Mollie's eigen voorbeeld.
   */
  it('boekt een kostenregel met vier decimalen, afgerond en zichtbaar', () => {
    const settlement: MollieSettlement = {
      ...BASE,
      // €100,00 betaald minus €2,54 afgeronde kosten.
      amount: { currency: 'EUR', value: '97.46' },
      periods: {
        '2026': {
          '04': {
            costs: [
              {
                description: 'iDEAL',
                method: 'ideal',
                count: 6,
                rate: { fixed: { currency: 'EUR', value: '0.3500' }, percentage: null },
                amountNet: { currency: 'EUR', value: '2.1000' },
                amountVat: { currency: 'EUR', value: '0.4410' },
                amountGross: { currency: 'EUR', value: '2.5410' },
              },
            ],
          },
        },
      },
    };

    const { payout } = payoutFrom(settlement, [payment('tr_1', '100.00')], [], []);

    const fees = payout.lines.filter((line) => line.kind === 'fee');
    expect(fees).toHaveLength(1);
    // 2.5410 → 2.54, half weg van nul, negatief omdat kosten van de
    // uitbetaling af gaan.
    expect(fees[0]?.amount.amount).toBe(-254);
    // En de afronding staat in de omschrijving: een cent die verdwijnt zonder
    // spoor is precies wat dit product bij een klant weghaalt.
    expect(fees[0]?.description).toContain('afgerond van 2.5410');
    expect(() => assertPayoutBalances(payout)).not.toThrow();
  });

  it('noemt geen afronding wanneer er niets is afgerond', () => {
    // `"0.3500"` heeft vier decimalen maar verliest niets. De omschrijving
    // hoort dan schoon te blijven — anders staat er bij elke regel een noot die
    // niets betekent, en dan leest niemand hem meer wanneer hij wél iets betekent.
    const settlement: MollieSettlement = {
      ...BASE,
      amount: { currency: 'EUR', value: '99.65' },
      periods: {
        '2026': {
          '04': {
            costs: [
              {
                description: 'iDEAL',
                method: 'ideal',
                count: 1,
                amountGross: { currency: 'EUR', value: '0.3500' },
              },
            ],
          },
        },
      },
    };

    const { payout } = payoutFrom(settlement, [payment('tr_1', '100.00')], [], []);
    const fees = payout.lines.filter((line) => line.kind === 'fee');
    expect(fees[0]?.amount.amount).toBe(-35);
    expect(fees[0]?.description).not.toContain('afgerond');
  });

  it('verwerkt een volledige creditering als negatieve regel', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '80.00' } };
    const { payout } = payoutFrom(
      settlement,
      [payment('tr_1', '100.00')],
      [refund('re_1', 'tr_1', '20.00', '-20.00')],
      [],
    );

    expect(() => assertPayoutBalances(payout)).not.toThrow();
    const refundLine = payout.lines.find((line) => line.kind === 'refund');
    expect(refundLine?.amount.amount).toBe(-2_000);
  });

  it('normaliseert het teken van een creditering ongeacht hoe Mollie hem levert', () => {
    // Mollie levert crediteringen in een settlement al negatief, maar wij
    // vertrouwen daar niet op: het absolute bedrag met een vast teken is
    // voorspelbaar, de bron niet.
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '80.00' } };
    const positief = payoutFrom(settlement, [payment('tr_1', '100.00')], [refund('re_1', 'tr_1', '20.00', '20.00')], []);
    const negatief = payoutFrom(settlement, [payment('tr_1', '100.00')], [refund('re_1', 'tr_1', '20.00', '-20.00')], []);

    const lineOf = (p: typeof positief) => p.payout.lines.find((line) => line.kind === 'refund')?.amount.amount;
    expect(lineOf(positief)).toBe(-2_000);
    expect(lineOf(negatief)).toBe(-2_000);
  });

  it('boekt een chargeback als aparte negatieve regel', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '50.00' } };
    const { payout } = payoutFrom(
      settlement,
      [payment('tr_1', '100.00')],
      [],
      [
        {
          id: 'chb_1',
          paymentId: 'tr_1',
          amount: { currency: 'EUR', value: '50.00' },
          settlementAmount: { currency: 'EUR', value: '-50.00' },
          reason: null,
          createdAt: '2026-04-02T00:00:00+00:00',
        },
      ],
    );

    expect(() => assertPayoutBalances(payout)).not.toThrow();
    const chargeback = payout.lines.find((line) => line.kind === 'chargeback');
    expect(chargeback?.amount.amount).toBe(-5_000);
  });

  it('VERZINT GEEN sluitpost wanneer het niet optelt', () => {
    // De belangrijkste test in dit bestand. Het zou eenvoudig zijn om het
    // verschil als 'adjustment' weg te schrijven en alles altijd te laten
    // sluiten — en dan zegt `balanced_at` niets meer en wordt een gemiste
    // pagina crediteringen onzichtbaar geboekt als "correctie".
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '150.00' } };
    const { payout } = payoutFrom(settlement, [payment('tr_1', '100.00')], [], []);

    const total = payout.lines.reduce((acc, line) => acc + line.amount.amount, 0);
    expect(total).toBe(10_000);
    expect(payout.amount.amount).toBe(15_000);
    expect(() => assertPayoutBalances(payout)).toThrow(CanonicalModelError);
    expect(payout.lines.some((line) => line.kind === 'adjustment')).toBe(false);
  });

  it('gebruikt settlementAmount en niet het betaalde bedrag', () => {
    // Bij een valutaverschil lopen die uiteen, en alleen de eerste telt mee voor
    // het sluiten van de uitbetaling.
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '99.71' } };
    const { payout } = payoutFrom(settlement, [payment('tr_1', '100.00', '99.71')], [], []);
    expect(() => assertPayoutBalances(payout)).not.toThrow();
    expect(payout.lines[0]?.amount.amount).toBe(9_971);
  });
});

describe('Mollie → canoniek: betalingen', () => {
  it('haalt een ordernummer uit metadata', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '100.00' } };
    const { result } = payoutFrom(settlement, [payment('tr_1', '100.00', undefined, { order_id: '1023' })], [], []);
    expect(result.batch.payments[0]?.channelReference).toBe('1023');
  });

  it('accepteert een numeriek ordernummer', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '100.00' } };
    const { result } = payoutFrom(settlement, [payment('tr_1', '100.00', undefined, { order_id: 1023 })], [], []);
    expect(result.batch.payments[0]?.channelReference).toBe('1023');
  });

  it('laat de referentie leeg bij metadata die we niet herkennen', () => {
    // Ruimer zoeken is verleidelijk en gevaarlijk: hoe meer sleutels we
    // accepteren, hoe groter de kans dat we iets als ordernummer aanmerken dat
    // het niet is. Een valse koppeling is erger dan geen koppeling.
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '100.00' } };
    const { result } = payoutFrom(
      settlement,
      [payment('tr_1', '100.00', undefined, { campaign: 'zomer', klantnaam: 'Jansen' })],
      [],
      [],
    );
    expect(result.batch.payments[0]?.channelReference).toBeNull();
  });

  it('weigert een onbekende betaalstatus in plaats van hem te raden', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '100.00' } };
    const odd = { ...payment('tr_1', '100.00'), status: 'quantumverstrengeld' };
    const result = normalizeSettlement(bundleForTest(settlement, [odd], [], []));

    expect(result.batch.payments).toHaveLength(0);
    expect(result.rejected.some((entry) => entry.externalId === 'tr_1')).toBe(true);
    // Het geweigerde record blijft wel als uitbetalingsregel bestaan, want het
    // geld is er echt.
    expect(result.batch.payouts[0]?.lines.some((line) => line.relatedExternalId === 'tr_1')).toBe(true);
  });

  it('laat één onleesbaar bedrag de rest niet meeslepen', () => {
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '100.00' } };
    const broken = { ...payment('tr_bad', 'honderd euro'), status: 'paid' };
    const result = normalizeSettlement(bundleForTest(settlement, [payment('tr_1', '100.00'), broken], [], []));

    expect(result.batch.payments).toHaveLength(1);
    expect(result.batch.payments[0]?.externalId).toBe('tr_1');
    expect(result.rejected.some((entry) => entry.externalId === 'tr_bad')).toBe(true);
  });

  it('maakt van een creditering altijd een positief bedrag in het canonieke model', () => {
    // De richting zit in het féít dat het een creditering is, niet in het teken.
    const settlement: MollieSettlement = { ...BASE, amount: { currency: 'EUR', value: '80.00' } };
    const { result } = payoutFrom(settlement, [payment('tr_1', '100.00')], [refund('re_1', 'tr_1', '20.00')], []);
    expect(result.batch.refunds[0]?.amount.amount).toBe(2_000);
  });

  it('weigert een settlement zonder bruikbare datum', () => {
    const settlement: MollieSettlement = { ...BASE, settledAt: undefined, createdAt: undefined };
    const result = normalizeSettlement(bundleForTest(settlement, [], [], []));
    expect(result.batch.payouts).toHaveLength(0);
    expect(result.rejected[0]?.reason).toContain('datum');
  });

  it('valt terug op het settlement-id wanneer het bankkenmerk ontbreekt', () => {
    const settlement: MollieSettlement = { ...BASE, reference: undefined, amount: { currency: 'EUR', value: '0.00' } };
    const result = normalizeSettlement(bundleForTest(settlement, [], [], []));
    // Geen regels betekent niet sluitend, maar de uitbetaling wordt wel gevormd.
    expect(result.batch.payouts[0]?.reference).toBe('stl_test');
  });
});

describe('Exact → canoniek: openstaande posten', () => {
  it('zet een openstaande post om naar minor units', () => {
    const result = normalizeReceivable({
      id: 'abc-123',
      invoiceNumber: '20260042',
      entryNumber: '4200',
      accountId: 'acc-1',
      accountCode: '1001',
      accountName: 'Jansen BV',
      amount: 121.0,
      amountInTransit: 0,
      currency: 'EUR',
      description: 'Factuur april',
      yourRef: 'PO-9',
      invoiceDate: '2026-04-01T00:00:00',
      dueDate: '2026-05-01T00:00:00',
      journalCode: '70',
    });

    expect('item' in result).toBe(true);
    if (!('item' in result)) return;
    expect(result.item.outstanding.amount).toBe(12_100);
    expect(result.item.reference).toBe('20260042');
    expect(result.item.customerReference).toBe('PO-9');
  });

  it('leest Exact’s OData-datumformaat', () => {
    const result = normalizeReceivable({
      id: 'abc-123',
      invoiceNumber: '1',
      entryNumber: undefined,
      accountId: undefined,
      accountCode: undefined,
      accountName: undefined,
      amount: 10,
      amountInTransit: undefined,
      currency: 'EUR',
      description: undefined,
      yourRef: undefined,
      invoiceDate: '/Date(1775001600000)/',
      dueDate: undefined,
      journalCode: undefined,
    });
    expect('item' in result).toBe(true);
    if (!('item' in result)) return;
    expect(result.item.issuedAt.getUTCFullYear()).toBe(2026);
  });

  it('weigert een post zonder bedrag of zonder datum', () => {
    const noAmount = normalizeReceivable({
      id: 'x',
      invoiceNumber: '1',
      entryNumber: undefined,
      accountId: undefined,
      accountCode: undefined,
      accountName: undefined,
      amount: undefined,
      amountInTransit: undefined,
      currency: 'EUR',
      description: undefined,
      yourRef: undefined,
      invoiceDate: '2026-04-01',
      dueDate: undefined,
      journalCode: undefined,
    });
    expect('rejected' in noAmount).toBe(true);

    const noDate = normalizeReceivable({
      id: 'x',
      invoiceNumber: '1',
      entryNumber: undefined,
      accountId: undefined,
      accountCode: undefined,
      accountName: undefined,
      amount: 10,
      amountInTransit: undefined,
      currency: 'EUR',
      description: undefined,
      yourRef: undefined,
      invoiceDate: undefined,
      dueDate: undefined,
      journalCode: undefined,
    });
    expect('rejected' in noDate).toBe(true);
  });

  it('rondt af in plaats van af te kappen bij binaire drijvende komma', () => {
    // 12.34 wordt in floating point soms 1233.9999999999998; afkappen zou daar
    // € 12,33 van maken.
    const result = normalizeReceivable({
      id: 'x',
      invoiceNumber: '1',
      entryNumber: undefined,
      accountId: undefined,
      accountCode: undefined,
      accountName: undefined,
      amount: 12.34,
      amountInTransit: undefined,
      currency: 'EUR',
      description: undefined,
      yourRef: undefined,
      invoiceDate: '2026-04-01',
      dueDate: undefined,
      journalCode: undefined,
    });
    expect('item' in result).toBe(true);
    if (!('item' in result)) return;
    expect(result.item.outstanding.amount).toBe(1_234);
  });

  it('weigert te boeken in een valuta waarvan de omrekening niet vaststaat', () => {
    // Een uitbetaling in JPY (nul decimalen) die we door honderd delen is een
    // fout van factor honderd, en die valt pas bij de jaarrekening op.
    expect(() => toExactAmount(money(1_000, 'JPY'))).toThrow(/niet ondersteund/i);
    expect(toExactAmount(money(1_234, 'EUR'))).toBe(12.34);
  });
});
