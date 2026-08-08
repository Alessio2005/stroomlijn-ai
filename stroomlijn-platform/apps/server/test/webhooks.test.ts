import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  DATABASE_AVAILABLE,
  jsonResponse,
  waitFor,
  type TestContext,
  type TestTenant,
} from './setup.js';

/**
 * Webhook-ingress.
 *
 * Twee dingen moeten hier onweerlegbaar zijn:
 *  1. een webhook zonder geldige handtekening bereikt de motor nooit;
 *  2. een geldige webhook bereikt de motor met **exact dezelfde bytes** en met
 *     alle headers — anders klopt de handtekening aan de andere kant niet meer.
 */

const MOLLIE_SECRET = 'whsec_mollie_test_9f3a';

describe.skipIf(!DATABASE_AVAILABLE)('Webhook-ingress', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;
  let endpoint: { id: string; slug: string };

  function mollieSignature(body: string, secret = MOLLIE_SECRET): string {
    return `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;
  }

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    token = await context.login(tenant);

    context.upstream.respond('/webhook/', () => jsonResponse({ received: true }));

    const created = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        source: 'mollie',
        engineWebhookPath: '/webhook/factuur-betaald',
        signingSecret: MOLLIE_SECRET,
      },
    });
    expect(created.statusCode).toBe(201);
    endpoint = JSON.parse(created.body) as { id: string; slug: string };
  });

  afterAll(async () => {
    await context.close();
  });

  async function events(): Promise<
    readonly {
      signatureStatus: string;
      forwardStatus: number | null;
      idempotencyKey: string | null;
      executionId: string | null;
    }[]
  > {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/webhook-events?limit=100',
      headers: { authorization: `Bearer ${token}` },
    });
    return JSON.parse(response.body) as never;
  }

  it('accepteert een geldig ondertekende webhook met 202', async () => {
    const body = JSON.stringify({ id: 'tr_geldig01', type: 'payment.paid' });
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });

    expect(response.statusCode).toBe(202);
    const payload = JSON.parse(response.body) as { accepted: boolean; executionId: string };
    expect(payload.accepted).toBe(true);
    expect(payload.executionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('legt de executie direct bij ontvangst vast, vóór het doorzetten', async () => {
    const body = JSON.stringify({ id: 'tr_vastleggen', type: 'payment.paid' });
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });
    const { executionId } = JSON.parse(response.body) as { executionId: string };

    const execution = await context.app.inject({
      method: 'GET',
      url: `/api/executions/${executionId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(execution.statusCode).toBe(200);
    const row = JSON.parse(execution.body) as { status: string; mode: string; source: string };
    expect(row.mode).toBe('webhook');
    expect(row.source).toBe('mollie');
    expect(['accepted', 'queued']).toContain(row.status);
  });

  it('zet de ruwe bytes ongewijzigd door naar de motor', async () => {
    // Bewust met rare opmaak: opnieuw serialiseren zou dit veranderen en
    // daarmee elke handtekening breken.
    const body = '{"id":"tr_bytes",  "bedrag":"12.50",\n  "unicode":"caf\\u00e9"}';
    const before = context.upstream.calls.length;

    await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });

    await waitFor(
      () => context.upstream.calls.slice(before).some((call) => call.url.includes('/webhook/factuur-betaald')),
      { description: 'doorzetten naar de motor' },
    );

    const forwarded = context.upstream.calls.slice(before).find((call) => call.url.includes('/webhook/factuur-betaald'));
    expect(forwarded?.body?.toString('utf8')).toBe(body);
    expect(forwarded?.body?.equals(Buffer.from(body, 'utf8'))).toBe(true);
  });

  it('geeft alle headers door, inclusief de handtekening', async () => {
    const body = JSON.stringify({ id: 'tr_headers' });
    const signature = mollieSignature(body);
    const before = context.upstream.calls.length;

    await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: {
        'content-type': 'application/json',
        'x-mollie-signature': signature,
        'user-agent': 'Mollie/2.0',
        'x-eigen-header': 'meegestuurd',
      },
      payload: body,
    });

    await waitFor(() => context.upstream.calls.length > before, { description: 'doorzetten' });
    const forwarded = context.upstream.calls.slice(before).find((call) => call.url.includes('/webhook/'));

    expect(forwarded?.headers['x-mollie-signature']).toBe(signature);
    expect(forwarded?.headers['user-agent']).toBe('Mollie/2.0');
    expect(forwarded?.headers['x-eigen-header']).toBe('meegestuurd');
    expect(forwarded?.headers['x-forwarded-by']).toBe('stroomlijn-control-plane');
    // Hop-by-hop-headers horen niet mee te reizen.
    expect(forwarded?.headers['host']).toBeUndefined();
  });

  it('geeft ook de query-string door', async () => {
    const body = JSON.stringify({ id: 'tr_query' });
    const before = context.upstream.calls.length;

    await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}?bron=mollie&test=1`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });

    await waitFor(() => context.upstream.calls.length > before, { description: 'doorzetten' });
    const forwarded = context.upstream.calls.slice(before).find((call) => call.url.includes('/webhook/'));
    expect(forwarded?.url).toContain('bron=mollie');
    expect(forwarded?.url).toContain('test=1');
  });

  it('weigert een webhook met een onjuiste handtekening en zet hem niet door', async () => {
    const body = JSON.stringify({ id: 'tr_vervalst', bedrag: '9999.00' });
    const before = context.upstream.calls.length;

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: {
        'content-type': 'application/json',
        'x-mollie-signature': mollieSignature(body, 'verkeerd-secret'),
      },
      payload: body,
    });

    expect(response.statusCode).toBe(401);
    expect(context.upstream.calls.slice(before)).toHaveLength(0);

    const log = await events();
    expect(log.some((event) => event.signatureStatus === 'invalid')).toBe(true);
  });

  it('weigert een webhook zonder handtekening-header', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'tr_zonder' }),
    });
    expect(response.statusCode).toBe(401);
  });

  it('weigert een body die na ondertekening is aangepast', async () => {
    const original = JSON.stringify({ id: 'tr_origineel', bedrag: '10.00' });
    const signature = mollieSignature(original);
    const tampered = JSON.stringify({ id: 'tr_origineel', bedrag: '10000.00' });

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': signature },
      payload: tampered,
    });
    expect(response.statusCode).toBe(401);
  });

  it('verwerkt een herhaalde levering maar één keer', async () => {
    const body = JSON.stringify({ id: 'tr_dubbel', type: 'payment.paid' });
    const headers = { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) };

    const first = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers,
      payload: body,
    });
    const second = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers,
      payload: body,
    });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
    expect((JSON.parse(second.body) as { duplicate: boolean }).duplicate).toBe(true);
  });

  it('houdt de status bij wanneer de motor de webhook aanneemt', async () => {
    const body = JSON.stringify({ id: 'tr_status', type: 'payment.paid' });
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });
    const { executionId } = JSON.parse(response.body) as { executionId: string };

    await waitFor(
      async () => {
        const execution = await context.app.inject({
          method: 'GET',
          url: `/api/executions/${executionId}`,
          headers: { authorization: `Bearer ${token}` },
        });
        return (JSON.parse(execution.body) as { status: string }).status === 'queued';
      },
      { description: 'status wordt queued' },
    );
  });

  it('markeert de executie als fout wanneer de motor onbereikbaar is', async () => {
    const failing = await createTestContext();
    try {
      const owner = await failing.createTenant();
      const session = await failing.login(owner);
      failing.upstream.respond('/webhook/', () => {
        throw new Error('motor ligt plat');
      });

      const created = await failing.app.inject({
        method: 'POST',
        url: '/api/webhook-endpoints',
        headers: { authorization: `Bearer ${session}` },
        payload: { source: 'generic', engineWebhookPath: '/webhook/kapot', requireSignature: false },
      });
      const slug = (JSON.parse(created.body) as { slug: string }).slug;

      const response = await failing.app.inject({
        method: 'POST',
        url: `/api/webhooks/${slug}`,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ test: true }),
      });
      const { executionId } = JSON.parse(response.body) as { executionId: string };
      expect(response.statusCode).toBe(202);

      await waitFor(
        async () => {
          const execution = await failing.app.inject({
            method: 'GET',
            url: `/api/executions/${executionId}`,
            headers: { authorization: `Bearer ${session}` },
          });
          return (JSON.parse(execution.body) as { status: string }).status === 'error';
        },
        { description: 'executie wordt als fout gemarkeerd' },
      );
    } finally {
      await failing.close();
    }
  });

  it('geeft 404 op een onbekende slug zonder verder iets prijs te geven', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/webhooks/bestaat-echt-niet',
      payload: {},
    });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('tenant');
  });

  it('weigert een endpoint aanmaken zonder geheim wanneer ondertekening verplicht is', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'stripe', engineWebhookPath: '/webhook/stripe' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('bewaart geen gevoelige headers in het gebeurtenissenlog', async () => {
    const body = JSON.stringify({ id: 'tr_redactie' });
    await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: {
        'content-type': 'application/json',
        'x-mollie-signature': mollieSignature(body),
        authorization: 'Bearer geheim-token-van-de-leverancier',
      },
      payload: body,
    });

    const stored = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ headers: Record<string, string> }>(
        'SELECT headers FROM webhook_events ORDER BY received_at DESC LIMIT 1',
      ),
    );
    expect(stored[0]?.headers['authorization']).toBe('[weggelaten]');
    expect(JSON.stringify(stored[0]?.headers)).not.toContain('geheim-token-van-de-leverancier');
  });
});

describe.skipIf(!DATABASE_AVAILABLE)('Moneybird-webhooks met gedeeld token', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;
  let slug: string;

  const WEBHOOK_TOKEN = 'mb_webhook_token_abc123';

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    token = await context.login(tenant);
    context.upstream.respond('/webhook/', () => jsonResponse({ ok: true }));

    const created = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        source: 'moneybird',
        engineWebhookPath: '/webhook/moneybird-factuur',
        signingSecret: WEBHOOK_TOKEN,
      },
    });
    slug = (JSON.parse(created.body) as { slug: string }).slug;
  });

  afterAll(async () => {
    await context.close();
  });

  it('accepteert een payload met het juiste webhook_token', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${slug}`,
      headers: { 'content-type': 'application/json', 'idempotency-key': 'mb-push-0001' },
      payload: JSON.stringify({
        administration_id: 123456789,
        webhook_id: '9',
        webhook_token: WEBHOOK_TOKEN,
        entity_type: 'SalesInvoice',
        entity_id: '4000',
        action: 'sales_invoice_paid',
      }),
    });
    expect(response.statusCode).toBe(202);
  });

  it('weigert een payload met een verkeerd token', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${slug}`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        administration_id: 123456789,
        webhook_id: '9',
        webhook_token: 'nep-token',
        entity_type: 'SalesInvoice',
        entity_id: '4001',
        action: 'sales_invoice_paid',
      }),
    });
    expect(response.statusCode).toBe(401);
  });

  it('gebruikt de Idempotency-Key van Moneybird om dubbele pushes te negeren', async () => {
    const payload = JSON.stringify({
      administration_id: 123456789,
      webhook_id: '9',
      webhook_token: WEBHOOK_TOKEN,
      entity_type: 'SalesInvoice',
      entity_id: '4002',
      action: 'sales_invoice_paid',
    });
    const headers = { 'content-type': 'application/json', 'idempotency-key': 'mb-push-0002' };

    const first = await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, headers, payload });
    const second = await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, headers, payload });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
  });
});
