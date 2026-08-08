/**
 * Toegang tot het Control Plane.
 *
 * Het access-token blijft in het geheugen; alleen de refresh-token overleeft een
 * herlaadbeurt. Verloopt het access-token midden in een handeling, dan wordt
 * precies één keer ververst en het oorspronkelijke verzoek herhaald — de
 * gebruiker merkt daar niets van.
 */

const REFRESH_STORAGE_KEY = 'stroomlijn.refresh';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface SessionUser {
  readonly id: string;
  readonly email: string;
  readonly role: string;
}

export interface SessionTenant {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

interface LoginPayload {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
  readonly user: SessionUser;
  readonly tenant: SessionTenant | null;
}

let accessToken: string | null = null;
let onUnauthenticated: (() => void) | null = null;
/** Lopende token-verversing; zie `refreshSession` voor waarom er maar één mag zijn. */
let inFlightRefresh: Promise<RefreshOutcome> | null = null;

export function setUnauthenticatedHandler(handler: () => void): void {
  onUnauthenticated = handler;
}

export function hasStoredSession(): boolean {
  return localStorage.getItem(REFRESH_STORAGE_KEY) !== null;
}

function storeSession(payload: { accessToken: string; refreshToken: string }): void {
  accessToken = payload.accessToken;
  localStorage.setItem(REFRESH_STORAGE_KEY, payload.refreshToken);
}

export function clearSession(): void {
  accessToken = null;
  inFlightRefresh = null;
  localStorage.removeItem(REFRESH_STORAGE_KEY);
}

async function readError(response: Response): Promise<ApiError> {
  let code = 'error';
  let message = `Verzoek mislukte (HTTP ${response.status})`;
  let requestId: string | undefined;
  try {
    const body = (await response.json()) as { error?: { code?: string; message?: string; requestId?: string } };
    if (body.error?.message !== undefined) message = body.error.message;
    if (body.error?.code !== undefined) code = body.error.code;
    requestId = body.error?.requestId;
  } catch {
    // Antwoord zonder JSON-body: de standaardmelding volstaat.
  }
  return new ApiError(response.status, code, message, requestId);
}

/**
 * Uitkomst van een verversing. Het onderscheid tussen `afgewezen` en `offline`
 * is het hele verschil tussen "u bent uitgelogd" en "de server was even weg":
 * bij het eerste hoort de gebruiker terug naar het inlogscherm, bij het tweede
 * absoluut niet.
 */
type RefreshOutcome = 'vernieuwd' | 'afgewezen' | 'offline' | 'geen-sessie';

/**
 * Wisselt de refresh-token in voor een nieuw paar.
 *
 * Bewust met één vlucht tegelijk. De server roteert de refresh-token bij elk
 * gebruik en beschouwt hergebruik van een ingeleverde token als diefstal — dan
 * gaan álle sessies eruit. Twee gelijktijdige verzoeken met dezelfde token
 * (twee 401's tegelijk, of React's dubbele effect-aanroep in
 * ontwikkelmodus) zouden precies dat uitlokken. Wie tijdens een lopende
 * refresh aanklopt, wacht op dezelfde belofte.
 */
function refreshSession(): Promise<RefreshOutcome> {
  if (inFlightRefresh !== null) return inFlightRefresh;

  const refreshToken = localStorage.getItem(REFRESH_STORAGE_KEY);
  if (refreshToken === null) return Promise.resolve('geen-sessie');

  inFlightRefresh = (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (response.ok) {
        storeSession((await response.json()) as { accessToken: string; refreshToken: string });
        return 'vernieuwd';
      }
      // 5xx betekent dat de server in de war is, niet dat de token ongeldig is.
      // Alleen bij een expliciete afwijzing gooien we de sessie weg.
      if (response.status >= 500) return 'offline';
      clearSession();
      return 'afgewezen';
    } catch {
      // Netwerkfout: de sessie is niet ongeldig, alleen even onbereikbaar.
      return 'offline';
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const send = async (): Promise<Response> => {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (accessToken !== null) headers['authorization'] = `Bearer ${accessToken}`;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    return fetch(path, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  };

  let response = await send();
  if (response.status === 401 && localStorage.getItem(REFRESH_STORAGE_KEY) !== null) {
    const outcome = await refreshSession();
    if (outcome === 'vernieuwd') response = await send();
    // Bij 'offline' laten we de 401 staan zonder de sessie op te ruimen: de
    // aanroeper krijgt een fout, maar de gebruiker blijft ingelogd zodra de
    // server terug is.
    else if (outcome === 'offline') throw await readError(response);
  }

  if (response.status === 401) {
    clearSession();
    onUnauthenticated?.();
    throw await readError(response);
  }
  if (!response.ok) throw await readError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function login(email: string, password: string): Promise<LoginPayload> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await readError(response);
  const payload = (await response.json()) as LoginPayload;
  storeSession(payload);
  return payload;
}

export interface RegisterInput {
  readonly companyName: string;
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
}

/** Maakt een nieuwe omgeving aan en logt meteen in met de eigenaar. */
export async function register(input: RegisterInput): Promise<LoginPayload> {
  const response = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readError(response);
  const payload = (await response.json()) as LoginPayload;
  storeSession(payload);
  return payload;
}

export type RestoreOutcome = 'hersteld' | 'geen-sessie' | 'offline';

/**
 * Hervat de sessie na een herlaadbeurt.
 *
 * Het access-token staat alleen in het geheugen en is dus weg; de refresh-token
 * overleeft. Blijkt de server nog niet bereikbaar — bij `npm run dev:start` komt
 * het dashboard een paar seconden eerder omhoog dan de API — dan is dat geen
 * reden om iemand uit te loggen. Vandaar zes pogingen over ruim tien seconden.
 *
 * Lukt het dan nog niet, dan is het antwoord `offline` en níét "u bent
 * uitgelogd": de refresh-token blijft staan. Een inlogscherm tonen terwijl de
 * sessie gewoon geldig is, is de verkeerde boodschap — het probleem zit aan de
 * serverkant en verdwijnt vanzelf.
 */
export async function restoreSession(): Promise<RestoreOutcome> {
  const delays = [0, 500, 1000, 2000, 3000, 5000];
  for (const delay of delays) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const outcome = await refreshSession();
    if (outcome === 'vernieuwd') return 'hersteld';
    if (outcome === 'afgewezen') return 'geen-sessie';
    if (outcome === 'geen-sessie') return 'geen-sessie';
  }
  return 'offline';
}

export async function logout(): Promise<void> {
  try {
    await api<void>('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ook als de server niet reageert, is de sessie hier voorbij.
  }
  clearSession();
}

/* --------------------------------- Systeem --------------------------------- */

export interface HealthComponent {
  readonly id: 'database' | 'rls' | 'engine' | 'queue';
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
  readonly latencyMs: number | null;
  readonly required: boolean;
}

export interface HealthReport {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly components: readonly HealthComponent[];
}

/**
 * De diepe gezondheidscontrole. Bewust buiten `api()` om: die laag probeert bij
 * een 401 de sessie te vernieuwen, en juist deze route moet ook antwoorden als
 * er helemaal geen sessie is — bijvoorbeeld omdat de database eruit ligt.
 * Een 503 is hier een geldig antwoord met inhoud, geen fout.
 */
export async function fetchHealth(): Promise<HealthReport> {
  const response = await fetch('/api/health/deep', { headers: { accept: 'application/json' } });
  if (response.status !== 200 && response.status !== 503) throw await readError(response);
  return (await response.json()) as HealthReport;
}

/* ------------------------------- Domeintypes ------------------------------- */

export interface MeResponse {
  readonly actorType: string;
  readonly role: string;
  readonly scopes: readonly string[];
  readonly user: { id: string; email: string; displayName: string; role: string } | null;
  readonly tenant: SessionTenant | null;
}

export interface Workflow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly active: boolean;
  readonly archived: boolean;
  readonly minutesSavedPerRun: number;
  readonly hourlyRateEur: number;
  readonly updatedAt: string;
}

export interface Execution {
  readonly id: string;
  readonly workflowId: string | null;
  readonly workflowName: string | null;
  readonly status: string;
  readonly mode: string;
  readonly source: string;
  readonly errorMessage: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly durationMs: number | null;
}

export interface RoiSummary {
  readonly periodDays: number;
  readonly totals: {
    readonly runs: number;
    readonly successes: number;
    readonly failures: number;
    readonly minutesSaved: number;
    readonly euroSaved: number;
  };
  readonly workflows: readonly {
    readonly workflowId: string | null;
    readonly workflowName: string | null;
    readonly runs: number;
    readonly successes: number;
    readonly failures: number;
    readonly minutesSaved: number;
    readonly euroSaved: number;
    readonly averageDurationMs: number | null;
  }[];
}

export interface Approval {
  readonly id: string;
  readonly workflowId: string | null;
  readonly title: string;
  readonly description: string;
  readonly payload: Record<string, unknown>;
  readonly status: string;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
}

export interface OAuthProvider {
  readonly id: string;
  readonly label: string;
  readonly configured: boolean;
  readonly scopes: readonly string[];
  readonly rotatesRefreshToken: boolean;
  readonly redirectUri: string;
}

export interface OAuthConnection {
  readonly id: string;
  readonly provider: string;
  readonly label: string;
  readonly externalAccountId: string | null;
  readonly scopes: readonly string[];
  readonly status: string;
  readonly expiresAt: string | null;
  readonly lastRefreshedAt: string | null;
  readonly lastError: string | null;
}

export interface Credential {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly description: string;
  readonly updatedAt: string;
}

export type ConnectorId = 'moneybird' | 'exactonline' | 'mollie' | 'kvk' | 'vies';

export interface Connector {
  readonly id: ConnectorId;
  readonly label: string;
  readonly category: string;
  readonly kind: 'oauth2' | 'api_key' | 'platform';
  readonly description: string;
  readonly status: 'connected' | 'not_connected' | 'unavailable' | 'expired' | 'error';
  readonly available: boolean;
  readonly credentialName: string | null;
  readonly hasCredential: boolean;
  readonly credentialUpdatedAt: string | null;
  readonly testable: boolean;
  readonly connections: readonly {
    readonly id: string;
    readonly label: string;
    readonly externalAccountId: string | null;
    readonly status: string;
    readonly expiresAt: string | null;
    readonly lastRefreshedAt: string | null;
    readonly lastError: string | null;
  }[];
}

export interface ConnectorTestResult {
  readonly id: ConnectorId;
  readonly ok: boolean;
  readonly message: string;
  readonly detail: string | null;
  readonly durationMs: number;
}

export interface WebhookEndpoint {
  readonly id: string;
  readonly slug: string;
  readonly url: string;
  readonly source: string;
  readonly engineWebhookPath: string | null;
  readonly requireSignature: boolean;
  readonly hasSigningSecret: boolean;
  readonly active: boolean;
}

export interface WebhookEvent {
  readonly id: string;
  readonly source: string;
  readonly method: string;
  readonly signatureStatus: string;
  readonly signatureReason: string | null;
  readonly receivedAt: string;
  readonly forwardStatus: number | null;
  readonly forwardError: string | null;
}
