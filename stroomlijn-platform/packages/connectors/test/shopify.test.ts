import { describe, expect, it } from 'vitest';
import { isConnectorError } from '../src/errors.js';
import {
  SHOPIFY_API_VERSION,
  SHOPIFY_WEBHOOK_SPEC,
  ShopifyConnector,
  ShopifyCostThrottle,
  assertNoGraphqlErrors,
  collectBulkOrders,
  orderReferenceCandidates,
  parseShopifyCost,
  parseShopifyOrder,
  parseShopifyWebhook,
  SHOPIFY_DOCUMENTS,
  SHOPIFY_VELDGEBRUIK,
  shopifyGraphqlUrl,
  shopifyWebhookIdempotencyKey,
} from '../src/shopify.js';
import { SHOPIFY_OAUTH, buildAuthorizationUrl, createPkcePair, shopifyUrls } from '../src/oauth2.js';
import { verifyWebhookSignature } from '../src/webhookSignature.js';
import { createHmac } from 'node:crypto';

/**
 * Contracttests tegen realistische fixtures — inclusief de lelijke gevallen.
 *
 * `AGENTS.md` §TESTING RULES noemt ze bij naam: gedeeltelijke crediteringen,
 * afrekeningen over een periodegrens, chargebacks en dubbele webhooks. Ze staan
 * hier omdat ze in productie de norm zijn en niet de uitzondering: een webshop
 * zonder retouren bestaat niet, en een matcher die alleen de schone gevallen
 * aankan, automatiseert precies het werk dat toch al geen tijd kostte.
 */

/**
 * De identifiers in een GraphQL-document, zonder de inhoud van stringliteralen.
 *
 * Zonder die uitzondering lekt de datum uit het bulkfilter
 * (`updated_at:>='2026-01-01T00:00:00.000Z'`) als de "velden" `T00` en `Z` naar
 * binnen. Het `"""`-blok blijft wél staan: dat draagt de bulk-query zelf, en
 * juist die velden moeten meegeteld worden.
 */
function graphqlIdentifiers(document: string): string[] {
  const BEWAAR = '\u0001DRIEQUOTE\u0001';
  const zonderStrings = document
    .split('"""')
    .join(BEWAAR)
    .replace(/'[^']*'/g, ' ')
    .replace(/"[^"]*"/g, ' ')
    .split(BEWAAR)
    .join(' ');
  return zonderStrings.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
}

const SHOP = 'testwinkel.myshopify.com';

/** Een bedrag zoals Shopify het levert: string, twee decimalen, plus valuta. */
function geld(bedrag: string, valuta = 'EUR'): Record<string, unknown> {
  return { shopMoney: { amount: bedrag, currencyCode: valuta } };
}

function orderJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'gid://shopify/Order/1001',
    name: '#1042',
    createdAt: '2026-08-01T10:15:00Z',
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: 'FULFILLED',
    cancelledAt: null,
    currencyCode: 'EUR',
    email: 'klant@voorbeeld.nl',
    billingAddress: { countryCodeV2: 'NL' },
    totalPriceSet: geld('121.00'),
    totalTaxSet: geld('21.00'),
    lineItems: {
      edges: [
        {
          node: {
            id: 'gid://shopify/LineItem/1',
            title: 'Tuinstoel',
            quantity: 2,
            originalTotalSet: geld('121.00'),
            taxLines: [{ rate: 0.21, priceSet: geld('21.00') }],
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
        amountSet: geld('121.00'),
      },
    ],
    refunds: [],
    ...overrides,
  };
}

/** Antwoordt op elke GraphQL-aanroep met een vaste body. */
function stubFetch(antwoorden: readonly unknown[]): {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  calls: { url: string; body: unknown }[];
} {
  const calls: { url: string; body: unknown }[] = [];
  let index = 0;
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({ url: input, body: JSON.parse(String(init.body)) });
      const payload = antwoorden[Math.min(index, antwoorden.length - 1)];
      index += 1;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
}

function ordersAntwoord(
  nodes: readonly Record<string, unknown>[],
  opties: { hasNextPage?: boolean; endCursor?: string; cost?: Record<string, unknown> } = {},
): Record<string, unknown> {
  return {
    data: {
      orders: {
        edges: nodes.map((node, i) => ({ cursor: `c${i}`, node })),
        pageInfo: { hasNextPage: opties.hasNextPage ?? false, endCursor: opties.endCursor ?? 'c-eind' },
      },
    },
    extensions: {
      cost: opties.cost ?? {
        requestedQueryCost: 302,
        actualQueryCost: 112,
        throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 888, restoreRate: 100 },
      },
    },
  };
}

/* -------------------------------------------------------------------------- */

describe('Shopify — het adres en de versie', () => {
  it('spijkert de API-versie vast in de URL', () => {
    // Geen versie meesturen betekent de oudste ondersteunde krijgen, en dus
    // zonder aankondiging kapotgaan wanneer die uit ondersteuning loopt.
    expect(shopifyGraphqlUrl(SHOP)).toBe(`https://${SHOP}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
    expect(SHOPIFY_API_VERSION).toMatch(/^\d{4}-\d{2}$/);
  });

  it('weigert een winkeladres dat geen myshopify-domein is', () => {
    // Dit is een beveiligingscontrole en geen netheidscontrole: de winkelnaam
    // belandt in de host van een URL waar de gebruiker met een OAuth-code heen
    // gestuurd wordt.
    for (const kwaad of ['evil.example', 'winkel.myshopify.com.evil.example', 'winkel.myshopify.com/pad', '']) {
      expect(() => shopifyUrls(kwaad)).toThrow(/geen geldig Shopify-winkeladres/);
    }
    expect(shopifyUrls(SHOP).tokenUrl).toBe(`https://${SHOP}/admin/oauth/access_token`);
  });
});

describe('Shopify — rechten en PKCE', () => {
  it('vraagt uitsluitend leesrechten', () => {
    // Een schrijfrecht dat we nooit gebruiken is een aansprakelijkheid die
    // niemand aan een klant kan uitleggen. Deze test is de bewaker daarvan.
    for (const scope of SHOPIFY_OAUTH.defaultScopes) {
      expect(scope.startsWith('read_')).toBe(true);
    }
    expect(SHOPIFY_OAUTH.defaultScopes).toEqual(['read_orders', 'read_refunds', 'read_customers']);
    // read_all_orders vraagt goedkeuring van Shopify en dat is onbevestigd.
    expect(SHOPIFY_OAUTH.defaultScopes).not.toContain('read_all_orders');
  });

  it('zet de PKCE-challenge in de autorisatie-URL', () => {
    const pkce = createPkcePair();
    const url = new URL(
      buildAuthorizationUrl(SHOPIFY_OAUTH, {
        clientId: 'client-abc',
        redirectUri: 'https://app.stroomlijn.ai/api/oauth/callback/shopify',
        state: 'state-xyz',
        shop: SHOP,
        pkce,
      }),
    );

    expect(url.host).toBe(SHOP);
    expect(url.searchParams.get('code_challenge')).toBe(pkce.challenge);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    // De verifier is het geheim en hoort de aanvraag nooit te verlaten.
    expect(url.toString()).not.toContain(pkce.verifier);
    expect(url.searchParams.get('scope')).toBe('read_orders,read_refunds,read_customers');
  });

  it('weigert een autorisatie-URL zonder PKCE of zonder winkel', () => {
    // Vergeten zou de bescherming stilzwijgend weglaten: alles blijft werken.
    expect(() =>
      buildAuthorizationUrl(SHOPIFY_OAUTH, {
        clientId: 'c',
        redirectUri: 'https://app.stroomlijn.ai/cb',
        state: 's',
        shop: SHOP,
      }),
    ).toThrow(/PKCE/);
    expect(() =>
      buildAuthorizationUrl(SHOPIFY_OAUTH, {
        clientId: 'c',
        redirectUri: 'https://app.stroomlijn.ai/cb',
        state: 's',
        pkce: createPkcePair(),
      }),
    ).toThrow(/winkeladres/);
  });

  it('maakt een verifier van minstens 43 tekens en een S256-challenge', () => {
    const { verifier, challenge, method } = createPkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43); // RFC 7636 §4.1
    expect(method).toBe('S256');
    expect(challenge).not.toBe(verifier);
    expect(createPkcePair().verifier).not.toBe(verifier);
  });
});

describe('Shopify — kosten en throttling', () => {
  it('leest de budgetstand uit extensions.cost', () => {
    const cost = parseShopifyCost({
      extensions: {
        cost: {
          requestedQueryCost: 302,
          actualQueryCost: 112,
          throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 688, restoreRate: 100 },
        },
      },
    });
    expect(cost).toEqual({
      requestedQueryCost: 302,
      actualQueryCost: 112,
      maximumAvailable: 1000,
      currentlyAvailable: 688,
      restoreRate: 100,
    });
  });

  it('geeft undefined wanneer de kosten ontbreken, in plaats van te gokken', () => {
    expect(parseShopifyCost({ data: {} })).toBeUndefined();
    expect(parseShopifyCost(null)).toBeUndefined();
    expect(parseShopifyCost({ extensions: { cost: {} } })).toBeUndefined();
  });

  it('paceert op de wérkelijke kosten en niet op de gevraagde', () => {
    // Bij een connectie met first:100 waar er 3 resultaten zijn, is het verschil
    // bijna het hele bedrag. Op de gevraagde kosten pacen zou factor dertig te
    // traag zijn.
    const throttle = new ShopifyCostThrottle();
    throttle.observeCost({
      requestedQueryCost: 302,
      actualQueryCost: 12,
      maximumAvailable: 1000,
      currentlyAvailable: 988,
      restoreRate: 100,
    });
    expect(throttle.status.expectedCost).toBe(12);
  });

  it('wacht wanneer het budget niet toereikend is, en niet wanneer het dat wel is', async () => {
    const geslapen: number[] = [];
    const throttle = new ShopifyCostThrottle({
      reserve: 50,
      sleep: async (ms) => {
        geslapen.push(ms);
      },
    });

    // Ruim budget: geen wachttijd.
    throttle.observeCost({
      requestedQueryCost: 100,
      actualQueryCost: 100,
      maximumAvailable: 1000,
      currentlyAvailable: 900,
      restoreRate: 100,
    });
    await throttle.acquire();
    expect(geslapen).toEqual([]);

    // Bijna leeg: 10 beschikbaar, 100 nodig plus 50 reserve → 140 tekort bij
    // 100 punten per seconde is ~1,4 seconde.
    throttle.observeCost({
      requestedQueryCost: 100,
      actualQueryCost: 100,
      maximumAvailable: 1000,
      currentlyAvailable: 10,
      restoreRate: 100,
    });
    await throttle.acquire();
    expect(geslapen).toHaveLength(1);
    expect(geslapen[0]).toBeGreaterThan(1000);
    expect(geslapen[0]).toBeLessThan(2000);
  });

  it('wacht niet vóórdat er ooit een meting is geweest', async () => {
    const geslapen: number[] = [];
    const throttle = new ShopifyCostThrottle({
      sleep: async (ms) => {
        geslapen.push(ms);
      },
    });
    await throttle.acquire();
    expect(geslapen).toEqual([]);
  });
});

describe('Shopify — fouten komen binnen met HTTP 200', () => {
  it('herkent THROTTLED als herhaalbaar', () => {
    try {
      assertNoGraphqlErrors({
        errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
      });
      expect.unreachable('had moeten gooien');
    } catch (fout) {
      expect(isConnectorError(fout)).toBe(true);
      if (isConnectorError(fout)) {
        expect(fout.kind).toBe('rate_limit');
        expect(fout.retryable).toBe(true);
      }
    }
  });

  it('herkent een ontbrekend recht als niet-herhaalbaar', () => {
    // Opnieuw proberen lost een ontbrekende scope nooit op; het vraagt om
    // opnieuw koppelen. Blijven proberen is hier de dure fout.
    try {
      assertNoGraphqlErrors({
        errors: [{ message: 'Access denied for orders field', extensions: { code: 'ACCESS_DENIED' } }],
      });
      expect.unreachable('had moeten gooien');
    } catch (fout) {
      expect(isConnectorError(fout) && fout.kind).toBe('auth');
      expect(isConnectorError(fout) && fout.retryable).toBe(false);
    }
  });

  it('laat een schoon antwoord door', () => {
    expect(() => assertNoGraphqlErrors({ data: { shop: { name: 'Test' } } })).not.toThrow();
    expect(() => assertNoGraphqlErrors({ data: {}, errors: [] })).not.toThrow();
  });

  it('laat de sync niet doorlopen op een 200 met een foutlichaam', async () => {
    // Dit is de val: response.ok is true bij een verlopen token. Zonder de
    // controle zou de cursor doorschuiven over lege pagina's, en dan is er data
    // weg zonder dat iets rood werd.
    const { fetch } = stubFetch([{ errors: [{ message: 'Invalid API key or access token' }] }]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch, sleep: async () => {} });
    await expect(connector.listOrders({})).rejects.toThrow(/Invalid API key/);
  });
});

describe('Shopify — orders lezen', () => {
  it('leest een schone order met alle velden', async () => {
    const { fetch, calls } = stubFetch([ordersAntwoord([orderJson()])]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 'shpat_geheim', fetch });

    const pagina = await connector.listOrders({});

    expect(pagina.items).toHaveLength(1);
    const order = pagina.items[0]!;
    expect(order.name).toBe('#1042');
    expect(order.totalPriceSet).toEqual({ amount: '121.00', currencyCode: 'EUR' });
    expect(order.lines[0]!.vatRatePercent).toBe(21); // 0.21 → 21, hele procenten
    expect(order.transactions[0]!.paymentId).toBe('tr_abc123');
    expect(pagina.nextCursor).toBeNull();

    // Het token gaat in een header en nooit in de URL — die belandt in logs.
    expect(calls[0]!.url).not.toContain('shpat_geheim');
  });

  it('geeft de cursor terug zolang er meer pagina’s zijn', async () => {
    const { fetch } = stubFetch([
      ordersAntwoord([orderJson()], { hasNextPage: true, endCursor: 'cursor-2' }),
    ]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    const pagina = await connector.listOrders({});
    expect(pagina.nextCursor).toBe('cursor-2');
  });

  it('filtert op bijgewerkt en niet op aangemaakt', async () => {
    // Een order van vorige week die vandaag gecrediteerd wordt, moet opnieuw
    // langskomen. Op createdAt synchroniseren is de klassieke manier om
    // crediteringen te missen — en die zijn precies waar dit product over gaat.
    const { fetch, calls } = stubFetch([ordersAntwoord([])]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    await connector.listOrders({ updatedAtMin: new Date('2026-07-01T00:00:00Z') });

    const variables = (calls[0]!.body as { variables: { query: string | null } }).variables;
    expect(variables.query).toContain('updated_at:');
    expect(variables.query).not.toContain('created_at:');
  });

  it('vraagt nooit meer dan 100 knopen per connectie', async () => {
    // De harde grens is 1.000 punten per query, en dat is een weigering en geen
    // throttle. 250 orders × (100 regels + 20 transacties) zit daar ruim boven.
    const { fetch, calls } = stubFetch([ordersAntwoord([])]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    await connector.listOrders({});
    const query = (calls[0]!.body as { query: string }).query;
    expect(query).toContain('orders(first: 100');
    const groottes = [...query.matchAll(/first:\s*(\d+)/g)].map((treffer) => Number(treffer[1]));
    expect(groottes.length).toBeGreaterThan(0);
    for (const grootte of groottes) expect(grootte).toBeLessThanOrEqual(100);
  });
});

describe('Shopify — de lelijke gevallen', () => {
  it('een gedeeltelijke creditering', () => {
    const order = parseShopifyOrder(
      orderJson({
        displayFinancialStatus: 'PARTIALLY_REFUNDED',
        refunds: [
          {
            id: 'gid://shopify/Refund/77',
            createdAt: '2026-08-05T09:00:00Z',
            note: 'Eén stoel retour',
            totalRefundedSet: geld('60.50'),
          },
        ],
      }),
    );
    expect(order.refunds).toHaveLength(1);
    // Positief. De richting zit in het type, niet in het teken.
    expect(order.refunds[0]!.totalRefundedSet.amount).toBe('60.50');
    expect(order.displayFinancialStatus).toBe('PARTIALLY_REFUNDED');
  });

  it('een creditering die vóór zijn order binnenkomt', async () => {
    // Komt voor bij een backfill die op updated_at sorteert: de creditering van
    // vandaag hoort bij een order van vorige maand. De connector mag dat niet
    // afwijzen — de volgorde is een probleem van de matcher, niet van het lezen.
    const { fetch } = stubFetch([
      ordersAntwoord([
        orderJson({
          id: 'gid://shopify/Order/2002',
          createdAt: '2026-06-01T10:00:00Z',
          displayFinancialStatus: 'REFUNDED',
          refunds: [
            {
              id: 'gid://shopify/Refund/88',
              createdAt: '2026-08-19T12:00:00Z',
              note: null,
              totalRefundedSet: geld('121.00'),
            },
          ],
        }),
      ]),
    ]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    const pagina = await connector.listOrders({});
    const order = pagina.items[0]!;
    expect(new Date(order.refunds[0]!.createdAt) > new Date(order.createdAt)).toBe(true);
  });

  it('een order zonder betaling', () => {
    // Een order op rekening, of een die nog niet betaald is. Er is dan geen
    // enkele deterministische referentiekandidaat.
    const order = parseShopifyOrder(orderJson({ transactions: [], displayFinancialStatus: 'PENDING' }));
    const kandidaten = orderReferenceCandidates(order);
    expect(kandidaten.every((k) => k.strength === 'heuristic')).toBe(true);
    expect(kandidaten.map((k) => k.source)).toEqual(['order.name', 'order.id']);
  });

  it('een betaling zonder kenmerk van de gateway', () => {
    // Dit is CON-03 in zijn scherpste vorm: de transactie bestaat, maar het veld
    // waarop deterministisch gematcht zou worden, is leeg.
    const order = parseShopifyOrder(
      orderJson({
        transactions: [
          {
            id: 'gid://shopify/OrderTransaction/9',
            kind: 'SALE',
            status: 'SUCCESS',
            gateway: 'mollie',
            paymentId: null,
            processedAt: '2026-08-01T10:16:00Z',
            amountSet: geld('121.00'),
          },
        ],
      }),
    );
    const kandidaten = orderReferenceCandidates(order);
    expect(kandidaten.find((k) => k.strength === 'deterministic')).toBeUndefined();
    // En toch is er iets om mee verder te gaan: het ordernummer.
    expect(kandidaten[0]).toEqual({ source: 'order.name', value: '#1042', strength: 'heuristic' });
  });

  /* ------------------------------------------------------------------------ */
  /*  Btw per regel — het gat dat de contractcontrole zichtbaar maakte           */
  /* ------------------------------------------------------------------------ */

  /**
   * Deze vier tests bestaan omdat er tot 2026-08-21 géén test was die het
   * btw-bedrag van een orderregel las.
   *
   * De query vroeg `totalTaxSet` op `LineItem`, dat veld bestaat daar niet, en
   * de 38 tests hierboven bleven groen — want de fixtures bevatten hetzelfde
   * verzonnen veld dat de query vroeg. Een fixture die uit dezelfde lezing komt
   * als de query kan die lezing niet tegenspreken. `scripts/contract-shopify.ts`
   * kan dat wel en deed het binnen een seconde; deze tests zorgen dat het
   * bedrag daarna ook werkelijk ergens op wordt vastgelegd.
   */
  it('telt het btw-bedrag van een regel uit taxLines', () => {
    const order = parseShopifyOrder(orderJson());
    expect(order.lines[0]!.totalTaxSet).toEqual({ amount: '21.00', currencyCode: 'EUR' });
  });

  it('telt meerdere belastingregels op één orderregel bij elkaar op', () => {
    // Twee jurisdicties op één regel is de normale vorm zodra een winkel naar
    // een land verkoopt met een deelstaat- of provinciebelasting. Alleen de
    // eerste nemen zou het verschil stilzwijgend laten verdwijnen.
    const order = parseShopifyOrder(
      orderJson({
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Tuinstoel',
                quantity: 1,
                originalTotalSet: geld('100.00'),
                taxLines: [
                  { rate: 0.05, priceSet: geld('5.00') },
                  { rate: 0.0975, priceSet: geld('9.75') },
                ],
              },
            },
          ],
        },
      }),
    );
    expect(order.lines[0]!.totalTaxSet).toEqual({ amount: '14.75', currencyCode: 'EUR' });
  });

  it('telt op zonder drijvende-komma ruis', () => {
    // 0.1 + 0.2 is in JavaScript 0.30000000000000004. Op een btw-bedrag is dat
    // het verschil tussen een boeking die klopt en een uitzondering die een
    // mens moet wegwerken. AGENTS.md regel 4: geld is nooit een float.
    const order = parseShopifyOrder(
      orderJson({
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Tuinstoel',
                quantity: 1,
                originalTotalSet: geld('100.00'),
                taxLines: [
                  { rate: 0.01, priceSet: geld('0.10') },
                  { rate: 0.02, priceSet: geld('0.20') },
                ],
              },
            },
          ],
        },
      }),
    );
    expect(order.lines[0]!.totalTaxSet.amount).toBe('0.30');
  });

  it('geeft nul btw met de valuta van de order als er geen belastingregels zijn', () => {
    const order = parseShopifyOrder(
      orderJson({
        currencyCode: 'SEK',
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Tuinstoel',
                quantity: 1,
                originalTotalSet: geld('100.00', 'SEK'),
                taxLines: [],
              },
            },
          ],
        },
      }),
    );
    expect(order.lines[0]!.totalTaxSet).toEqual({ amount: '0.00', currencyCode: 'SEK' });
  });

  /**
   * De bulk-mutatie draagt zijn query in een `"""`-blok, en GraphQL valideert
   * de inhoud daarvan niet. Daardoor kon dezelfde veldfout er twee keer in
   * zitten terwijl de contractcontrole er maar één zag.
   *
   * Sinds 2026-08-21 komen beide documenten uit dezelfde bladveld-constanten.
   * Deze test houdt dat zo: elk veld in de bulk-mutatie moet ook in de
   * gepagineerde query staan, en die wordt wél tegen Shopify's schema getoetst.
   */
  it('de bulk-mutatie gebruikt geen veld dat de gepagineerde query niet kent', () => {
    const velden = (document: string): Set<string> =>
      new Set(
        graphqlIdentifiers(document).filter(
          (woord) => !['query', 'mutation', 'edges', 'node', 'first', 'after', 'sortKey'].includes(woord),
        ),
      );

    const gepagineerd = SHOPIFY_DOCUMENTS.find((d) => d.naam === 'orders');
    const bulk = SHOPIFY_DOCUMENTS.find((d) => d.naam.startsWith('bulk-orders'));
    expect(gepagineerd).toBeDefined();
    expect(bulk).toBeDefined();

    const bekend = velden(gepagineerd!.document);
    // Wat alleen de bulk-mutatie zelf mag noemen: de mutatie-omhulling.
    const omhulling = new Set([
      'StroomlijnBulkOrders',
      'bulkOperationRunQuery',
      'bulkOperation',
      'status',
      'userErrors',
      'field',
      'message',
      'updated_at',
    ]);

    const onbekend = [...velden(bulk!.document)].filter(
      (veld) => !bekend.has(veld) && !omhulling.has(veld) && !/^\d/.test(veld),
    );
    expect(onbekend).toEqual([]);
  });

  /**
   * Houdt `SHOPIFY_VELDGEBRUIK` gelijk aan wat de documenten werkelijk vragen.
   *
   * Die lijst voedt de verouderingscontrole in `scripts/contract-shopify.ts`, en
   * die controle vond op 2026-08-21 dat `currentBulkOperation` in alle vier de
   * ondersteunde versies verouderd was. Een handgeschreven lijst die achterloopt
   * op de documenten, controleert precies de velden die niet meer gebruikt
   * worden — en laat het nieuwe veld ongezien. Deze test is de enige reden dat
   * die lijst met de hand mag worden bijgehouden.
   */
  it('elk veld in de documenten staat in SHOPIFY_VELDGEBRUIK', () => {
    const bekend = new Set(Object.values(SHOPIFY_VELDGEBRUIK).flat());
    // GraphQL-sleutelwoorden, argumentnamen, typenamen en waarden: die zijn geen
    // veld en horen niet in de lijst.
    const geenVeld = new Set([
      'query', 'mutation', 'edges', 'node', 'first', 'after', 'before', 'last',
      'cursor', 'sortKey', 'reverse', 'String', 'Int', 'Boolean',
      'UPDATED_AT', 'CREATED_AT', 'StroomlijnOrders', 'StroomlijnBulkOrders',
      'updated_at', 'true', 'false', 'null',
    ]);

    const ontbrekend = new Set<string>();
    for (const { document } of SHOPIFY_DOCUMENTS) {
      for (const woord of graphqlIdentifiers(document)) {
        if (bekend.has(woord) || geenVeld.has(woord)) continue;
        if (woord in SHOPIFY_VELDGEBRUIK) continue; // een typenaam
        ontbrekend.add(woord);
      }
    }
    expect([...ontbrekend].sort()).toEqual([]);
  });

  it('een order met nul btw — export buiten de EU', () => {
    const order = parseShopifyOrder(
      orderJson({
        totalPriceSet: geld('100.00'),
        totalTaxSet: geld('0.00'),
        billingAddress: { countryCodeV2: 'US' },
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Tuinstoel',
                quantity: 1,
                originalTotalSet: geld('100.00'),
                taxLines: [],
              },
            },
          ],
        },
      }),
    );
    expect(order.lines[0]!.vatRatePercent).toBe(0);
    expect(order.billingCountryCode).toBe('US');
  });

  it('een btw-tarief met drijvende-komma ruis', () => {
    // Shopify levert soms 0.20999999999999999. Naar beneden afkappen zou 20%
    // opleveren, en dan klopt de boeking op een cent na nooit.
    const order = parseShopifyOrder(
      orderJson({
        lineItems: {
          edges: [
            {
              node: {
                id: 'l1',
                title: 'Tuinstoel',
                quantity: 1,
                originalTotalSet: geld('121.00'),
                taxLines: [{ rate: 0.20999999999999999, priceSet: geld('21.00') }],
              },
            },
          ],
        },
      }),
    );
    expect(order.lines[0]!.vatRatePercent).toBe(21);
  });

  it('een geannuleerde order', () => {
    const order = parseShopifyOrder(
      orderJson({ cancelledAt: '2026-08-02T08:00:00Z', displayFinancialStatus: 'REFUNDED' }),
    );
    expect(order.cancelledAt).not.toBeNull();
  });
});

describe('Shopify — webhooks', () => {
  const geheim = 'shpss_webhook_geheim';

  it('verifieert de handtekening over de rauwe bytes', () => {
    const rawBody = Buffer.from(JSON.stringify({ id: 1001, name: '#1042' }));
    const handtekening = createHmac('sha256', geheim).update(rawBody).digest('base64');

    const uitkomst = verifyWebhookSignature(SHOPIFY_WEBHOOK_SPEC, {
      rawBody,
      headers: { 'x-shopify-hmac-sha256': handtekening },
      secret: geheim,
    });
    expect(uitkomst.valid).toBe(true);
  });

  it('weigert een handtekening over opnieuw geserialiseerde JSON', () => {
    // Het hele punt van "rauw": parsen en opnieuw serialiseren verandert spaties
    // en sleutelvolgorde, en dan klopt de handtekening niet meer.
    const origineel = Buffer.from('{"id":1001, "name":"#1042"}');
    const opnieuw = Buffer.from(JSON.stringify(JSON.parse(origineel.toString())));
    const handtekening = createHmac('sha256', geheim).update(origineel).digest('base64');

    const uitkomst = verifyWebhookSignature(SHOPIFY_WEBHOOK_SPEC, {
      rawBody: opnieuw,
      headers: { 'x-shopify-hmac-sha256': handtekening },
      secret: geheim,
    });
    expect(uitkomst.valid).toBe(false);
  });

  it('weigert een verkeerde handtekening', () => {
    const rawBody = Buffer.from('{"id":1001}');
    const uitkomst = verifyWebhookSignature(SHOPIFY_WEBHOOK_SPEC, {
      rawBody,
      headers: { 'x-shopify-hmac-sha256': createHmac('sha256', 'ander-geheim').update(rawBody).digest('base64') },
      secret: geheim,
    });
    expect(uitkomst.valid).toBe(false);
  });

  it('dedupliceert op de afleverings-id en niet op de order', () => {
    // Shopify garandeert at-least-once. Dezelfde aflevering twee keer is één
    // gebeurtenis; dezelfde order twee keer bijgewerkt zijn er twee.
    const headers = (deliveryId: string, topic = 'orders/updated'): Headers =>
      new Headers({
        'x-shopify-topic': topic,
        'x-shopify-shop-domain': SHOP,
        'x-shopify-webhook-id': deliveryId,
        'x-shopify-api-version': SHOPIFY_API_VERSION,
      });

    const eerste = parseShopifyWebhook(headers('delivery-1'), { id: 1001 });
    const herhaling = parseShopifyWebhook(headers('delivery-1'), { id: 1001 });
    const tweedeWijziging = parseShopifyWebhook(headers('delivery-2'), { id: 1001 });

    expect(shopifyWebhookIdempotencyKey(eerste)).toBe(shopifyWebhookIdempotencyKey(herhaling));
    expect(shopifyWebhookIdempotencyKey(eerste)).not.toBe(shopifyWebhookIdempotencyKey(tweedeWijziging));
    // De winkel zit in de sleutel: twee winkels kunnen dezelfde afleverings-id
    // niet delen, maar de sleutel mag daar niet van afhangen.
    expect(shopifyWebhookIdempotencyKey(eerste)).toContain(SHOP);
  });

  it('weigert een webhook zonder de verplichte kopregels', () => {
    expect(() => parseShopifyWebhook(new Headers({ 'x-shopify-topic': 'orders/create' }), {})).toThrow(
      /X-Shopify-Topic, -Shop-Domain of -Webhook-Id/,
    );
  });
});

describe('Shopify — bulk operations', () => {
  it('knoopt de platte JSONL weer aan elkaar', async () => {
    // Bulk levert genestte objecten plat, met __parentId. Ze weer aan elkaar
    // knopen is werk dat precies één keer gebeurt — hier.
    async function* regels(): AsyncGenerator<string> {
      yield JSON.stringify({
        id: 'gid://shopify/Order/1',
        name: '#1',
        createdAt: '2026-08-01T00:00:00Z',
        currencyCode: 'EUR',
        totalPriceSet: geld('121.00'),
        totalTaxSet: geld('21.00'),
      });
      yield JSON.stringify({
        id: 'gid://shopify/LineItem/1',
        __parentId: 'gid://shopify/Order/1',
        title: 'Tuinstoel',
        quantity: 1,
        originalTotalSet: geld('121.00'),
        taxLines: [{ rate: 0.21, priceSet: geld('21.00') }],
      });
      yield '';
      yield JSON.stringify({
        id: 'gid://shopify/Refund/1',
        __parentId: 'gid://shopify/Order/1',
        createdAt: '2026-08-05T00:00:00Z',
        note: null,
        totalRefundedSet: geld('60.50'),
      });
    }

    const orders = await collectBulkOrders(regels());
    expect(orders).toHaveLength(1);
    expect(orders[0]!.lines).toHaveLength(1);
    expect(orders[0]!.refunds).toHaveLength(1);
    // Bulk levert geen transacties mee. Dat is een echte beperking en geen
    // vergetelheid, en de test legt hem vast zodat niemand erop bouwt.
    expect(orders[0]!.transactions).toEqual([]);
  });

  it('valt niet stil over een regel die geen JSON is', async () => {
    async function* regels(): AsyncGenerator<string> {
      yield '{ dit is geen json';
    }
    await expect(collectBulkOrders(regels())).rejects.toThrow(/geen JSON/);
  });

  it('meldt "al bezig" als herhaalbaar en niet als storing', async () => {
    const { fetch } = stubFetch([
      {
        data: {
          bulkOperationRunQuery: {
            bulkOperation: null,
            userErrors: [{ field: null, message: 'A bulk query operation for this app and shop is already in progress' }],
          },
        },
      },
    ]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch, sleep: async () => {} });
    try {
      await connector.startBulkOrders();
      expect.unreachable('had moeten gooien');
    } catch (fout) {
      expect(isConnectorError(fout) && fout.retryable).toBe(true);
    }
  });

  it('leest de stand van de lopende operatie', async () => {
    const { fetch } = stubFetch([
      {
        data: {
          bulkOperations: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/BulkOperation/1',
                  status: 'COMPLETED',
                  errorCode: null,
                  objectCount: '18432',
                  url: 'https://storage.example/bulk.jsonl',
                  partialDataUrl: null,
                },
              },
            ],
          },
        },
      },
    ]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    const stand = await connector.pollBulkOperation();
    expect(stand.status).toBe('COMPLETED');
    expect(stand.objectCount).toBe(18432);
    expect(stand.url).toBe('https://storage.example/bulk.jsonl');
  });

  it('meldt NONE wanneer er nog nooit een bulk-operatie gedraaid heeft', async () => {
    // Een lege verzameling is een geldige toestand en geen fout. Vóór de
    // migratie weg van het verouderde `currentBulkOperation` was dit een
    // ontbrekend object; nu is het een lege lijst randen, en dat verschil moet
    // ergens vastliggen.
    const { fetch } = stubFetch([{ data: { bulkOperations: { edges: [] } } }]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    const stand = await connector.pollBulkOperation();
    expect(stand).toEqual({ id: null, status: 'NONE', objectCount: 0, url: null, errorCode: null });
  });

  it('vraagt de bulkstand niet meer op via het verouderde currentBulkOperation', async () => {
    // Verouderd in alle vier de ondersteunde API-versies, met een expliciete
    // vervanger. Dit houdt de migratie vast: terugvallen zou werken tot de
    // versie waarin Shopify het weghaalt, en dan stilvallen op het backfillpad
    // van een nieuwe klant.
    const { fetch, calls } = stubFetch([{ data: { bulkOperations: { edges: [] } } }]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    await connector.pollBulkOperation();
    const verstuurd = (calls[0]!.body as { query: string }).query;
    expect(verstuurd).not.toContain('currentBulkOperation');
    expect(verstuurd).toContain('bulkOperations');
  });

  it('bouwt geen first-argument in een bulkquery', async () => {
    // Shopify weigert de mutatie met een `first` erin: bulk levert per definitie
    // alles, en pagineren binnen iets dat niet pagineert is tegenstrijdig.
    const { fetch, calls } = stubFetch([
      { data: { bulkOperationRunQuery: { bulkOperation: { id: 'gid://x/1', status: 'CREATED' }, userErrors: [] } } },
    ]);
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch });
    await connector.startBulkOrders();
    const query = (calls[0]!.body as { query: string }).query;
    expect(query).not.toMatch(/first:/);
  });
});

describe('Shopify — het token lekt niet', () => {
  it('zet het token in een header en niet in de URL of een foutmelding', async () => {
    const token = 'shpat_zeer_geheim_token';
    const gezien: { url: string; headers: Record<string, string> }[] = [];
    const fetch = async (input: string, init: RequestInit): Promise<Response> => {
      gezien.push({ url: input, headers: Object.fromEntries(new Headers(init.headers).entries()) });
      return new Response(JSON.stringify({ errors: [{ message: 'Kapot' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const connector = new ShopifyConnector({ shop: SHOP, accessToken: token, fetch, sleep: async () => {} });

    await expect(connector.ping()).rejects.toThrow(/Kapot/);
    await expect(connector.ping()).rejects.not.toThrow(new RegExp(token));

    expect(gezien[0]!.headers['x-shopify-access-token']).toBe(token);
    expect(gezien[0]!.url).not.toContain(token);
  });
});

describe('Shopify — de doorloop met de kostenthrottle', () => {
  it('haalt twee pagina’s op en wacht tussendoor wanneer het budget krap is', async () => {
    const geslapen: number[] = [];
    const throttle = new ShopifyCostThrottle({
      sleep: async (ms) => {
        geslapen.push(ms);
      },
    });

    const krap = {
      requestedQueryCost: 200,
      actualQueryCost: 200,
      throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 5, restoreRate: 100 },
    };
    const { fetch } = stubFetch([
      ordersAntwoord([orderJson()], { hasNextPage: true, endCursor: 'c2', cost: krap }),
      ordersAntwoord([orderJson({ id: 'gid://shopify/Order/1002', name: '#1043' })], { cost: krap }),
    ]);

    const connector = new ShopifyConnector({ shop: SHOP, accessToken: 't', fetch, throttle, sleep: async () => {} });
    const eerste = await connector.listOrders({});
    const tweede = await connector.listOrders({ cursor: eerste.nextCursor });

    expect(tweede.items[0]!.name).toBe('#1043');
    // De eerste aanroep had nog geen meting; de tweede wél, en die was krap.
    expect(geslapen.length).toBeGreaterThanOrEqual(1);
  });
});
