import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE_AVAILABLE, createTestContext, jsonResponse, waitFor, type TestContext, type TestTenant } from './setup.js';

/**
 * De eigen motor, in het echte platform.
 *
 * De unit tests in `packages/engine` bewijzen dat de motor rekent zoals bedoeld.
 * Dit bestand bewijst het stuk dat daar juist buiten valt en waar taak 2 om
 * draait: dat een webhook van buiten binnenkomt bij het Control Plane, een
 * workflow start die de klant zélf heeft samengesteld, dat die workflow via de
 * bestaande OAuth2-kluis met de boekhouding praat zónder ooit een token te
 * zien, en dat de tenant-isolatie daarbij overeind blijft.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

suite('Eigen motor in het Control Plane', () => {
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

  /** Koppelt een Moneybird-administratie, precies zoals een klant dat doet. */
  async function connectMoneybird(label: string): Promise<string> {
    context.upstream.respond('moneybird.com/oauth/token', () =>
      jsonResponse({
        access_token: 'mb-access-token',
        refresh_token: 'mb-refresh-token',
        token_type: 'bearer',
        expires_in: 3600,
        scope: 'sales_invoices',
      }),
    );
    context.upstream.respond('/api/v2/administrations.json', () =>
      jsonResponse([{ id: '123456789', name: 'Demo Administratie', currency: 'EUR' }]),
    );

    const authorize = await context.app.inject({
      method: 'POST',
      url: '/api/oauth/moneybird/authorize',
      headers: { authorization: `Bearer ${token}` },
      payload: { label },
    });
    const { authorizationUrl } = JSON.parse(authorize.body) as { authorizationUrl: string };
    const state = new URL(authorizationUrl).searchParams.get('state') as string;

    await context.app.inject({
      method: 'GET',
      url: `/api/oauth/callback/moneybird?code=auth-code-123&state=${encodeURIComponent(state)}`,
    });

    const list = await context.app.inject({
      method: 'GET',
      url: '/api/oauth/connections',
      headers: { authorization: `Bearer ${token}` },
    });
    const connections = JSON.parse(list.body) as readonly { id: string; label: string }[];
    const found = connections.find((entry) => entry.label === label);
    expect(found).toBeDefined();
    return (found as { id: string }).id;
  }

  async function createWorkflow(name: string, graph: unknown, accessToken = token): Promise<string> {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { name, graph },
    });
    expect(response.statusCode).toBe(201);
    return (JSON.parse(response.body) as { id: string }).id;
  }

  async function createEndpoint(workflowId: string): Promise<string> {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'generic', workflowId, requireSignature: false },
    });
    expect(response.statusCode).toBe(201);
    return (JSON.parse(response.body) as { slug: string }).slug;
  }

  /**
   * De laatste executie van een workflow, rechtstreeks uit de database.
   *
   * Bewust niet via de API: het wachten hieronder pollt elke 20 ms, en dat
   * loopt binnen enkele seconden tegen de rate limit van 300 verzoeken per
   * minuut aan. De API-vorm wordt apart getest; hier gaat het om de stand.
   */
  async function executionOf(
    workflowId: string,
    tenantId: string = tenant.id,
  ): Promise<{ id: string; status: string; errorMessage: string | null }> {
    const row = await context.database.withTenant(tenantId, (tx) =>
      tx.queryOne<{ id: string; status: string; error_message: string | null }>(
        'SELECT id, status, error_message FROM executions WHERE workflow_id = $1 ORDER BY started_at DESC LIMIT 1',
        [workflowId],
      ),
    );
    expect(row).toBeDefined();
    return {
      id: (row as { id: string }).id,
      status: (row as { status: string }).status,
      errorMessage: (row as { error_message: string | null }).error_message,
    };
  }

  /** Wacht tot een executie een bepaalde eindstand heeft bereikt. */
  async function waitForStatus(workflowId: string, status: string, tenantId: string = tenant.id): Promise<void> {
    await waitFor(async () => (await executionOf(workflowId, tenantId)).status === status, {
      description: `executie van ${workflowId} bereikt status ${status}`,
    });
  }

  async function stepsOf(executionId: string): Promise<readonly { nodeName: string; status: string }[]> {
    const response = await context.app.inject({
      method: 'GET',
      url: `/api/executions/${executionId}/steps`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as never;
  }

  describe('Aanmaken en valideren', () => {
    it('maakt een workflow aan zonder tussenkomst van een externe motor', async () => {
      const id = await createWorkflow('Eigen workflow', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          { id: 'set', type: 'transform.set', name: 'Velden', parameters: { fields: { ok: true } } },
        ],
        edges: [{ from: 'start', to: 'set' }],
      });

      const response = await context.app.inject({
        method: 'GET',
        url: `/api/workflows/${id}`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(JSON.parse(response.body)).toMatchObject({ engine: 'stroomlijn', editable: true });
      // Er is geen enkele uitgaande call nodig geweest om dit aan te maken.
      expect(context.upstream.calls.filter((call) => call.url.includes('/api/v1/workflows'))).toEqual([]);
    });

    it('weigert een graaf die niet uitvoerbaar is', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          name: 'Kapot',
          graph: {
            version: 1,
            nodes: [{ id: 'a', type: 'flow.log', name: 'Alleen een log', parameters: { message: 'x' } }],
            edges: [],
          },
        },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain('starttrigger');
    });

    it('geeft de nodecatalogus terug voor de editor', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/engine/nodes',
        headers: { authorization: `Bearer ${token}` },
      });
      const { nodes } = JSON.parse(response.body) as { nodes: readonly { type: string }[] };
      expect(nodes.map((node) => node.type)).toContain('connector.request');
      // Geen enkele node voert code uit; dat is het hele punt van deze motor.
      expect(nodes.map((node) => node.type)).not.toContain('code');
    });
  });

  describe('Webhook-ingress naar de eigen motor', () => {
    it('draait de workflow en injecteert het token uit de kluis', async () => {
      const connectionId = await connectMoneybird('Boekhouding');
      context.upstream.respond('/api/v2/123456789/sales_invoices', (call) =>
        jsonResponse({ id: 'inv-1', reference: JSON.parse(call.body?.toString('utf8') ?? '{}').reference }, 201),
      );

      const workflowId = await createWorkflow('Factuur doorboeken', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'groot',
            type: 'flow.filter',
            name: 'Alleen boven 100',
            parameters: {
              conditions: [{ left: '{{ $json.body.bedrag }}', operator: 'gt', right: 100 }],
              stopReason: 'Bedrag te laag',
            },
          },
          {
            id: 'boeken',
            type: 'connector.request',
            name: 'Moneybird',
            parameters: {
              connectionId,
              method: 'POST',
              path: 'sales_invoices',
              body: { reference: '{{ $json.body.nummer }}' },
            },
          },
        ],
        edges: [
          { from: 'start', to: 'groot' },
          { from: 'groot', to: 'boeken' },
        ],
      });
      const slug = await createEndpoint(workflowId);

      const before = context.upstream.calls.length;
      const delivery = await context.app.inject({
        method: 'POST',
        url: `/api/webhooks/${slug}`,
        headers: { 'content-type': 'application/json' },
        payload: { nummer: 'F-2026-014', bedrag: 250 },
      });
      expect(delivery.statusCode).toBe(202);

      await waitForStatus(workflowId, 'success');

      const call = context.upstream.calls.slice(before).find((entry) => entry.url.includes('sales_invoices'));
      expect(call).toBeDefined();
      // Het token komt uit de kluis en staat nergens in de graaf.
      expect(call?.headers['authorization']).toBe('bearer mb-access-token');
      expect(JSON.parse(call?.body?.toString('utf8') ?? '{}')).toEqual({ reference: 'F-2026-014' });

      const execution = await executionOf(workflowId);
      const steps = await stepsOf(execution.id);
      expect(steps.map((step) => [step.nodeName, step.status])).toEqual([
        ['Webhook', 'done'],
        ['Alleen boven 100', 'done'],
        ['Moneybird', 'done'],
      ]);
    });

    it('legt vast waaróm er niets gebeurde toen het filter tegenhield', async () => {
      const workflowId = await createWorkflow('Alleen grote bedragen', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'filter',
            type: 'flow.filter',
            name: 'Drempel',
            parameters: {
              conditions: [{ left: '{{ $json.body.bedrag }}', operator: 'gt', right: 1000 }],
              stopReason: 'Bedrag onder de drempel van 1000 euro',
            },
          },
          { id: 'log', type: 'flow.log', name: 'Verwerken', parameters: { message: 'verwerkt' } },
        ],
        edges: [
          { from: 'start', to: 'filter' },
          { from: 'filter', to: 'log' },
        ],
      });
      const slug = await createEndpoint(workflowId);

      await context.app.inject({
        method: 'POST',
        url: `/api/webhooks/${slug}`,
        headers: { 'content-type': 'application/json' },
        payload: { bedrag: 50 },
      });

      await waitForStatus(workflowId, 'success');

      const execution = await executionOf(workflowId);
      expect(execution.errorMessage).toBe('Gestopt: Bedrag onder de drempel van 1000 euro');
      const steps = await stepsOf(execution.id);
      expect(steps.map((step) => step.status)).toEqual(['done', 'stopped', 'skipped']);
    });

    it('meldt een mislukte stap met de naam van de node erbij', async () => {
      const connectionId = await connectMoneybird('Kapotte koppeling');
      context.upstream.respond('/api/v2/123456789/kapot', () => jsonResponse({ error: 'nee' }, 500));

      const workflowId = await createWorkflow('Loopt vast', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'call',
            type: 'connector.request',
            name: 'Moneybird ophalen',
            parameters: { connectionId, method: 'GET', path: 'kapot' },
          },
        ],
        edges: [{ from: 'start', to: 'call' }],
      });
      const slug = await createEndpoint(workflowId);

      await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, payload: {} });
      await waitForStatus(workflowId, 'success');

      // Een 500 van de leverancier is geen uitzondering in de node: de status
      // komt gewoon mee als uitvoer, zodat de klant er zelf op kan filteren.
      const steps = await stepsOf((await executionOf(workflowId)).id);
      expect(steps.at(-1)).toMatchObject({ nodeName: 'Moneybird ophalen', status: 'done' });
    });
  });

  describe('Goedkeuring: onderbreken en hervatten', () => {
    it('pauzeert de run en maakt hem af zodra iemand akkoord geeft', async () => {
      const connectionId = await connectMoneybird('Goedkeuringskoppeling');
      context.upstream.respond('/api/v2/123456789/definitief', () => jsonResponse({ geboekt: true }, 200));

      const workflowId = await createWorkflow('Boeken na akkoord', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'vraag',
            type: 'approval.request',
            name: 'Akkoord vragen',
            parameters: { title: 'Factuur {{ $json.body.nummer }} boeken?', description: 'Boven de 5.000 euro' },
          },
          {
            id: 'boeken',
            type: 'connector.request',
            name: 'Definitief boeken',
            parameters: {
              connectionId,
              method: 'POST',
              path: 'definitief',
              body: { besluit: '{{ $node["Akkoord vragen"].status }}' },
            },
          },
        ],
        edges: [
          { from: 'start', to: 'vraag' },
          { from: 'vraag', to: 'boeken' },
        ],
      });
      const slug = await createEndpoint(workflowId);

      const before = context.upstream.calls.length;
      await context.app.inject({
        method: 'POST',
        url: `/api/webhooks/${slug}`,
        headers: { 'content-type': 'application/json' },
        payload: { nummer: 'F-2026-099' },
      });

      await waitForStatus(workflowId, 'waiting');

      // Zolang er niemand akkoord heeft gegeven, is er niets geboekt.
      expect(context.upstream.calls.slice(before).some((call) => call.url.includes('definitief'))).toBe(false);

      const approvals = await context.app.inject({
        method: 'GET',
        url: '/api/approvals?status=pending',
        headers: { authorization: `Bearer ${token}` },
      });
      const pending = (JSON.parse(approvals.body) as readonly { id: string; title: string; workflowId: string }[]).find(
        (entry) => entry.workflowId === workflowId,
      );
      expect(pending?.title).toBe('Factuur F-2026-099 boeken?');

      const decision = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${pending?.id}/decide`,
        headers: { authorization: `Bearer ${token}` },
        payload: { decision: 'approved', note: 'Akkoord' },
      });
      expect(JSON.parse(decision.body)).toMatchObject({ status: 'approved', workflowResumed: true });

      const execution = await executionOf(workflowId);
      expect(execution.status).toBe('success');

      const call = context.upstream.calls.find((entry) => entry.url.includes('definitief'));
      expect(JSON.parse(call?.body?.toString('utf8') ?? '{}')).toEqual({ besluit: 'approved' });

      // De stappen van vóór en ná de onderbreking staan aaneengesloten in één
      // executie; de trigger is niet opnieuw gedraaid.
      const steps = await stepsOf(execution.id);
      expect(steps.map((step) => [step.nodeName, step.status])).toEqual([
        ['Webhook', 'done'],
        ['Akkoord vragen', 'suspended'],
        ['Akkoord vragen', 'done'],
        ['Definitief boeken', 'done'],
      ]);
    });
  });

  describe('Isolatie', () => {
    it('laat een graaf niet met de koppeling van een andere tenant praten', async () => {
      const connectionId = await connectMoneybird('Van tenant A');

      const other = await context.createTenant();
      const otherToken = await context.login(other);
      const workflowId = await createWorkflow(
        'Poging tot meekijken',
        {
          version: 1,
          nodes: [
            { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
            {
              id: 'steel',
              type: 'connector.request',
              name: 'Andermans boekhouding',
              parameters: { connectionId, method: 'GET', path: 'sales_invoices' },
            },
          ],
          edges: [{ from: 'start', to: 'steel' }],
        },
        otherToken,
      );

      const endpoint = await context.app.inject({
        method: 'POST',
        url: '/api/webhook-endpoints',
        headers: { authorization: `Bearer ${otherToken}` },
        payload: { source: 'generic', workflowId, requireSignature: false },
      });
      const { slug } = JSON.parse(endpoint.body) as { slug: string };

      const before = context.upstream.calls.length;
      await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, payload: {} });

      await waitForStatus(workflowId, 'error', other.id);

      // Er is geen enkele call namens de koppeling van de andere tenant gedaan.
      expect(context.upstream.calls.slice(before).some((call) => call.url.includes('sales_invoices'))).toBe(false);
    });

    /**
     * Hetzelfde bewijs, maar dan voor het andere pad.
     *
     * e-Boekhouden en SnelStart hebben geen koppeling-uuid; een graaf verwijst
     * ernaar met `credential:<provider>`. Dat id is dus voor iedereen gelijk —
     * de isolatie kan hier niet uit het id komen, maar moet uit row level
     * security komen. Deze test toont dat aan: dezelfde graaf, twee tenants,
     * en alleen de tenant met een eigen token krijgt verbinding.
     */
    it('gebruikt bij een credential-koppeling het geheim van de eigen tenant', async () => {
      context.upstream.respond('/v1/session', () => jsonResponse({ token: 'sessie-van-A', expiresIn: 3600 }));
      context.upstream.respond('/v1/relation', () => jsonResponse({ items: [], count: 0 }));

      await context.app.inject({
        method: 'PUT',
        url: '/api/credentials/eboekhouden-api-token',
        headers: { authorization: `Bearer ${token}` },
        payload: { value: 'token-van-tenant-A', kind: 'api_key' },
      });

      const graph = {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'lezen',
            type: 'connector.request',
            name: 'Relaties ophalen',
            parameters: { connectionId: 'credential:eboekhouden', method: 'GET', path: 'relation' },
          },
        ],
        edges: [{ from: 'start', to: 'lezen' }],
      };

      const mine = await createWorkflow('Eigen e-Boekhouden', graph);
      const slug = await createEndpoint(mine);
      const before = context.upstream.calls.length;
      await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, payload: {} });
      await waitForStatus(mine, 'success');

      const session = context.upstream.calls.slice(before).find((call) => call.url.includes('/v1/session'));
      expect(JSON.parse(session?.body?.toString('utf8') ?? '{}').accessToken).toBe('token-van-tenant-A');

      // Dezelfde graaf bij een tenant zónder token: geen sessie, geen call.
      const other = await context.createTenant();
      const otherToken = await context.login(other);
      const theirs = await createWorkflow('Andermans e-Boekhouden', graph, otherToken);
      const endpoint = await context.app.inject({
        method: 'POST',
        url: '/api/webhook-endpoints',
        headers: { authorization: `Bearer ${otherToken}` },
        payload: { source: 'generic', workflowId: theirs, requireSignature: false },
      });
      const theirSlug = (JSON.parse(endpoint.body) as { slug: string }).slug;

      const beforeTheirs = context.upstream.calls.length;
      await context.app.inject({ method: 'POST', url: `/api/webhooks/${theirSlug}`, payload: {} });
      await waitForStatus(theirs, 'error', other.id);

      const afterwards = context.upstream.calls.slice(beforeTheirs);
      expect(afterwards.some((call) => call.url.includes('/v1/session'))).toBe(false);
      expect(afterwards.some((call) => call.url.includes('/v1/relation'))).toBe(false);
      expect((await executionOf(theirs, other.id)).errorMessage).toContain('nog geen e-Boekhouden-token');
    });

    it('toont de graaf van de ene klant niet aan de andere', async () => {
      const workflowId = await createWorkflow('Geheim recept', {
        version: 1,
        nodes: [{ id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} }],
        edges: [],
      });

      const other = await context.createTenant();
      const otherToken = await context.login(other);
      const response = await context.app.inject({
        method: 'GET',
        url: `/api/workflows/${workflowId}/graph`,
        headers: { authorization: `Bearer ${otherToken}` },
      });
      expect(response.statusCode).toBe(404);
    });
  });

  describe('Uitgaand verkeer', () => {
    it('houdt http.request tegen zolang er geen allowlist is', async () => {
      const workflowId = await createWorkflow('Naar buiten bellen', {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'call',
            type: 'http.request',
            name: 'Externe API',
            parameters: { method: 'GET', url: 'https://voorbeeld.nl/data' },
          },
        ],
        edges: [{ from: 'start', to: 'call' }],
      });
      const slug = await createEndpoint(workflowId);

      await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, payload: {} });
      await waitForStatus(workflowId, 'error');

      const execution = await executionOf(workflowId);
      expect(execution.errorMessage).toContain('HTTP-aanroepen staan uit');
    });
  });
});

/**
 * De tweede helft van MED-02, in het echte platform.
 *
 * ============================================================================
 * WAAROM DIT EEN EIGEN SUITE IS EN GEEN TEST ERBIJ
 * ============================================================================
 *
 * Omdat de allowlist hier gevuld moet zijn en hierboven juist leeg. Die twee
 * kunnen niet in dezelfde opstelling: de test hierboven bewijst dat de node
 * uitstaat zolang er niets op de lijst staat, en deze bewijst wat er gebeurt
 * zódra er wel iets op staat.
 *
 * En dat is de kern van MED-02. `isAllowedHttpTarget` keurt een **naam**. Wie
 * een naam op de lijst krijgt en daarna zijn A-record naar `169.254.169.254`
 * verzet, laat onze motor het metadata-endpoint van de cloudleverancier bellen
 * — en dat geeft inloggegevens terug. De naam blijft al die tijd keurig op de
 * allowlist staan.
 *
 * `localhost` is hier de goedkoopste eerlijke proef: hij staat in elke
 * hosts-file op `127.0.0.1`, dus hij is precies "een toegestane naam die naar
 * binnen wijst", zonder dat er een netwerk of een DNS-truc aan te pas komt.
 */
suite('Uitgaand verkeer met een gevulde allowlist', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;
  const gepind: { url: string; method: string }[] = [];

  beforeAll(async () => {
    context = await createTestContext(
      { engineHttpAllowlist: ['localhost', '1.1.1.1'] },
      {
        // De gepinde weg loopt niet via `fetch`, dus de neptegenpartij van de
        // testopstelling ziet hem niet. Zonder deze onderschepping zou de test
        // het echte net op gaan.
        pinnedFetch: async (url, _doel, verzoek) => {
          gepind.push({ url, method: verzoek.method });
          return new Response(JSON.stringify({ bereikt: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    );
    tenant = await context.createTenant();
    token = await context.login(tenant);
  });

  afterAll(async () => {
    await context.close();
  });

  async function draai(url: string): Promise<{ status: string; errorMessage: string | null }> {
    const workflow = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: `Bellen naar ${url}`,
        graph: {
          version: 1,
          nodes: [
            { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
            { id: 'call', type: 'http.request', name: 'Externe API', parameters: { method: 'GET', url } },
          ],
          edges: [{ from: 'start', to: 'call' }],
        },
      },
    });
    expect(workflow.statusCode).toBe(201);
    const workflowId = (JSON.parse(workflow.body) as { id: string }).id;

    const endpoint = await context.app.inject({
      method: 'POST',
      url: '/api/webhook-endpoints',
      headers: { authorization: `Bearer ${token}` },
      payload: { source: 'generic', workflowId, requireSignature: false },
    });
    const slug = (JSON.parse(endpoint.body) as { slug: string }).slug;

    await context.app.inject({ method: 'POST', url: `/api/webhooks/${slug}`, payload: {} });

    const stand = async (): Promise<{ status: string; error_message: string | null }> => {
      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ status: string; error_message: string | null }>(
          'SELECT status, error_message FROM executions WHERE workflow_id = $1 ORDER BY started_at DESC LIMIT 1',
          [workflowId],
        ),
      );
      return row ?? { status: 'onbekend', error_message: null };
    };
    await waitFor(async () => ['success', 'error'].includes((await stand()).status), {
      description: `executie van ${workflowId} is klaar`,
    });
    const eind = await stand();
    return { status: eind.status, errorMessage: eind.error_message };
  }

  it('weigert een toegestane naam die naar binnen wijst', async () => {
    const uitkomst = await draai('https://localhost/latest/meta-data/');

    expect(uitkomst.status).toBe('error');
    expect(uitkomst.errorMessage).toContain('intern adres');
    // En er is niets gebeld. Een weigering die het verzoek toch doet, is geen
    // weigering.
    expect(gepind).toEqual([]);
  });

  it('laat een toegestaan publiek doel wél door, via de gepinde weg', async () => {
    // De andere helft: een guard die alles tegenhoudt is net zo kapot als een
    // guard die niets tegenhoudt. En dat het verzoek in `gepind` terechtkomt,
    // bewijst dat de motor de gepinde client gebruikt en niet het gewone
    // `fetch` — waarmee de pin verloren zou gaan.
    const uitkomst = await draai('https://1.1.1.1/data');

    expect(uitkomst.errorMessage).toBeNull();
    expect(uitkomst.status).toBe('success');
    expect(gepind).toEqual([{ url: 'https://1.1.1.1/data', method: 'GET' }]);
  });
});
