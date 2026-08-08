/**
 * Stripe-cliënt.
 *
 * Zonder SDK, om dezelfde reden als bij de rest van dit platform: de officiële
 * bibliotheek sleept een flinke afhankelijkheidsboom mee voor wat hier
 * neerkomt op zes form-encoded POST's. Wat we wél overnemen is Stripe's eigen
 * gedrag: idempotentiesleutels op alles wat geld kost, en de handtekening op
 * inkomende webhooks controleren vóór er iets gebeurt.
 *
 * De API is `application/x-www-form-urlencoded` met accolade-notatie voor
 * geneste waarden (`items[0][price]=price_123`). Dat is geen JSON, en dat is de
 * meest gemaakte fout bij een eigen cliënt.
 */

export class StripeError extends Error {
  readonly status: number;
  readonly type: string;
  readonly code: string | undefined;

  constructor(message: string, status: number, type: string, code: string | undefined) {
    super(message);
    this.name = 'StripeError';
    this.status = status;
    this.type = type;
    this.code = code;
  }
}

export type StripeValue = string | number | boolean | null | undefined | StripeValue[] | { [key: string]: StripeValue };

/** Zet een object om in Stripe's accolade-notatie. */
export function toFormBody(input: Record<string, StripeValue>, prefix = ''): string {
  const parts: string[] = [];

  const append = (key: string, value: StripeValue): void => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((entry, index) => append(`${key}[${index}]`, entry));
      return;
    }
    if (typeof value === 'object') {
      for (const [inner, entry] of Object.entries(value)) append(`${key}[${inner}]`, entry);
      return;
    }
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };

  for (const [key, value] of Object.entries(input)) append(prefix === '' ? key : `${prefix}[${key}]`, value);
  return parts.join('&');
}

export interface StripeOptions {
  readonly secretKey: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /**
   * Hoe verbruik gemeld wordt.
   *
   * Stripe heeft dit onderweg gewijzigd: de oude weg is een usage record op een
   * subscription item, de nieuwe zijn meter events. Welke jouw account gebruikt
   * hangt af van hoe het product in Stripe is ingericht — controleer dat in het
   * dashboard vóór de eerste echte facturatiemaand. Verkeerd gekozen betekent
   * dat verbruik stilletjes niet meetelt, en dat merk je pas op de factuur.
   */
  readonly usageMode?: 'meter' | 'subscription_item';
}

export interface StripeSubscription {
  readonly id: string;
  readonly status: string;
  readonly customerId: string;
  readonly currentPeriodStart: Date | null;
  readonly currentPeriodEnd: Date | null;
  readonly cancelAtPeriodEnd: boolean;
  /** Het item met de verbruiksprijs; nodig om verbruik op te melden. */
  readonly meteredItemId: string | null;
}

function asDate(value: unknown): Date | null {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000) : null;
}

export class StripeClient {
  private readonly options: StripeOptions;
  private readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>;

  constructor(options: StripeOptions) {
    this.options = options;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  get usageMode(): 'meter' | 'subscription_item' {
    return this.options.usageMode ?? 'meter';
  }

  /**
   * Eén aanroep naar Stripe.
   *
   * `idempotencyKey` is niet optioneel-in-de-praktijk: zonder die sleutel maakt
   * een netwerkfout gevolgd door een herhaling een tweede abonnement of een
   * tweede afschrijving. Stripe onthoudt het antwoord 24 uur.
   */
  async request<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: Record<string, StripeValue>,
    idempotencyKey?: string,
  ): Promise<T> {
    const base = (this.options.baseUrl ?? 'https://api.stripe.com').replace(/\/$/, '');
    const encoded = body === undefined ? undefined : toFormBody(body);
    const url = method === 'GET' && encoded !== undefined && encoded !== '' ? `${base}${path}?${encoded}` : `${base}${path}`;

    const headers: Record<string, string> = {
      authorization: `Bearer ${this.options.secretKey}`,
      accept: 'application/json',
      'stripe-version': '2024-06-20',
    };
    if (method !== 'GET' && encoded !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey !== undefined) headers['idempotency-key'] = idempotencyKey;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        ...(method !== 'GET' && encoded !== undefined ? { body: encoded } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
      });
    } catch (error) {
      throw new StripeError(`Stripe was niet bereikbaar: ${(error as Error).message}`, 503, 'connection_error', undefined);
    }

    const text = await response.text();
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!response.ok) {
        throw new StripeError(`Stripe gaf HTTP ${response.status}: ${text.slice(0, 200)}`, response.status, 'api_error', undefined);
      }
    }

    if (!response.ok) {
      const error = (payload['error'] ?? {}) as Record<string, unknown>;
      throw new StripeError(
        typeof error['message'] === 'string' ? error['message'] : `Stripe gaf HTTP ${response.status}`,
        response.status,
        typeof error['type'] === 'string' ? error['type'] : 'api_error',
        typeof error['code'] === 'string' ? error['code'] : undefined,
      );
    }

    return payload as T;
  }

  async createCustomer(input: {
    readonly email: string;
    readonly name: string;
    readonly tenantId: string;
  }): Promise<{ id: string }> {
    const created = await this.request<{ id: string }>(
      'POST',
      '/v1/customers',
      {
        email: input.email,
        name: input.name,
        // De tenant in de metadata is de enige koppeling terug: een webhook van
        // Stripe bevat verder niets waar wij een klant aan herkennen.
        metadata: { tenant_id: input.tenantId },
      },
      `customer:${input.tenantId}`,
    );
    return { id: created.id };
  }

  /** Checkout-sessie voor het afsluiten of wisselen van een abonnement. */
  async createCheckoutSession(input: {
    readonly customerId: string;
    readonly priceId: string;
    readonly meteredPriceId: string | undefined;
    readonly successUrl: string;
    readonly cancelUrl: string;
    readonly tenantId: string;
    readonly trialDays?: number | undefined;
  }): Promise<{ id: string; url: string }> {
    const items: StripeValue[] = [{ price: input.priceId, quantity: 1 }];
    // Een verbruiksprijs krijgt géén quantity: Stripe rekent die uit de
    // gemelde meterstanden. Er wél een meegeven levert een 400 op.
    if (input.meteredPriceId !== undefined) items.push({ price: input.meteredPriceId });

    const session = await this.request<{ id: string; url: string }>(
      'POST',
      '/v1/checkout/sessions',
      {
        mode: 'subscription',
        customer: input.customerId,
        line_items: items,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        client_reference_id: input.tenantId,
        subscription_data: {
          metadata: { tenant_id: input.tenantId },
          ...(input.trialDays === undefined ? {} : { trial_period_days: input.trialDays }),
        },
        // Nederlandse btw laten uitrekenen door Stripe in plaats van zelf.
        automatic_tax: { enabled: true },
        customer_update: { address: 'auto' },
      },
      `checkout:${input.tenantId}:${input.priceId}`,
    );
    return { id: session.id, url: session.url };
  }

  /** Het zelfbedieningsportaal: facturen, betaalmethode, opzeggen. */
  async createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const session = await this.request<{ url: string }>('POST', '/v1/billing_portal/sessions', {
      customer: input.customerId,
      return_url: input.returnUrl,
    });
    return { url: session.url };
  }

  async getSubscription(subscriptionId: string): Promise<StripeSubscription> {
    const raw = await this.request<Record<string, unknown>>('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
    return parseSubscription(raw);
  }

  /**
   * Meldt verbruik over één dag.
   *
   * `timestamp` is het einde van de dag waar het over gaat, niet "nu": Stripe
   * rekent verbruik toe aan de factuurperiode waarin de tijdstempel valt. Melden
   * we een dag uit de vorige periode met de huidige tijd, dan komt hij op de
   * verkeerde factuur.
   */
  async reportUsage(input: {
    readonly subscriptionItemId: string | null;
    readonly meterEventName: string;
    readonly stripeCustomerId: string;
    readonly quantity: number;
    readonly timestamp: Date;
    readonly idempotencyKey: string;
  }): Promise<{ id: string | null }> {
    if (this.usageMode === 'subscription_item') {
      if (input.subscriptionItemId === null) {
        throw new StripeError('Er is geen verbruiksitem op dit abonnement', 400, 'invalid_request_error', undefined);
      }
      const record = await this.request<{ id: string }>(
        'POST',
        `/v1/subscription_items/${encodeURIComponent(input.subscriptionItemId)}/usage_records`,
        {
          quantity: input.quantity,
          timestamp: Math.floor(input.timestamp.getTime() / 1000),
          // `set` en niet `increment`: onze dagrollup ís het totaal voor die
          // dag. Bij `increment` zou een herhaling dubbel tellen.
          action: 'set',
        },
        input.idempotencyKey,
      );
      return { id: record.id };
    }

    const event = await this.request<{ identifier?: string }>(
      'POST',
      '/v1/billing/meter_events',
      {
        event_name: input.meterEventName,
        identifier: input.idempotencyKey,
        timestamp: Math.floor(input.timestamp.getTime() / 1000),
        payload: {
          stripe_customer_id: input.stripeCustomerId,
          value: String(input.quantity),
        },
      },
      input.idempotencyKey,
    );
    return { id: event.identifier ?? input.idempotencyKey };
  }
}

/** Leest een subscription-object uit een API-antwoord of een webhook-payload. */
export function parseSubscription(raw: Record<string, unknown>): StripeSubscription {
  const items = ((raw['items'] as Record<string, unknown> | undefined)?.['data'] ?? []) as Record<string, unknown>[];
  const metered = items.find((item) => {
    const price = item['price'] as Record<string, unknown> | undefined;
    return price?.['recurring'] !== undefined &&
      (price['recurring'] as Record<string, unknown>)['usage_type'] === 'metered';
  });

  const customer = raw['customer'];
  return {
    id: String(raw['id'] ?? ''),
    status: String(raw['status'] ?? 'incomplete'),
    customerId: typeof customer === 'string' ? customer : String((customer as Record<string, unknown>)?.['id'] ?? ''),
    currentPeriodStart: asDate(raw['current_period_start']),
    currentPeriodEnd: asDate(raw['current_period_end']),
    cancelAtPeriodEnd: raw['cancel_at_period_end'] === true,
    meteredItemId: metered === undefined ? null : String(metered['id']),
  };
}

/** Vertaalt Stripe's abonnementsstatus naar de onze. */
export function mapSubscriptionStatus(status: string): string {
  switch (status) {
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'unpaid':
      return 'unpaid';
    case 'paused':
      return 'paused';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      // `incomplete` betekent: de eerste betaling is nog niet rond. Dat is geen
      // werkend abonnement, dus behandelen we het als openstaand.
      return 'past_due';
  }
}
