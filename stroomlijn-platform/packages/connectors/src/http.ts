import { ConnectorError } from './errors.js';

/**
 * Gedeelde HTTP-kern van alle connectoren.
 *
 * Wat hier gecentraliseerd is (en dus voor élke integratie geldt):
 *  - exponentiële backoff met full jitter, inclusief respect voor `Retry-After`;
 *  - idempotency-keys op muterende requests, zodat een retry na een timeout geen
 *    tweede factuur of tweede betaling aanmaakt;
 *  - één plek waar OAuth2-access-tokens worden opgehaald en waar een 401 precies
 *    één keer een token-refresh + herhaling uitlokt;
 *  - een throttle-poort voor API's met een harde rate-limit (Exact Online).
 *
 * De `fetch`-implementatie en de `sleep`-functie zijn injecteerbaar; daardoor
 * draaien de tests deterministisch en zonder netwerk of wachttijd.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type SleepLike = (ms: number) => Promise<void>;

export interface RetryPolicy {
  /** Totaal aantal pogingen, inclusief de eerste. */
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  /** Full jitter aan/uit. Uit staan is alleen zinvol in tests. */
  readonly jitter: boolean;
  readonly retryOnStatus: (status: number) => boolean;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 5,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
  jitter: true,
  retryOnStatus: (status) => status === 408 || status === 425 || status === 429 || status >= 500,
};

/** Beperkt het aantal requests per tijdvenster (Exact Online: 60 per minuut). */
export interface Throttle {
  acquire(): Promise<void>;
  /** Laat de throttle leren van de rate-limit-headers van de leverancier. */
  observe(headers: Headers): void;
}

export interface ResponseObservation {
  readonly connector: string;
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly attempt: number;
  readonly durationMs: number;
}

export interface HttpClientOptions {
  readonly connector: string;
  readonly baseUrl: string;
  readonly fetch?: FetchLike;
  readonly sleep?: SleepLike;
  readonly retry?: Partial<RetryPolicy>;
  readonly timeoutMs?: number;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
  readonly userAgent?: string;
  readonly throttle?: Throttle;
  readonly onResponse?: (observation: ResponseObservation) => void;
  /** Levert per request de auth-headers (bijv. een vers OAuth2 access token). */
  readonly authorize?: () => Promise<Readonly<Record<string, string>>>;
  /**
   * Wordt aangeroepen bij een 401. Geeft `true` terug wanneer er een nieuw token
   * is opgehaald en het request precies één keer herhaald mag worden.
   */
  readonly onUnauthorized?: () => Promise<boolean>;
}

export type RequestBody =
  | { readonly kind: 'json'; readonly value: unknown }
  | { readonly kind: 'form'; readonly value: Readonly<Record<string, string>> }
  | { readonly kind: 'none' };

export interface RequestSpec<T> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly body?: RequestBody;
  readonly headers?: Readonly<Record<string, string>>;
  /** Zet de Idempotency-Key-header; ook gebruikt om een retry veilig te maken. */
  readonly idempotencyKey?: string;
  readonly idempotencyHeader?: string;
  /** Vertaalt de JSON-respons naar het domeinmodel. Laat weg voor 204-achtige calls. */
  readonly parse: (payload: unknown) => T;
  /** Overschrijft de retry-policy voor dit ene request. */
  readonly retry?: Partial<RetryPolicy>;
  readonly acceptedStatus?: readonly number[];
}

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const withCode = error as { code?: unknown; cause?: unknown };
  if (typeof withCode.code === 'string') return withCode.code;
  if (withCode.cause !== undefined) return errorCode(withCode.cause);
  return undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

/** `Retry-After` is óf een aantal seconden óf een HTTP-datum (RFC 9110 §10.2.3). */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const asDate = Date.parse(trimmed);
  if (Number.isNaN(asDate)) return undefined;
  return Math.max(0, asDate - now);
}

export function backoffDelay(attempt: number, policy: RetryPolicy, random: () => number = Math.random): number {
  const exponential = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  return policy.jitter ? Math.floor(random() * exponential) : exponential;
}

const defaultSleep: SleepLike = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });

function buildUrl(
  baseUrl: string,
  path: string,
  query: Readonly<Record<string, string | number | boolean | undefined>> | undefined,
): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const suffix = path === '' || path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${base}${suffix}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export class HttpClient {
  private readonly connector: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: SleepLike;
  private readonly policy: RetryPolicy;
  private readonly timeoutMs: number;
  private readonly defaultHeaders: Readonly<Record<string, string>>;
  private readonly throttle: Throttle | undefined;
  private readonly onResponse: ((observation: ResponseObservation) => void) | undefined;
  private readonly authorize: (() => Promise<Readonly<Record<string, string>>>) | undefined;
  private readonly onUnauthorized: (() => Promise<boolean>) | undefined;

  constructor(options: HttpClientOptions) {
    this.connector = options.connector;
    this.baseUrl = options.baseUrl;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.policy = { ...DEFAULT_RETRY_POLICY, ...options.retry };
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.defaultHeaders = {
      accept: 'application/json',
      'user-agent': options.userAgent ?? 'Stroomlijn-Platform/1.0 (+https://stroomlijn.ai)',
      ...options.defaultHeaders,
    };
    this.throttle = options.throttle;
    this.onResponse = options.onResponse;
    this.authorize = options.authorize;
    this.onUnauthorized = options.onUnauthorized;
  }

  async request<T>(spec: RequestSpec<T>): Promise<T> {
    const policy: RetryPolicy = { ...this.policy, ...spec.retry };
    const url = buildUrl(this.baseUrl, spec.path, spec.query);
    const accepted = spec.acceptedStatus;
    let refreshedOnce = false;

    for (let attempt = 1; ; attempt += 1) {
      if (this.throttle) await this.throttle.acquire();

      const init = await this.buildInit(spec);
      const startedAt = Date.now();
      let response: Response;

      try {
        response = await this.fetchImpl(url, init);
      } catch (error) {
        const timedOut = isAbortError(error);
        const code = errorCode(error);
        const retryable = timedOut || (code !== undefined && RETRYABLE_NETWORK_CODES.has(code));
        if (retryable && attempt < policy.maxAttempts) {
          await this.sleep(backoffDelay(attempt, policy));
          continue;
        }
        throw new ConnectorError(
          this.connector,
          timedOut ? 'timeout' : 'network',
          timedOut
            ? `${spec.method} ${url} overschreed de time-out van ${this.timeoutMs} ms`
            : `${spec.method} ${url} mislukte op netwerkniveau${code ? ` (${code})` : ''}`,
          { retryable, cause: error },
        );
      }

      this.throttle?.observe(response.headers);
      this.onResponse?.({
        connector: this.connector,
        method: spec.method,
        url,
        status: response.status,
        attempt,
        durationMs: Date.now() - startedAt,
      });

      if (response.status === 401 && this.onUnauthorized && !refreshedOnce) {
        await response.text().catch(() => '');
        refreshedOnce = true;
        if (await this.onUnauthorized()) continue;
        throw new ConnectorError(this.connector, 'auth', `${spec.method} ${url} gaf 401 en het token kon niet ververst worden`, {
          status: 401,
        });
      }

      const isAccepted = accepted ? accepted.includes(response.status) : response.ok;
      if (!isAccepted) {
        const text = await response.text().catch(() => '');
        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
        const mayRetry = policy.retryOnStatus(response.status) && attempt < policy.maxAttempts;
        if (mayRetry) {
          await this.sleep(retryAfterMs ?? backoffDelay(attempt, policy));
          continue;
        }
        throw this.httpError(spec.method, url, response.status, text, retryAfterMs, policy);
      }

      return spec.parse(await readPayload(response));
    }
  }

  private httpError(
    method: string,
    url: string,
    status: number,
    body: string,
    retryAfterMs: number | undefined,
    policy: RetryPolicy,
  ): ConnectorError {
    const kind = status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate_limit' : 'http';
    const options: {
      status: number;
      responseBody: string;
      retryable: boolean;
      retryAfterMs?: number;
    } = {
      status,
      responseBody: body.slice(0, 2000),
      retryable: policy.retryOnStatus(status),
    };
    if (retryAfterMs !== undefined) options.retryAfterMs = retryAfterMs;
    return new ConnectorError(this.connector, kind, `${method} ${url} gaf HTTP ${status}`, options);
  }

  private async buildInit<T>(spec: RequestSpec<T>): Promise<RequestInit> {
    const headers: Record<string, string> = { ...this.defaultHeaders };
    if (this.authorize) {
      for (const [key, value] of Object.entries(await this.authorize())) {
        headers[key.toLowerCase()] = value;
      }
    }
    for (const [key, value] of Object.entries(spec.headers ?? {})) {
      headers[key.toLowerCase()] = value;
    }
    if (spec.idempotencyKey !== undefined) {
      headers[(spec.idempotencyHeader ?? 'idempotency-key').toLowerCase()] = spec.idempotencyKey;
    }

    const init: RequestInit = {
      method: spec.method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    };

    const body = spec.body ?? { kind: 'none' };
    if (body.kind === 'json') {
      headers['content-type'] = 'application/json';
      return { ...init, headers, body: JSON.stringify(body.value) };
    }
    if (body.kind === 'form') {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const form = new URLSearchParams();
      for (const [key, value] of Object.entries(body.value)) form.set(key, value);
      return { ...init, headers, body: form.toString() };
    }
    return init;
  }
}

async function readPayload(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  const text = await response.text();
  if (text.trim() === '') return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('json') || text.trimStart().startsWith('{') || text.trimStart().startsWith('[')) {
    return JSON.parse(text) as unknown;
  }
  return text;
}

/** Antwoord dat geen inhoud heeft (204/leeg). */
export const parseVoid = (): void => undefined;
