import { ConnectorError } from './errors.js';
import { HttpClient, type FetchLike, type Throttle } from './http.js';
import { expectArray, expectObject, optionalNumber, optionalString } from './json.js';

/**
 * e-Boekhouden.nl — REST API (v1).
 *
 * **Niet de SOAP-API.** e-Boekhouden heeft er twee; de oude SOAP-variant is een
 * apart product met een ander model. Alles hier gaat over `api.e-boekhouden.nl/v1`,
 * waarvan de OpenAPI-spec de normatieve bron is.
 *
 * Authenticatie is twee stappen, en dat is het eigenaardigste aan deze API: een
 * API-token wordt ingewisseld voor een **sessietoken** met beperkte levensduur.
 * Die sessie wordt hier bijgehouden en automatisch vernieuwd bij een 401, zodat
 * de aanroeper er niets van merkt.
 *
 * Drie dingen om te weten voordat je hierop bouwt:
 *
 *  - **De documentatie spreekt zichzelf tegen over de header.** De Quick Start
 *    zegt `Authorization: <sessietoken>` zonder prefix; het securityScheme-blok
 *    zegt `Bearer`. Beide geven met een ongeldig token dezelfde fout, dus je kunt
 *    het niet uitproberen. Hier volgen we de Quick Start, en `authScheme` laat
 *    het omzetten zonder de rest aan te raken.
 *  - **`source` mag maximaal 10 tekens zijn** (`^[\w_ ]{1,10}$`). "Stroomlijn"
 *    past precies; "Stroomlijn AI" niet.
 *  - **Er zijn geen gepubliceerde rate limits.** Geen 429 in de spec, geen
 *    quota-headers. Wees conservatief en vraag e-Boekhouden om een schriftelijke
 *    limiet vóór je volume gaat draaien.
 *
 * Er is bewust géén administratie-parameter: het API-token hoort bij precies
 * één administratie. Multi-tenant betekent dus één token per klant.
 */

const CONNECTOR = 'eboekhouden';

export const EBOEKHOUDEN_BASE_URL_NL = 'https://api.e-boekhouden.nl';
/** België draait op een eigen domein; het verkeerde geeft `SECURITY_011`. */
export const EBOEKHOUDEN_BASE_URL_BE = 'https://api.e-boekhouden.be';

/** Soorten mutaties, zoals de API ze nummert. */
export const EBOEKHOUDEN_MUTATION_TYPES = {
  inkoopfactuurOntvangen: '1',
  verkoopfactuurVerstuurd: '2',
  factuurbetalingOntvangen: '3',
  factuurbetalingVerstuurd: '4',
  geldOntvangen: '5',
  geldVerstuurd: '6',
  memoriaal: '7',
} as const;

export type EBoekhoudenMutationType =
  (typeof EBOEKHOUDEN_MUTATION_TYPES)[keyof typeof EBOEKHOUDEN_MUTATION_TYPES];

export interface EBoekhoudenPage<T> {
  readonly items: readonly T[];
  readonly count: number;
}

export interface EBoekhoudenRelation {
  readonly id: number;
  readonly name: string;
  readonly code: string | undefined;
  readonly emailAddress: string | undefined;
  readonly vatNumber: string | undefined;
  readonly companyRegistrationNumber: string | undefined;
  readonly city: string | undefined;
  readonly country: string | undefined;
}

export interface EBoekhoudenRelationInput {
  /** Het enige verplichte veld volgens de spec. */
  readonly name: string;
  readonly type?: 'B' | 'P';
  readonly code?: string;
  readonly emailAddress?: string;
  readonly address?: string;
  readonly postalCode?: string;
  readonly city?: string;
  readonly country?: string;
  readonly vatNumber?: string;
  /** KVK-nummer; de API eist hier cijfers. */
  readonly companyRegistrationNumber?: string;
  readonly iban?: string;
}

export interface EBoekhoudenMutationRow {
  readonly ledgerId: number;
  readonly vatCode: string;
  readonly amount: number;
  readonly description?: string;
  /** Verplicht bij mutatietype 3 en 4. */
  readonly invoiceNumber?: string;
  readonly relationId?: number;
  readonly costCenterId?: number;
}

export interface EBoekhoudenMutationInput {
  readonly type: EBoekhoudenMutationType;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  readonly ledgerId: number;
  readonly invoiceNumber?: string;
  readonly description?: string;
  readonly relationId?: number;
  readonly inExVat?: 'IN' | 'EX';
  readonly termOfPayment?: number;
  readonly rows: readonly EBoekhoudenMutationRow[];
}

export interface EBoekhoudenLedger {
  readonly id: number;
  readonly code: string;
  readonly description: string;
  readonly category: string | undefined;
}

export interface EBoekhoudenOptions {
  /** Het API-token uit de accountinstellingen van de klant. */
  readonly accessToken: string;
  readonly baseUrl?: string;
  /**
   * Identificatie van de integratie. Maximaal 10 tekens; langer wordt door de
   * API geweigerd met `API_SESSION_002`.
   */
  readonly source?: string;
  /** Zie de kop: de docs zijn hier niet eenduidig. */
  readonly authScheme?: 'raw' | 'bearer';
  readonly fetch?: FetchLike;
  readonly throttle?: Throttle;
  readonly timeoutMs?: number;
}

export interface EBoekhoudenSession {
  readonly token: string;
  /** Wanneer we hem als verlopen beschouwen; met marge. */
  readonly expiresAt: number;
}

type Session = EBoekhoudenSession;

/** `source` mag hoogstens 10 tekens; langer geeft `API_SESSION_002`. */
function assertSource(source: string): void {
  if (source.length > 10 || !/^[\w_ ]{1,10}$/.test(source)) {
    throw new ConnectorError(
      CONNECTOR,
      'configuration',
      `"source" mag hoogstens 10 tekens zijn en alleen letters, cijfers, _ en spaties bevatten (kreeg "${source}")`,
    );
  }
}

/**
 * Wisselt het API-token in voor een sessietoken.
 *
 * Staat los van de connectorklasse omdat er twee aanroepers zijn: de typed
 * connector hierboven, en de motor die via `connector.request` een kale call
 * doet. Twee implementaties van dezelfde inwisseling zouden na de eerste
 * wijziging aan e-Boekhouden's kant uit elkaar lopen.
 */
export async function openEBoekhoudenSession(options: {
  readonly accessToken: string;
  readonly baseUrl?: string;
  readonly source?: string;
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}): Promise<EBoekhoudenSession> {
  const source = options.source ?? 'Stroomlijn';
  assertSource(source);

  const base = `${(options.baseUrl ?? EBOEKHOUDEN_BASE_URL_NL).replace(/\/$/, '')}/v1`;
  const fetchImpl = options.fetch ?? ((input: string, init: RequestInit) => globalThis.fetch(input, init));

  let response: Response;
  try {
    response = await fetchImpl(`${base}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ accessToken: options.accessToken, source }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
  } catch (error) {
    throw new ConnectorError(CONNECTOR, 'network', `Sessie openen mislukte: ${(error as Error).message}`, {
      retryable: true,
    });
  }

  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* geen JSON; de fout hieronder is duidelijker */
  }

  if (!response.ok) {
    const code = optionalString(payload, 'code') ?? '';
    const title = optionalString(payload, 'title') ?? text.slice(0, 200);
    // Niet opnieuw proberen bij een afgewezen login: e-Boekhouden zet er
    // een lockout op, en een retry-lus maakt het alleen erger.
    throw new ConnectorError(CONNECTOR, 'auth', `Sessie openen geweigerd (${code}): ${title}`, {
      retryable: false,
      status: response.status,
    });
  }

  const token = optionalString(payload, 'token');
  if (token === undefined || token === '') {
    throw new ConnectorError(CONNECTOR, 'validation', 'Sessie-respons bevat geen token');
  }

  // `expiresIn` staat niet in de spec gedocumenteerd; uitlezen dus, en niet
  // hardcoden. Een minuut marge zodat een lopende call niet halverwege
  // ongeldig wordt.
  const expiresIn = optionalNumber(payload, 'expiresIn') ?? 3600;
  return { token, expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000 };
}

/**
 * De autorisatieheader zoals e-Boekhouden hem verwacht.
 *
 * Zie de kop van dit bestand: de Quick Start zegt het sessietoken kaal, het
 * securityScheme-blok zegt `Bearer`. Eén plek waar die keuze staat, zodat er
 * één regel hoeft te veranderen als er ooit uitsluitsel komt.
 */
export function eboekhoudenAuthorization(token: string, scheme: 'raw' | 'bearer' = 'raw'): string {
  return scheme === 'bearer' ? `Bearer ${token}` : token;
}

function parseRelation(payload: unknown): EBoekhoudenRelation {
  const row = expectObject(CONNECTOR, payload, '$.relation');
  const id = optionalNumber(row, 'id');
  if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Relatie zonder id ontvangen');
  return {
    id,
    name: optionalString(row, 'name') ?? '',
    code: optionalString(row, 'code'),
    emailAddress: optionalString(row, 'emailAddress'),
    vatNumber: optionalString(row, 'vatNumber'),
    companyRegistrationNumber: optionalString(row, 'companyRegistrationNumber'),
    city: optionalString(row, 'city'),
    country: optionalString(row, 'country'),
  };
}

function parseLedger(payload: unknown): EBoekhoudenLedger {
  const row = expectObject(CONNECTOR, payload, '$.ledger');
  const id = optionalNumber(row, 'id');
  if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Grootboekrekening zonder id ontvangen');
  return {
    id,
    code: optionalString(row, 'code') ?? '',
    description: optionalString(row, 'description') ?? '',
    category: optionalString(row, 'category'),
  };
}

/**
 * Leest de envelope `{ items, count }`.
 *
 * De voorbeelden in de spec tonen PascalCase (`Items`), de schema's camelCase.
 * De live API antwoordt in camelCase; beide accepteren kost niets en voorkomt
 * dat één documentatiefout de hele koppeling breekt.
 */
function parsePage<T>(payload: unknown, parse: (item: unknown) => T): EBoekhoudenPage<T> {
  const body = expectObject(CONNECTOR, payload);
  const rows = expectArray(CONNECTOR, body['items'] ?? body['Items'] ?? [], '$.items');
  const count = optionalNumber(body, 'count') ?? optionalNumber(body, 'Count') ?? rows.length;
  return { items: rows.map(parse), count };
}

export class EBoekhoudenConnector {
  private readonly options: EBoekhoudenOptions;
  private readonly http: HttpClient;
  private session: Session | undefined;
  /** Eén sessie-aanvraag tegelijk; zie `ensureSession`. */
  private pending: Promise<Session> | undefined;

  constructor(options: EBoekhoudenOptions) {
    this.options = options;
    this.http = new HttpClient({
      connector: CONNECTOR,
      baseUrl: `${(options.baseUrl ?? EBOEKHOUDEN_BASE_URL_NL).replace(/\/$/, '')}/v1`,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.throttle === undefined ? {} : { throttle: options.throttle }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      authorize: async () => {
        const session = await this.ensureSession();
        return { authorization: eboekhoudenAuthorization(session.token, this.options.authScheme ?? 'raw') };
      },
      onUnauthorized: async () => {
        // De sessie is verlopen of ingetrokken. Weggooien en één keer opnieuw;
        // `HttpClient` herhaalt het verzoek dan precies één keer.
        this.session = undefined;
        await this.ensureSession();
        return true;
      },
    });
  }

  /**
   * Opent een sessie, of hergebruikt de lopende.
   *
   * De `pending`-belofte voorkomt dat tien gelijktijdige calls tien sessies
   * openen. Dat is niet alleen verspilling: e-Boekhouden kent een lockout op
   * herhaalde login-pogingen, en daar wil je niet per ongeluk tegenaan lopen.
   */
  private async ensureSession(): Promise<Session> {
    const current = this.session;
    if (current !== undefined && current.expiresAt > Date.now()) return current;
    if (this.pending !== undefined) return this.pending;

    this.pending = (async () => {
      const session = await openEBoekhoudenSession({
        accessToken: this.options.accessToken,
        ...(this.options.baseUrl === undefined ? {} : { baseUrl: this.options.baseUrl }),
        ...(this.options.source === undefined ? {} : { source: this.options.source }),
        ...(this.options.fetch === undefined ? {} : { fetch: this.options.fetch }),
        ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
      });
      this.session = session;
      return session;
    })();

    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  /** Sluit de sessie netjes af. Niet verplicht, wel netjes. */
  async closeSession(): Promise<void> {
    if (this.session === undefined) return;
    try {
      await this.http.request({ method: 'DELETE', path: '/session', parse: () => null, acceptedStatus: [200, 204] });
    } finally {
      this.session = undefined;
    }
  }

  /* ------------------------------- Relaties -------------------------------- */

  async listRelations(
    options: { limit?: number; offset?: number; email?: string; name?: string } = {},
  ): Promise<EBoekhoudenPage<EBoekhoudenRelation>> {
    return this.http.request({
      method: 'GET',
      path: '/relation',
      query: {
        // De API accepteert tot 2000; 100 is de standaard.
        limit: options.limit ?? 100,
        offset: options.offset ?? 0,
        ...(options.email === undefined ? {} : { email: options.email }),
        ...(options.name === undefined ? {} : { name: options.name }),
      },
      parse: (payload) => parsePage(payload, parseRelation),
    });
  }

  async createRelation(input: EBoekhoudenRelationInput): Promise<EBoekhoudenRelation> {
    if (input.name.trim() === '') {
      throw new ConnectorError(CONNECTOR, 'validation', 'Een relatie heeft een naam nodig');
    }
    if (input.companyRegistrationNumber !== undefined && !/^\d+$/.test(input.companyRegistrationNumber)) {
      // De API weigert een KVK-nummer met tekens erin; dat hier vangen scheelt
      // een onduidelijke 400 van de leverancier.
      throw new ConnectorError(CONNECTOR, 'validation', 'Het KVK-nummer mag alleen cijfers bevatten');
    }
    return this.http.request({
      method: 'POST',
      path: '/relation',
      body: { kind: 'json', value: input },
      acceptedStatus: [200, 201],
      parse: parseRelation,
    });
  }

  /* ------------------------------- Mutaties -------------------------------- */

  /**
   * Boekt een mutatie.
   *
   * Bij type 3 en 4 (factuurbetalingen) is `invoiceNumber` per regel verplicht;
   * dat controleren we hier, omdat de foutmelding van de API niet aanwijst
   * wélke regel het probleem is.
   */
  async createMutation(input: EBoekhoudenMutationInput, idempotencyKey?: string): Promise<{ id: number }> {
    if (input.rows.length === 0) {
      throw new ConnectorError(CONNECTOR, 'validation', 'Een mutatie heeft minstens één regel nodig');
    }
    if (input.rows.length > 500) {
      throw new ConnectorError(CONNECTOR, 'validation', 'Een mutatie mag hoogstens 500 regels bevatten');
    }
    if (input.type === '3' || input.type === '4') {
      const zonder = input.rows.findIndex((row) => row.invoiceNumber === undefined || row.invoiceNumber === '');
      if (zonder !== -1) {
        throw new ConnectorError(
          CONNECTOR,
          'validation',
          `Regel ${zonder + 1} mist invoiceNumber; bij een factuurbetaling is dat verplicht`,
        );
      }
    }

    return this.http.request({
      method: 'POST',
      path: '/mutation',
      body: { kind: 'json', value: input },
      acceptedStatus: [200, 201],
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      parse: (payload) => {
        const row = expectObject(CONNECTOR, payload, '$.mutation');
        const id = optionalNumber(row, 'id');
        if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Mutatie zonder id ontvangen');
        return { id };
      },
    });
  }

  /* ------------------------------ Grootboek -------------------------------- */

  async listLedgers(options: { limit?: number; offset?: number; category?: string } = {}): Promise<
    EBoekhoudenPage<EBoekhoudenLedger>
  > {
    return this.http.request({
      method: 'GET',
      path: '/ledger',
      query: {
        limit: options.limit ?? 500,
        offset: options.offset ?? 0,
        ...(options.category === undefined ? {} : { category: options.category }),
      },
      parse: (payload) => parsePage(payload, parseLedger),
    });
  }

  /**
   * Openstaande facturen.
   *
   * Zonder periodefilter kan dit bij een grote administratie in een time-out
   * lopen (`LEDG_020` bij het grootboek-equivalent); vandaar de paginering.
   */
  async listOutstandingInvoices(options: { limit?: number; offset?: number; credDeb?: 'CRED' | 'DEB' } = {}): Promise<
    EBoekhoudenPage<Record<string, unknown>>
  > {
    return this.http.request({
      method: 'GET',
      path: '/mutation/invoice/outstanding',
      query: {
        limit: options.limit ?? 100,
        offset: options.offset ?? 0,
        ...(options.credDeb === undefined ? {} : { credDeb: options.credDeb }),
      },
      parse: (payload) => parsePage(payload, (item) => expectObject(CONNECTOR, item, '$.invoice')),
    });
  }
}
