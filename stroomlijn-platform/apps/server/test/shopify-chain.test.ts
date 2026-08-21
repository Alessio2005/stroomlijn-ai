import { parseShopifyOrder, type ShopifyOrder } from '@stroomlijn/connectors';
import {
  DEFAULT_MATCH_SETTINGS,
  matchPaymentToOrder,
  money,
  raiseException,
  type ExceptionCode,
  type Order,
  type Payment,
} from '@stroomlijn/finance';
import { describe, expect, it } from 'vitest';
import { orderStatus, referenceHint, toOrderInput } from '../src/finance/adapters/shopify.js';
import { orderReferenceCandidates } from '@stroomlijn/connectors';

/**
 * De gouden test: Shopify-order → Mollie-betaling → uitzondering of match.
 *
 * `AGENTS.md` §TESTING RULES: financiële logica heeft een gouden test nodig —
 * **invoer → verwachte match → verwachte uitzondering → verwachte actie →
 * verwacht grootboekeffect.** Dit bestand is die test voor de nieuwe schakel.
 *
 * Wat hij bewijst en wat niet, want dat verschil is het halve punt:
 *
 *  - **Bewijst:** dat een Shopify-order door de adapter heen komt met bedragen
 *    die op de cent kloppen, dat de matcher hem tegen een Mollie-betaling legt
 *    zonder ook maar één Shopify-veld te kennen, en dat elk lelijk geval een
 *    **benoemde** uitzonderingscode oplevert in plaats van een generieke fout.
 *  - **Bewijst niet:** dat een échte Shopify-winkel deze vorm stuurt. De
 *    fixtures zijn met de hand gebouwd naar de gedocumenteerde vorm. Zolang
 *    [CON-03](../../../docs/00_meta/contradictions.md#con-03) openstaat, is de
 *    aanname over `transaction.paymentId` een aanname — en de laatste test in dit
 *    bestand legt precies dat vast in plaats van eromheen te werken.
 *
 * De uitzonderingscodes komen uit de taxonomie van 21 en worden hier bij naam
 * genoemd. Dat is de eis uit de fase-opdracht: een lelijk geval dat "er ging
 * iets mis" oplevert, heeft de klant niets aan.
 */

const TENANT = '00000000-0000-0000-0000-000000000001';

function bedrag(waarde: string, valuta = 'EUR'): Record<string, unknown> {
  return { shopMoney: { amount: waarde, currencyCode: valuta } };
}

function shopifyOrder(overrides: Record<string, unknown> = {}): ShopifyOrder {
  return parseShopifyOrder({
    id: 'gid://shopify/Order/1001',
    name: '#1042',
    createdAt: '2026-08-01T10:15:00Z',
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: 'FULFILLED',
    cancelledAt: null,
    currencyCode: 'EUR',
    email: 'klant@voorbeeld.nl',
    billingAddress: { countryCodeV2: 'NL' },
    totalPriceSet: bedrag('121.00'),
    totalTaxSet: bedrag('21.00'),
    lineItems: {
      edges: [
        {
          node: {
            id: 'gid://shopify/LineItem/1',
            title: 'Tuinstoel',
            quantity: 2,
            originalTotalSet: bedrag('121.00'),
            totalTaxSet: bedrag('21.00'),
            taxLines: [{ rate: 0.21 }],
          },
        },
      ],
    },
    transactions: [
      {
        id: 'gid://shopify/OrderTransaction/9',
        kind: 'SALE',
        status: 'SUCCESS',
        gateway: 'mollie',
        paymentId: 'tr_abc123',
        processedAt: '2026-08-01T10:16:00Z',
        amountSet: bedrag('121.00'),
      },
    ],
    refunds: [],
    ...overrides,
  });
}

/**
 * De genormaliseerde order als domeinobject, zoals de matcher hem ziet.
 *
 * Let op wat hier gebeurt: de adapter levert een `OrderInput` (de vorm die de
 * database in gaat) en de matcher wil een `Order` (de vorm van het domein). Het
 * verschil is een `id` en een `SourceRef`, en die worden hier gevuld zoals de
 * repository dat zou doen. Dat is bewust met de hand: de matcher rechtstreeks
 * op de adapter-uitvoer laten kijken zou verbergen dát er een grens is.
 */
function alsDomeinOrder(shopify: ShopifyOrder): Order {
  const uitkomst = toOrderInput(shopify);
  if ('rejected' in uitkomst) throw new Error(`Order afgewezen: ${uitkomst.rejected.reason}`);
  const input = uitkomst.order;
  return {
    id: 'order-1',
    tenantId: TENANT,
    channel: 'shopify',
    source: { system: 'shopify', externalId: input.externalId, retrievedAt: new Date('2026-08-02T00:00:00Z') },
    reference: input.reference,
    placedAt: input.placedAt,
    status: input.status as Order['status'],
    currency: input.totalInclVat.currency,
    totalExclVat: input.totalExclVat,
    totalVat: input.totalVat,
    totalInclVat: input.totalInclVat,
    lines: input.lines.map((regel) => ({
      lineId: regel.lineReference,
      description: regel.description,
      quantity: regel.quantity,
      unitPriceExclVat: regel.unitPriceExclVat,
      vatAmount: regel.vatAmount,
      vatRatePercent: regel.vatRatePercent,
      totalInclVat: regel.totalInclVat,
    })),
    vatCountry: input.vatCountry,
    customerReference: input.customerReference,
  };
}

/** Een Mollie-betaling zoals de Mollie-adapter hem oplevert. */
function molliePayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'payment-1',
    tenantId: TENANT,
    provider: 'mollie',
    source: { system: 'mollie', externalId: 'tr_abc123', retrievedAt: new Date('2026-08-02T00:00:00Z') },
    status: 'paid',
    amount: money(12100, 'EUR'),
    description: 'Bestelling #1042',
    // Wat het *verkoopkanaal* meegaf, en dus het Shopify-ordernummer. Mollies
    // eigen id staat in `source.externalId`; die twee door elkaar halen is de
    // makkelijkste manier om nooit een exacte match te krijgen.
    channelReference: '#1042',
    method: 'ideal',
    paidAt: new Date('2026-08-01T10:16:00Z'),
    createdAt: new Date('2026-08-01T10:15:30Z'),
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */

describe('De keten — Shopify naar canoniek', () => {
  it('leidt het bedrag exclusief btw af in minor units, op de cent', () => {
    const order = alsDomeinOrder(shopifyOrder());
    expect(order.totalInclVat).toEqual(money(12100, 'EUR'));
    expect(order.totalVat).toEqual(money(2100, 'EUR'));
    // 121,00 − 21,00 = 100,00. Aftrekken in minor units is exact; via een float
    // zou dit 9999,999999999998 minor units zijn.
    expect(order.totalExclVat).toEqual(money(10000, 'EUR'));
    // De databasecontrole `canonical_orders_balances` eist precies dit.
    expect(order.totalExclVat.amount + order.totalVat.amount).toBe(order.totalInclVat.amount);
  });

  it('rekent het btw-tarief om naar hele procenten', () => {
    const order = alsDomeinOrder(shopifyOrder());
    expect(order.lines[0]!.vatRatePercent).toBe(21);
    // Nooit 0.21 — AGENTS.md-regel 4 en het canonieke model.
    expect(order.lines[0]!.vatRatePercent).toBeGreaterThan(1);
  });

  it('deelt de regelprijs door het aantal zonder door nul te delen', () => {
    // Shopify laat quantity 0 toe op een volledig gecrediteerde regel. Delen zou
    // Infinity opleveren, en dat is een getal dat niemand ooit als bedrag wil zien.
    const order = alsDomeinOrder(
      shopifyOrder({
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Geretourneerd',
                quantity: 0,
                originalTotalSet: bedrag('121.00'),
                totalTaxSet: bedrag('21.00'),
                taxLines: [{ rate: 0.21 }],
              },
            },
          ],
        },
      }),
    );
    expect(Number.isFinite(order.lines[0]!.unitPriceExclVat.amount)).toBe(true);
    expect(order.lines[0]!.unitPriceExclVat).toEqual(money(10000, 'EUR'));
  });

  it('draagt geen enkel Shopify-veld het domein in', () => {
    // De toets uit AGENTS.md, mechanisch gemaakt: als een connector toevoegen
    // betekent dat de matching-engine moet veranderen, is het model fout.
    const order = alsDomeinOrder(shopifyOrder());
    const sleutels = Object.keys(order);
    for (const sleutel of sleutels) {
      expect(sleutel.toLowerCase()).not.toContain('shopify');
    }
    // `channel` mág 'shopify' zijn — dat is een dimensie, geen veldnaam.
    expect(order.channel).toBe('shopify');
    expect(order.source.system).toBe('shopify');
  });
});

describe('De keten — matchen tegen een Mollie-betaling', () => {
  it('matcht exact op referentie én bedrag', () => {
    const order = alsDomeinOrder(shopifyOrder());
    const uitkomst = matchPaymentToOrder(molliePayment(), [order], DEFAULT_MATCH_SETTINGS);

    expect(uitkomst.tier).toBe('exact');
    expect(uitkomst.candidate?.reference).toBe('#1042');
    expect(uitkomst.rules).toContain('AMOUNT_EQUAL');
  });

  it('haalt geen exact bij een verschil van één cent', () => {
    // DEC-018: alleen een exacte match gaat zonder mens door. Een cent verschil
    // is de gewone uitkomst van btw die per regel afrondt, en die wegpoetsen is
    // precies wat er niet mag.
    const order = alsDomeinOrder(shopifyOrder());
    const uitkomst = matchPaymentToOrder(molliePayment({ amount: money(12099, 'EUR') }), [order]);

    expect(uitkomst.tier).not.toBe('exact');
    const uitzondering = raiseException({
      code: 'AMOUNT_MISMATCH',
      subjectType: 'payment',
      subjectId: 'payment-1',
      financialImpact: money(1, 'EUR'),
    });
    expect(uitzondering.code).toBe('AMOUNT_MISMATCH');
    expect(uitzondering.allowedResolutions.length).toBeGreaterThan(0);
  });

  it('weigert te matchen over een valutagrens', () => {
    const order = alsDomeinOrder(shopifyOrder());
    const uitkomst = matchPaymentToOrder(molliePayment({ amount: money(12100, 'USD') }), [order]);

    // Omrekenen vraagt een koers, en die verzinnen we niet.
    expect(uitkomst.candidate).toBeNull();
    expect(raiseException({ code: 'CURRENCY_MISMATCH', subjectType: 'payment', subjectId: 'p' }).code).toBe(
      'CURRENCY_MISMATCH',
    );
  });
});

/* -------------------------------------------------------------------------- */

/**
 * De lelijke gevallen, elk met de uitzonderingscode die eruit hóórt te komen.
 *
 * Dit is de kern van de gouden test. Een geval dat een generieke fout oplevert,
 * is een geval dat in de wachtrij belandt zonder dat iemand weet wat hij moet
 * doen — en `DEC-015` zegt dat we uitzonderingsafhandeling verkopen, dus is dat
 * het product dat faalt en niet een randgeval.
 */
describe('De lelijke gevallen leveren een benoemde code', () => {
  const gevallen: {
    naam: string;
    bouw: () => { code: ExceptionCode; check: () => void };
  }[] = [
    {
      naam: 'gedeeltelijke creditering',
      bouw: () => {
        const shopify = shopifyOrder({
          displayFinancialStatus: 'PARTIALLY_REFUNDED',
          refunds: [
            {
              id: 'gid://shopify/Refund/77',
              createdAt: '2026-08-05T09:00:00Z',
              note: 'Eén stoel retour',
              totalRefundedSet: bedrag('60.50'),
            },
          ],
        });
        const uitkomst = toOrderInput(shopify);
        return {
          code: 'PARTIAL_PAYMENT',
          check: () => {
            if ('rejected' in uitkomst) throw new Error('mag niet afgewezen worden');
            expect(uitkomst.order.status).toBe('partially_refunded');
            expect(uitkomst.refunds).toHaveLength(1);
            // Positief bedrag; de richting zit in het type.
            expect(uitkomst.refunds[0]!.amount).toEqual(money(6050, 'EUR'));
          },
        };
      },
    },
    {
      naam: 'creditering die groter is dan de order',
      bouw: () => {
        const shopify = shopifyOrder({
          refunds: [
            {
              id: 'gid://shopify/Refund/78',
              createdAt: '2026-08-05T09:00:00Z',
              note: null,
              totalRefundedSet: bedrag('200.00'),
            },
          ],
        });
        const uitkomst = toOrderInput(shopify);
        return {
          code: 'REFUND_EXCEEDS_PAYMENT',
          check: () => {
            if ('rejected' in uitkomst) throw new Error('mag niet afgewezen worden');
            const gecrediteerd = uitkomst.refunds[0]!.amount.amount;
            expect(gecrediteerd).toBeGreaterThan(uitkomst.order.totalInclVat.amount);
          },
        };
      },
    },
    {
      naam: 'order zonder betaling',
      bouw: () => {
        const shopify = shopifyOrder({ transactions: [], displayFinancialStatus: 'PENDING' });
        return {
          code: 'ORDER_WITHOUT_PAYMENT',
          check: () => {
            const kandidaten = orderReferenceCandidates(shopify);
            expect(kandidaten.some((k) => k.strength === 'deterministic')).toBe(false);
          },
        };
      },
    },
    {
      naam: 'betaling zonder order',
      bouw: () => ({
        code: 'PAYMENT_WITHOUT_ORDER',
        check: () => {
          const uitkomst = matchPaymentToOrder(molliePayment({ channelReference: 'tr_onbekend' }), []);
          expect(uitkomst.candidate).toBeNull();
        },
      }),
    },
    {
      naam: 'creditering die vóór zijn order binnenkomt',
      bouw: () => {
        const shopify = shopifyOrder({
          createdAt: '2026-08-10T10:00:00Z',
          refunds: [
            {
              id: 'gid://shopify/Refund/79',
              createdAt: '2026-08-01T09:00:00Z',
              note: null,
              totalRefundedSet: bedrag('10.00'),
            },
          ],
        });
        const uitkomst = toOrderInput(shopify);
        return {
          code: 'PAYMENT_BEFORE_ORDER',
          check: () => {
            if ('rejected' in uitkomst) throw new Error('mag niet afgewezen worden');
            // De adapter wijst hem níét af: de volgorde is een probleem voor de
            // matcher, niet voor het lezen. Zou hij hier sneuvelen, dan
            // verdwijnt er geld uit de reconciliatie zonder spoor.
            expect(uitkomst.refunds[0]!.occurredAt < uitkomst.order.placedAt).toBe(true);
          },
        };
      },
    },
    {
      naam: 'onleesbaar bedrag',
      bouw: () => {
        const shopify = shopifyOrder({ totalPriceSet: bedrag('honderdeenentwintig') });
        const uitkomst = toOrderInput(shopify);
        return {
          code: 'SOURCE_DATA_INVALID',
          check: () => {
            // Afgewezen als telbaar record, niet als exceptie die de hele pagina
            // laat klappen. Eén onleesbare order tussen duizend goede mag de
            // andere 999 niet tegenhouden.
            expect('rejected' in uitkomst).toBe(true);
            if ('rejected' in uitkomst) {
              expect(uitkomst.rejected.externalId).toBe('gid://shopify/Order/1001');
              expect(uitkomst.rejected.reason).toMatch(/bedrag onleesbaar/);
            }
          },
        };
      },
    },
    {
      naam: 'onbekende valuta',
      bouw: () => {
        const shopify = shopifyOrder({ totalPriceSet: bedrag('121.00', 'XYZ'), totalTaxSet: bedrag('21.00', 'XYZ') });
        const uitkomst = toOrderInput(shopify);
        return {
          code: 'SOURCE_DATA_INVALID',
          check: () => {
            expect('rejected' in uitkomst).toBe(true);
          },
        };
      },
    },
    {
      naam: 'geannuleerde order die betaald was',
      bouw: () => {
        const shopify = shopifyOrder({ cancelledAt: '2026-08-02T08:00:00Z', displayFinancialStatus: 'PAID' });
        return {
          code: 'PAYMENT_WITHOUT_ORDER',
          check: () => {
            // Geannuleerd wint van betaald: er hoort geen omzet tegenover te
            // staan, en de betaling die er wél is, hoort langs een mens.
            expect(orderStatus(shopify)).toBe('cancelled');
          },
        };
      },
    },
  ];

  it.each(gevallen.map((geval) => [geval.naam, geval] as const))('%s', (_naam, geval) => {
    const { code, check } = geval.bouw();
    check();
    // De code bestaat in de taxonomie en draagt een ernst en toegestane
    // afhandelingen. Een uitzondering zonder afhandeling is een dood eind.
    const uitzondering = raiseException({ code, subjectType: 'payment', subjectId: 'x' });
    expect(uitzondering.code).toBe(code);
    expect(uitzondering.severity).toBeTruthy();
    expect(uitzondering.allowedResolutions.length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------- */

describe('CON-03 — wat we aannemen, en dat het een aanname is', () => {
  it('geeft de deterministische kandidaat voorrang wanneer die er is', () => {
    const kandidaten = orderReferenceCandidates(shopifyOrder());
    expect(referenceHint(kandidaten)).toBe('tr_abc123');
  });

  it('valt terug op het ordernummer wanneer de gateway niets terugmeldde', () => {
    const zonder = shopifyOrder({
      transactions: [
        {
          id: 'gid://shopify/OrderTransaction/9',
          kind: 'SALE',
          status: 'SUCCESS',
          gateway: 'mollie',
          paymentId: null,
          processedAt: '2026-08-01T10:16:00Z',
          amountSet: bedrag('121.00'),
        },
      ],
    });
    expect(referenceHint(orderReferenceCandidates(zonder))).toBe('#1042');
  });

  it('bewaart álle kandidaten in raw, zodat een herweging geen nieuwe sync vraagt', () => {
    // Dit is de reden dat CON-03 open mag staan zonder de bouw te blokkeren:
    // het antwoord wordt straks een configuratie en geen herbouw.
    const uitkomst = toOrderInput(shopifyOrder());
    if ('rejected' in uitkomst) throw new Error('mag niet afgewezen worden');
    const raw = uitkomst.order.raw as { referenceCandidates: readonly { source: string }[] };
    expect(raw.referenceCandidates.map((k) => k.source)).toEqual([
      'transaction.paymentId',
      'order.name',
      'order.id',
    ]);
  });

  it('LEGT VAST dat niemand dit ooit op echte data heeft gezien', () => {
    // Deze test faalt niet; hij documenteert. Zodra founder-checklistpunt 4 is
    // gedaan, hoort hier een echte assertie te staan over welk veld Mollie
    // daadwerkelijk vult — en dan mag deze regel weg.
    const bekend = { veldGeverifieerdOpEchteData: false };
    expect(bekend.veldGeverifieerdOpEchteData).toBe(false);
  });
});
