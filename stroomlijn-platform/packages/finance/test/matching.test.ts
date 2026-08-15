import { describe, expect, it } from 'vitest';
import type { OpenItem, Order, Payment } from '../src/canonical.js';
import { assertOrderBalances, assertPayoutBalances, CanonicalModelError } from '../src/canonical.js';
import {
  DEFAULT_MATCH_SETTINGS,
  extractReference,
  matchPaymentToOpenItem,
  matchPaymentToOrder,
  normalizeReference,
  referencesMatch,
} from '../src/matching.js';
import { money, parseMoney, zero } from '../src/money.js';

/**
 * Gouden tests voor de matching-engine.
 *
 * Elke test beschrijft een situatie die bij een echte webshop voorkomt. De
 * belangrijkste tests zijn niet die waar het matchen lukt, maar die waar het
 * systeem wéigert te matchen — dat is waar het geld beschermd wordt.
 */

const RETRIEVED = new Date('2026-03-01T10:00:00Z');

function order(overrides: Partial<Order> = {}): Order {
  const total = overrides.totalInclVat ?? parseMoney('121.00', 'EUR');
  return {
    id: 'order-1',
    tenantId: 'tenant-1',
    channel: 'shopify',
    source: { system: 'shopify', externalId: 'gid://1', retrievedAt: RETRIEVED },
    reference: '1023',
    placedAt: new Date('2026-03-01T09:00:00Z'),
    status: 'open',
    currency: 'EUR',
    totalExclVat: parseMoney('100.00', 'EUR'),
    totalVat: parseMoney('21.00', 'EUR'),
    totalInclVat: total,
    lines: [],
    vatCountry: 'NL',
    customerReference: null,
    ...overrides,
  };
}

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay-1',
    tenantId: 'tenant-1',
    provider: 'mollie',
    source: { system: 'mollie', externalId: 'tr_1', retrievedAt: RETRIEVED },
    status: 'paid',
    amount: parseMoney('121.00', 'EUR'),
    description: null,
    channelReference: null,
    method: 'ideal',
    paidAt: new Date('2026-03-01T09:30:00Z'),
    createdAt: new Date('2026-03-01T09:29:00Z'),
    ...overrides,
  };
}

function openItem(overrides: Partial<OpenItem> = {}): OpenItem {
  return {
    id: 'item-1',
    tenantId: 'tenant-1',
    ledger: 'exactonline',
    source: { system: 'exactonline', externalId: 'guid-1', retrievedAt: RETRIEVED },
    kind: 'sales_invoice',
    reference: 'F2026-1023',
    amount: parseMoney('121.00', 'EUR'),
    outstanding: parseMoney('121.00', 'EUR'),
    issuedAt: new Date('2026-03-01T09:00:00Z'),
    dueAt: null,
    customerReference: null,
    ...overrides,
  };
}

describe('Referenties normaliseren', () => {
  it('haalt opmaak weg die geen betekenis draagt', () => {
    expect(normalizeReference('#1023')).toBe('1023');
    expect(normalizeReference('  1023 ')).toBe('1023');
    expect(normalizeReference('nr. 1023')).toBe('1023');
    expect(normalizeReference('order 1023')).toBe('ORDER 1023');
  });

  it('houdt 1023 en 01023 uit elkaar', () => {
    // Dit is de reden dat de normalisatie bewust beperkt is: agressiever
    // strippen koppelt vroeg of laat twee verschillende orders aan elkaar.
    expect(referencesMatch('1023', '01023')).toBe(false);
  });

  it('houdt 1023 en 1023A uit elkaar', () => {
    expect(referencesMatch('1023', '1023A')).toBe(false);
  });

  it('beschouwt een lege referentie nooit als een match', () => {
    expect(referencesMatch('', '')).toBe(false);
    expect(referencesMatch(null, '1023')).toBe(false);
    expect(referencesMatch('#', '')).toBe(false);
  });
});

describe('Ordernummer uit vrije tekst halen', () => {
  const pattern = /\b(\d{4})\b/u;

  it('doet niets zonder patroon — raden is erger dan niet matchen', () => {
    expect(extractReference('betaling voor 1023', null)).toBeNull();
  });

  it('herkent één nummer', () => {
    expect(extractReference('Bestelling 1023 webshop', pattern)).toBe('1023');
  });

  it('weigert te kiezen bij twee verschillende nummers', () => {
    expect(extractReference('order 1023 en 1024', pattern)).toBeNull();
  });

  it('accepteert hetzelfde nummer dat twee keer voorkomt', () => {
    expect(extractReference('order 1023, ref 1023', pattern)).toBe('1023');
  });
});

describe('Betaling ↔ order', () => {
  it('matcht exact op referentie plus bedrag', () => {
    const result = matchPaymentToOrder(payment({ channelReference: '1023' }), [order()]);
    expect(result.tier).toBe('exact');
    expect(result.candidate?.reference).toBe('1023');
    expect(result.rules).toContain('REF_EXACT');
    expect(result.rules).toContain('AMOUNT_EQUAL');
    expect(result.difference?.amount).toBe(0);
  });

  it('geeft bij elke match een uitlegbare motivering', () => {
    const result = matchPaymentToOrder(payment({ channelReference: '1023' }), [order()]);
    expect(result.explanations.length).toBeGreaterThan(0);
    for (const explanation of result.explanations) {
      expect(explanation.detail.length).toBeGreaterThan(10);
    }
  });

  it('zakt naar high wanneer de referentie klopt maar het bedrag niet', () => {
    // Deelbetaling: klant betaalt €100 op een order van €121.
    const result = matchPaymentToOrder(
      payment({ channelReference: '1023', amount: parseMoney('100.00', 'EUR') }),
      [order()],
    );
    expect(result.tier).toBe('high');
    expect(result.difference?.amount).toBe(2100);
  });

  it('haalt exact wanneer het ordernummer alleen in de omschrijving staat', () => {
    const result = matchPaymentToOrder(payment({ description: 'Webshop order 1023' }), [order()], {
      ...DEFAULT_MATCH_SETTINGS,
      referencePattern: /\b(\d{4})\b/u,
    });
    expect(result.tier).toBe('exact');
    expect(result.rules).toContain('REF_IN_DESCRIPTION');
  });

  it('weigert te kiezen tussen twee identieke orders', () => {
    // Twee orders, zelfde bedrag, zelfde dag, geen referentie. Dit is het
    // klassieke geval waar een score-model een muntworp zou doen.
    const result = matchPaymentToOrder(payment(), [
      order({ id: 'a', reference: '1023' }),
      order({ id: 'b', reference: '1024' }),
    ]);
    expect(result.tier).toBe('none');
    expect(result.candidate).toBeNull();
    expect(result.ambiguousWith).toHaveLength(2);
  });

  it('matcht niet over valutagrenzen heen', () => {
    const result = matchPaymentToOrder(
      payment({ channelReference: '1023', amount: money(12_100, 'USD') }),
      [order()],
    );
    expect(result.tier).toBe('none');
  });

  it('negeert een order buiten het tijdvenster wanneer er geen referentie is', () => {
    const late = order({ placedAt: new Date('2026-01-01T09:00:00Z') });
    const result = matchPaymentToOrder(payment(), [late]);
    // Bedrag klopt, maar zonder referentie, klant én tijd komt het niet boven low uit.
    expect(result.tier).toBe('low');
  });

  it('accepteert een klein negatief tijdsverschil als klokverschil', () => {
    const result = matchPaymentToOrder(
      payment({ paidAt: new Date('2026-03-01T08:45:00Z') }),
      [order()],
    );
    expect(result.rules).toContain('TIME_WINDOW');
  });

  it('geeft none terug wanneer er geen enkele order is', () => {
    const result = matchPaymentToOrder(payment(), []);
    expect(result.tier).toBe('none');
    expect(result.candidate).toBeNull();
  });

  it('laat bewijskracht niet stapelen tot exact', () => {
    // Bedrag + klant + tijd is sterk, maar zonder referentie nooit 'exact'.
    const result = matchPaymentToOrder(
      payment({ channelReference: 'KLANT-9' }),
      [order({ customerReference: 'KLANT-9', reference: 'anders' })],
    );
    expect(result.tier).toBe('high');
    expect(result.tier).not.toBe('exact');
  });

  it('gebruikt de tolerantie alleen wanneer die expliciet is ingesteld', () => {
    const off = payment({ amount: parseMoney('121.01', 'EUR') });
    expect(matchPaymentToOrder(off, [order()]).tier).toBe('none');
    expect(
      matchPaymentToOrder(off, [order()], { ...DEFAULT_MATCH_SETTINGS, amountTolerance: money(1, 'EUR') }).tier,
    ).toBe('low');
  });

  it('gebruikt standaard een tolerantie van nul', () => {
    expect(DEFAULT_MATCH_SETTINGS.amountTolerance).toEqual(zero('EUR'));
  });
});

describe('Betaling ↔ openstaande post — het pad zonder webshopkoppeling', () => {
  it('matcht op factuurnummer en openstaand bedrag', () => {
    const result = matchPaymentToOpenItem(payment({ channelReference: 'F2026-1023' }), [openItem()]);
    expect(result.tier).toBe('exact');
    expect(result.candidate?.reference).toBe('F2026-1023');
  });

  it('matcht op het openstaande bedrag, niet op het factuurbedrag', () => {
    // Deels betaalde factuur: €121 totaal, €21 open. Een betaling van €21 hoort
    // hierbij en niet bij een factuur van €121.
    const partial = openItem({ outstanding: parseMoney('21.00', 'EUR') });
    const result = matchPaymentToOpenItem(payment({ amount: parseMoney('21.00', 'EUR') }), [partial]);
    expect(result.rules).toContain('AMOUNT_EQUAL');
  });

  it('weigert te kiezen tussen twee facturen met hetzelfde openstaande bedrag', () => {
    const result = matchPaymentToOpenItem(payment(), [
      openItem({ id: 'a', reference: 'F-1' }),
      openItem({ id: 'b', reference: 'F-2' }),
    ]);
    expect(result.tier).toBe('none');
    expect(result.ambiguousWith).toHaveLength(2);
  });

  it('matcht niet op een factuur van ná de betaling', () => {
    const future = openItem({ issuedAt: new Date('2026-06-01T00:00:00Z'), reference: 'anders' });
    const result = matchPaymentToOpenItem(payment(), [future]);
    expect(result.tier).toBe('low');
    expect(result.rules).not.toContain('TIME_WINDOW');
  });
});

describe('Invarianten van het canonieke model', () => {
  it('accepteert een uitbetaling waarvan de regels precies optellen', () => {
    expect(() =>
      assertPayoutBalances({
        id: 'p1',
        tenantId: 't1',
        provider: 'mollie',
        source: { system: 'mollie', externalId: 'stl_1', retrievedAt: RETRIEVED },
        amount: parseMoney('96.71', 'EUR'),
        reference: 'stl_1',
        paidOutAt: RETRIEVED,
        periodStart: null,
        periodEnd: null,
        lines: [
          { id: 'l1', kind: 'payment', amount: parseMoney('121.00', 'EUR'), relatedExternalId: 'tr_1', description: null },
          { id: 'l2', kind: 'refund', amount: parseMoney('-24.00', 'EUR'), relatedExternalId: 're_1', description: null },
          { id: 'l3', kind: 'fee', amount: parseMoney('-0.29', 'EUR'), relatedExternalId: null, description: null },
        ],
      }),
    ).not.toThrow();
  });

  it('weigert een uitbetaling die één cent mist', () => {
    expect(() =>
      assertPayoutBalances({
        id: 'p1',
        tenantId: 't1',
        provider: 'mollie',
        source: { system: 'mollie', externalId: 'stl_1', retrievedAt: RETRIEVED },
        amount: parseMoney('100.00', 'EUR'),
        reference: 'stl_1',
        paidOutAt: RETRIEVED,
        periodStart: null,
        periodEnd: null,
        lines: [
          { id: 'l1', kind: 'payment', amount: parseMoney('99.99', 'EUR'), relatedExternalId: null, description: null },
        ],
      }),
    ).toThrow(CanonicalModelError);
  });

  it('weigert een uitbetaling met gemengde valuta', () => {
    expect(() =>
      assertPayoutBalances({
        id: 'p1',
        tenantId: 't1',
        provider: 'mollie',
        source: { system: 'mollie', externalId: 'stl_1', retrievedAt: RETRIEVED },
        amount: parseMoney('100.00', 'EUR'),
        reference: 'stl_1',
        paidOutAt: RETRIEVED,
        periodStart: null,
        periodEnd: null,
        lines: [
          { id: 'l1', kind: 'payment', amount: money(10_000, 'USD'), relatedExternalId: null, description: null },
        ],
      }),
    ).toThrow(/gemengde valuta/);
  });

  it('weigert een order waarvan excl. + btw niet gelijk is aan incl.', () => {
    expect(() => assertOrderBalances(order({ totalInclVat: parseMoney('120.00', 'EUR') }))).toThrow(
      CanonicalModelError,
    );
  });

  it('accepteert een kloppende order', () => {
    expect(() => assertOrderBalances(order())).not.toThrow();
  });
});
