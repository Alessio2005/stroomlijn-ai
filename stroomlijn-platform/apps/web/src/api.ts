import type { GraphIssue, NodeField, WorkflowGraph } from '@stroomlijn/engine';

/**
 * Toegang tot het Control Plane.
 *
 * Het access-token blijft in het geheugen. De refresh-token staat in een
 * `HttpOnly`-cookie en komt hier **niet** voor: deze code kan hem niet lezen, en
 * dat is precies de bedoeling. Verloopt het access-token midden in een
 * handeling, dan wordt precies één keer ververst en het oorspronkelijke verzoek
 * herhaald — de gebruiker merkt daar niets van.
 *
 * ============================================================================
 * WAAROM HIER NIETS MEER IN `localStorage` STAAT
 * ============================================================================
 *
 * Er stond een refresh-token in, dagenlang geldig, leesbaar voor élk stukje
 * JavaScript op de pagina — ook voor een script dat via een afhankelijkheid
 * binnenkomt. Eén XSS en de aanvaller had geen sessie van een kwartier maar een
 * sleutel om die eindeloos te verlengen. Dat is bevinding G-3 en het blokkeerde
 * de desktop-release.
 *
 * De token zit nu in een cookie met `HttpOnly; Secure; SameSite=Strict` en
 * `Path=/api/auth`. De browser stuurt hem mee naar de auth-endpoints en nergens
 * anders, en `document.cookie` laat hem niet zien.
 *
 * **Gevolg voor deze laag:** we kunnen niet meer nakijken óf er een sessie is.
 * Dat is geen verlies maar een verplaatsing — de enige die het antwoord kent, is
 * de server, en die weet het altijd. Bij het openen van het dashboard vragen we
 * het dus gewoon: één POST naar `/api/auth/refresh`, die of een sessie oplevert
 * of een 401.
 */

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

/**
 * Denken we dat er een sessie is?
 *
 * Geen geheim en geen bewijs — een vlag in het geheugen, alleen om te bepalen of
 * een 401 een verversing waard is. Het echte antwoord staat in het cookie, en
 * dat kunnen we niet lezen. Bij het openen van de pagina staat hij dus op
 * `false` en beslist de server.
 */
let vermoedelijkIngelogd = false;

function storeSession(payload: { accessToken: string }): void {
  accessToken = payload.accessToken;
  vermoedelijkIngelogd = true;
}

export function clearSession(): void {
  accessToken = null;
  inFlightRefresh = null;
  vermoedelijkIngelogd = false;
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

  inFlightRefresh = (async () => {
    try {
      // Geen body: de token zit in het cookie. `credentials` staat er expliciet
      // bij — het is de standaard voor dezelfde oorsprong, maar dit is precies de
      // aanroep waar niemand mag hoeven raden of het cookie meegaat.
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (response.ok) {
        storeSession((await response.json()) as { accessToken: string });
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
      credentials: 'same-origin',
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  };

  let response = await send();
  if (response.status === 401 && vermoedelijkIngelogd) {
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

/**
 * Het antwoord op een inlogpoging.
 *
 * Staat er tweefactorauthenticatie aan, dan komt er géén sessie terug maar een
 * tussentoken. Dat token werkt nergens anders in de API — het heeft een eigen
 * publiek — dus er wordt hier bewust niets opgeslagen tot de tweede stap rond is.
 */
export interface MfaChallenge {
  readonly mfaToken: string;
  readonly expiresIn: number;
}

export type LoginOutcome =
  | { readonly kind: 'sessie'; readonly payload: LoginPayload }
  | { readonly kind: 'tweede-factor'; readonly challenge: MfaChallenge };

export async function login(email: string, password: string): Promise<LoginOutcome> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await readError(response);

  const body = (await response.json()) as LoginPayload & { mfaRequired?: boolean; mfaToken?: string };
  if (body.mfaRequired === true && typeof body.mfaToken === 'string') {
    return { kind: 'tweede-factor', challenge: { mfaToken: body.mfaToken, expiresIn: body.expiresIn } };
  }
  storeSession(body);
  return { kind: 'sessie', payload: body };
}

export async function completeTotpLogin(mfaToken: string, code: string): Promise<LoginPayload> {
  const response = await fetch('/api/auth/login/totp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mfaToken, code }),
  });
  if (!response.ok) throw await readError(response);
  const payload = (await response.json()) as LoginPayload;
  storeSession(payload);
  return payload;
}

/* ------------------------- Accountbeheer en 2FA ---------------------------- */

/** Antwoordt altijd hetzelfde, of het adres nu bestaat of niet. */
export async function requestPasswordReset(email: string): Promise<void> {
  await fetch('/api/auth/password/forgot', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

async function publicPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await readError(response);
  return (await response.json()) as T;
}

export async function resetPassword(token: string, password: string): Promise<void> {
  await publicPost('/api/auth/password/reset', { token, password });
}

export async function verifyEmailAddress(token: string): Promise<void> {
  await publicPost('/api/auth/email/verify', { token });
}

export async function sendVerificationEmail(): Promise<{ alreadyVerified?: boolean; delivery?: string }> {
  return api('/api/auth/email/verify/send', { method: 'POST' });
}

export interface InvitationPreview {
  readonly email: string;
  readonly role: string;
  readonly tenantName: string;
  readonly inviterName: string | null;
  readonly expiresAt: string;
}

export async function lookupInvitation(token: string): Promise<InvitationPreview> {
  const response = await fetch(`/api/auth/invitations/lookup?token=${encodeURIComponent(token)}`);
  if (!response.ok) throw await readError(response);
  return (await response.json()) as InvitationPreview;
}

export async function acceptInvitation(input: {
  token: string;
  password: string;
  displayName?: string;
}): Promise<{ email: string }> {
  return publicPost('/api/auth/invitations/accept', input);
}

export interface SecurityStatus {
  readonly email: string;
  readonly emailVerified: boolean;
  readonly emailVerifiedAt: string | null;
  readonly totpEnabled: boolean;
  readonly totpPending: boolean;
  readonly recoveryCodesLeft: number;
  readonly mailConfigured: boolean;
}

export async function fetchSecurityStatus(): Promise<SecurityStatus> {
  return api('/api/auth/security');
}

export async function startTotpSetup(): Promise<{ secret: string; otpauthUri: string }> {
  return api('/api/auth/totp/setup', { method: 'POST' });
}

export async function activateTotp(code: string): Promise<{ recoveryCodes: readonly string[] }> {
  return api('/api/auth/totp/activate', { method: 'POST', body: { code } });
}

export async function replaceRecoveryCodes(password: string): Promise<{ recoveryCodes: readonly string[] }> {
  return api('/api/auth/totp/recovery-codes', { method: 'POST', body: { password } });
}

export async function disableTotp(password: string, code: string): Promise<void> {
  await api('/api/auth/totp', { method: 'DELETE', body: { password, code } });
}

/* -------------------------------- Templates -------------------------------- */

export interface TemplateVariable {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'boolean';
  readonly default?: string | number | boolean;
  readonly suffix?: string;
}

export interface TemplateSummary {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly requiredConnectors: readonly string[];
  readonly ready: boolean;
  readonly missingConnectors: readonly string[];
  readonly variables: readonly TemplateVariable[];
  readonly minutesSavedPerRun: number;
  readonly startsWithWebhook: boolean;
}

export interface TemplateDetail extends Omit<TemplateSummary, 'ready' | 'missingConnectors' | 'requiredConnectors'> {
  readonly hourlyRateEur: number;
  readonly connectors: readonly { provider: string; available: readonly { id: string; label: string }[] }[];
}

export async function fetchTemplates(): Promise<readonly TemplateSummary[]> {
  return api('/api/templates');
}

export async function fetchTemplate(slug: string): Promise<TemplateDetail> {
  return api(`/api/templates/${encodeURIComponent(slug)}`);
}

export interface DeployResult {
  readonly workflowId: string;
  readonly name: string;
  readonly active: boolean;
  readonly webhookUrl: string | null;
  readonly nextSteps: readonly string[];
}

export async function deployTemplate(
  slug: string,
  input: { name?: string; connections?: Record<string, string>; variables?: Record<string, unknown> },
): Promise<DeployResult> {
  return api(`/api/templates/${encodeURIComponent(slug)}/deploy`, { method: 'POST', body: input });
}

/* -------------------------- Activiteit en instellingen --------------------- */

export interface AuditEntry {
  readonly id: string;
  readonly actorType: string;
  readonly actorId: string | null;
  readonly actorEmail: string | null;
  readonly actorName: string | null;
  readonly action: string;
  readonly subject: string | null;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: string;
}

export interface AuditPage {
  /** De handelingen die in dit logboek daadwerkelijk voorkomen. */
  readonly actions: readonly string[];
  readonly entries: readonly AuditEntry[];
}

export async function fetchAudit(filters: {
  action?: string;
  actorId?: string;
  since?: string;
  limit?: number;
}): Promise<AuditPage> {
  const params = new URLSearchParams({ limit: String(filters.limit ?? 200) });
  if (filters.action !== undefined && filters.action !== '') params.set('action', filters.action);
  if (filters.actorId !== undefined && filters.actorId !== '') params.set('actorId', filters.actorId);
  if (filters.since !== undefined && filters.since !== '') params.set('since', filters.since);
  return api(`/api/audit?${params.toString()}`);
}

export async function renameTenant(name: string): Promise<SessionTenant> {
  return api('/api/auth/tenant', { method: 'PATCH', body: { name } });
}

/* ------------------------------- Facturatie -------------------------------- */

export interface BillingPlan {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly monthlyPriceEur: number;
  readonly includedExecutions: number;
  readonly overagePriceEur: number;
  readonly maxWorkflows: number | null;
  readonly maxUsers: number | null;
  readonly features: readonly string[];
}

export interface BillingSubscription {
  readonly planCode: string;
  readonly planName: string;
  readonly status: string;
  readonly monthlyPriceEur: number;
  readonly includedExecutions: number;
  readonly currentPeriodStart: string | null;
  readonly currentPeriodEnd: string | null;
  readonly trialEndsAt: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly maxWorkflows: number | null;
  readonly maxUsers: number | null;
}

/**
 * Het verbruik van de lopende periode.
 *
 * De bedragen komen kant-en-klaar van de server, die met centen rekent. Ze hier
 * opnieuw uitrekenen uit aantallen en tarieven levert vroeg of laat een
 * afrondingsverschil op tussen wat de klant ziet en wat hij betaalt.
 */
export interface BillingUsage {
  readonly executions: number;
  readonly successes: number;
  readonly failures: number;
  readonly minutesSaved: number;
  readonly overageExecutions: number;
  readonly estimatedOverageEur: number;
  readonly estimatedTotalEur: number;
}

export interface SubscriptionResponse {
  readonly billingEnabled: boolean;
  readonly subscription: BillingSubscription | null;
  readonly usage: BillingUsage | null;
}

export interface UsageDay {
  readonly day: string;
  readonly executions: number;
  readonly successes: number;
  readonly failures: number;
  readonly minutesSaved: number;
  readonly frozen: boolean;
  readonly reported: boolean;
}

export async function fetchPlans(): Promise<{ plans: readonly BillingPlan[]; billingEnabled: boolean }> {
  return api('/api/billing/plans');
}

export async function fetchSubscription(): Promise<SubscriptionResponse> {
  return api('/api/billing/subscription');
}

export async function fetchUsageDays(limit = 31): Promise<readonly UsageDay[]> {
  return api(`/api/billing/usage?limit=${limit}`);
}

export async function startCheckout(planCode: string): Promise<{ url: string }> {
  return api('/api/billing/checkout', { method: 'POST', body: { planCode } });
}

export async function openBillingPortal(): Promise<{ url: string }> {
  return api('/api/billing/portal', { method: 'POST' });
}

/* ------------------------------- Teambeheer -------------------------------- */

export interface TeamMember {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: string;
  readonly status: string;
  readonly lastLoginAt: string | null;
}

export async function fetchTeam(): Promise<readonly TeamMember[]> {
  return api('/api/auth/users');
}

export interface Invitation {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly status: 'pending' | 'accepted' | 'revoked' | 'expired';
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly createdAt: string;
}

export async function fetchInvitations(): Promise<readonly Invitation[]> {
  return api('/api/auth/invitations');
}

export async function createInvitation(input: {
  email: string;
  role: string;
}): Promise<{ id: string; delivery: string; deliveryError: string | null }> {
  return api('/api/auth/invitations', { method: 'POST', body: input });
}

export async function revokeInvitation(id: string): Promise<void> {
  await api(`/api/auth/invitations/${id}`, { method: 'DELETE' });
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

/**
 * De stand van de reconciliatie-inrichting.
 *
 * Deze vorm stond eerst alleen in `views/ReconciliationSetup.tsx`. Sinds het
 * overzicht dezelfde stand toont — het is de eerste vraag die een nieuwe klant
 * heeft, en die hoort niet achter een menu-item te zitten dat hij nog niet kent
 * — staat hij hier. Eén vorm, één plek; twee kopieën lopen uiteen zodra de
 * server een veld toevoegt.
 */
export interface SetupStep {
  readonly step: string;
  readonly done: boolean;
  readonly detail: string;
}

export interface ReconciliationSetupStatus {
  readonly mollie: { ready: boolean; detail: string };
  readonly exact: { ready: boolean; detail: string; missing: readonly string[] };
  readonly settings: {
    readonly exactDivision: number | null;
    readonly exactBankJournalCode: string | null;
    readonly exactSuspenseGlAccount: string | null;
    readonly syncEnabled: boolean;
    readonly syncIntervalMinutes: number;
  };
  readonly nextSteps: readonly SetupStep[];
}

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
  /** Sinds Fase 6 is er één motor; het veld blijft voor wie het uitleest. */
  readonly engine: 'stroomlijn';
  /** Een workflow met een graaf is in de editor te openen. */
  readonly editable: boolean;
  readonly minutesSavedPerRun: number;
  readonly hourlyRateEur: number;
  readonly updatedAt: string;
}

/* -------------------------------- De editor -------------------------------- */

/**
 * De nodecatalogus zoals de motor hem beschrijft.
 *
 * `fields` komt uit dezelfde `NodeType` als de validatie; het dashboard bedenkt
 * dus geen eigen formulier maar rendert wat de motor zegt te kennen.
 */
export type EngineNodeType = {
  readonly type: string;
  readonly label: string;
  readonly kind: 'trigger' | 'action' | 'control';
  readonly description: string;
  readonly branches: readonly string[];
  readonly fields: readonly NodeField[];
};

export async function fetchEngineNodes(): Promise<readonly EngineNodeType[]> {
  const payload = await api<{ nodes: readonly EngineNodeType[] }>('/api/engine/nodes');
  return payload.nodes;
}

export interface GraphResponse {
  readonly graph: WorkflowGraph;
  readonly issues: readonly GraphIssue[];
  readonly updatedAt: string | null;
}

export async function fetchWorkflowGraph(id: string): Promise<GraphResponse> {
  return api(`/api/workflows/${id}/graph`);
}

export interface GraphSaveResult extends Workflow {
  readonly issues: readonly GraphIssue[];
}

export async function saveWorkflowGraph(id: string, graph: WorkflowGraph): Promise<GraphSaveResult> {
  return api(`/api/workflows/${id}/graph`, { method: 'PUT', body: { graph } });
}

export async function createWorkflowFromGraph(input: {
  name: string;
  description?: string;
  graph: WorkflowGraph;
}): Promise<GraphSaveResult> {
  return api('/api/workflows', { method: 'POST', body: input });
}

/** Eén regel uit `GET /api/executions/:id/steps`. */
export interface ExecutionStep {
  readonly sequence: number;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly nodeType: string;
  readonly status: 'done' | 'skipped' | 'stopped' | 'error' | 'suspended';
  readonly attempts: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly output: unknown;
  readonly error: string | null;
}

export async function fetchExecutionSteps(executionId: string): Promise<readonly ExecutionStep[]> {
  return api(`/api/executions/${executionId}/steps`);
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
  /**
   * Wie besloot, bij naam.
   *
   * `null` zolang er niets besloten is, en ook wanneer de gebruiker sindsdien
   * verwijderd is — `decided_by` is `ON DELETE SET NULL`. Het besluit blijft
   * staan, alleen de naam is dan weg.
   */
  readonly decidedByName: string | null;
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

export type ConnectorId = 'moneybird' | 'exactonline' | 'eboekhouden' | 'snelstart' | 'mollie' | 'kvk' | 'vies';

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
  /** Gevuld wanneer dit adres een workflow op de eigen motor start. */
  readonly workflowId: string | null;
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
