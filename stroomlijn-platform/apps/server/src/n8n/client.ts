import { expectArray, expectId, expectObject, optionalBoolean, optionalString } from '@stroomlijn/connectors';

/**
 * Cliënt voor de interne n8n-motor.
 *
 * n8n is een *Managed Execution Engine*: hij luistert uitsluitend op het interne
 * netwerk en is voor klanten onbereikbaar. Alles wat een klant ziet — status,
 * logs, goedkeuringen — komt via het Control Plane, dat hier de vertaalslag
 * maakt tussen n8n's REST API en ons eigen, tenant-gescheiden model.
 *
 * Er wordt bewust niets van n8n's UI, editor of merk doorgegeven. Deze cliënt
 * praat alleen met de Public API (`/api/v1`) met een API-sleutel.
 */

export class N8nError extends Error {
  readonly status: number;
  readonly responseBody: string;

  constructor(message: string, status: number, responseBody: string) {
    super(message);
    this.name = 'N8nError';
    this.status = status;
    this.responseBody = responseBody;
  }
}

export interface N8nWorkflowSummary {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly createdAt: string | undefined;
  readonly updatedAt: string | undefined;
  readonly tags: readonly string[];
}

export interface N8nExecutionSummary {
  readonly id: string;
  readonly workflowId: string | undefined;
  readonly status: string;
  readonly mode: string;
  readonly startedAt: string | undefined;
  readonly stoppedAt: string | undefined;
  readonly finished: boolean;
  readonly retryOf: string | undefined;
}

export interface N8nPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | undefined;
}

export interface N8nWebhookForwardResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export interface N8nClientOptions {
  readonly baseUrl: string;
  readonly webhookBaseUrl: string;
  /** `undefined` = niet ingericht; de cliënt weigert dan te praten in plaats van te raden. */
  readonly apiKey: string | undefined;
  readonly timeoutMs: number;
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

/** Uitkomst van een gezondheidscontrole op de motor. */
export interface N8nHealth {
  readonly ok: boolean;
  readonly detail: string;
  /** Staat de sleutel ingesteld? Zo niet, dan is `ok` betekenisloos. */
  readonly configured: boolean;
}

/** Headers die nooit doorgegeven mogen worden aan de motor. */
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'expect',
]);

function parseWorkflow(payload: unknown): N8nWorkflowSummary {
  const row = expectObject('n8n', payload, '$.workflow');
  const tags = Array.isArray(row['tags'])
    ? row['tags']
        .map((tag) => (typeof tag === 'string' ? tag : optionalString(expectObject('n8n', tag, '$.tag'), 'name')))
        .filter((tag): tag is string => tag !== undefined)
    : [];
  return {
    id: expectId('n8n', row, 'id', '$.workflow'),
    name: optionalString(row, 'name') ?? '(zonder naam)',
    active: optionalBoolean(row, 'active') ?? false,
    createdAt: optionalString(row, 'createdAt'),
    updatedAt: optionalString(row, 'updatedAt'),
    tags,
  };
}

function parseExecution(payload: unknown): N8nExecutionSummary {
  const row = expectObject('n8n', payload, '$.execution');
  const finished = optionalBoolean(row, 'finished') ?? false;
  const explicitStatus = optionalString(row, 'status');
  return {
    id: expectId('n8n', row, 'id', '$.execution'),
    workflowId: row['workflowId'] === undefined || row['workflowId'] === null
      ? undefined
      : expectId('n8n', row, 'workflowId', '$.execution'),
    status: explicitStatus ?? (finished ? 'success' : 'running'),
    mode: optionalString(row, 'mode') ?? 'unknown',
    startedAt: optionalString(row, 'startedAt'),
    stoppedAt: optionalString(row, 'stoppedAt'),
    finished,
    retryOf: optionalString(row, 'retryOf'),
  };
}

export class N8nClient {
  private readonly baseUrl: string;
  private readonly webhookBaseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>;

  constructor(options: N8nClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.webhookBaseUrl = options.webhookBaseUrl.replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  /** Is er een sleutel? Zonder sleutel is de motor niet ingericht, niet stuk. */
  get configured(): boolean {
    return this.apiKey !== undefined;
  }

  async health(): Promise<N8nHealth> {
    // Zonder sleutel is er niets om te bereiken. Een netwerkpoging zou hier een
    // storing melden die er geen is: de motor is niet ingericht.
    if (this.apiKey === undefined) {
      return { ok: false, detail: 'niet ingericht — geen STROOMLIJN_N8N_API_KEY', configured: false };
    }

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/healthz`, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return { ok: response.ok, detail: `HTTP ${response.status}`, configured: true };
    } catch (error) {
      return { ok: false, detail: (error as Error).message, configured: true };
    }
  }

  async listWorkflows(options: { readonly limit?: number; readonly cursor?: string } = {}): Promise<
    N8nPage<N8nWorkflowSummary>
  > {
    const payload = await this.api('GET', '/workflows', {
      limit: options.limit ?? 100,
      cursor: options.cursor,
    });
    return this.page(payload, parseWorkflow);
  }

  async getWorkflow(id: string): Promise<N8nWorkflowSummary> {
    return parseWorkflow(await this.api('GET', `/workflows/${encodeURIComponent(id)}`));
  }

  async activateWorkflow(id: string): Promise<N8nWorkflowSummary> {
    return parseWorkflow(await this.api('POST', `/workflows/${encodeURIComponent(id)}/activate`));
  }

  async deactivateWorkflow(id: string): Promise<N8nWorkflowSummary> {
    return parseWorkflow(await this.api('POST', `/workflows/${encodeURIComponent(id)}/deactivate`));
  }

  async listExecutions(
    options: {
      readonly workflowId?: string;
      readonly status?: 'error' | 'success' | 'waiting';
      readonly limit?: number;
      readonly cursor?: string;
    } = {},
  ): Promise<N8nPage<N8nExecutionSummary>> {
    const payload = await this.api('GET', '/executions', {
      workflowId: options.workflowId,
      status: options.status,
      limit: options.limit ?? 100,
      cursor: options.cursor,
      includeData: false,
    });
    return this.page(payload, parseExecution);
  }

  async getExecution(id: string, includeData = false): Promise<N8nExecutionSummary> {
    return parseExecution(await this.api('GET', `/executions/${encodeURIComponent(id)}`, { includeData }));
  }

  /**
   * Maakt een credential in n8n aan. Wordt gebruikt voor precies één ding: de
   * statische servicesleutel waarmee een workflow bij het Control Plane mag
   * aankloppen. Klanttokens komen n8n nooit binnen — die injecteert het Control
   * Plane pas in de uitgaande call (zie de connector-proxy).
   */
  async createCredential(input: {
    readonly name: string;
    readonly type: string;
    readonly data: Readonly<Record<string, string>>;
  }): Promise<string> {
    const payload = await this.api('POST', '/credentials', undefined, {
      name: input.name,
      type: input.type,
      data: input.data,
    });
    return expectId('n8n', expectObject('n8n', payload, '$.credential'), 'id', '$.credential');
  }

  async deleteCredential(id: string): Promise<void> {
    await this.api('DELETE', `/credentials/${encodeURIComponent(id)}`);
  }

  /**
   * Zet een inkomende webhook ongewijzigd door naar de motor.
   *
   * Cruciaal: de **ruwe bytes** gaan mee, niet een opnieuw geserialiseerde
   * JSON. Elke HMAC-handtekening — Mollie, Stripe — is over precies die bytes
   * berekend; opnieuw serialiseren verandert spaties en sleutelvolgorde en
   * maakt de handtekening waardeloos. Om dezelfde reden gaan alle headers mee,
   * op de hop-by-hop-headers na.
   */
  async forwardWebhook(input: {
    readonly path: string;
    readonly method: string;
    readonly headers: Readonly<Record<string, string | string[] | undefined>>;
    readonly rawBody: Buffer;
    readonly query: string;
  }): Promise<N8nWebhookForwardResult> {
    const headers = new Headers();
    for (const [key, value] of Object.entries(input.headers)) {
      if (value === undefined) continue;
      if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
      headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    // De motor moet weten via welke schil het verzoek binnenkwam.
    headers.set('x-forwarded-by', 'stroomlijn-control-plane');

    const path = input.path.startsWith('/') ? input.path : `/${input.path}`;
    const url = `${this.webhookBaseUrl}${path}${input.query === '' ? '' : `?${input.query}`}`;
    const hasBody = input.method !== 'GET' && input.method !== 'HEAD';

    const response = await this.fetchImpl(url, {
      method: input.method,
      headers,
      ...(hasBody ? { body: new Uint8Array(input.rawBody) } : {}),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) responseHeaders[key] = value;
    });

    return {
      status: response.status,
      headers: responseHeaders,
      body: Buffer.from(await response.arrayBuffer()),
    };
  }

  private page<T>(payload: unknown, parse: (item: unknown) => T): N8nPage<T> {
    const body = expectObject('n8n', payload);
    const rows = expectArray('n8n', body['data'] ?? [], '$.data');
    const cursor = optionalString(body, 'nextCursor');
    return { items: rows.map(parse), nextCursor: cursor === null ? undefined : cursor };
  }

  private async api(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    query?: Readonly<Record<string, string | number | boolean | undefined>>,
    body?: unknown,
  ): Promise<unknown> {
    // Liever hier stoppen dan een header met "undefined" versturen: n8n zou dan
    // 401 teruggeven en de fout zou lijken op een verkeerde sleutel in plaats
    // van een ontbrekende.
    if (this.apiKey === undefined) {
      throw new N8nError(
        'De executiemotor is niet ingericht: STROOMLIJN_N8N_API_KEY ontbreekt. ' +
          'Maak een sleutel aan met `npm run n8n:apikey`.',
        503,
        '',
      );
    }

    const url = new URL(`${this.baseUrl}/api/v1${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined) continue;
      url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = {
      'X-N8N-API-KEY': this.apiKey,
      accept: 'application/json',
    };
    if (body !== undefined) headers['content-type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new N8nError(`Kon de executiemotor niet bereiken: ${(error as Error).message}`, 503, '');
    }

    const text = await response.text();
    if (!response.ok) {
      throw new N8nError(`n8n gaf HTTP ${response.status} op ${method} ${path}`, response.status, text.slice(0, 1000));
    }
    if (text.trim() === '') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new N8nError(`n8n gaf een onleesbaar antwoord op ${method} ${path}`, response.status, text.slice(0, 500));
    }
  }
}
