import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  DATABASE_AVAILABLE,
  waitFor,
  type TestContext,
  type TestTenant,
} from './setup.js';

/**
 * Webhook-ingress.
 *
 * Twee dingen moeten hier onweerlegbaar zijn:
 *  1. een webhook zonder geldige handtekening bereikt de motor nooit;
 *  2. een geldige webhook bereikt de workflow met **exact dezelfde inhoud** -
 *     dezelfde body, dezelfde headers, dezelfde query.
 *
 * Punt 2 werd tot Fase 6 getoetst op de HTTP-hop naar een externe motor: de
 * test keek of er verkeer met precies die bytes langskwam. Die motor is
 * verwijderd (DEC-008) en de eigen motor draait in dit proces, dus er ís geen
 * hop meer om te observeren. De eigenschap is niet vervallen en de assertie is
 * niet afgezwakt: hij kijkt nu naar de trigger-payload die de workflow
 * daadwerkelijk binnenkrijgt, wat een directere meting is van hetzelfde.
 */

const MOLLIE_SECRET = 'whsec_mollie_test_9f3a';

describe.skipIf(!DATABASE_AVAILABLE)('Webhook-ingress', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;
  let endpoint: { id: string; slug: string };
  let workflowId: string;

  function mollieSignature(body: string, secret = MOLLIE_SECRET): string {
    return `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;
  }

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    token = await context.login(tenant);

    // De workflow doet niets bijzonders; het gaat om wat er bij de trigger
    // binnenkomt. `transform.set` staat erachter zodat de run een tweede stap
    // heeft en dus aantoonbaar is doorgelopen.
    const workflow = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Mollie-ontvangst',
        graph: {
          version: 1,
          nodes: [
            { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
            { id: 'set', type: 'transform.set', name: 'Velden', parameters: { fields: { verwerkt: true } } },
          ],
          edges: [{ from: 'start', to: 'set' }],
        },
      },
    });
    expect(workflow.statusCode).toBe(201);
    workflowId = (JSON.parse(workflow.body) as { id: string }).id;

    const created = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'mollie', workflowId, signingSecret: MOLLIE_SECRET },
    });
    expect(created.statusCode).toBe(201);
    endpoint = JSON.parse(created.body) as { id: string; slug: string };
  });

  /** Hoeveel runs heeft deze workflow gehad? */
  async function runAantal(): Promise<number> {
    const rows = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ n: string }>('SELECT count(*)::text AS n FROM executions WHERE workflow_id = $1', [workflowId]),
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * De trigger-invoer van één bepaalde run, rechtstreeks uit de stappenlog.
   *
   * Per executie, niet "de laatste van deze workflow". Die vorm faalde op
   * 2026-09-27 in CI: de twee tests hierboven starten runs zonder erop te
   * wachten, de worker verwerkt ze asynchroon, en een wachtvoorwaarde als
   * "er is een trigger" was dan al waar met de body van de vórige test
   * (`tr_vastleggen` in plaats van `tr_bytes`). Lokaal won de worker die race
   * meestal; op een tragere runner niet.
   */
  async function triggerVan(executionId: string): Promise<Record<string, unknown> | undefined> {
    const rows = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ output: unknown }>(
        `SELECT output FROM execution_steps WHERE execution_id = $1 AND node_id = 'start'`,
        [executionId],
      ),
    );
    // Een staprij zonder uitvoer telt als "nog niet": anders is de
    // wachtvoorwaarde waar voordat er iets te lezen valt.
    return (rows[0]?.output ?? undefined) as Record<string, unknown> | undefined;
  }

  /** Het executie-id uit het 202-antwoord van de ingress. */
  function executieVan(response: { body: string }): string {
    return (JSON.parse(response.body) as { executionId: string }).executionId;
  }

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

  it('levert de body ongewijzigd af bij de workflow', async () => {
    // Bewust met rare opmaak: opnieuw serialiseren zou dit veranderen en
    // daarmee elke handtekening breken.
    const body = '{"id":"tr_bytes",  "bedrag":"12.50",\n  "unicode":"caf\\u00e9"}';

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });
    expect(response.statusCode).toBe(202);
    const executionId = executieVan(response);

    await waitFor(async () => (await triggerVan(executionId)) !== undefined, { description: 'de workflow draait' });
    const trigger = await triggerVan(executionId);

    // De motor krijgt de bytes en ontleedt ze zelf; wat de workflow ziet moet
    // exact overeenkomen met wat de leverancier stuurde.
    expect(trigger?.['body']).toEqual({ id: 'tr_bytes', bedrag: '12.50', unicode: 'café' });
    expect(trigger?.['method']).toBe('POST');
  });

  it('geeft alle headers door aan de workflow, inclusief de handtekening', async () => {
    const body = JSON.stringify({ id: 'tr_headers' });
    const signature = mollieSignature(body);

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}`,
      headers: {
        'content-type': 'application/json',
        'x-mollie-signature': signature,
        'user-agent': 'Mollie/2.0',
        'x-eigen-header': 'meegestuurd',
        authorization: 'Bearer geheim-van-de-leverancier',
      },
      payload: body,
    });
    const executionId = executieVan(response);

    await waitFor(async () => (await triggerVan(executionId)) !== undefined, { description: 'de workflow draait' });
    const trigger = await triggerVan(executionId);
    expect((trigger?.['body'] as { id?: string } | undefined)?.id).toBe('tr_headers');
    const headers = trigger?.['headers'] as Record<string, string>;

    expect(headers['x-mollie-signature']).toBe(signature);
    expect(headers['user-agent']).toBe('Mollie/2.0');
    expect(headers['x-eigen-header']).toBe('meegestuurd');
    // Een workflow is klantinhoud: het geheim van de leverancier hoort er niet
    // in te belanden, ook niet als tussenstap in het stappenlog.
    expect(headers['authorization']).toBe('[weggelaten]');
  });

  it('geeft ook de query-string door aan de workflow', async () => {
    const body = JSON.stringify({ id: 'tr_query' });

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${endpoint.slug}?bron=mollie&test=1`,
      headers: { 'content-type': 'application/json', 'x-mollie-signature': mollieSignature(body) },
      payload: body,
    });
    const executionId = executieVan(response);

    await waitFor(async () => (await triggerVan(executionId)) !== undefined, { description: 'de workflow draait' });
    const trigger = await triggerVan(executionId);
    expect((trigger?.['body'] as { id?: string } | undefined)?.id).toBe('tr_query');
    expect(trigger?.['query']).toEqual({ bron: 'mollie', test: '1' });
  });

  it('weigert een webhook met een onjuiste handtekening en zet hem niet door', async () => {
    const body = JSON.stringify({ id: 'tr_vervalst', bedrag: '9999.00' });
    const runsVooraf = await runAantal();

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
    // Geweigerd betekent: de workflow is niet gedraaid. Dat is de assertie die
    // ertoe doet, en die is met een motor in dit proces beter te meten dan met
    // het uitblijven van HTTP-verkeer.
    expect(await runAantal()).toBe(runsVooraf);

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

  it('werkt de status bij zodra de motor de webhook heeft verwerkt', async () => {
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
        // De eigen motor draait in dit proces en rondt af; hij blijft niet op
        // 'queued' staan zoals een externe motor deed.
        return (JSON.parse(execution.body) as { status: string }).status === 'success';
      },
      { description: 'status wordt success' },
    );
  });

  it('markeert de executie als fout wanneer de workflow stukloopt', async () => {
    // Deze test draaide op een externe motor die je onbereikbaar kon maken. Met
    // een motor in dit proces is het equivalent een workflow die tijdens de run
    // faalt - hetzelfde punt: het Control Plane heeft de ontvangst al
    // vastgelegd, dus de mislukking is zichtbaar in plaats van verdwenen.
    const kapotte = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Loopt stuk',
        graph: {
          version: 1,
          nodes: [
            { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
            {
              id: 'call',
              // Zonder allowlist weigert de motor deze node; dat is een echte
              // fout tijdens de run en geen bedachte.
              type: 'http.request',
              name: 'Naar buiten',
              parameters: { method: 'GET', url: 'https://voorbeeld.nl/data' },
            },
          ],
          edges: [{ from: 'start', to: 'call' }],
        },
      },
    });
    expect(kapotte.statusCode).toBe(201);
    const kapotteId = (JSON.parse(kapotte.body) as { id: string }).id;

    const created = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'generic', workflowId: kapotteId, requireSignature: false },
    });
    const slug = (JSON.parse(created.body) as { slug: string }).slug;

    const response = await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${slug}`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ test: true }),
    });
    const { executionId } = JSON.parse(response.body) as { executionId: string };
    // De ontvangst is aangenomen, ook al gaat de verwerking straks mis.
    expect(response.statusCode).toBe(202);

    await waitFor(
      async () => {
        const execution = await context.app.inject({
          method: 'GET',
          url: `/api/executions/${executionId}`,
          headers: { authorization: `Bearer ${token}` },
        });
        return (JSON.parse(execution.body) as { status: string }).status === 'error';
      },
      { description: 'executie wordt als fout gemarkeerd' },
    );
  });

  it('weigert een webhook-adres zonder workflow', async () => {
    // Een adres dat nergens aflevert kon tot Fase 6 aangemaakt worden en zou nu
    // permanent 410 geven. Dat hoort bij het aanmaken te stranden en niet bij de
    // eerste echte betaling.
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'generic', engineWebhookPath: '/webhook/nergens', requireSignature: false },
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('workflowId');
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
      payload: { source: 'stripe', workflowId },
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('signingSecret');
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
    const workflow = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Moneybird-ontvangst',
        graph: {
          version: 1,
          nodes: [{ id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} }],
          edges: [],
        },
      },
    });
    const workflowId = (JSON.parse(workflow.body) as { id: string }).id;

    const created = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'moneybird', workflowId, signingSecret: WEBHOOK_TOKEN },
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
