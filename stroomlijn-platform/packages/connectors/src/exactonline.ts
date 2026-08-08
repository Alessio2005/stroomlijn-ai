import { ConnectorError } from './errors.js';
import { HttpClient, type HttpClientOptions, type SleepLike, type Throttle } from './http.js';
import { withIdempotency, type IdempotencyStore } from './idempotency.js';
import {
  expectArray,
  expectObject,
  isJsonObject,
  optionalNumber,
  optionalString,
  type JsonObject,
} from './json.js';
import { WindowThrottle } from './rateLimiter.js';

/**
 * Exact Online — boekhouding en ERP.
 *
 * Drie dingen maken deze API bewerkelijk, en die zijn hier alle drie afgevangen:
 *
 *  1. **Rate limits.** Exact hanteert een minuut- én een dagvenster. Zodra het
 *     minuutbudget op is stuurt hij alléén `X-RateLimit-Minutely-*` mee. De
 *     throttle telt daarom zelf mee (proactief) en leest die headers (reactief).
 *  2. **Divisies.** Elke administratie is een eigen `division`, en dat nummer
 *     zit in het pad van iedere call. Een connector is daarom altijd aan één
 *     divisie gebonden; `forDivision()` levert er een voor een andere.
 *  3. **OData-omhulsel.** Antwoorden zitten in `{ d: { results: [...] } }` of
 *     `{ d: {...} }`, met `__next` voor de volgende pagina.
 *
 * De refresh-token roteert bij élke refresh (zie `EXACT_ONLINE_OAUTH`); die
 * rotatie wordt door de Control Plane afgehandeld, niet hier.
 */

export const EXACT_ONLINE_BASE_URL = 'https://start.exactonline.nl';
const CONNECTOR = 'exactonline';

/** Exact staat 60 API-calls per minuut per app/administratie toe. */
export const EXACT_ONLINE_MINUTELY_LIMIT = 60;

export function createExactOnlineThrottle(options: { readonly limit?: number; readonly sleep?: SleepLike; readonly now?: () => number } = {}): Throttle {
  return new WindowThrottle({
    limit: options.limit ?? EXACT_ONLINE_MINUTELY_LIMIT,
    windowMs: 60_000,
    remainingHeader: 'x-ratelimit-minutely-remaining',
    resetHeader: 'x-ratelimit-minutely-reset',
    resetUnit: 'epoch-ms',
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}

export interface ExactOnlineMe {
  readonly userId: string;
  readonly fullName: string | undefined;
  readonly email: string | undefined;
  readonly currentDivision: number;
}

export interface ExactOnlineDivision {
  readonly code: number;
  readonly description: string | undefined;
  readonly customerName: string | undefined;
  readonly country: string | undefined;
  readonly currency: string | undefined;
  readonly hidden: boolean;
}

export interface ExactOnlineAccount {
  readonly id: string;
  readonly code: string | undefined;
  readonly name: string | undefined;
  readonly vatNumber: string | undefined;
  readonly chamberOfCommerce: string | undefined;
  readonly email: string | undefined;
  readonly city: string | undefined;
  readonly country: string | undefined;
}

export interface ExactOnlineQueryOptions {
  readonly select?: readonly string[];
  readonly filter?: string;
  readonly orderby?: string;
  readonly top?: number;
  /** Doorlopen tot dit aantal pagina's; 1 = alleen de eerste pagina. */
  readonly maxPages?: number;
}

export interface ExactOnlineConnectorOptions {
  readonly division: number;
  readonly accessToken: () => Promise<string>;
  readonly refreshAccessToken?: () => Promise<boolean>;
  readonly baseUrl?: string;
  readonly throttle?: Throttle;
  readonly idempotency?: IdempotencyStore;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

/** Pakt het OData-omhulsel uit: `{ d: ... }`. */
function unwrap(payload: unknown): unknown {
  const body = expectObject(CONNECTOR, payload);
  return 'd' in body ? body['d'] : body;
}

function unwrapCollection(payload: unknown): { rows: readonly unknown[]; next: string | undefined } {
  const data = unwrap(payload);
  if (Array.isArray(data)) return { rows: data, next: undefined };
  const container = expectObject(CONNECTOR, data, '$.d');
  const results = container['results'];
  if (results === undefined) return { rows: [container], next: undefined };
  return { rows: expectArray(CONNECTOR, results, '$.d.results'), next: optionalString(container, '__next') };
}

function parseAccount(payload: unknown): ExactOnlineAccount {
  const row = expectObject(CONNECTOR, payload, '$.account');
  return {
    id: optionalString(row, 'ID') ?? '',
    code: optionalString(row, 'Code')?.trim(),
    name: optionalString(row, 'Name'),
    vatNumber: optionalString(row, 'VATNumber'),
    chamberOfCommerce: optionalString(row, 'ChamberOfCommerce'),
    email: optionalString(row, 'Email'),
    city: optionalString(row, 'City'),
    country: optionalString(row, 'Country'),
  };
}

function parseDivision(payload: unknown): ExactOnlineDivision {
  const row = expectObject(CONNECTOR, payload, '$.division');
  const code = optionalNumber(row, 'Code');
  if (code === undefined) {
    throw new ConnectorError(CONNECTOR, 'validation', 'Divisie zonder Code in de respons');
  }
  return {
    code,
    description: optionalString(row, 'Description'),
    customerName: optionalString(row, 'CustomerName'),
    country: optionalString(row, 'Country'),
    currency: optionalString(row, 'Currency'),
    hidden: row['HID'] === true,
  };
}

export class ExactOnlineConnector {
  private readonly client: HttpClient;
  private readonly baseUrl: string;
  private readonly idempotency: IdempotencyStore | undefined;
  readonly division: number;

  constructor(private readonly options: ExactOnlineConnectorOptions) {
    if (!Number.isInteger(options.division) || options.division <= 0) {
      throw new ConnectorError(CONNECTOR, 'configuration', 'division moet een positief geheel getal zijn');
    }
    this.division = options.division;
    this.baseUrl = options.baseUrl ?? EXACT_ONLINE_BASE_URL;
    this.idempotency = options.idempotency;
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: this.baseUrl,
      throttle: options.throttle ?? createExactOnlineThrottle(),
      authorize: async () => ({ authorization: `Bearer ${await options.accessToken()}` }),
      ...(options.refreshAccessToken ? { onUnauthorized: options.refreshAccessToken } : {}),
      ...options.http,
    });
  }

  /** Dezelfde verbinding, maar tegen een andere administratie. */
  forDivision(division: number): ExactOnlineConnector {
    return new ExactOnlineConnector({ ...this.options, division });
  }

  /**
   * `/current/Me` is de enige call die niet divisie-gebonden is; hij vertelt
   * juist wélke divisie standaard actief is.
   */
  async me(): Promise<ExactOnlineMe> {
    const rows = await this.client.request({
      method: 'GET',
      path: '/api/v1/current/Me',
      query: { $select: 'UserID,FullName,Email,CurrentDivision' },
      parse: (payload) => unwrapCollection(payload).rows,
    });
    const first = rows[0];
    if (first === undefined) {
      throw new ConnectorError(CONNECTOR, 'validation', '/current/Me leverde geen gebruiker op');
    }
    const row = expectObject(CONNECTOR, first, '$.me');
    const currentDivision = optionalNumber(row, 'CurrentDivision');
    if (currentDivision === undefined) {
      throw new ConnectorError(CONNECTOR, 'validation', '/current/Me leverde geen CurrentDivision op');
    }
    return {
      userId: optionalString(row, 'UserID') ?? '',
      fullName: optionalString(row, 'FullName'),
      email: optionalString(row, 'Email'),
      currentDivision,
    };
  }

  /** Alle administraties waar deze koppeling bij mag. */
  async listDivisions(): Promise<ExactOnlineDivision[]> {
    const rows = await this.query('system/Divisions', {
      select: ['Code', 'Description', 'CustomerName', 'Country', 'Currency', 'HID'],
    });
    return rows.map(parseDivision);
  }

  async listAccounts(options: ExactOnlineQueryOptions = {}): Promise<ExactOnlineAccount[]> {
    const rows = await this.query('crm/Accounts', {
      select: options.select ?? ['ID', 'Code', 'Name', 'VATNumber', 'ChamberOfCommerce', 'Email', 'City', 'Country'],
      ...options,
    });
    return rows.map(parseAccount);
  }

  async findAccountByVatNumber(vatNumber: string): Promise<ExactOnlineAccount | undefined> {
    const escaped = vatNumber.replace(/'/g, "''");
    const rows = await this.listAccounts({ filter: `VATNumber eq '${escaped}'`, top: 1, maxPages: 1 });
    return rows[0];
  }

  /**
   * Generieke OData-lees-call binnen de huidige divisie, inclusief paginering
   * via `__next`. `maxPages` begrenst dat expliciet, zodat een brede query nooit
   * ongemerkt duizenden requests afvuurt tegen een rate-limited API.
   */
  async query(resource: string, options: ExactOnlineQueryOptions = {}): Promise<readonly unknown[]> {
    const maxPages = options.maxPages ?? 10;
    const collected: unknown[] = [];
    let path = `/api/v1/${this.division}/${resource.replace(/^\/+/, '')}`;
    let query: Record<string, string | number | undefined> | undefined = {
      $select: options.select?.join(','),
      $filter: options.filter,
      $orderby: options.orderby,
      $top: options.top,
    };

    for (let page = 0; page < maxPages; page += 1) {
      const { rows, next } = await this.client.request({
        method: 'GET',
        path,
        ...(query ? { query } : {}),
        parse: unwrapCollection,
      });
      collected.push(...rows);
      if (next === undefined) break;
      const nextUrl = this.toRelative(next);
      if (nextUrl === undefined) break;
      path = nextUrl;
      query = undefined;
    }
    return collected;
  }

  /** Maakt een verkoopfactuurregelset aan (`salesinvoice/SalesInvoices`). */
  async createSalesInvoice(
    invoice: Readonly<Record<string, unknown>>,
    idempotencyKey?: string,
  ): Promise<JsonObject> {
    const parse = (payload: unknown): JsonObject => expectObject(CONNECTOR, unwrap(payload), '$.d');
    return withIdempotency(this.idempotency, 'exactonline.sales_invoice', idempotencyKey, parse, () =>
      this.client.request({
        method: 'POST',
        path: `/api/v1/${this.division}/salesinvoice/SalesInvoices`,
        headers: { accept: 'application/json' },
        body: { kind: 'json', value: invoice },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        acceptedStatus: [200, 201],
        parse,
      }),
    );
  }

  /** Exact levert `__next` als absolute URL; wij hebben een pad nodig. */
  private toRelative(next: string): string | undefined {
    try {
      const url = new URL(next, this.baseUrl);
      return `${url.pathname}${url.search}`;
    } catch {
      return undefined;
    }
  }
}

/** Leest de resterende rate-limit uit een respons, voor monitoring. */
export function readExactRateLimit(headers: Headers): {
  readonly minutelyRemaining: number | undefined;
  readonly dailyRemaining: number | undefined;
} {
  const read = (name: string): number | undefined => {
    const raw = headers.get(name);
    if (raw === null) return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
  };
  return {
    minutelyRemaining: read('x-ratelimit-minutely-remaining'),
    dailyRemaining: read('x-ratelimit-remaining'),
  };
}

/** Type-guard die in tests en in de Control Plane hergebruikt wordt. */
export function isExactOnlineRow(value: unknown): value is JsonObject {
  return isJsonObject(value);
}
