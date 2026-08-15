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

/* -------------------------------------------------------------------------- */
/*  Openstaande posten en bankboekingen                                        */
/* -------------------------------------------------------------------------- */

/**
 * Een openstaande debiteurenpost.
 *
 * `amount` is wat er nog openstaat — niet het oorspronkelijke factuurbedrag.
 * Exact noemt dat veld verwarrend genoeg gewoon `Amount` op deze resource.
 */
export interface ExactOnlineReceivable {
  readonly id: string;
  readonly invoiceNumber: string | undefined;
  readonly entryNumber: string | undefined;
  readonly accountId: string | undefined;
  readonly accountCode: string | undefined;
  readonly accountName: string | undefined;
  /** Openstaand bedrag in de valuta van de administratie. */
  readonly amount: number | undefined;
  /** Bedrag dat onderweg is (bijv. een incasso in behandeling). */
  readonly amountInTransit: number | undefined;
  readonly currency: string | undefined;
  readonly description: string | undefined;
  /** Het referentieveld dat de klant meegaf. Vaak het enige aanknopingspunt. */
  readonly yourRef: string | undefined;
  readonly invoiceDate: string | undefined;
  readonly dueDate: string | undefined;
  readonly journalCode: string | undefined;
}

export interface ExactOnlineBankEntryLineInput {
  /** Grootboekrekening; verplicht wanneer er geen relatie aan hangt. */
  readonly glAccount?: string;
  /** De relatie (debiteur) waar deze regel bij hoort. */
  readonly account?: string;
  /**
   * Bedrag in de valuta van de administratie. Positief = bij, negatief = af.
   *
   * Let op: dit is een `number` omdat Exact's JSON het zo verlangt. Het is de
   * **enige** plek in de keten waar een bedrag geen `Money` is, en de omzetting
   * gebeurt vlak vóór verzending in de ingestielaag — nooit in domeinlogica.
   */
  readonly amountDC: number;
  readonly description: string;
  readonly date: string;
  /** Documentnummer waar deze regel naar verwijst, wanneer bekend. */
  readonly document?: string;
}

export interface ExactOnlineBankEntryInput {
  /** Het dagboek van de bankrekening. */
  readonly journalCode: string;
  readonly bankEntryLines: readonly ExactOnlineBankEntryLineInput[];
  readonly reportingYear?: number;
  readonly reportingPeriod?: number;
}

export interface ExactOnlineBankEntry {
  readonly entryId: string;
  readonly entryNumber: number | undefined;
  readonly journalCode: string | undefined;
  readonly financialYear: number | undefined;
  readonly financialPeriod: number | undefined;
  readonly status: number | undefined;
}

export interface ExactOnlineBankEntryLine {
  readonly id: string;
  readonly entryId: string | undefined;
  readonly description: string | undefined;
  readonly amountDC: number | undefined;
  readonly amountFC: number | undefined;
  readonly currency: string | undefined;
  readonly date: string | undefined;
  readonly document: string | undefined;
}

function parseReceivable(payload: unknown): ExactOnlineReceivable {
  const row = expectObject(CONNECTOR, payload, '$.receivable');
  const invoiceNumber = optionalNumber(row, 'InvoiceNumber');
  return {
    id: optionalString(row, 'Id') ?? optionalString(row, 'HID') ?? '',
    invoiceNumber: invoiceNumber === undefined ? optionalString(row, 'InvoiceNumber') : String(invoiceNumber),
    entryNumber: optionalString(row, 'EntryNumber') ?? optionalNumber(row, 'EntryNumber')?.toString(),
    accountId: optionalString(row, 'AccountId'),
    accountCode: optionalString(row, 'AccountCode')?.trim(),
    accountName: optionalString(row, 'AccountName'),
    amount: optionalNumber(row, 'Amount'),
    amountInTransit: optionalNumber(row, 'AmountInTransit'),
    currency: optionalString(row, 'CurrencyCode'),
    description: optionalString(row, 'Description'),
    yourRef: optionalString(row, 'YourRef'),
    invoiceDate: optionalString(row, 'InvoiceDate'),
    dueDate: optionalString(row, 'DueDate'),
    journalCode: optionalString(row, 'JournalCode')?.trim(),
  };
}

function parseBankEntry(row: JsonObject): ExactOnlineBankEntry {
  return {
    entryId: optionalString(row, 'EntryID') ?? '',
    entryNumber: optionalNumber(row, 'EntryNumber'),
    journalCode: optionalString(row, 'JournalCode')?.trim() ?? optionalString(row, 'Journal')?.trim(),
    financialYear: optionalNumber(row, 'FinancialYear'),
    financialPeriod: optionalNumber(row, 'FinancialPeriod'),
    status: optionalNumber(row, 'Status'),
  };
}

function parseBankEntryLine(row: JsonObject): ExactOnlineBankEntryLine {
  return {
    id: optionalString(row, 'ID') ?? '',
    entryId: optionalString(row, 'EntryID'),
    description: optionalString(row, 'Description'),
    amountDC: optionalNumber(row, 'AmountDC'),
    amountFC: optionalNumber(row, 'AmountFC'),
    currency: optionalString(row, 'Currency')?.trim(),
    date: optionalString(row, 'Date'),
    document: optionalString(row, 'Document'),
  };
}

/**
 * Zet onze invoer om naar Exact's verwachte vorm.
 *
 * Exact wil geneste regels onder `BankEntryLines` en verlangt bij een POST dat
 * de regels als array meekomen — niet als OData-deferred verwijzing.
 */
function toBankEntryPayload(entry: ExactOnlineBankEntryInput): Record<string, unknown> {
  return {
    JournalCode: entry.journalCode,
    ...(entry.reportingYear === undefined ? {} : { ReportingYear: entry.reportingYear }),
    ...(entry.reportingPeriod === undefined ? {} : { ReportingPeriod: entry.reportingPeriod }),
    BankEntryLines: entry.bankEntryLines.map((line) => ({
      ...(line.glAccount === undefined ? {} : { GLAccount: line.glAccount }),
      ...(line.account === undefined ? {} : { Account: line.account }),
      ...(line.document === undefined ? {} : { Document: line.document }),
      AmountDC: line.amountDC,
      Description: line.description,
      Date: line.date,
    })),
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

  /* ------------------------------------------------------------------------ */
  /*  Openstaande posten                                                       */
  /* ------------------------------------------------------------------------ */

  /**
   * Openstaande debiteurenposten uit `read/financial/ReceivablesList`.
   *
   * Waarom dit endpoint en niet de facturen zelf: **de betaalstatus staat niet
   * op het factuurobject.** Een factuur ophalen vertelt je wel het bedrag, maar
   * niet wat er nog van openstaat, en dat laatste is precies waarop
   * gereconcilieerd wordt — bij een deels betaalde factuur hoort een betaling
   * bij het restant en niet bij het oorspronkelijke bedrag.
   *
   * `AmountDC` is het bedrag in de valuta van de administratie, `AmountFC` in de
   * valuta van de factuur. Wij lezen beide: een post in een vreemde valuta die
   * we als euro's zouden boeken is een fout die pas bij de jaarrekening opvalt.
   */
  async listReceivables(options: ExactOnlineQueryOptions = {}): Promise<ExactOnlineReceivable[]> {
    const rows = await this.query('read/financial/ReceivablesList', {
      select: options.select ?? [
        'HID',
        'InvoiceNumber',
        'AccountCode',
        'AccountName',
        'AccountId',
        'Amount',
        'AmountInTransit',
        'CurrencyCode',
        'Description',
        'DueDate',
        'EntryNumber',
        'InvoiceDate',
        'Id',
        'Journal',
        'JournalCode',
        'YourRef',
      ],
      ...options,
    });
    return rows.map(parseReceivable);
  }

  /** Eén openstaande post op factuurnummer. Voor hervalidatie vlak vóór boeken. */
  async findReceivableByInvoiceNumber(invoiceNumber: string): Promise<ExactOnlineReceivable | undefined> {
    const numeric = Number(invoiceNumber);
    // `InvoiceNumber` is numeriek in Exact; een niet-numerieke invoer zou een
    // OData-fout geven en niet "niet gevonden". Dat onderscheid is belangrijk:
    // "niet gevonden" betekent hervalidatie faalt, een fout betekent opnieuw
    // proberen. Ze door elkaar halen boekt op een verkeerd moment.
    if (!Number.isInteger(numeric)) {
      throw new ConnectorError(
        CONNECTOR,
        'validation',
        `Factuurnummer "${invoiceNumber}" is niet numeriek; ReceivablesList filtert op een numeriek InvoiceNumber.`,
      );
    }
    const rows = await this.listReceivables({
      filter: `InvoiceNumber eq ${numeric}`,
      top: 2,
      maxPages: 1,
    });
    // Twee posten met hetzelfde factuurnummer is geen "pak de eerste": het is
    // een situatie die een mens moet zien.
    if (rows.length > 1) {
      throw new ConnectorError(
        CONNECTOR,
        'validation',
        `Factuurnummer ${numeric} levert ${rows.length} openstaande posten op. ` +
          `Kiezen zou raden zijn met echt geld.`,
      );
    }
    return rows[0];
  }

  /* ------------------------------------------------------------------------ */
  /*  Bankboekingen — de eerste schrijfactie                                   */
  /* ------------------------------------------------------------------------ */

  /**
   * Maakt een bankboeking aan (`financialtransaction/BankEntries`).
   *
   * Waarom dit de eerste schrijfactie is en niet het afletteren zelf: de REST-API
   * van Exact kent **geen endpoint om een betaling tegen een openstaande post af
   * te letteren**. Dat kan alleen via de oudere XML-API met `MatchSets`. Zie
   * ADR-P4-002 — dat is een bewuste beperking van deze fase en geen omissie.
   *
   * Wat hier wél gebeurt is de boeking die de boekhouder anders met de hand
   * intikt: de uitbetaling van de PSP als bankregel, gesplitst over de posten
   * waar hij uit bestaat.
   *
   * De `Idempotency-Key`-header wordt meegestuurd, maar Exact belooft er niets
   * over. De echte bescherming tegen een dubbele boeking is daarom het
   * teruglezen via `findBankEntryByReference` vóórdat er opnieuw geprobeerd
   * wordt — nooit blind herhalen.
   */
  async createBankEntry(
    entry: ExactOnlineBankEntryInput,
    idempotencyKey?: string,
  ): Promise<ExactOnlineBankEntry> {
    if (entry.bankEntryLines.length === 0) {
      throw new ConnectorError(CONNECTOR, 'validation', 'Een bankboeking zonder regels heeft geen betekenis.');
    }
    const parse = (payload: unknown): ExactOnlineBankEntry =>
      parseBankEntry(expectObject(CONNECTOR, unwrap(payload), '$.d'));

    return withIdempotency(this.idempotency, 'exactonline.bank_entry', idempotencyKey, parse, () =>
      this.client.request({
        method: 'POST',
        path: `/api/v1/${this.division}/financialtransaction/BankEntries`,
        headers: { accept: 'application/json' },
        body: { kind: 'json', value: toBankEntryPayload(entry) },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        acceptedStatus: [200, 201],
        parse,
      }),
    );
  }

  /** Eén bankboeking op id. */
  async getBankEntry(id: string): Promise<ExactOnlineBankEntry | undefined> {
    const rows = await this.query('financialtransaction/BankEntries', {
      select: ['EntryID', 'EntryNumber', 'Journal', 'JournalCode', 'FinancialYear', 'FinancialPeriod', 'Status'],
      filter: `EntryID eq guid'${id.replace(/'/g, "''")}'`,
      top: 1,
      maxPages: 1,
    });
    const row = rows[0];
    return row === undefined ? undefined : parseBankEntry(expectObject(CONNECTOR, row, '$.bankEntry'));
  }

  /**
   * Zoekt een bankboeking op de omschrijving die wij meegaven.
   *
   * Dit is het terugleespad na een `indeterminate` uitkomst: we weten niet of de
   * boeking is aangekomen, dus we kíjken in plaats van te gokken. De omschrijving
   * draagt daarom onze idempotentiesleutel — dat is het enige kenmerk dat wij
   * bepalen en dat Exact ongewijzigd bewaart.
   */
  async findBankEntryLinesByDescription(description: string): Promise<readonly ExactOnlineBankEntryLine[]> {
    const escaped = description.replace(/'/g, "''");
    const rows = await this.query('financialtransaction/BankEntryLines', {
      select: ['ID', 'EntryID', 'Description', 'AmountDC', 'AmountFC', 'Currency', 'Date', 'Document'],
      filter: `Description eq '${escaped}'`,
      top: 10,
      maxPages: 1,
    });
    return rows.map((row) => parseBankEntryLine(expectObject(CONNECTOR, row, '$.bankEntryLine')));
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
