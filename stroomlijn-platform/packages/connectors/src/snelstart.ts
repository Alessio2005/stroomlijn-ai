import { ConnectorError } from './errors.js';
import { HttpClient, type FetchLike, type Throttle } from './http.js';
import { expectArray, expectObject, optionalNumber, optionalString } from './json.js';

/**
 * SnelStart — B2B API (v2).
 *
 * **Let op: dit is géén standaard OAuth2, ondanks dat SnelStart het zo noemt.**
 * Er is geen autorisatie-URL en geen browser-redirect. De token-endpoint kent
 * twee eigen grant types:
 *
 *   grant_type=clientkey&clientkey=<koppelsleutel>      (aanbevolen)
 *   grant_type=password&username=…&password=…           (dezelfde sleutel, base64-ontleed)
 *
 * Daarom past SnelStart *niet* in `OAuth2ProviderDefinition`: die beschrijft de
 * authorization-code-flow, en er valt hier niets te autoriseren in een browser.
 * De koppelsleutel hoort dus in de credential-kluis, niet in
 * `oauth_connections`. Dat is een bewuste afwijking van de bestaande structuur,
 * geen omissie — hem er tóch in persen zou een lege `authorizationUrl` en een
 * onbruikbare callback-route betekenen.
 *
 * Twee sleutels, allebei nodig bij élke call:
 *
 *   Authorization: Bearer <token>          — uit de koppelsleutel van de klant
 *   Ocp-Apim-Subscription-Key: <sleutel>   — van ónze partneraccount
 *
 * Vergeet je de tweede, dan geeft de Azure-gateway een 401 die er precies zo
 * uitziet als een auth-fout. Dat kost bij een eerste koppeling een middag.
 *
 * Wat wél prettig is aan deze API: gedocumenteerde rate limits (productie 500
 * per minuut, 5.000 per uur, 50 gelijktijdig per administratie) en een echte
 * `ModifiedOn`-filter, zodat incrementeel synchroniseren mogelijk is.
 */

const CONNECTOR = 'snelstart';

export const SNELSTART_TOKEN_URL = 'https://auth.snelstart.nl/b2b/token';
export const SNELSTART_BASE_URL = 'https://b2bapi.snelstart.nl/v2';

/** OData staat maximaal 500 per pagina toe, ongeacht wat je vraagt. */
export const SNELSTART_MAX_PAGE_SIZE = 500;

export interface SnelStartRelation {
  readonly id: string;
  readonly naam: string;
  readonly relatiesoort: readonly string[];
  readonly email: string | undefined;
  readonly telefoon: string | undefined;
  readonly modifiedOn: string | undefined;
}

export interface SnelStartRelationInput {
  readonly naam: string;
  readonly relatiesoort: readonly ('Klant' | 'Leverancier')[];
  readonly email?: string;
  readonly telefoon?: string;
  readonly vestigingsAdres?: {
    readonly straat?: string;
    readonly postcode?: string;
    readonly plaats?: string;
    readonly land?: { readonly landcode: string };
  };
}

export interface SnelStartLedger {
  readonly id: string;
  readonly nummer: number | undefined;
  readonly omschrijving: string | undefined;
}

export interface SnelStartOptions {
  /** De koppelsleutel van de klant; hoort in de credential-kluis. */
  readonly clientKey: string;
  /** Onze eigen subscription key van het developer-portaal. */
  readonly subscriptionKey: string;
  readonly baseUrl?: string;
  readonly tokenUrl?: string;
  readonly fetch?: FetchLike;
  readonly throttle?: Throttle;
  readonly timeoutMs?: number;
}

export interface SnelStartToken {
  readonly value: string;
  readonly expiresAt: number;
}

type Token = SnelStartToken;

/**
 * Wisselt de koppelsleutel in voor een bearer token.
 *
 * Staat los van de connectorklasse omdat er twee aanroepers zijn: de typed
 * connector hieronder, en de motor die via `connector.request` een kale call
 * doet. Eén implementatie, zodat het grant type en de foutafhandeling op één
 * plek staan.
 */
export async function fetchSnelStartToken(options: {
  readonly clientKey: string;
  readonly tokenUrl?: string;
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}): Promise<SnelStartToken> {
  const fetchImpl = options.fetch ?? ((input: string, init: RequestInit) => globalThis.fetch(input, init));
  const body = new URLSearchParams({ grant_type: 'clientkey', clientkey: options.clientKey });

  let response: Response;
  try {
    response = await fetchImpl(options.tokenUrl ?? SNELSTART_TOKEN_URL, {
      method: 'POST',
      // De docs benadrukken: credentials in de body, niet in headers of query.
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
  } catch (error) {
    throw new ConnectorError(CONNECTOR, 'network', `Token ophalen mislukte: ${(error as Error).message}`, {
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
    const error = optionalString(payload, 'error') ?? text.slice(0, 200);
    throw new ConnectorError(CONNECTOR, 'auth', `Token geweigerd: ${error}`, {
      retryable: false,
      status: response.status,
    });
  }

  const accessToken = optionalString(payload, 'access_token');
  if (accessToken === undefined || accessToken === '') {
    throw new ConnectorError(CONNECTOR, 'validation', 'Token-respons bevat geen access_token');
  }
  const expiresIn = optionalNumber(payload, 'expires_in') ?? 3599;
  return { value: accessToken, expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000 };
}

function parseRelation(payload: unknown): SnelStartRelation {
  // Propertynamen zijn UpperCamelCase én hoofdlettergevoelig.
  const row = expectObject(CONNECTOR, payload, '$.relatie');
  const id = optionalString(row, 'Id');
  if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Relatie zonder Id ontvangen');
  const soort = row['Relatiesoort'];
  return {
    id,
    naam: optionalString(row, 'Naam') ?? '',
    relatiesoort: Array.isArray(soort) ? soort.filter((entry): entry is string => typeof entry === 'string') : [],
    email: optionalString(row, 'Email'),
    telefoon: optionalString(row, 'Telefoon'),
    modifiedOn: optionalString(row, 'ModifiedOn'),
  };
}

function parseLedger(payload: unknown): SnelStartLedger {
  const row = expectObject(CONNECTOR, payload, '$.grootboek');
  const id = optionalString(row, 'Id');
  if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Grootboek zonder Id ontvangen');
  return { id, nummer: optionalNumber(row, 'Nummer'), omschrijving: optionalString(row, 'Omschrijving') };
}

/**
 * Leest een SnelStart-fout.
 *
 * De API geeft vrijwel alles als HTTP 400 met drie verschillende body-vormen —
 * de community-bibliotheek noemt dat zelf inconsistent. Alle drie afvangen is
 * hier goedkoper dan uitzoeken welke wanneer voorkomt.
 */
export function readSnelStartError(payload: unknown): string {
  if (Array.isArray(payload)) {
    const first = payload[0];
    if (first !== null && typeof first === 'object') {
      const row = first as Record<string, unknown>;
      const code = typeof row['errorCode'] === 'string' ? `${row['errorCode']}: ` : '';
      const message = typeof row['message'] === 'string' ? row['message'] : JSON.stringify(first);
      return `${code}${message}`;
    }
  }
  if (payload !== null && typeof payload === 'object') {
    const row = payload as Record<string, unknown>;
    const modelState = row['modelState'];
    if (modelState !== null && typeof modelState === 'object') {
      const parts: string[] = [];
      for (const [field, messages] of Object.entries(modelState as Record<string, unknown>)) {
        const list = Array.isArray(messages) ? messages.join(', ') : String(messages);
        parts.push(`${field}: ${list}`);
      }
      if (parts.length > 0) return parts.join('; ');
    }
    // Let op de wisselende casing van dit veld.
    const message = row['Message'] ?? row['message'];
    if (typeof message === 'string') return message;
  }
  return 'Onbekende fout van SnelStart';
}

export class SnelStartConnector {
  private readonly options: SnelStartOptions;
  private readonly http: HttpClient;
  private token: Token | undefined;
  private pending: Promise<Token> | undefined;

  constructor(options: SnelStartOptions) {
    this.options = options;
    this.http = new HttpClient({
      connector: CONNECTOR,
      baseUrl: (options.baseUrl ?? SNELSTART_BASE_URL).replace(/\/$/, ''),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.throttle === undefined ? {} : { throttle: options.throttle }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      defaultHeaders: {
        // Zonder deze header geeft de gateway een 401 die op een auth-fout lijkt.
        'Ocp-Apim-Subscription-Key': options.subscriptionKey,
      },
      authorize: async () => ({ authorization: `Bearer ${(await this.ensureToken()).value}` }),
      onUnauthorized: async () => {
        this.token = undefined;
        await this.ensureToken();
        return true;
      },
    });
  }

  /** Wisselt de koppelsleutel in voor een bearer token (± een uur geldig). */
  private async ensureToken(): Promise<Token> {
    const current = this.token;
    if (current !== undefined && current.expiresAt > Date.now()) return current;
    if (this.pending !== undefined) return this.pending;

    this.pending = (async () => {
      const token = await fetchSnelStartToken({
        clientKey: this.options.clientKey,
        ...(this.options.tokenUrl === undefined ? {} : { tokenUrl: this.options.tokenUrl }),
        ...(this.options.fetch === undefined ? {} : { fetch: this.options.fetch }),
        ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
      });
      this.token = token;
      return token;
    })();

    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  /**
   * Eén pagina ophalen.
   *
   * De respons is een **kale array** zonder envelope of `nextPageLink`; er is
   * dus geen totaal en geen "er is meer". Doorpagineren gaat op de regel: is de
   * pagina vol, dan is er mogelijk meer.
   */
  private async page<T>(
    path: string,
    parse: (item: unknown) => T,
    options: { top?: number; skip?: number; filter?: string; select?: string } = {},
  ): Promise<readonly T[]> {
    const top = Math.min(options.top ?? SNELSTART_MAX_PAGE_SIZE, SNELSTART_MAX_PAGE_SIZE);
    return this.http.request({
      method: 'GET',
      path,
      query: {
        $top: top,
        $skip: options.skip ?? 0,
        ...(options.filter === undefined ? {} : { $filter: options.filter }),
        ...(options.select === undefined ? {} : { $select: options.select }),
      },
      parse: (payload) => expectArray(CONNECTOR, payload, '$').map(parse),
    });
  }

  /**
   * Alles ophalen, pagina voor pagina.
   *
   * `maxPages` is geen voorzichtigheid maar noodzaak: zonder totaal weet je
   * niet wanneer je klaar bent, en een administratie die tijdens het pagineren
   * groeit kan een lus eindeloos vullen.
   */
  private async all<T>(
    path: string,
    parse: (item: unknown) => T,
    options: { filter?: string; maxPages?: number } = {},
  ): Promise<readonly T[]> {
    const collected: T[] = [];
    const maxPages = options.maxPages ?? 40;
    for (let page = 0; page < maxPages; page += 1) {
      const batch = await this.page(path, parse, {
        top: SNELSTART_MAX_PAGE_SIZE,
        skip: page * SNELSTART_MAX_PAGE_SIZE,
        ...(options.filter === undefined ? {} : { filter: options.filter }),
      });
      collected.push(...batch);
      if (batch.length < SNELSTART_MAX_PAGE_SIZE) break;
    }
    return collected;
  }

  /* ------------------------------- Relaties -------------------------------- */

  async listRelations(options: { top?: number; skip?: number; filter?: string } = {}): Promise<
    readonly SnelStartRelation[]
  > {
    return this.page('/relaties', parseRelation, options);
  }

  /**
   * Alles wat sinds een moment gewijzigd is.
   *
   * Dit is het grote voordeel van SnelStart boven e-Boekhouden: daar bestaat
   * geen "gewijzigd sinds" en moet je volledig ophalen en zelf vergelijken.
   */
  async listRelationsChangedSince(since: Date): Promise<readonly SnelStartRelation[]> {
    const stamp = since.toISOString().replace(/\.\d{3}Z$/, '');
    return this.all('/relaties', parseRelation, { filter: `ModifiedOn gt datetime'${stamp}'` });
  }

  async findRelationByEmail(email: string): Promise<SnelStartRelation | undefined> {
    // Enkele quotes in OData verdubbelen; anders breekt een adres met een
    // apostrof de query — of erger.
    const escaped = email.replace(/'/g, "''");
    const rows = await this.page('/relaties', parseRelation, { top: 1, filter: `Email eq '${escaped}'` });
    return rows[0];
  }

  async createRelation(input: SnelStartRelationInput): Promise<SnelStartRelation> {
    if (input.naam.trim() === '') {
      throw new ConnectorError(CONNECTOR, 'validation', 'Een relatie heeft een naam nodig');
    }
    if (input.relatiesoort.length === 0) {
      throw new ConnectorError(CONNECTOR, 'validation', 'Geef minstens één relatiesoort op (Klant of Leverancier)');
    }
    return this.http.request({
      method: 'POST',
      path: '/relaties',
      body: { kind: 'json', value: { Naam: input.naam, Relatiesoort: [...input.relatiesoort], Email: input.email, Telefoon: input.telefoon, VestigingsAdres: input.vestigingsAdres } },
      acceptedStatus: [200, 201],
      parse: parseRelation,
    });
  }

  /* -------------------------------- Verkoop -------------------------------- */

  /**
   * Legt een verkoopboeking vast.
   *
   * Let op het onderscheid dat SnelStart maakt en dat je vóór het bouwen moet
   * vaststellen: `verkoopboekingen` is de boekhoudkundige boeking,
   * `verkooporders` leidt via de facturatiemodule tot een factuur, en
   * `verkoopfacturen` is alleen-lezen. Welke de juiste is hangt af van wat de
   * klant afneemt — dit is de boekhoudkundige weg.
   */
  async createSalesEntry(input: {
    readonly relatieId: string;
    readonly factuurnummer: string;
    readonly factuurdatum: string;
    readonly bedragExclBtw: number;
    readonly btwBedrag: number;
    readonly omschrijving?: string;
  }): Promise<{ id: string }> {
    return this.http.request({
      method: 'POST',
      path: '/verkoopboekingen',
      body: {
        kind: 'json',
        value: {
          Relatie: { Id: input.relatieId },
          Factuurnummer: input.factuurnummer,
          Boekingsregels: [
            {
              Omschrijving: input.omschrijving ?? input.factuurnummer,
              Bedrag: input.bedragExclBtw,
              BtwBedrag: input.btwBedrag,
            },
          ],
          Factuurdatum: input.factuurdatum,
        },
      },
      acceptedStatus: [200, 201],
      parse: (payload) => {
        const row = expectObject(CONNECTOR, payload, '$.verkoopboeking');
        const id = optionalString(row, 'Id');
        if (id === undefined) throw new ConnectorError(CONNECTOR, 'validation', 'Verkoopboeking zonder Id ontvangen');
        return { id };
      },
    });
  }

  /* ------------------------------- Grootboek ------------------------------- */

  async listLedgers(): Promise<readonly SnelStartLedger[]> {
    return this.all('/grootboeken', parseLedger);
  }
}
