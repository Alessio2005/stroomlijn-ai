import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TemplateError, connectionsRequiredBy, fillTemplate, parseVariables } from '../src/templates/deploy.js';
import { DATABASE_AVAILABLE, createTestContext, jsonResponse, type TestContext, type TestTenant } from './setup.js';

/**
 * Templates.
 *
 * Het doel is dat een klant met één klik een draaiende automatisering heeft in
 * plaats van dat Stroomlijn er een uur voor in de motor zit. Wat daarbij fout
 * kan gaan is precies wat hier getest wordt: een gat dat niet gevuld raakt, een
 * koppeling van de verkeerde klant, of een template dat pas bij de eerste echte
 * webhook blijkt te stranden.
 */

describe('Plaatshouders invullen', () => {
  const graph = {
    version: 1,
    nodes: [
      { id: 'a', type: 'trigger.webhook', name: 'Start', parameters: {} },
      {
        id: 'b',
        type: 'connector.request',
        name: 'Boeken',
        parameters: { connectionId: '{{@connection:moneybird}}', method: 'POST', path: 'x' },
      },
      {
        id: 'c',
        type: 'flow.if',
        name: 'Groot?',
        parameters: { conditions: [{ left: '{{ $json.body.bedrag }}', operator: 'gt', right: '{{@var:drempel}}' }] },
      },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
  };

  const declared = parseVariables([{ key: 'drempel', label: 'Drempel', type: 'number', default: 1000 }]);

  /** `JsonValue` is te breed voor een directe cast; via `unknown` mag het wel. */
  function asGraph(value: unknown): typeof graph {
    return value as unknown as typeof graph;
  }

  it('vervangt koppelingen en variabelen', () => {
    const result = fillTemplate({
      graph: graph as never,
      connections: { moneybird: 'c0ffee00-0000-4000-8000-000000000001' },
      variables: { drempel: 2500 },
      declared,
    });

    const filled = asGraph(result.graph);
    expect(filled.nodes[1]?.parameters).toMatchObject({ connectionId: 'c0ffee00-0000-4000-8000-000000000001' });
    expect(result.usedConnections).toEqual(['moneybird']);
    expect(result.usedVariables).toEqual(['drempel']);
  });

  it('behoudt het type van een getal', () => {
    const result = fillTemplate({
      graph: graph as never,
      connections: { moneybird: 'id' },
      // Een formulier levert tekst; als "2500" in de graaf belandt, werkt een
      // gelijkheidsvergelijking later niet meer.
      variables: { drempel: '2500' },
      declared,
    });
    const conditions = (asGraph(result.graph).nodes[2]?.parameters as { conditions: { right: unknown }[] })
      .conditions;
    expect(conditions[0]?.right).toBe(2500);
  });

  it('valt terug op de standaardwaarde', () => {
    const result = fillTemplate({ graph: graph as never, connections: { moneybird: 'id' }, variables: {}, declared });
    const conditions = (asGraph(result.graph).nodes[2]?.parameters as { conditions: { right: unknown }[] })
      .conditions;
    expect(conditions[0]?.right).toBe(1000);
  });

  it('laat de expressies van de motor met rust', () => {
    // `{{ $json… }}` is een expressie voor tijdens de run en hoort hier niet
    // aangeraakt te worden; alleen `{{@…}}` zijn gaten.
    const result = fillTemplate({ graph: graph as never, connections: { moneybird: 'id' }, variables: {}, declared });
    const conditions = (asGraph(result.graph).nodes[2]?.parameters as { conditions: { left: unknown }[] })
      .conditions;
    expect(conditions[0]?.left).toBe('{{ $json.body.bedrag }}');
  });

  it('weigert een ontbrekende koppeling', () => {
    expect(() => fillTemplate({ graph: graph as never, connections: {}, variables: {}, declared })).toThrow(
      TemplateError,
    );
  });

  it('weigert een variabele zonder waarde en zonder standaard', () => {
    const zonderStandaard = parseVariables([{ key: 'drempel', label: 'Drempel', type: 'number' }]);
    expect(() =>
      fillTemplate({ graph: graph as never, connections: { moneybird: 'id' }, variables: {}, declared: zonderStandaard }),
    ).toThrow(/Drempel/);
  });

  it('vindt alle benodigde koppelingen in een graaf', () => {
    expect(connectionsRequiredBy(graph as never)).toEqual(['moneybird']);
  });
});

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

suite('Templates uitrollen', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    token = await context.login(tenant);
  });

  afterAll(async () => {
    await context.close();
  });

  async function connectMoneybird(label = 'Boekhouding'): Promise<string> {
    context.upstream.respond('moneybird.com/oauth/token', () =>
      jsonResponse({ access_token: 'mb-token', refresh_token: 'mb-refresh', token_type: 'bearer', expires_in: 3600 }),
    );
    context.upstream.respond('/api/v2/administrations.json', () =>
      jsonResponse([{ id: '123456789', name: 'Demo', currency: 'EUR' }]),
    );

    const authorize = await context.app.inject({
      method: 'POST',
      url: '/api/oauth/moneybird/authorize',
      headers: { authorization: `Bearer ${token}` },
      payload: { label },
    });
    const state = new URL((JSON.parse(authorize.body) as { authorizationUrl: string }).authorizationUrl).searchParams.get(
      'state',
    ) as string;
    await context.app.inject({
      method: 'GET',
      url: `/api/oauth/callback/moneybird?code=code&state=${encodeURIComponent(state)}`,
    });

    const list = await context.app.inject({
      method: 'GET',
      url: '/api/oauth/connections',
      headers: { authorization: `Bearer ${token}` },
    });
    const found = (JSON.parse(list.body) as { id: string; label: string }[]).find((entry) => entry.label === label);
    return (found as { id: string }).id;
  }

  it('toont de catalogus met wat er nog ontbreekt', async () => {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/templates',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    const templates = JSON.parse(response.body) as {
      slug: string;
      ready: boolean;
      missingConnectors: string[];
    }[];

    expect(templates.map((entry) => entry.slug)).toContain('mollie-betaling-naar-moneybird');
    // Zonder koppeling is niets klaar om uit te rollen, en dat hoort de klant
    // te zien vóórdat hij klikt.
    const mollie = templates.find((entry) => entry.slug === 'mollie-betaling-naar-moneybird');
    expect(mollie?.ready).toBe(false);
    expect(mollie?.missingConnectors).toEqual(['moneybird']);
  });

  it('rolt een template uit tot een werkende, inactieve workflow met webhook-adres', async () => {
    const connectionId = await connectMoneybird();

    const response = await context.app.inject({
      method: 'POST',
      url: '/api/templates/mollie-betaling-naar-moneybird/deploy',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(response.statusCode).toBe(201);
    const deployed = JSON.parse(response.body) as {
      workflowId: string;
      active: boolean;
      webhookUrl: string;
      issues: unknown[];
    };

    // Inactief opgeleverd: pas aanzetten als het adres bij de leverancier staat.
    expect(deployed.active).toBe(false);
    expect(deployed.webhookUrl).toContain('/api/webhooks/');
    expect(deployed.issues).toEqual([]);

    const graph = await context.app.inject({
      method: 'GET',
      url: `/api/workflows/${deployed.workflowId}/graph`,
      headers: { authorization: `Bearer ${token}` },
    });
    const body = JSON.stringify(JSON.parse(graph.body));

    // Het gat is gevuld met het échte koppeling-id, en er staat geen
    // plaatshouder meer in.
    expect(body).toContain(connectionId);
    expect(body).not.toContain('@connection');
  });

  it('draait de uitgerolde workflow ook echt', async () => {
    const deploy = await context.app.inject({
      method: 'POST',
      url: '/api/templates/nieuwe-klant-vastleggen/deploy',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Klanten vastleggen' },
    });
    const { workflowId, webhookUrl } = JSON.parse(deploy.body) as { workflowId: string; webhookUrl: string };

    context.upstream.respond('/api/v2/123456789/contacts.json', () => jsonResponse({ id: 'contact-1' }, 201));

    const slug = webhookUrl.slice(webhookUrl.lastIndexOf('/') + 1);
    await context.app.inject({
      method: 'POST',
      url: `/api/webhooks/${slug}`,
      headers: { 'content-type': 'application/json' },
      payload: { bedrijfsnaam: 'Bakkerij Jansen', email: 'jan@bakkerij.nl' },
    });

    // De executie loopt na het 202-antwoord door; wachten op de eindstand.
    const deadline = Date.now() + 5000;
    let status = '';
    while (Date.now() < deadline) {
      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ status: string }>(
          'SELECT status FROM executions WHERE workflow_id = $1 ORDER BY started_at DESC LIMIT 1',
          [workflowId],
        ),
      );
      status = row?.status ?? '';
      if (status === 'success' || status === 'error') break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(status).toBe('success');

    const call = context.upstream.calls.find((entry) => entry.url.includes('contacts.json'));
    expect(JSON.parse(call?.body?.toString('utf8') ?? '{}')).toEqual({
      contact: { company_name: 'Bakkerij Jansen', email: 'jan@bakkerij.nl' },
    });
  });

  it('vult een variabele in bij het uitrollen', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/templates/grote-factuur-laten-goedkeuren/deploy',
      headers: { authorization: `Bearer ${token}` },
      payload: { variables: { drempel: 5000 } },
    });
    expect(response.statusCode).toBe(201);
    const { workflowId } = JSON.parse(response.body) as { workflowId: string };

    const graph = await context.app.inject({
      method: 'GET',
      url: `/api/workflows/${workflowId}/graph`,
      headers: { authorization: `Bearer ${token}` },
    });
    const parsed = JSON.parse(graph.body) as {
      graph: { nodes: { id: string; parameters: { conditions?: { right: unknown }[] } }[] };
    };
    const drempelNode = parsed.graph.nodes.find((node) => node.id === 'drempel');
    expect(drempelNode?.parameters.conditions?.[0]?.right).toBe(5000);
  });

  it('weigert de koppeling van een andere klant', async () => {
    const andere = await context.createTenant();
    const andereToken = await context.login(andere);

    const response = await context.app.inject({
      method: 'POST',
      url: '/api/templates/mollie-betaling-naar-moneybird/deploy',
      headers: { authorization: `Bearer ${andereToken}` },
      // Een geraden id uit de omgeving van iemand anders.
      payload: { connections: { moneybird: (await connectMoneybird('Tweede')) } },
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('bestaat niet in deze omgeving');
  });

  it('weigert uitrollen zonder de benodigde koppeling', async () => {
    const kaal = await context.createTenant();
    const kaalToken = await context.login(kaal);

    const response = await context.app.inject({
      method: 'POST',
      url: '/api/templates/mollie-betaling-naar-moneybird/deploy',
      headers: { authorization: `Bearer ${kaalToken}` },
      payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.body).toContain('Koppel eerst moneybird');
  });

  it('vraagt om een keuze wanneer er meerdere koppelingen zijn', async () => {
    // Er staan er inmiddels twee voor deze tenant; automatisch de eerste pakken
    // zou betekenen dat facturen bij de verkeerde administratie belanden.
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/templates/nieuwe-klant-vastleggen/deploy',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('meerdere moneybird-koppelingen');
  });
});
