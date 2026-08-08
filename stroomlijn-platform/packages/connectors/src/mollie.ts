import { ConnectorError } from './errors.js';
import { HttpClient, type HttpClientOptions } from './http.js';
import { withIdempotency, type IdempotencyStore } from './idempotency.js';
import { expectArray, expectObject, expectString, optionalObject, optionalString } from './json.js';
import type { WebhookVerificationSpec } from './webhookSignature.js';

/**
 * Mollie — betaallinks, betalingen en inkomende webhooks.
 *
 * Mollie honoreert de `Idempotency-Key`-header aan hun kant; die wordt dus
 * meegestuurd én lokaal onthouden. Dubbel afrekenen na een netwerktime-out is
 * hiermee aan beide kanten uitgesloten.
 *
 * Bedragen zijn strings met exact twee decimalen ("12.50"); dat is Mollie's
 * eigen contract en het voorkomt afrondingsfouten in floating point.
 */

export const MOLLIE_API_BASE_URL = 'https://api.mollie.com/v2';
const CONNECTOR = 'mollie';

/**
 * Mollie ondertekent webhooks met HMAC-SHA256 over de onbewerkte body en zet
 * die in `X-Mollie-Signature` als `sha256=<hex>`.
 */
export const MOLLIE_WEBHOOK_SPEC: WebhookVerificationSpec = {
  scheme: 'hmac-prefixed',
  header: 'x-mollie-signature',
  prefix: 'sha256=',
  algorithm: 'sha256',
};

export interface MollieAmount {
  readonly currency: string;
  readonly value: string;
}

export interface MolliePayment {
  readonly id: string;
  readonly mode: string;
  readonly status: string;
  readonly amount: MollieAmount;
  readonly description: string;
  readonly method: string | undefined;
  readonly redirectUrl: string | undefined;
  readonly webhookUrl: string | undefined;
  readonly checkoutUrl: string | undefined;
  readonly createdAt: string | undefined;
  readonly paidAt: string | undefined;
  readonly canceledAt: string | undefined;
  readonly expiredAt: string | undefined;
  readonly failedAt: string | undefined;
  readonly metadata: unknown;
}

export interface MolliePaymentLink {
  readonly id: string;
  readonly mode: string;
  readonly description: string;
  readonly amount: MollieAmount | undefined;
  readonly redirectUrl: string | undefined;
  readonly webhookUrl: string | undefined;
  readonly paymentLinkUrl: string | undefined;
  readonly createdAt: string | undefined;
  readonly paidAt: string | undefined;
  readonly expiresAt: string | undefined;
}

export interface MolliePaymentInput {
  readonly amount: MollieAmount;
  readonly description: string;
  readonly redirectUrl: string;
  readonly webhookUrl?: string;
  readonly method?: string;
  readonly locale?: string;
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface MolliePaymentLinkInput {
  readonly amount: MollieAmount;
  readonly description: string;
  readonly redirectUrl?: string;
  readonly webhookUrl?: string;
  readonly expiresAt?: string;
}

export interface MollieConnectorOptions {
  /** API-sleutel (`live_…`/`test_…`) of een OAuth2 access token. */
  readonly accessToken: () => Promise<string>;
  readonly baseUrl?: string;
  readonly idempotency?: IdempotencyStore;
  readonly http?: Pick<HttpClientOptions, 'fetch' | 'sleep' | 'retry' | 'timeoutMs' | 'onResponse'>;
}

const AMOUNT_PATTERN = /^-?\d+\.\d{2}$/;

export function assertMollieAmount(amount: MollieAmount): MollieAmount {
  if (!AMOUNT_PATTERN.test(amount.value)) {
    throw new ConnectorError(
      CONNECTOR,
      'validation',
      `Bedrag "${amount.value}" moet exact twee decimalen hebben, bijvoorbeeld "12.50"`,
    );
  }
  if (!/^[A-Z]{3}$/.test(amount.currency)) {
    throw new ConnectorError(CONNECTOR, 'validation', `Valuta "${amount.currency}" moet een ISO-4217-code zijn`);
  }
  return amount;
}

function parseAmount(payload: unknown, path: string): MollieAmount {
  const body = expectObject(CONNECTOR, payload, path);
  return {
    currency: expectString(CONNECTOR, body, 'currency', path),
    value: expectString(CONNECTOR, body, 'value', path),
  };
}

function linkHref(payload: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const links = optionalObject(payload, '_links');
  if (links === undefined) return undefined;
  const link = optionalObject(links, name);
  return link === undefined ? undefined : optionalString(link, 'href');
}

function parsePayment(payload: unknown): MolliePayment {
  const body = expectObject(CONNECTOR, payload, '$.payment');
  return {
    id: expectString(CONNECTOR, body, 'id', '$.payment'),
    mode: optionalString(body, 'mode') ?? 'unknown',
    status: expectString(CONNECTOR, body, 'status', '$.payment'),
    amount: parseAmount(body['amount'], '$.payment.amount'),
    description: optionalString(body, 'description') ?? '',
    method: optionalString(body, 'method'),
    redirectUrl: optionalString(body, 'redirectUrl'),
    webhookUrl: optionalString(body, 'webhookUrl'),
    checkoutUrl: linkHref(body, 'checkout'),
    createdAt: optionalString(body, 'createdAt'),
    paidAt: optionalString(body, 'paidAt'),
    canceledAt: optionalString(body, 'canceledAt'),
    expiredAt: optionalString(body, 'expiredAt'),
    failedAt: optionalString(body, 'failedAt'),
    metadata: body['metadata'] ?? null,
  };
}

function parsePaymentLink(payload: unknown): MolliePaymentLink {
  const body = expectObject(CONNECTOR, payload, '$.paymentLink');
  const amount = body['amount'];
  return {
    id: expectString(CONNECTOR, body, 'id', '$.paymentLink'),
    mode: optionalString(body, 'mode') ?? 'unknown',
    description: optionalString(body, 'description') ?? '',
    amount: amount === undefined || amount === null ? undefined : parseAmount(amount, '$.paymentLink.amount'),
    redirectUrl: optionalString(body, 'redirectUrl'),
    webhookUrl: optionalString(body, 'webhookUrl'),
    paymentLinkUrl: linkHref(body, 'paymentLink'),
    createdAt: optionalString(body, 'createdAt'),
    paidAt: optionalString(body, 'paidAt'),
    expiresAt: optionalString(body, 'expiresAt'),
  };
}

export class MollieConnector {
  private readonly client: HttpClient;
  private readonly idempotency: IdempotencyStore | undefined;

  constructor(options: MollieConnectorOptions) {
    this.idempotency = options.idempotency;
    this.client = new HttpClient({
      connector: CONNECTOR,
      baseUrl: options.baseUrl ?? MOLLIE_API_BASE_URL,
      authorize: async () => ({ authorization: `Bearer ${await options.accessToken()}` }),
      ...options.http,
    });
  }

  /** Betaallink: de snelste route naar "klant kan nu betalen". */
  async createPaymentLink(input: MolliePaymentLinkInput, idempotencyKey?: string): Promise<MolliePaymentLink> {
    assertMollieAmount(input.amount);
    return withIdempotency(this.idempotency, 'mollie.payment_link', idempotencyKey, parsePaymentLink, () =>
      this.client.request({
        method: 'POST',
        path: '/payment-links',
        body: {
          kind: 'json',
          value: {
            amount: input.amount,
            description: input.description,
            redirectUrl: input.redirectUrl,
            webhookUrl: input.webhookUrl,
            expiresAt: input.expiresAt,
          },
        },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        acceptedStatus: [200, 201],
        parse: parsePaymentLink,
      }),
    );
  }

  async getPaymentLink(id: string): Promise<MolliePaymentLink> {
    return this.client.request({
      method: 'GET',
      path: `/payment-links/${encodeURIComponent(id)}`,
      parse: parsePaymentLink,
    });
  }

  async createPayment(input: MolliePaymentInput, idempotencyKey?: string): Promise<MolliePayment> {
    assertMollieAmount(input.amount);
    return withIdempotency(this.idempotency, 'mollie.payment', idempotencyKey, parsePayment, () =>
      this.client.request({
        method: 'POST',
        path: '/payments',
        body: {
          kind: 'json',
          value: {
            amount: input.amount,
            description: input.description,
            redirectUrl: input.redirectUrl,
            webhookUrl: input.webhookUrl,
            method: input.method,
            locale: input.locale,
            metadata: input.metadata,
          },
        },
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        acceptedStatus: [200, 201],
        parse: parsePayment,
      }),
    );
  }

  /**
   * De enige juiste reactie op een Mollie-webhook: het meegestuurde id opnieuw
   * opvragen. De webhook-body bevat bewust geen status — die haal je op.
   */
  async getPayment(id: string): Promise<MolliePayment> {
    return this.client.request({
      method: 'GET',
      path: `/payments/${encodeURIComponent(id)}`,
      parse: parsePayment,
    });
  }

  async listPayments(limit = 50): Promise<MolliePayment[]> {
    return this.client.request({
      method: 'GET',
      path: '/payments',
      query: { limit },
      parse: (payload) => {
        const body = expectObject(CONNECTOR, payload);
        const embedded = optionalObject(body, '_embedded');
        if (embedded === undefined) return [];
        return expectArray(CONNECTOR, embedded['payments'] ?? [], '$._embedded.payments').map(parsePayment);
      },
    });
  }
}

export type MollieWebhookBody =
  | { readonly kind: 'resource'; readonly id: string }
  | { readonly kind: 'event'; readonly id: string | undefined; readonly type: string | undefined; readonly payload: unknown };

/**
 * Mollie kent twee webhook-vormen: de klassieke betaalwebhook (`id=tr_…`,
 * form-encoded) en de nieuwere event-webhook (JSON). Beide worden hier uit de
 * ruwe bytes gelezen — nooit uit een al geparste body, want die is voor de
 * handtekeningcontrole waardeloos.
 */
export function parseMollieWebhookBody(rawBody: Buffer, contentType: string | undefined): MollieWebhookBody {
  const text = rawBody.toString('utf8');
  const isJson = (contentType ?? '').includes('json') || text.trimStart().startsWith('{');

  if (!isJson) {
    const id = new URLSearchParams(text).get('id');
    if (id === null || id === '') {
      throw new ConnectorError(CONNECTOR, 'validation', 'Webhook-body bevat geen id');
    }
    return { kind: 'resource', id };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text) as unknown;
  } catch (error) {
    throw new ConnectorError(CONNECTOR, 'validation', 'Webhook-body is geen geldige JSON', { cause: error });
  }
  const body = expectObject(CONNECTOR, payload, '$.event');
  return {
    kind: 'event',
    id: optionalString(body, 'id'),
    type: optionalString(body, 'type'),
    payload: body,
  };
}
