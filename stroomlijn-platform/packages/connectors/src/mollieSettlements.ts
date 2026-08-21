import { ConnectorError } from './errors.js';
import { HttpClient, type HttpClientOptions, type SleepLike, type Throttle } from './http.js';
import { expectArray, expectObject, expectString, optionalObject, optionalString } from './json.js';

/**
 * Mollie Settlements — de uitbetalingskant.
 *
 * Dit is de eenheid waarop het product reconcilieert. Op de bankrekening
 * verschijnt één bedrag van Mollie; dat bedrag is niet de som van de betalingen
 * van die dag, want er gaan kosten af, crediteringen af en chargebacks af, en de
 * periodegrens loopt zelden gelijk met een boekhoudperiode. Eén bankregel die
 * met tientallen tot honderden posten moet kloppen — dat is het werk.
 *
 * Drie dingen die deze API bewerkelijk maken, en die hier alle drie zijn
 * afgevangen:
 *
 *  1. **Geen testmode.** Mollie's documentatie is expliciet: *"All Business
 *     Operations endpoints do not support the `testmode`, meaning that they
 *     cannot be used in a sandbox environment."* Dat geldt voor de hele
 *     Settlements API én de Balances API. De eerste échte settlement-run vraagt
 *     dus een live account met `settlements.read`. Zie ADR-P4-007; dit is een
 *     vastgelegde blokkade en geen gebrek aan implementatie.
 *
 *  2. **Dynamische rate limits.** Mollie berekent de limiet per merchant uit
 *     waargenomen verkeer en splitst lees- en schrijfverkeer. Er ís geen vast
 *     getal om in te bouwen, dus wordt het uit de responsheaders gelezen. Zie
 *     `MollieThrottle`.
 *
 *  3. **De regels zitten in vier aparte endpoints.** Een settlement zegt wél wat
 *     er is uitbetaald, maar de betalingen, crediteringen, chargebacks en
 *     captures moeten los opgehaald worden. Ze samenvoegen tot één sluitend
 *     geheel is werk dat hier gebeurt, niet in het domein.
 *
 * Bedragen blijven hier strings met twee decimalen — Mollie's eigen contract.
 * Ze worden pas `Money` in de ingestielaag, en dat is bewust: het omzetten is de
 * plek waar een fout hoort te knallen, en die plek is testbaar.
 */

const CONNECTOR = 'mollie';

export const MOLLIE_API_BASE_URL = 'https://api.mollie.com/v2';

/* -------------------------------------------------------------------------- */
/*  Rate limiting                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Mollie's rate-limit-headers, geparseerd.
 *
 * Het formaat is een structured field, niet een getal:
 *
 *   RateLimit-Policy: "get-v2-payments";q=20;w=3;mollie-burst=60
 *   RateLimit:        "get-v2-payments";r=15;t=2;mollie-burst=60
 *
 * `r` is wat er nu over is, `t` het aantal seconden tot de emmer weer vol is en
 * `mollie-burst` de resterende burst-ruimte. Staat die laatste op nul, dan draagt
 * `Retry-After` de volledige wachttijd.
 */
export interface MollieRateLimit {
  readonly policy: string | undefined;
  readonly remaining: number | undefined;
  readonly secondsUntilFull: number | undefined;
  readonly burstRemaining: number | undefined;
}

/**
 * Leest één structured-field-header uit.
 *
 * Bewust tolerant: deze headers worden volgens Mollie *geleidelijk uitgerold* en
 * zijn voor veel accounts nog helemaal afwezig. Een parser die daarop stukloopt
 * zou de connector onbruikbaar maken voor precies de accounts die we vandaag
 * hebben. Ontbreekt een veld, dan is het `undefined` en valt de throttle terug
 * op zijn voorzichtige vaste tempo.
 */
export function parseMollieRateLimit(headers: Headers): MollieRateLimit {
  const raw = headers.get('ratelimit');
  if (raw === null) {
    return { policy: undefined, remaining: undefined, secondsUntilFull: undefined, burstRemaining: undefined };
  }

  const segments = raw.split(';').map((part) => part.trim());
  const policyToken = segments[0];
  const policy = policyToken !== undefined && policyToken.startsWith('"')
    ? policyToken.replace(/^"|"$/g, '')
    : undefined;

  const readParam = (name: string): number | undefined => {
    for (const segment of segments) {
      const eq = segment.indexOf('=');
      if (eq === -1) continue;
      if (segment.slice(0, eq).trim() !== name) continue;
      const value = Number(segment.slice(eq + 1).trim());
      if (Number.isFinite(value)) return value;
    }
    return undefined;
  };

  return {
    policy,
    remaining: readParam('r'),
    secondsUntilFull: readParam('t'),
    burstRemaining: readParam('mollie-burst'),
  };
}

export interface MollieThrottleOptions {
  /**
   * Tempo zolang Mollie geen headers stuurt. Bewust laag: dit is een
   * voorzichtige aanname en geen gemeten limiet, en te snel beginnen kost een
   * 429-storm midden in een backfill.
   */
  readonly fallbackRequestsPerSecond?: number;
  readonly sleep?: SleepLike;
  readonly now?: () => number;
}

const defaultSleep: SleepLike = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });

/**
 * Throttle die de limiet *leert* in plaats van hem aan te nemen.
 *
 * De bestaande `WindowThrottle` gaat uit van een vast budget per venster. Dat
 * klopt voor Exact Online (echt 60 per minuut) en is fout voor Mollie, waar het
 * budget per merchant verschilt en meebeweegt. Een verzonnen getal is hier
 * altijd fout: te laag is nodeloos traag, te hoog is een 429-storm.
 *
 * Gedrag:
 *  - zonder headers: vast, voorzichtig tempo;
 *  - met headers en ruimte over: geen wachttijd;
 *  - met headers en `r` op nul: wachten tot de emmer weer vol is (`t`), plus een
 *    kleine marge, want `t` is naar beneden afgerond.
 */
export class MollieThrottle implements Throttle {
  private readonly minIntervalMs: number;
  private readonly sleep: SleepLike;
  private readonly now: () => number;

  private lastRequestAt = 0;
  private blockedUntil = 0;
  private observed: MollieRateLimit | undefined;
  private gate: Promise<void> = Promise.resolve();

  constructor(options: MollieThrottleOptions = {}) {
    const rps = Math.max(0.1, options.fallbackRequestsPerSecond ?? 5);
    this.minIntervalMs = Math.ceil(1000 / rps);
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  /** Wat we het laatst van Mollie hoorden. Voor monitoring en diagnose. */
  lastObserved(): MollieRateLimit | undefined {
    return this.observed;
  }

  async acquire(): Promise<void> {
    // Serialiseren, anders nemen tien gelijktijdige aanroepen alle tien
    // dezelfde "er is nog ruimte"-beslissing.
    const wait = this.gate.then(async () => {
      const now = this.now();

      if (this.blockedUntil > now) {
        await this.sleep(this.blockedUntil - now);
      } else if (this.observed?.remaining === undefined) {
        // Geen headers: vast tempo aanhouden.
        const since = now - this.lastRequestAt;
        if (since < this.minIntervalMs) await this.sleep(this.minIntervalMs - since);
      }

      this.lastRequestAt = this.now();
    });
    this.gate = wait.catch(() => undefined);
    return wait;
  }

  observe(headers: Headers): void {
    const limit = parseMollieRateLimit(headers);
    if (limit.remaining === undefined) return;
    this.observed = limit;

    const exhausted = limit.remaining <= 0 || limit.burstRemaining === 0;
    if (!exhausted) {
      this.blockedUntil = 0;
      return;
    }
    // `t` is het aantal seconden tot de emmer weer vol is en is een integer;
    // een halve seconde marge voorkomt dat we precies te vroeg terugkomen.
    const waitSeconds = limit.secondsUntilFull ?? 1;
    this.blockedUntil = this.now() + waitSeconds * 1000 + 500;
  }
}

/* -------------------------------------------------------------------------- */
/*  DTO's — de vorm zoals Mollie hem levert                                    */
/* -------------------------------------------------------------------------- */

export interface MollieAmountDto {
  readonly currency: string;
  readonly value: string;
}

export type MollieSettlementStatus = 'open' | 'pending' | 'paidout' | 'failed' | string;

export interface MollieSettlement {
  readonly id: string;
  /** Het bankafschriftkenmerk, bijvoorbeeld `1234567.2404.03`. */
  readonly reference: string | undefined;
  readonly createdAt: string | undefined;
  readonly settledAt: string | undefined;
  readonly status: MollieSettlementStatus;
  readonly amount: MollieAmountDto;
  readonly balanceId: string | undefined;
  /**
   * Mollie's eigen uitsplitsing per periode en per soort. Wij bouwen de regels
   * liever op uit de losse endpoints, omdat die naar concrete records verwijzen
   * en dit overzicht niet. Hij wordt wel bewaard: bij een verschil is dit het
   * eerste wat je ernaast wilt leggen.
   */
  readonly periods: unknown;
}

export interface MollieSettlementPayment {
  readonly id: string;
  readonly status: string;
  readonly amount: MollieAmountDto;
  readonly settlementAmount: MollieAmountDto | undefined;
  readonly description: string | undefined;
  readonly method: string | undefined;
  readonly createdAt: string | undefined;
  readonly paidAt: string | undefined;
  /**
   * Vrije sleutel-waardedata die het verkoopkanaal meegaf. Dit is waar een
   * ordernummer in hoort te staan.
   *
   * **Onvertrouwde invoer.** Bij sommige betaalmethodes kan de betaler de
   * omschrijving beïnvloeden. Nooit ongescheiden aan een taalmodel geven.
   */
  readonly metadata: unknown;
}

export interface MollieSettlementRefund {
  readonly id: string;
  readonly paymentId: string | undefined;
  readonly amount: MollieAmountDto;
  readonly settlementAmount: MollieAmountDto | undefined;
  readonly description: string | undefined;
  readonly createdAt: string | undefined;
}

export interface MollieSettlementChargeback {
  readonly id: string;
  readonly paymentId: string | undefined;
  readonly amount: MollieAmountDto;
  readonly settlementAmount: MollieAmountDto | undefined;
  readonly reason: unknown;
  readonly createdAt: string | undefined;
}

/** Eén pagina, met de cursor waarmee de volgende opgehaald wordt. */
export interface MolliePage<T> {
  readonly items: readonly T[];
  /** `null` = dit was de laatste pagina. */
  readonly nextCursor: string | null;
}

/* -------------------------------------------------------------------------- */
/*  Parsers                                                                    */
/* -------------------------------------------------------------------------- */

function parseAmount(payload: unknown, path: string): MollieAmountDto {
  const body = expectObject(CONNECTOR, payload, path);
  return {
    currency: expectString(CONNECTOR, body, 'currency', path),
    value: expectString(CONNECTOR, body, 'value', path),
  };
}

function optionalAmount(
  body: Readonly<Record<string, unknown>>,
  key: string,
  path: string,
): MollieAmountDto | undefined {
  const nested = optionalObject(body, key);
  return nested === undefined ? undefined : parseAmount(nested, `${path}.${key}`);
}

/**
 * Haalt de cursor voor de volgende pagina uit `_links.next.href`.
 *
 * Mollie pagineert op record-id via `?from=`. Wij bewaren alléén dat id en niet
 * de hele URL: een opgeslagen absolute URL is een cursor die na een
 * domeinwijziging of een omgevingswissel stilletjes naar de verkeerde kant
 * wijst.
 */
function nextCursorFrom(payload: Readonly<Record<string, unknown>>): string | null {
  const links = optionalObject(payload, '_links');
  if (links === undefined) return null;
  const next = optionalObject(links, 'next');
  if (next === undefined) return null;
  const href = optionalString(next, 'href');
  if (href === undefined) return null;
  try {
    return new URL(href).searchParams.get('from');
  } catch {
    return null;
  }
}

function embedded(payload: unknown, key: string): { rows: readonly unknown[]; next: string | null } {
  const body = expectObject(CONNECTOR, payload, `$.${key}`);
  const container = optionalObject(body, '_embedded');
  if (container === undefined) return { rows: [], next: nextCursorFrom(body) };
  const rows = container[key];
  if (rows === undefined) return { rows: [], next: nextCursorFrom(body) };
  return {
    rows: expectArray(CONNECTOR, rows, `$._embedded.${key}`),
    next: nextCursorFrom(body),
  };
}

/**
 * Welk veld deze connector uit welke Mollie-resource leest.
 *
 * **Waarom dit bestaat.** `scripts/contract-mollie.ts` toetst deze lijst tegen
 * Mollie's eigen OpenAPI 3.1-specificatie. Zonder zo'n lijst zou de controle de
 * velden uit de broncode moeten vissen, en dan toetst hij vroeg of laat iets
 * anders dan wat de parsers werkelijk lezen.
 *
 * De aanleiding staat aan de Shopify-kant: daar vroeg een query jarenlang een
 * veld op dat niet bestaat (`LineItem.totalTaxSet`), en geen enkele test merkte
 * het, omdat de fixtures uit dezelfde lezing kwamen als de query. Dat kan hier
 * net zo goed gebeuren, en het gaat hier over uitbetalingsbedragen.
 *
 * **`settlementAmount` staat er bewust in, en de controle waarschuwt erover.**
 * Mollie's specificatie declareert dat veld niet in `entity-payment`,
 * `entity-refund` of `entity-chargeback`, maar toont het wél in zijn eigen
 * voorbeeldantwoorden. Het bestaat dus en we hebben het nodig — het is het
 * bedrag dat werkelijk uitbetaald wordt, na koers en kosten — maar Mollie belooft
 * het formeel niet. Dat verschil hoort zichtbaar te zijn en niet weggepoetst.
 *
 * De sleutels zijn de schemanamen uit de specificatie, niet onze typenamen.
 */
export const MOLLIE_VELDGEBRUIK: Readonly<Record<string, readonly string[]>> = {
  'entity-settlement': ['id', 'reference', 'createdAt', 'settledAt', 'status', 'amount', 'balanceId', 'periods'],
  'entity-payment': [
    'id',
    'status',
    'amount',
    'settlementAmount',
    'description',
    'method',
    'createdAt',
    'paidAt',
    'metadata',
  ],
  'entity-refund': ['id', 'paymentId', 'amount', 'settlementAmount', 'description', 'createdAt'],
  'entity-chargeback': ['id', 'paymentId', 'amount', 'settlementAmount', 'reason', 'createdAt'],
};

export function parseMollieSettlement(payload: unknown): MollieSettlement {
  const body = expectObject(CONNECTOR, payload, '$.settlement');
  return {
    id: expectString(CONNECTOR, body, 'id', '$.settlement'),
    reference: optionalString(body, 'reference'),
    createdAt: optionalString(body, 'createdAt'),
    settledAt: optionalString(body, 'settledAt'),
    status: optionalString(body, 'status') ?? 'unknown',
    amount: parseAmount(body['amount'], '$.settlement.amount'),
    balanceId: optionalString(body, 'balanceId'),
    periods: body['periods'] ?? null,
  };
}

function parseSettlementPayment(payload: unknown): MollieSettlementPayment {
  const body = expectObject(CONNECTOR, payload, '$.payment');
  return {
    id: expectString(CONNECTOR, body, 'id', '$.payment'),
    status: optionalString(body, 'status') ?? 'unknown',
    amount: parseAmount(body['amount'], '$.payment.amount'),
    settlementAmount: optionalAmount(body, 'settlementAmount', '$.payment'),
    description: optionalString(body, 'description'),
    method: optionalString(body, 'method'),
    createdAt: optionalString(body, 'createdAt'),
    paidAt: optionalString(body, 'paidAt'),
    metadata: body['metadata'] ?? null,
  };
}

function parseSettlementRefund(payload: unknown): MollieSettlementRefund {
  const body = expectObject(CONNECTOR, payload, '$.refund');
  return {
    id: expectString(CONNECTOR, body, 'id', '$.refund'),
    paymentId: optionalString(body, 'paymentId'),
    amount: parseAmount(body['amount'], '$.refund.amount'),
    settlementAmount: optionalAmount(body, 'settlementAmount', '$.refund'),
    description: optionalString(body, 'description'),
    createdAt: optionalString(body, 'createdAt'),
  };
}

function parseSettlementChargeback(payload: unknown): MollieSettlementChargeback {
  const body = expectObject(CONNECTOR, payload, '$.chargeback');
  return {
    id: expectString(CONNECTOR, body, 'id', '$.chargeback'),
    paymentId: optionalString(body, 'paymentId'),
    amount: parseAmount(body['amount'], '$.chargeback.amount'),
    settlementAmount: optionalAmount(body, 'settlementAmount', '$.chargeback'),
    reason: body['reason'] ?? null,
    createdAt: optionalString(body, 'createdAt'),
  };
}

/* -------------------------------------------------------------------------- */
/*  Foutclassificatie                                                          */
/* -------------------------------------------------------------------------- */

export type MollieFailureClass =
  /** Sleutel ongeldig of scope ontbreekt. Nooit opnieuw proberen. */
  | 'auth'
  /** Te snel. Wachten en dan opnieuw. */
  | 'rate_limit'
  /** Ons verzoek deugt niet. Opnieuw proberen verandert daar niets aan. */
  | 'permanent'
  /** Aan hun kant iets stuk. Opnieuw proberen mag. */
  | 'transient'
  /** Verbinding of time-out. Bij een GET veilig te herhalen. */
  | 'network'
  /** Antwoord dat we niet kunnen lezen. Nooit gokken wat er stond. */
  | 'malformed';

export interface MollieFailure {
  readonly kind: MollieFailureClass;
  readonly retryable: boolean;
  readonly detail: string;
  readonly retryAfterMs: number | undefined;
}

/**
 * Vertaalt een fout naar een besluit.
 *
 * De belangrijkste regel: **401 en 403 zijn niet herhaalbaar.** Doorgaan met
 * opnieuw proberen op een ingetrokken sleutel levert geen data op en wél een
 * geblokkeerd account. De koppeling moet op `error` en de klant moet iets doen.
 */
export function classifyMollieFailure(error: unknown): MollieFailure {
  if (!(error instanceof ConnectorError)) {
    return {
      kind: 'malformed',
      retryable: false,
      detail: error instanceof Error ? error.message : String(error),
      retryAfterMs: undefined,
    };
  }

  const base = { detail: error.message, retryAfterMs: error.retryAfterMs };

  if (error.kind === 'validation') return { ...base, kind: 'malformed', retryable: false };
  if (error.kind === 'timeout' || error.kind === 'network') return { ...base, kind: 'network', retryable: true };
  if (error.kind === 'configuration') return { ...base, kind: 'permanent', retryable: false };

  const status = error.status;
  if (status === 401 || status === 403) return { ...base, kind: 'auth', retryable: false };
  if (status === 429) return { ...base, kind: 'rate_limit', retryable: true };
  if (status !== undefined && status >= 500) return { ...base, kind: 'transient', retryable: true };
  if (status !== undefined && status >= 400) return { ...base, kind: 'permanent', retryable: false };
  return { ...base, kind: 'transient', retryable: true };
}

/* -------------------------------------------------------------------------- */
/*  Connector                                                                  */
/* -------------------------------------------------------------------------- */

export interface MollieSettlementsOptions {
  /** API-sleutel (`live_…`) of OAuth2-token met `settlements.read`. */
  readonly accessToken: () => Promise<string>;
  readonly baseUrl?: string;
  readonly throttle?: Throttle;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

/** Hoeveel records per pagina. Mollie staat 1..250 toe en gebruikt 50 als default. */
const PAGE_SIZE = 250;

export class MollieSettlementsConnector {
  private readonly client: HttpClient;
  private readonly throttle: Throttle;

  constructor(options: MollieSettlementsOptions) {
    this.throttle = options.throttle ?? new MollieThrottle();
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: options.baseUrl ?? MOLLIE_API_BASE_URL,
      throttle: this.throttle,
      authorize: async () => ({ authorization: `Bearer ${await options.accessToken()}` }),
      ...options.http,
    });
  }

  /**
   * Goedkoopste call die aantoont dat de sleutel geldig is én de juiste scope
   * heeft. Eén settlement ophalen is genoeg; het gaat om het antwoord, niet om
   * de inhoud.
   */
  async health(): Promise<{ ok: boolean; detail: string }> {
    try {
      await this.client.request({
        method: 'GET',
        path: '/settlements',
        query: { limit: 1 },
        parse: (payload) => embedded(payload, 'settlements'),
      });
      return { ok: true, detail: 'Settlements API bereikbaar met de huidige sleutel.' };
    } catch (error) {
      const failure = classifyMollieFailure(error);
      return {
        ok: false,
        detail:
          failure.kind === 'auth'
            ? 'De sleutel is ongeldig of mist de scope settlements.read. Opnieuw koppelen is nodig.'
            : failure.detail,
      };
    }
  }

  /**
   * Eén pagina settlements, nieuwste eerst.
   *
   * Bewust géén methode die alles ophaalt: bij een backfill van een jaar zijn
   * dat honderden requests, en die horen door de sync-engine gepland te worden
   * zodat hij tussendoor kan stoppen, hervatten en zijn cursor kan vastleggen.
   */
  async listSettlements(cursor?: string | null): Promise<MolliePage<MollieSettlement>> {
    const { rows, next } = await this.client.request({
      method: 'GET',
      path: '/settlements',
      query: { limit: PAGE_SIZE, ...(cursor ? { from: cursor } : {}) },
      parse: (payload) => embedded(payload, 'settlements'),
    });
    return { items: rows.map(parseMollieSettlement), nextCursor: next };
  }

  /** Eén settlement op id (`stl_…`) of op bankkenmerk (`1234567.2404.03`). */
  async getSettlement(id: string): Promise<MollieSettlement> {
    return this.client.request({
      method: 'GET',
      path: `/settlements/${encodeURIComponent(id)}`,
      parse: parseMollieSettlement,
    });
  }

  async listSettlementPayments(
    settlementId: string,
    cursor?: string | null,
  ): Promise<MolliePage<MollieSettlementPayment>> {
    const { rows, next } = await this.client.request({
      method: 'GET',
      path: `/settlements/${encodeURIComponent(settlementId)}/payments`,
      query: { limit: PAGE_SIZE, ...(cursor ? { from: cursor } : {}) },
      parse: (payload) => embedded(payload, 'payments'),
    });
    return { items: rows.map(parseSettlementPayment), nextCursor: next };
  }

  async listSettlementRefunds(
    settlementId: string,
    cursor?: string | null,
  ): Promise<MolliePage<MollieSettlementRefund>> {
    const { rows, next } = await this.client.request({
      method: 'GET',
      path: `/settlements/${encodeURIComponent(settlementId)}/refunds`,
      query: { limit: PAGE_SIZE, ...(cursor ? { from: cursor } : {}) },
      parse: (payload) => embedded(payload, 'refunds'),
    });
    return { items: rows.map(parseSettlementRefund), nextCursor: next };
  }

  async listSettlementChargebacks(
    settlementId: string,
    cursor?: string | null,
  ): Promise<MolliePage<MollieSettlementChargeback>> {
    const { rows, next } = await this.client.request({
      method: 'GET',
      path: `/settlements/${encodeURIComponent(settlementId)}/chargebacks`,
      query: { limit: PAGE_SIZE, ...(cursor ? { from: cursor } : {}) },
      parse: (payload) => embedded(payload, 'chargebacks'),
    });
    return { items: rows.map(parseSettlementChargeback), nextCursor: next };
  }

  /** Wat Mollie het laatst over ons budget zei. `undefined` = nog niets gezien. */
  rateLimit(): MollieRateLimit | undefined {
    return this.throttle instanceof MollieThrottle ? this.throttle.lastObserved() : undefined;
  }
}
