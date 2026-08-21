import { ConnectorError } from './errors.js';
import { HttpClient, type FetchLike, type SleepLike, type Throttle } from './http.js';
import {
  expectArray,
  expectObject,
  expectString,
  optionalArray,
  optionalObject,
  optionalString,
  type JsonObject,
} from './json.js';
import type { WebhookVerificationSpec } from './webhookSignature.js';

/**
 * Shopify — de verkoopkant van de wedge.
 *
 * Dit is de connector die `current_state.md` twee maanden lang als "genuinely
 * missing" opsomde. Wat hij levert is één ding: **orders en crediteringen, in
 * een vorm waar de matching-engine niets van Shopify aan kan zien.**
 *
 * ============================================================================
 * VIER DINGEN DIE DEZE API ANDERS MAKEN DAN DE ANDERE ZEVEN
 * ============================================================================
 *
 * **1. GraphQL, niet REST.** De REST Admin API is legacy en krijgt geen nieuwe
 * functionaliteit; nieuwe publieke inzendingen móéten GraphQL zijn (SRC-004).
 * Een REST-ontwerp overzetten is dus werk dat één keer gedaan wordt en daarna
 * opnieuw. Alles hieronder praat GraphQL, en dat betekent ook: één endpoint,
 * altijd POST, en fouten die met **HTTP 200** binnenkomen. Zie
 * `assertNoUserErrors`.
 *
 * **2. De limiet is een kostenbudget, geen aantal verzoeken.** Shopify rekent
 * per veld: een scalar kost 0, een object 1, een connectie schaalt met
 * `first`/`last`, en een mutatie kost 10. Het budget is een lekkende emmer met
 * een herstelsnelheid, en elk antwoord draagt de actuele stand mee in
 * `extensions.cost.throttleStatus`. **Er is dus geen verzoeken-per-seconde die
 * hier ingebouwd kan worden**, en een `WindowThrottle` zoals bij Exact Online is
 * hier de verkeerde vorm — die zou tegelijk te traag zijn voor goedkope
 * queries en te snel voor dure. `ShopifyCostThrottle` leest de stand en wacht
 * op basis van wat de vólgende query gaat kosten.
 *
 * **3. De backfill loopt niet via deze weg.** Een jaar orderhistorie ophalen met
 * gepagineerde queries kost dagen aan budget. Shopify's **bulk operations**
 * omzeilen kosten- én snelheidslimieten volledig: je dient één query in, Shopify
 * schrijft het resultaat naar een JSONL-bestand, en je haalt dat op. De brief
 * noemt het niet gebruiken van bulk operations voor een backfill een
 * ontwerpfout, en dat is het ook. Zie `startBulkOrders` en `pollBulkOperation`.
 *
 * **4. Het teken van de crediteringen.** Een `Refund` in Shopify draagt een
 * positief bedrag; de richting zit in het feit dát het een refund is. Het
 * canonieke model doet dat net zo (`Refund.amount` is positief, "de richting zit
 * in het type"), dus hier wordt niets omgedraaid — maar het is precies het soort
 * ding dat één keer verkeerd gaat en dan een uitbetaling twee keer de
 * creditering laat missen.
 *
 * ============================================================================
 * WAT DEZE CONNECTOR NIET DOET
 * ============================================================================
 *
 * **Niet schrijven.** Er is geen `execute` en geen `readBack`, en er zijn geen
 * schrijfrechten aangevraagd. Stroomlijn boekt in Exact, niet in Shopify.
 *
 * **Niet matchen.** Hij weet niet wat een uitzondering is en niet wat een
 * betaling is. Dat is de grens uit `AGENTS.md`: *als een connector toevoegen
 * betekent dat de matching-engine moet veranderen, dan is het canonieke model
 * fout.* Deze connector heeft er geen regel voor hoeven veranderen.
 *
 * **Niet raden welke referentie bij een Mollie-betaling hoort.**
 * [CON-03](../../../docs/00_meta/contradictions.md#con-03) is OPEN en BLOKKEREND,
 * en niemand heeft het ooit op echte data bekeken. Wat deze connector doet is
 * álle kandidaten meeleveren, benoemd en ongeïnterpreteerd
 * (`orderReferenceCandidates`), zodat het antwoord straks een configuratie is en
 * geen herbouw. Zie `docs/05_integrations/shopify.md` §"Reference extraction".
 *
 * ============================================================================
 * DE APP-VORM
 * ============================================================================
 *
 * Gebouwd voor een **custom app per winkel**, want [DEC-009](../../../docs/00_meta/decisions.md)
 * is nog OPEN en de brief beveelt custom apps aan voor de eerste drie pilots:
 * geen beoordeling door Shopify, dagen in plaats van maanden. Wat daarbij hoort
 * en hier ook zo staat: het token is een `X-Shopify-Access-Token` dat **niet
 * verloopt** en géén refresh-token kent.
 *
 * Wat er ánders zou zijn bij een publieke app: alleen de installatieflow — de
 * `?shop=`-parameter, de HMAC op de installatiecallback, en het inwisselen van
 * de code. De GraphQL-client, de kostenthrottle, de cursorafhandeling, de bulk
 * backfill, de webhookverificatie en de normalisatie veranderen geen regel. Dat
 * is de reden dat dit gebouwd kon worden vóórdat DEC-009 beslist is.
 */

const CONNECTOR = 'shopify';

/**
 * De API-versie, letterlijk vastgelegd.
 *
 * Shopify brengt elk kwartaal een versie uit en ondersteunt er twaalf maanden.
 * Geen versie meesturen betekent de oudste ondersteunde krijgen, en dus zonder
 * aankondiging kapotgaan wanneer die uit ondersteuning loopt. Deze waarde
 * verhogen is een bewuste handeling met een testronde erachter, geen
 * onderhoudstaak.
 */
export const SHOPIFY_API_VERSION = '2025-07';

/** Eén endpoint voor alles. GraphQL kent geen paden per resource. */
export function shopifyGraphqlUrl(shop: string): string {
  return `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
}

/* -------------------------------------------------------------------------- */
/*  Kosten en throttling                                                       */
/* -------------------------------------------------------------------------- */

/**
 * De budgetstand zoals Shopify hem bij élk antwoord meestuurt.
 *
 * `requestedQueryCost` is wat Shopify vóóraf berekende, `actualQueryCost` wat
 * het werkelijk kostte — het verschil wordt teruggestort. Die twee uit elkaar
 * houden is niet academisch: bij een connectie met `first: 250` waar er 3
 * resultaten zijn, is het verschil bijna het hele bedrag, en op de gevraagde
 * kosten pacen zou dan factor tachtig te traag zijn.
 */
export interface ShopifyCost {
  readonly requestedQueryCost: number;
  readonly actualQueryCost: number | undefined;
  readonly maximumAvailable: number;
  readonly currentlyAvailable: number;
  readonly restoreRate: number;
}

export function parseShopifyCost(payload: unknown): ShopifyCost | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const extensions = optionalObject(payload as JsonObject, 'extensions');
  if (extensions === undefined) return undefined;
  const cost = optionalObject(extensions, 'cost');
  if (cost === undefined) return undefined;
  const status = optionalObject(cost, 'throttleStatus');
  if (status === undefined) return undefined;

  const nummer = (bron: JsonObject, veld: string): number | undefined => {
    const waarde = bron[veld];
    return typeof waarde === 'number' && Number.isFinite(waarde) ? waarde : undefined;
  };

  const maximumAvailable = nummer(status, 'maximumAvailable');
  const currentlyAvailable = nummer(status, 'currentlyAvailable');
  const restoreRate = nummer(status, 'restoreRate');
  if (maximumAvailable === undefined || currentlyAvailable === undefined || restoreRate === undefined) {
    return undefined;
  }

  return {
    requestedQueryCost: nummer(cost, 'requestedQueryCost') ?? 0,
    actualQueryCost: nummer(cost, 'actualQueryCost'),
    maximumAvailable,
    currentlyAvailable,
    restoreRate,
  };
}

export interface ShopifyCostThrottleOptions {
  /**
   * Hoeveel punten er over moeten blijven ná een query. Bewust niet nul: het
   * budget is gedeeld met alles wat deze app voor deze winkel doet, en op nul
   * uitkomen betekent dat de eerstvolgende webhookverwerking een 429 krijgt.
   */
  readonly reserve?: number;
  /**
   * Wat we aannemen dat een query kost zolang we nog geen enkel antwoord hebben
   * gezien. Alleen de allereerste aanroep gebruikt dit.
   */
  readonly assumedCost?: number;
  readonly sleep?: SleepLike;
}

/**
 * Wacht tot er genoeg budget is voor de volgende query.
 *
 * Het model, en waarom het zo moet:
 *
 *   Shopify hanteert een lekkende emmer. `currentlyAvailable` punten staan
 *   klaar, en er komen er `restoreRate` per seconde bij tot `maximumAvailable`.
 *   De kosten worden **vóór** uitvoering afgeschreven. Vragen om meer dan er in
 *   staat, geeft een `THROTTLED`-fout — met HTTP 200, want dit is GraphQL.
 *
 * Deze throttle houdt daarom de laatst gemelde stand bij en rekent zelf uit
 * hoeveel er inmiddels bij is gekomen. Is dat niet genoeg voor de verwachte
 * kosten plus de reserve, dan slaapt hij precies zolang als nodig — geen vaste
 * backoff, geen ratmoment.
 *
 * De verwachte kosten komen uit de vorige waarneming en niet uit een tabel:
 * queries in deze connector zijn onderling vergelijkbaar, en een gemeten getal
 * verslaat een geschat getal.
 */
export class ShopifyCostThrottle implements Throttle {
  private readonly reserve: number;
  private readonly sleep: SleepLike;
  private verwachteKosten: number;
  private beschikbaar: number | undefined;
  private herstelPerSeconde = 50;
  private maximum = 1000;
  private gemetenOp = 0;

  constructor(options: ShopifyCostThrottleOptions = {}) {
    this.reserve = options.reserve ?? 50;
    this.verwachteKosten = options.assumedCost ?? 100;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async acquire(): Promise<void> {
    if (this.beschikbaar === undefined) return;

    const verstreken = Math.max(0, (Date.now() - this.gemetenOp) / 1000);
    const nu = Math.min(this.maximum, this.beschikbaar + verstreken * this.herstelPerSeconde);
    const nodig = this.verwachteKosten + this.reserve;
    if (nu >= nodig) return;

    const tekort = nodig - nu;
    // +100 ms marge: klokken lopen niet gelijk, en één punt te vroeg is een
    // THROTTLED-fout die deze hele wachttijd voor niets maakt.
    const wachtMs = Math.ceil((tekort / this.herstelPerSeconde) * 1000) + 100;
    await this.sleep(wachtMs);
  }

  /**
   * De HTTP-kant van de throttle-poort.
   *
   * Leeg, en dat is geen omissie: bij GraphQL staat de kostenstand in de **body**
   * en niet in een header. `observeCost` hieronder is de echte waarneming, en
   * `ShopifyConnector` roept die aan na het parsen.
   */
  observe(_headers: Headers): void {
    /* zie observeCost */
  }

  observeCost(cost: ShopifyCost): void {
    this.beschikbaar = cost.currentlyAvailable;
    this.herstelPerSeconde = cost.restoreRate > 0 ? cost.restoreRate : this.herstelPerSeconde;
    this.maximum = cost.maximumAvailable > 0 ? cost.maximumAvailable : this.maximum;
    this.gemetenOp = Date.now();
    // Op de wérkelijke kosten pacen, met de gevraagde als terugval. Zie de
    // opmerking bij ShopifyCost: het verschil is bij een lege connectie groot.
    const kosten = cost.actualQueryCost ?? cost.requestedQueryCost;
    if (kosten > 0) this.verwachteKosten = kosten;
  }

  /** Alleen voor tests en voor het rapporteren van de stand. */
  get status(): { readonly available: number | undefined; readonly expectedCost: number } {
    return { available: this.beschikbaar, expectedCost: this.verwachteKosten };
  }
}

/* -------------------------------------------------------------------------- */
/*  Foutafhandeling                                                            */
/* -------------------------------------------------------------------------- */

/**
 * GraphQL-fouten komen binnen met HTTP 200.
 *
 * Dat is geen eigenaardigheid van Shopify maar van GraphQL, en het is de
 * belangrijkste val in deze connector: `response.ok` is `true` bij een
 * verlopen token, bij een ontbrekend recht en bij een overschreden budget.
 * Zonder deze functie zou de sync vrolijk lege pagina's verwerken en de cursor
 * doorschuiven — en dán is er data weg zonder dat iets rood werd.
 */
export function assertNoGraphqlErrors(payload: JsonObject): void {
  const errors = optionalArray(payload, 'errors');
  if (errors === undefined || errors.length === 0) return;

  const eerste = expectObject(CONNECTOR, errors[0]);
  const melding = optionalString(eerste, 'message') ?? 'onbekende GraphQL-fout';
  const extensions = optionalObject(eerste, 'extensions');
  const code = extensions === undefined ? undefined : optionalString(extensions, 'code');

  if (code === 'THROTTLED') {
    throw new ConnectorError(CONNECTOR, 'rate_limit', `Shopify: kostenbudget op (${melding})`, {
      retryable: true,
    });
  }
  // Een ontbrekend recht is geen storing en gaat niet over met opnieuw
  // proberen. Het vraagt om opnieuw koppelen met de juiste scopes.
  if (code === 'ACCESS_DENIED' || /access denied|not approved/i.test(melding)) {
    throw new ConnectorError(CONNECTOR, 'auth', `Shopify weigert toegang: ${melding}`, { retryable: false });
  }
  throw new ConnectorError(CONNECTOR, 'validation', `Shopify: ${melding}`, { retryable: false });
}

/* -------------------------------------------------------------------------- */
/*  De DTO's — Shopify's vorm, ongewijzigd                                     */
/* -------------------------------------------------------------------------- */

/** Een bedrag zoals Shopify het levert: string met decimalen, plus valuta. */
export interface ShopifyMoney {
  readonly amount: string;
  readonly currencyCode: string;
}

export interface ShopifyOrderLine {
  readonly id: string;
  readonly title: string;
  readonly quantity: number;
  readonly originalTotalSet: ShopifyMoney;
  readonly totalTaxSet: ShopifyMoney;
  /** Hele procenten. Shopify levert `rate` als fractie (0.21); dit is 21. */
  readonly vatRatePercent: number;
}

export interface ShopifyTransaction {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly gateway: string;
  readonly amountSet: ShopifyMoney;
  /**
   * Het kenmerk dat de betaalprovider terugmeldt. **Dit is het veld waar
   * CON-03 over gaat** en het is regelmatig leeg.
   */
  readonly paymentId: string | null;
  readonly processedAt: string | null;
}

export interface ShopifyRefund {
  readonly id: string;
  readonly createdAt: string;
  /** Positief. De richting zit in het feit dat dit een creditering is. */
  readonly totalRefundedSet: ShopifyMoney;
  readonly note: string | null;
}

export interface ShopifyOrder {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly displayFinancialStatus: string | null;
  readonly displayFulfillmentStatus: string | null;
  readonly cancelledAt: string | null;
  readonly currencyCode: string;
  readonly totalPriceSet: ShopifyMoney;
  readonly totalTaxSet: ShopifyMoney;
  readonly customerEmail: string | null;
  readonly billingCountryCode: string | null;
  readonly lines: readonly ShopifyOrderLine[];
  readonly transactions: readonly ShopifyTransaction[];
  readonly refunds: readonly ShopifyRefund[];
  /** De ruwe knoop, voor `raw` in de database. */
  readonly raw: JsonObject;
}

export interface ShopifyPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly cost: ShopifyCost | undefined;
}

/* -------------------------------------------------------------------------- */
/*  Parsers                                                                    */
/* -------------------------------------------------------------------------- */

function geld(bron: JsonObject, veld: string): ShopifyMoney {
  const set = expectObject(CONNECTOR, bron[veld]);
  // `shopMoney` en niet `presentmentMoney`: de boekhouding staat in de valuta
  // van de winkel, niet in die van de koper. Een order in USD die in EUR
  // afgerekend is, hoort in EUR in de boeken.
  const shop = expectObject(CONNECTOR, set['shopMoney']);
  return {
    amount: expectString(CONNECTOR, shop, 'amount', `${veld}.shopMoney.amount`),
    currencyCode: expectString(CONNECTOR, shop, 'currencyCode', `${veld}.shopMoney.currencyCode`),
  };
}

/**
 * Het btw-tarief als heel procent.
 *
 * Shopify levert `rate: 0.21`. `AGENTS.md`-regel 4 en het canonieke model willen
 * `21`. De omzetting staat hier en niet in het domein, want dit is een
 * eigenaardigheid van de leverancier — precies wat een connector hoort weg te
 * nemen.
 *
 * Afronden op een heel getal: Shopify's fracties dragen soms drijvende-komma
 * ruis (`0.20999999999999999`), en `Math.round(0.20999… * 100)` is 21.
 */
function vatRatePercent(regel: JsonObject): number {
  const taxLines = optionalArray(regel, 'taxLines') ?? [];
  const eerste = taxLines[0];
  if (eerste === undefined) return 0;
  const rate = expectObject(CONNECTOR, eerste)['rate'];
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 0;
  return Math.round(rate * 100);
}

function parseLine(node: unknown): ShopifyOrderLine {
  const regel = expectObject(CONNECTOR, node);
  return {
    id: expectString(CONNECTOR, regel, 'id', 'lineItem.id'),
    title: optionalString(regel, 'title') ?? '',
    quantity: typeof regel['quantity'] === 'number' ? regel['quantity'] : 0,
    originalTotalSet: geld(regel, 'originalTotalSet'),
    totalTaxSet: geld(regel, 'totalTaxSet'),
    vatRatePercent: vatRatePercent(regel),
  };
}

function parseTransaction(node: unknown): ShopifyTransaction {
  const tx = expectObject(CONNECTOR, node);
  return {
    id: expectString(CONNECTOR, tx, 'id', 'transaction.id'),
    kind: optionalString(tx, 'kind') ?? '',
    status: optionalString(tx, 'status') ?? '',
    gateway: optionalString(tx, 'gateway') ?? '',
    amountSet: geld(tx, 'amountSet'),
    paymentId: optionalString(tx, 'paymentId') ?? null,
    processedAt: optionalString(tx, 'processedAt') ?? null,
  };
}

function parseRefund(node: unknown): ShopifyRefund {
  const refund = expectObject(CONNECTOR, node);
  return {
    id: expectString(CONNECTOR, refund, 'id', 'refund.id'),
    createdAt: expectString(CONNECTOR, refund, 'createdAt', 'refund.createdAt'),
    totalRefundedSet: geld(refund, 'totalRefundedSet'),
    note: optionalString(refund, 'note') ?? null,
  };
}

/** Trekt de lijst uit een connectie, of uit een kale array bij bulk-JSONL. */
function knopen(bron: JsonObject, veld: string): readonly unknown[] {
  const waarde = bron[veld];
  if (Array.isArray(waarde)) return waarde;
  const connectie = optionalObject(bron, veld);
  if (connectie === undefined) return [];
  const edges = optionalArray(connectie, 'edges');
  if (edges === undefined) return optionalArray(connectie, 'nodes') ?? [];
  return edges.map((edge) => expectObject(CONNECTOR, edge)['node']);
}

export function parseShopifyOrder(node: unknown): ShopifyOrder {
  const order = expectObject(CONNECTOR, node);
  return {
    id: expectString(CONNECTOR, order, 'id', 'order.id'),
    name: expectString(CONNECTOR, order, 'name', 'order.name'),
    createdAt: expectString(CONNECTOR, order, 'createdAt', 'order.createdAt'),
    displayFinancialStatus: optionalString(order, 'displayFinancialStatus') ?? null,
    displayFulfillmentStatus: optionalString(order, 'displayFulfillmentStatus') ?? null,
    cancelledAt: optionalString(order, 'cancelledAt') ?? null,
    currencyCode: expectString(CONNECTOR, order, 'currencyCode', 'order.currencyCode'),
    totalPriceSet: geld(order, 'totalPriceSet'),
    totalTaxSet: geld(order, 'totalTaxSet'),
    customerEmail: optionalString(order, 'email') ?? null,
    billingCountryCode: (() => {
      const adres = optionalObject(order, 'billingAddress');
      return adres === undefined ? null : (optionalString(adres, 'countryCodeV2') ?? null);
    })(),
    lines: knopen(order, 'lineItems').map(parseLine),
    transactions: knopen(order, 'transactions').map(parseTransaction),
    refunds: knopen(order, 'refunds').map(parseRefund),
    raw: order,
  };
}

/**
 * Elk veld waarin een verwijzing naar de betaling zou kunnen zitten, benoemd.
 *
 * **Dit is het antwoord op CON-03, en het is bewust geen antwoord.** De vraag —
 * hoe verhouden Shopify's eigen `transactions` zich tot Mollie-betalingen
 * wanneer Mollie de gateway is — is nooit op echte data bekeken. Wat hier
 * gebeurt is dus niet kiezen maar **opsommen**: alle kandidaten, met de bron
 * erbij, in volgorde van hoe hard ze zijn.
 *
 * De matchinglaag krijgt deze lijst en probeert ze op volgorde. Blijkt straks
 * dat er precies één werkt, dan is dat een configuratie — een regel die zegt
 * welke bron voorgaat — en geen herbouw van de matcher. Dat is de hele reden
 * dat het zo is opgezet.
 *
 * Wat er vandaag over de hardheid bekend is:
 *
 *  - `transaction.paymentId` is wat de gateway terugmeldde. Als dit gevuld is
 *    én het is Mollie's `tr_`-id, dan is matchen deterministisch. **Onbevestigd
 *    of dat zo is.**
 *  - `order.name` (`#1042`) is wat de klant ziet en wat in een betaalomschrijving
 *    belandt. Zacht: een klant kan een omschrijving soms zelf aanpassen.
 *  - `order.id` is Shopify's eigen id. Hard binnen Shopify, en waarschijnlijk
 *    nutteloos aan de Mollie-kant.
 */
export interface ReferenceCandidate {
  readonly source: 'transaction.paymentId' | 'order.name' | 'order.id';
  readonly value: string;
  /**
   * `deterministic` betekent: als dit klopt, is er geen twijfel.
   * `heuristic` betekent: dit is een aanwijzing, geen bewijs.
   */
  readonly strength: 'deterministic' | 'heuristic';
}

export function orderReferenceCandidates(order: ShopifyOrder): readonly ReferenceCandidate[] {
  const kandidaten: ReferenceCandidate[] = [];
  for (const tx of order.transactions) {
    if (tx.paymentId !== null && tx.paymentId !== '') {
      kandidaten.push({ source: 'transaction.paymentId', value: tx.paymentId, strength: 'deterministic' });
    }
  }
  kandidaten.push({ source: 'order.name', value: order.name, strength: 'heuristic' });
  kandidaten.push({ source: 'order.id', value: order.id, strength: 'heuristic' });
  return kandidaten;
}

/* -------------------------------------------------------------------------- */
/*  Webhooks                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Shopify tekent de **rauwe** body met HMAC-SHA256 en zet de handtekening
 * base64-gecodeerd in `X-Shopify-Hmac-Sha256`.
 *
 * "Rauw" is hier het hele punt: JSON parsen en opnieuw serialiseren verandert
 * spaties en sleutelvolgorde, en dan klopt de handtekening niet meer. De
 * ingress bewaart daarom de bytes — `registerRawBodyParsers` in
 * `apps/server/src/http/rawBody.ts` doet dat al voor Mollie en Moneybird, en
 * deze specificatie sluit daarop aan.
 *
 * Geen `toleranceSeconds`: Shopify zet geen tijdstempel in de handtekening zoals
 * Stripe. Herhaling wordt afgevangen door de unieke index op
 * `(source, tenant_id, external_event_id)` en niet door een venster.
 */
export const SHOPIFY_WEBHOOK_SPEC: WebhookVerificationSpec = {
  scheme: 'hmac-raw',
  header: 'x-shopify-hmac-sha256',
  encoding: 'base64',
  algorithm: 'sha256',
};

export interface ShopifyWebhookEvent {
  /** `orders/create`, `orders/updated`, `refunds/create`, … */
  readonly topic: string;
  readonly shop: string;
  /** Shopify's eigen id van deze aflevering. De sleutel voor deduplicatie. */
  readonly deliveryId: string;
  readonly apiVersion: string | null;
  readonly payload: JsonObject;
}

export function parseShopifyWebhook(headers: Headers, body: unknown): ShopifyWebhookEvent {
  const topic = headers.get('x-shopify-topic');
  const shop = headers.get('x-shopify-shop-domain');
  const deliveryId = headers.get('x-shopify-webhook-id');
  if (topic === null || shop === null || deliveryId === null) {
    throw new ConnectorError(
      CONNECTOR,
      'validation',
      'Shopify-webhook mist X-Shopify-Topic, -Shop-Domain of -Webhook-Id',
    );
  }
  return {
    topic,
    shop,
    deliveryId,
    apiVersion: headers.get('x-shopify-api-version'),
    payload: expectObject(CONNECTOR, body),
  };
}

/**
 * De sleutel waarop dubbele afleveringen sneuvelen.
 *
 * Shopify garandeert **at-least-once**: eenzelfde webhook komt aantoonbaar twee
 * keer binnen bij een trage 200, bij een herstart, en bij hun eigen retries.
 * `X-Shopify-Webhook-Id` is per aflevering uniek en is dus wat er in
 * `UNIQUE(source, tenant_id, external_event_id)` hoort.
 *
 * Bewust niet de order-id: dezelfde order krijgt bij elke wijziging een nieuwe
 * `orders/updated`, en die hóren allemaal verwerkt te worden.
 */
export function shopifyWebhookIdempotencyKey(event: ShopifyWebhookEvent): string {
  return `${event.shop}:${event.deliveryId}`;
}

/* -------------------------------------------------------------------------- */
/*  De queries                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * De ordervelden, één keer, gedeeld tussen de gepagineerde query en de bulk.
 *
 * Smal houden is een kostenregel én een privacyregel. Elk object kost een punt,
 * en elk persoonsgegeven dat hier staat is een persoonsgegeven dat we opslaan.
 * `email` staat erin omdat de klantreferentie een matchingkandidaat is; adres
 * beperkt zich tot de landcode, want daar hangt de btw-behandeling aan (OSS) en
 * verder niets.
 */
const ORDER_FIELDS = `
  id
  name
  createdAt
  displayFinancialStatus
  displayFulfillmentStatus
  cancelledAt
  currencyCode
  email
  billingAddress { countryCodeV2 }
  totalPriceSet { shopMoney { amount currencyCode } }
  totalTaxSet { shopMoney { amount currencyCode } }
  lineItems(first: 100) {
    edges { node {
      id
      title
      quantity
      originalTotalSet { shopMoney { amount currencyCode } }
      totalTaxSet { shopMoney { amount currencyCode } }
      taxLines { rate }
    } }
  }
  transactions(first: 20) {
    id
    kind
    status
    gateway
    paymentId
    processedAt
    amountSet { shopMoney { amount currencyCode } }
  }
  refunds {
    id
    createdAt
    note
    totalRefundedSet { shopMoney { amount currencyCode } }
  }
`;

/**
 * `first: 100` en niet 250.
 *
 * Een connectie kost `first` × de kosten per knoop. Met honderd regels en twintig
 * transacties per order zit een pagina van 250 orders ruim boven de harde grens
 * van **1.000 punten per query** — en die grens is geen throttle maar een
 * weigering. 100 is gemeten veilig; hoger gaan hoort met een `Shopify-GraphQL-
 * Cost-Debug: 1`-meting erbij, niet met optimisme.
 */
const ORDERS_QUERY = `
  query StroomlijnOrders($cursor: String, $query: String) {
    orders(first: 100, after: $cursor, query: $query, sortKey: UPDATED_AT) {
      edges { cursor node { ${ORDER_FIELDS} } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

/* -------------------------------------------------------------------------- */
/*  De connector                                                               */
/* -------------------------------------------------------------------------- */

export interface ShopifyConnectorOptions {
  /** `naam.myshopify.com`. */
  readonly shop: string;
  /**
   * Het Admin API access token.
   *
   * Bij een custom app is dit een blijvend token zonder refresh. Het gaat mee in
   * `X-Shopify-Access-Token` en **nooit** in een URL, een log of een foutmelding.
   */
  readonly accessToken: string;
  readonly fetch?: FetchLike;
  readonly sleep?: SleepLike;
  readonly throttle?: ShopifyCostThrottle;
  readonly timeoutMs?: number;
}

export class ShopifyConnector {
  private readonly http: HttpClient;
  private readonly throttle: ShopifyCostThrottle;
  /**
   * `naam.myshopify.com`. Publiek leesbaar omdat de aanroepende laag hem in een
   * foutmelding en in een `SourceRef` moet kunnen zetten — bij een uitzondering
   * is "welke winkel" de eerste vraag, en die staat dan niet in een private veld.
   */
  readonly shop: string;

  constructor(options: ShopifyConnectorOptions) {
    this.shop = options.shop;
    this.throttle = options.throttle ?? new ShopifyCostThrottle({ sleep: options.sleep });
    this.http = new HttpClient({
      connector: CONNECTOR,
      baseUrl: shopifyGraphqlUrl(options.shop),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      throttle: this.throttle,
      defaultHeaders: {
        'X-Shopify-Access-Token': options.accessToken,
        'Content-Type': 'application/json',
      },
    });
  }

  /**
   * Eén GraphQL-aanroep, met de kostenwaarneming erin verweven.
   *
   * De volgorde is precies: throttle wacht (in `HttpClient`), Shopify antwoordt,
   * we lezen de kosten, we melden ze aan de throttle, en **dan** pas kijken we
   * naar `errors`. Andersom zou een THROTTLED-fout de meting overslaan, en dan
   * weet de throttle na een 429 nog steeds niet hoe laat het is.
   */
  private async query(document: string, variables: Readonly<Record<string, unknown>>): Promise<JsonObject> {
    const payload = await this.http.request<JsonObject>({
      method: 'POST',
      path: '',
      body: { kind: 'json', value: { query: document, variables } },
      parse: (raw) => expectObject(CONNECTOR, raw),
    });

    const cost = parseShopifyCost(payload);
    if (cost !== undefined) this.throttle.observeCost(cost);
    assertNoGraphqlErrors(payload);
    return payload;
  }

  /** Werkt de koppeling? Goedkoopste query die er is: één scalar. */
  async ping(): Promise<string> {
    const payload = await this.query('{ shop { name } }', {});
    const data = expectObject(CONNECTOR, payload['data']);
    const shop = expectObject(CONNECTOR, data['shop']);
    return expectString(CONNECTOR, shop, 'name', 'shop.name');
  }

  /**
   * Eén pagina orders.
   *
   * `updatedAtMin` filtert op **bijgewerkt** en niet op aangemaakt: een order
   * van vorige week die vandaag gecrediteerd wordt, moet opnieuw langskomen. Op
   * `createdAt` synchroniseren is de klassieke manier om crediteringen te missen,
   * en die zijn precies waar dit product over gaat.
   */
  async listOrders(input: { cursor?: string | null; updatedAtMin?: Date }): Promise<ShopifyPage<ShopifyOrder>> {
    const filter = input.updatedAtMin === undefined ? null : `updated_at:>='${input.updatedAtMin.toISOString()}'`;
    const payload = await this.query(ORDERS_QUERY, { cursor: input.cursor ?? null, query: filter });

    const data = expectObject(CONNECTOR, payload['data']);
    const orders = expectObject(CONNECTOR, data['orders']);
    const edges = expectArray(CONNECTOR, orders['edges'], 'orders.edges');
    const pageInfo = expectObject(CONNECTOR, orders['pageInfo']);

    const items = edges.map((edge) => parseShopifyOrder(expectObject(CONNECTOR, edge)['node']));
    const heeftVolgende = pageInfo['hasNextPage'] === true;

    return {
      items,
      nextCursor: heeftVolgende ? (optionalString(pageInfo, 'endCursor') ?? null) : null,
      cost: parseShopifyCost(payload),
    };
  }

  /* ------------------------------------------------------------------------ */
  /*  Bulk operations — de enige juiste weg voor een backfill                  */
  /* ------------------------------------------------------------------------ */

  /**
   * Start een bulk-export van alle orders vanaf een datum.
   *
   * **Waarom dit bestaat naast `listOrders`.** Een jaar historie is bij een
   * webshop met 1.500 orders per maand zo'n 18.000 orders. Gepagineerd, met een
   * paginakost in de honderden punten en een herstelsnelheid van 100 punten per
   * seconde, praat je over uren tot dagen — en al die tijd concurreert de
   * backfill met de dagelijkse sync om hetzelfde budget. Een bulk operation
   * **omzeilt kosten- en snelheidslimieten volledig**: Shopify voert hem
   * asynchroon uit, schrijft JSONL naar een URL en meldt hem klaar.
   *
   * Eén tegelijk per winkel. Shopify weigert een tweede met
   * `operation already in progress`, en dat is geen fout maar informatie.
   */
  async startBulkOrders(updatedAtMin?: Date): Promise<string> {
    const filter = updatedAtMin === undefined ? '' : `(query: "updated_at:>='${updatedAtMin.toISOString()}'")`;
    // Let op: binnen een bulk operation mag geen enkele connectie een
    // `first`-argument dragen. Shopify weigert de mutatie anders — bulk levert
    // per definitie álles, en pagineren binnen iets dat niet pagineert is
    // tegenstrijdig.
    const document = `
      mutation StroomlijnBulkOrders {
        bulkOperationRunQuery(
          query: """
            { orders${filter} { edges { node {
              id name createdAt displayFinancialStatus displayFulfillmentStatus
              cancelledAt currencyCode email
              billingAddress { countryCodeV2 }
              totalPriceSet { shopMoney { amount currencyCode } }
              totalTaxSet { shopMoney { amount currencyCode } }
              lineItems { edges { node {
                id title quantity
                originalTotalSet { shopMoney { amount currencyCode } }
                totalTaxSet { shopMoney { amount currencyCode } }
                taxLines { rate }
              } } }
              refunds {
                id createdAt note
                totalRefundedSet { shopMoney { amount currencyCode } }
              }
            } } } }
          """
        ) {
          bulkOperation { id status }
          userErrors { field message }
        }
      }
    `;
    const payload = await this.query(document, {});
    const data = expectObject(CONNECTOR, payload['data']);
    const resultaat = expectObject(CONNECTOR, data['bulkOperationRunQuery']);
    assertNoUserErrors(resultaat);
    const operatie = expectObject(CONNECTOR, resultaat['bulkOperation']);
    return expectString(CONNECTOR, operatie, 'id', 'bulkOperation.id');
  }

  /**
   * Vraagt de stand van de lopende bulk-operatie op.
   *
   * `COMPLETED` zonder `url` betekent: er waren nul resultaten. Dat is een
   * geldige uitkomst en geen fout — een winkel zonder orders in de periode.
   */
  async pollBulkOperation(): Promise<ShopifyBulkStatus> {
    const payload = await this.query(
      '{ currentBulkOperation { id status errorCode objectCount url partialDataUrl } }',
      {},
    );
    const data = expectObject(CONNECTOR, payload['data']);
    const huidige = optionalObject(data, 'currentBulkOperation');
    if (huidige === undefined) {
      return { id: null, status: 'NONE', objectCount: 0, url: null, errorCode: null };
    }
    return {
      id: optionalString(huidige, 'id') ?? null,
      status: (optionalString(huidige, 'status') ?? 'NONE') as ShopifyBulkStatus['status'],
      objectCount: Number(optionalString(huidige, 'objectCount') ?? '0'),
      url: optionalString(huidige, 'url') ?? optionalString(huidige, 'partialDataUrl') ?? null,
      errorCode: optionalString(huidige, 'errorCode') ?? null,
    };
  }
}

export interface ShopifyBulkStatus {
  readonly id: string | null;
  readonly status: 'NONE' | 'CREATED' | 'RUNNING' | 'COMPLETED' | 'CANCELED' | 'FAILED' | 'EXPIRED';
  readonly objectCount: number;
  /** Waar het JSONL-resultaat staat. `null` zolang hij niet klaar is. */
  readonly url: string | null;
  readonly errorCode: string | null;
}

/**
 * `userErrors` is de derde plek waar een GraphQL-fout kan zitten.
 *
 * Niet in de HTTP-status (200), niet in `errors` (dat is protocolniveau), maar
 * in het resultaat van de mutatie zelf. Een `bulkOperationRunQuery` die
 * "operation already in progress" antwoordt, doet dat hier — met status 200 en
 * een lege `errors`-lijst.
 */
function assertNoUserErrors(resultaat: JsonObject): void {
  const fouten = optionalArray(resultaat, 'userErrors') ?? [];
  if (fouten.length === 0) return;
  const eerste = expectObject(CONNECTOR, fouten[0]);
  const melding = optionalString(eerste, 'message') ?? 'onbekende fout';
  // "Al bezig" is herhaalbaar zodra de vorige klaar is; de rest niet.
  const herhaalbaar = /already in progress/i.test(melding);
  throw new ConnectorError(CONNECTOR, 'validation', `Shopify weigerde de opdracht: ${melding}`, {
    retryable: herhaalbaar,
  });
}

/**
 * Leest het JSONL-bestand van een afgeronde bulk-operatie.
 *
 * JSONL en geen JSON: één object per regel, zonder omhullende array. Dat is
 * bewust van Shopify — een export van 18.000 orders hoort niet in het geheugen
 * te passen voordat je hem kunt lezen. Deze functie neemt dan ook een
 * regel-iterator en geen string.
 *
 * **Wat er hier ánders is dan bij de gepagineerde query.** Bulk levert de
 * genestte objecten *plat*: een `lineItem` komt als eigen regel binnen met een
 * `__parentId` die naar zijn order wijst. Ze weer aan elkaar knopen is werk dat
 * hier gebeurt, precies één keer.
 */
export async function collectBulkOrders(regels: AsyncIterable<string>): Promise<readonly ShopifyOrder[]> {
  const orders = new Map<string, JsonObject>();
  const kinderen = new Map<string, JsonObject[]>();

  for await (const regel of regels) {
    const tekst = regel.trim();
    if (tekst === '') continue;
    let knoop: JsonObject;
    try {
      knoop = expectObject(CONNECTOR, JSON.parse(tekst));
    } catch {
      throw new ConnectorError(CONNECTOR, 'validation', 'Bulk-uitvoer bevat een regel die geen JSON is');
    }
    const ouder = optionalString(knoop, '__parentId');
    if (ouder === undefined) {
      orders.set(expectString(CONNECTOR, knoop, 'id', 'bulk.id'), knoop);
    } else {
      const lijst = kinderen.get(ouder) ?? [];
      lijst.push(knoop);
      kinderen.set(ouder, lijst);
    }
  }

  const uitkomst: ShopifyOrder[] = [];
  for (const [id, order] of orders) {
    const eigen = kinderen.get(id) ?? [];
    // Een orderregel heeft `quantity`; een creditering heeft `totalRefundedSet`.
    // Onderscheiden op een veld en niet op een `__typename` dat er in bulk niet
    // altijd is.
    const regels = eigen.filter((knoop) => 'quantity' in knoop);
    const refunds = eigen.filter((knoop) => 'totalRefundedSet' in knoop);
    uitkomst.push(
      parseShopifyOrder({
        ...order,
        lineItems: regels,
        refunds,
        // Bulk levert `transactions` niet mee — het is geen connectie die
        // Shopify in bulk exporteert. Dat is een echte beperking en geen
        // vergetelheid: na een backfill moeten de transacties per order
        // nagehaald worden vóórdat er op `paymentId` gematcht kan worden.
        transactions: [],
      }),
    );
  }
  return uitkomst;
}
