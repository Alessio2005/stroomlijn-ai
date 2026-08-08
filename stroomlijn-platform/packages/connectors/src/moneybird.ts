import { ConnectorError } from './errors.js';
import { HttpClient, type HttpClientOptions, type RequestBody } from './http.js';
import { withIdempotency, type IdempotencyStore } from './idempotency.js';
import {
  expectArray,
  expectId,
  expectObject,
  expectString,
  optionalObject,
  optionalString,
  type JsonObject,
} from './json.js';
import type { WebhookVerificationSpec } from './webhookSignature.js';

/**
 * Moneybird — boekhouding voor het Nederlandse MKB.
 *
 * Authenticatie loopt via OAuth2 (zie `MONEYBIRD_OAUTH`); dit object krijgt
 * alleen een functie die een geldig access token oplevert, en een functie die
 * bij een 401 een refresh uitvoert. Client-secrets komen hier nooit langs.
 *
 * Bedragen komen bij Moneybird als string binnen ("121.0"). Die worden bewust
 * niet naar `number` geconverteerd: afronding op cent-niveau hoort in de
 * boekhoudlaag thuis, niet in een JSON-parser.
 */

export const MONEYBIRD_API_BASE_URL = 'https://moneybird.com/api/v2';
const CONNECTOR = 'moneybird';

/**
 * Moneybird ondertekent zijn webhooks niet met HMAC, maar stuurt het token mee
 * dat bij registratie is uitgedeeld. Dat token is per webhook uniek en geldt
 * daarmee als gedeeld geheim.
 */
export const MONEYBIRD_WEBHOOK_SPEC: WebhookVerificationSpec = {
  scheme: 'shared-token',
  bodyField: 'webhook_token',
};

export interface MoneybirdAdministration {
  readonly id: string;
  readonly name: string;
  readonly language: string | undefined;
  readonly currency: string | undefined;
  readonly country: string | undefined;
}

export interface MoneybirdContact {
  readonly id: string;
  readonly administrationId: string | undefined;
  readonly companyName: string | undefined;
  readonly firstName: string | undefined;
  readonly lastName: string | undefined;
  readonly email: string | undefined;
  readonly phone: string | undefined;
  readonly customerId: string | undefined;
  readonly taxNumber: string | undefined;
  readonly chamberOfCommerce: string | undefined;
  readonly address1: string | undefined;
  readonly zipcode: string | undefined;
  readonly city: string | undefined;
  readonly country: string | undefined;
  readonly sepaIban: string | undefined;
}

export interface MoneybirdInvoiceLineInput {
  readonly description: string;
  /** Prijs per stuk, exclusief btw, als decimale string ("95.00"). */
  readonly price: string;
  readonly amount?: string;
  readonly taxRateId?: string;
  readonly ledgerAccountId?: string;
}

export interface MoneybirdSalesInvoiceInput {
  readonly contactId: string;
  readonly reference?: string;
  readonly invoiceDate?: string;
  readonly currency?: string;
  readonly paymentConditions?: string;
  readonly details: readonly MoneybirdInvoiceLineInput[];
}

export interface MoneybirdSalesInvoice {
  readonly id: string;
  readonly administrationId: string | undefined;
  readonly contactId: string | undefined;
  readonly invoiceId: string | undefined;
  readonly state: string;
  readonly reference: string | undefined;
  readonly invoiceDate: string | undefined;
  readonly dueDate: string | undefined;
  readonly currency: string | undefined;
  readonly totalPriceExclTax: string | undefined;
  readonly totalPriceInclTax: string | undefined;
  readonly totalUnpaid: string | undefined;
  readonly publicViewUrl: string | undefined;
  readonly paymentUrl: string | undefined;
}

export interface MoneybirdWebhookRegistration {
  readonly id: string;
  readonly url: string;
  readonly events: readonly string[];
  readonly token: string | undefined;
}

export interface MoneybirdWebhookEvent {
  readonly administrationId: string;
  readonly webhookId: string;
  readonly webhookToken: string;
  readonly entityId: string;
  readonly entityType: string;
  readonly action: string;
  readonly state: string | undefined;
}

export interface MoneybirdConnectorOptions {
  readonly administrationId: string;
  readonly accessToken: () => Promise<string>;
  readonly refreshAccessToken?: () => Promise<boolean>;
  readonly baseUrl?: string;
  readonly idempotency?: IdempotencyStore;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

function parseAdministration(payload: unknown): MoneybirdAdministration {
  const body = expectObject(CONNECTOR, payload, '$.administration');
  return {
    id: expectId(CONNECTOR, body, 'id', '$.administration'),
    name: expectString(CONNECTOR, body, 'name', '$.administration'),
    language: optionalString(body, 'language'),
    currency: optionalString(body, 'currency'),
    country: optionalString(body, 'country'),
  };
}

function parseContact(payload: unknown): MoneybirdContact {
  const body = expectObject(CONNECTOR, payload, '$.contact');
  return {
    id: expectId(CONNECTOR, body, 'id', '$.contact'),
    administrationId: optionalString(body, 'administration_id'),
    companyName: optionalString(body, 'company_name'),
    firstName: optionalString(body, 'firstname'),
    lastName: optionalString(body, 'lastname'),
    email: optionalString(body, 'email'),
    phone: optionalString(body, 'phone'),
    customerId: optionalString(body, 'customer_id'),
    taxNumber: optionalString(body, 'tax_number'),
    chamberOfCommerce: optionalString(body, 'chamber_of_commerce'),
    address1: optionalString(body, 'address1'),
    zipcode: optionalString(body, 'zipcode'),
    city: optionalString(body, 'city'),
    country: optionalString(body, 'country'),
    sepaIban: optionalString(body, 'sepa_iban'),
  };
}

function parseSalesInvoice(payload: unknown): MoneybirdSalesInvoice {
  const body = expectObject(CONNECTOR, payload, '$.salesInvoice');
  return {
    id: expectId(CONNECTOR, body, 'id', '$.salesInvoice'),
    administrationId: optionalString(body, 'administration_id'),
    contactId: optionalString(body, 'contact_id'),
    invoiceId: optionalString(body, 'invoice_id'),
    state: optionalString(body, 'state') ?? 'unknown',
    reference: optionalString(body, 'reference'),
    invoiceDate: optionalString(body, 'invoice_date'),
    dueDate: optionalString(body, 'due_date'),
    currency: optionalString(body, 'currency'),
    totalPriceExclTax: optionalString(body, 'total_price_excl_tax'),
    totalPriceInclTax: optionalString(body, 'total_price_incl_tax'),
    totalUnpaid: optionalString(body, 'total_unpaid'),
    publicViewUrl: optionalString(body, 'public_view_code_url') ?? optionalString(body, 'url'),
    paymentUrl: optionalString(body, 'payment_url'),
  };
}

function parseWebhook(payload: unknown): MoneybirdWebhookRegistration {
  const body = expectObject(CONNECTOR, payload, '$.webhook');
  const events = expectArray(CONNECTOR, body['events'] ?? [], '$.webhook.events');
  return {
    id: expectId(CONNECTOR, body, 'id', '$.webhook'),
    url: expectString(CONNECTOR, body, 'url', '$.webhook'),
    events: events.filter((event): event is string => typeof event === 'string'),
    token: optionalString(body, 'token'),
  };
}

function parseList<T>(parse: (item: unknown) => T): (payload: unknown) => T[] {
  return (payload) => expectArray(CONNECTOR, payload).map(parse);
}

export class MoneybirdConnector {
  private readonly client: HttpClient;
  private readonly administrationId: string;
  private readonly idempotency: IdempotencyStore | undefined;

  constructor(options: MoneybirdConnectorOptions) {
    if (options.administrationId.trim() === '') {
      throw new ConnectorError(CONNECTOR, 'configuration', 'administrationId is verplicht');
    }
    this.administrationId = options.administrationId;
    this.idempotency = options.idempotency;
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: options.baseUrl ?? MONEYBIRD_API_BASE_URL,
      authorize: async () => ({ authorization: `Bearer ${await options.accessToken()}` }),
      ...(options.refreshAccessToken ? { onUnauthorized: options.refreshAccessToken } : {}),
      ...options.http,
    });
  }

  /** Administraties zijn niet aan één administratie gebonden: geen prefix. */
  async listAdministrations(): Promise<MoneybirdAdministration[]> {
    return this.client.request({
      method: 'GET',
      path: '/administrations.json',
      parse: parseList(parseAdministration),
    });
  }

  async listContacts(options: { readonly query?: string; readonly page?: number } = {}): Promise<MoneybirdContact[]> {
    return this.client.request({
      method: 'GET',
      path: this.scoped('/contacts.json'),
      query: { query: options.query, page: options.page, per_page: 100 },
      parse: parseList(parseContact),
    });
  }

  /** Zoekt op het eigen klantnummer; 404 betekent "bestaat nog niet". */
  async findContactByCustomerId(customerId: string): Promise<MoneybirdContact | undefined> {
    try {
      return await this.client.request({
        method: 'GET',
        path: this.scoped(`/contacts/customer_id/${encodeURIComponent(customerId)}.json`),
        parse: parseContact,
      });
    } catch (error) {
      if (error instanceof ConnectorError && error.status === 404) return undefined;
      throw error;
    }
  }

  async createContact(
    input: Readonly<Record<string, string>>,
    idempotencyKey?: string,
  ): Promise<MoneybirdContact> {
    return withIdempotency(this.idempotency, 'moneybird.contact', idempotencyKey, parseContact, () =>
      this.client.request({
        method: 'POST',
        path: this.scoped('/contacts.json'),
        body: { kind: 'json', value: { contact: input } },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        parse: parseContact,
      }),
    );
  }

  async listSalesInvoices(
    options: { readonly state?: string; readonly page?: number } = {},
  ): Promise<MoneybirdSalesInvoice[]> {
    return this.client.request({
      method: 'GET',
      path: this.scoped('/sales_invoices.json'),
      query: { 'filter': options.state === undefined ? undefined : `state:${options.state}`, page: options.page, per_page: 100 },
      parse: parseList(parseSalesInvoice),
    });
  }

  async getSalesInvoice(id: string): Promise<MoneybirdSalesInvoice> {
    return this.client.request({
      method: 'GET',
      path: this.scoped(`/sales_invoices/${encodeURIComponent(id)}.json`),
      parse: parseSalesInvoice,
    });
  }

  async createSalesInvoice(
    input: MoneybirdSalesInvoiceInput,
    idempotencyKey?: string,
  ): Promise<MoneybirdSalesInvoice> {
    const body: RequestBody = {
      kind: 'json',
      value: {
        sales_invoice: {
          contact_id: input.contactId,
          reference: input.reference,
          invoice_date: input.invoiceDate,
          currency: input.currency,
          payment_conditions: input.paymentConditions,
          details_attributes: input.details.map((line) => ({
            description: line.description,
            price: line.price,
            amount: line.amount ?? '1',
            tax_rate_id: line.taxRateId,
            ledger_account_id: line.ledgerAccountId,
          })),
        },
      },
    };

    return withIdempotency(this.idempotency, 'moneybird.sales_invoice', idempotencyKey, parseSalesInvoice, () =>
      this.client.request({
        method: 'POST',
        path: this.scoped('/sales_invoices.json'),
        body,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        parse: parseSalesInvoice,
      }),
    );
  }

  /** Verstuurt een concept-factuur; `deliveryMethod` is Email, Simplerinvoicing of Manual. */
  async sendSalesInvoice(
    id: string,
    options: { readonly deliveryMethod?: 'Email' | 'Simplerinvoicing' | 'Manual'; readonly emailMessage?: string } = {},
  ): Promise<MoneybirdSalesInvoice> {
    return this.client.request({
      method: 'PATCH',
      path: this.scoped(`/sales_invoices/${encodeURIComponent(id)}/send_invoice.json`),
      body: {
        kind: 'json',
        value: {
          sales_invoice_sending: {
            delivery_method: options.deliveryMethod ?? 'Email',
            email_message: options.emailMessage,
          },
        },
      },
      parse: parseSalesInvoice,
    });
  }

  async listWebhooks(): Promise<MoneybirdWebhookRegistration[]> {
    return this.client.request({
      method: 'GET',
      path: this.scoped('/webhooks.json'),
      parse: parseList(parseWebhook),
    });
  }

  async createWebhook(url: string, events: readonly string[]): Promise<MoneybirdWebhookRegistration> {
    return this.client.request({
      method: 'POST',
      path: this.scoped('/webhooks.json'),
      body: { kind: 'json', value: { url, events } },
      parse: parseWebhook,
    });
  }

  async deleteWebhook(id: string): Promise<void> {
    await this.client.request({
      method: 'DELETE',
      path: this.scoped(`/webhooks/${encodeURIComponent(id)}.json`),
      acceptedStatus: [200, 204],
      parse: () => undefined,
    });
  }

  private scoped(path: string): string {
    return `/${encodeURIComponent(this.administrationId)}${path}`;
  }
}

/** Leest de webhook-payload van Moneybird uit de ruwe bytes. */
export function parseMoneybirdWebhookEvent(rawBody: Buffer): MoneybirdWebhookEvent {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as unknown;
  } catch (error) {
    throw new ConnectorError(CONNECTOR, 'validation', 'Webhook-body is geen geldige JSON', { cause: error });
  }
  const body = expectObject(CONNECTOR, payload, '$.webhookEvent');
  const entity: JsonObject = optionalObject(body, 'entity') ?? {};
  return {
    administrationId: expectId(CONNECTOR, body, 'administration_id', '$.webhookEvent'),
    webhookId: expectId(CONNECTOR, body, 'webhook_id', '$.webhookEvent'),
    webhookToken: expectString(CONNECTOR, body, 'webhook_token', '$.webhookEvent'),
    entityId: expectId(CONNECTOR, body, 'entity_id', '$.webhookEvent'),
    entityType: optionalString(body, 'entity_type') ?? 'unknown',
    action: optionalString(body, 'action') ?? 'unknown',
    state: optionalString(entity, 'state'),
  };
}

/**
 * Moneybird zet op elke webhook-push een unieke `Idempotency-Key`. Die is de
 * sleutel waarop het platform dubbele verwerking tegenhoudt.
 */
export function moneybirdWebhookIdempotencyKey(
  headers: Readonly<Record<string, string | undefined>>,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'idempotency-key' && value !== undefined && value !== '') return value;
  }
  return undefined;
}
