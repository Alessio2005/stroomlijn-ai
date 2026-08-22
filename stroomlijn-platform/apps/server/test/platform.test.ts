import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  DATABASE_AVAILABLE,
  jsonResponse,
  type TestContext,
  type TestTenant,
} from './setup.js';

/**
 * Het dagelijkse werk van het dashboard: workflows koppelen, executies zien,
 * ROI berekenen, goedkeuringen afhandelen en gegevens verrijken — steeds met
 * de vraag of een andere tenant er niet bij kan.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Control Plane — werking en isolatie', () => {
  let context: TestContext;
  let tenantA: TestTenant;
  let tenantB: TestTenant;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    context = await createTestContext();
    tenantA = await context.createTenant();
    tenantB = await context.createTenant();
    tokenA = await context.login(tenantA);
    tokenB = await context.login(tenantB);
  });

  afterAll(async () => {
    await context.close();
  });

  /**
   * Een workflow aanmaken zoals een klant dat doet.
   *
   * Dit heette `linkWorkflow` en koppelde een definitie die al in een externe
   * motor bestond. Die motor is in Fase 6 verwijderd (DEC-008) en die route
   * geeft nu 410; de oude assertie toetste dus gedrag dat niet meer bestaat.
   * Wat deze tests écht bewijzen — tenant-isolatie op workflows — verandert
   * niet, alleen de manier waarop de rij ontstaat.
   */
  async function createWorkflow(token: string, name: string): Promise<string> {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name,
        description: 'Verwerkt inkomende facturen',
        graph: {
          version: 1,
          nodes: [{ id: 'trigger', type: 'trigger.webhook', name: 'Binnenkomst', parameters: {} }],
          edges: [],
        },
      },
    });
    expect(response.statusCode).toBe(201);
    return (JSON.parse(response.body) as { id: string }).id;
  }

  describe('Workflows', () => {
    it('maakt een workflow aan onder de juiste tenant', async () => {
      const id = await createWorkflow(tokenA, 'Factuurverwerking');
      const list = await context.app.inject({
        method: 'GET',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      const workflows = JSON.parse(list.body) as { id: string; name: string }[];
      expect(workflows.map((workflow) => workflow.id)).toContain(id);
    });

    it('toont de workflow van een andere tenant niet', async () => {
      await createWorkflow(tokenA, 'Alleen van A');
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${tokenB}` },
      });
      const workflows = JSON.parse(response.body) as { name: string }[];
      expect(workflows.map((workflow) => workflow.name)).not.toContain('Alleen van A');
    });

    it('geeft 404 wanneer een andere tenant de workflow opvraagt of wijzigt', async () => {
      const id = await createWorkflow(tokenA, 'Privé van A');

      const read = await context.app.inject({
        method: 'GET',
        url: `/api/workflows/${id}`,
        headers: { authorization: `Bearer ${tokenB}` },
      });
      const patch = await context.app.inject({
        method: 'PATCH',
        url: `/api/workflows/${id}`,
        headers: { authorization: `Bearer ${tokenB}` },
        payload: { name: 'Overgenomen' },
      });

      expect(read.statusCode).toBe(404);
      expect(patch.statusCode).toBe(404);
    });

    it('zet de workflow aan en uit', async () => {
      const id = await createWorkflow(tokenA, 'Schakelbaar');

      const response = await context.app.inject({
        method: 'PATCH',
        url: `/api/workflows/${id}`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { active: false },
      });

      expect(response.statusCode).toBe(200);
      expect((JSON.parse(response.body) as { active: boolean }).active).toBe(false);
      // De motor draait in dit proces: aan- en uitzetten is een rij bijwerken,
      // geen HTTP-hop. De oude assertie toetste een call naar `/deactivate` bij
      // een externe motor, en die bestaat niet meer.
      expect(context.upstream.calls.some((call) => call.url.includes('/deactivate'))).toBe(false);
    });

    it('weigert een viewer die een workflow wil wijzigen', async () => {
      const viewerEmail = `viewer-${Date.now()}@test.local`;
      const created = await context.app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { email: viewerEmail, password: 'Kijkwachtwoord123', role: 'viewer' },
      });
      expect(created.statusCode).toBe(201);

      const login = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: viewerEmail, password: 'Kijkwachtwoord123' },
      });
      const viewerToken = (JSON.parse(login.body) as { accessToken: string }).accessToken;

      const id = await createWorkflow(tokenA, 'Niet voor kijkers');
      const patch = await context.app.inject({
        method: 'PATCH',
        url: `/api/workflows/${id}`,
        headers: { authorization: `Bearer ${viewerToken}` },
        payload: { name: 'Toch aangepast' },
      });
      expect(patch.statusCode).toBe(403);
    });
  });

  /**
   * Executies synchroniseren.
   *
   * Dit blok toetste dat het Control Plane executies ophaalde bij een motor die
   * buiten dit proces draaide en zijn stand niet zelf terugmeldde. Die motor is
   * in Fase 6 verwijderd (DEC-008). De oude asserties — `claimed: 2`,
   * `engine_execution_id` gevuld vanuit een externe lijst — beschreven gedrag
   * dat niet meer bestaat en niet meer kán bestaan; ze zijn niet afgezwakt maar
   * vervangen door het contract dat er nu ligt.
   */
  describe('Executies synchroniseren', () => {
    it('meldt dat er niets op te halen valt', async () => {
      await createWorkflow(tokenA, 'Sync-workflow');

      const sync = await context.app.inject({
        method: 'POST',
        url: '/api/executions/sync',
        headers: { authorization: `Bearer ${tokenA}` },
      });

      // Dezelfde velden als voorheen, zodat een bestaande cron niet omvalt.
      expect(sync.statusCode).toBe(200);
      const body = JSON.parse(sync.body) as {
        inspected: number;
        updated: number;
        claimed: number;
        skipped: number;
      };
      expect(body.inspected).toBe(0);
      expect(body.updated).toBe(0);
      expect(body.claimed).toBe(0);
      expect(body.skipped).toBeGreaterThan(0);
    });

    it('doet geen enkele uitgaande call meer', async () => {
      const voor = context.upstream.calls.length;
      await context.app.inject({
        method: 'POST',
        url: '/api/executions/sync',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      // Was er nog een externe motor, dan stond hier verkeer. Dat er niets is,
      // is het bewijs dat de motor zijn stand zelf bijhoudt.
      expect(context.upstream.calls.length).toBe(voor);
    });
  });

  describe('ROI', () => {
    it('rekent bespaarde minuten en euro’s uit over geslaagde runs', async () => {
      const workflowId = await createWorkflow(tokenA, 'ROI-workflow');

      await context.app.inject({
        method: 'PATCH',
        url: `/api/workflows/${workflowId}`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { minutesSavedPerRun: 15, hourlyRateEur: 80 },
      });

      // Vier geslaagde en één mislukte run.
      await context.database.withTenant(tenantA.id, async (tx) => {
        for (let index = 0; index < 4; index += 1) {
          await tx.execute(
            `INSERT INTO executions (tenant_id, workflow_id, status, mode, source) VALUES ($1, $2, 'success', 'webhook', 'test')`,
            [tenantA.id, workflowId],
          );
        }
        await tx.execute(
          `INSERT INTO executions (tenant_id, workflow_id, status, mode, source) VALUES ($1, $2, 'error', 'webhook', 'test')`,
          [tenantA.id, workflowId],
        );
      });

      const response = await context.app.inject({
        method: 'GET',
        url: '/api/roi?days=30',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      const roi = JSON.parse(response.body) as {
        workflows: { workflowId: string; successes: number; minutesSaved: number; euroSaved: number }[];
      };
      const row = roi.workflows.find((entry) => entry.workflowId === workflowId);

      expect(row?.successes).toBe(4);
      expect(row?.minutesSaved).toBe(60);
      // 60 minuten / 60 × € 80 = € 80,00
      expect(row?.euroSaved).toBe(80);
    });

    it('telt de executies van een andere tenant niet mee', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/roi?days=30',
        headers: { authorization: `Bearer ${tokenB}` },
      });
      const roi = JSON.parse(response.body) as { totals: { runs: number; euroSaved: number } };
      expect(roi.totals.runs).toBe(0);
      expect(roi.totals.euroSaved).toBe(0);
    });
  });

  describe('Goedkeuringen', () => {
    async function requestApproval(tenantId: string, title: string, resumeUrl?: string): Promise<string> {
      const response = await context.app.inject({
        method: 'POST',
        url: '/internal/approvals',
        headers: { 'x-stroomlijn-internal-token': context.config.internalToken },
        payload: { tenantId, title, description: 'Controleer voordat we doorgaan', resumeUrl },
      });
      expect(response.statusCode).toBe(201);
      return (JSON.parse(response.body) as { approvalId: string }).approvalId;
    }

    it('laat de motor een goedkeuring aanvragen die de klant ziet', async () => {
      const id = await requestApproval(tenantA.id, 'Betaling van € 4.500 vrijgeven');

      const list = await context.app.inject({
        method: 'GET',
        url: '/api/approvals?status=pending',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      const approvals = JSON.parse(list.body) as { id: string; title: string }[];
      expect(approvals.find((approval) => approval.id === id)?.title).toBe('Betaling van € 4.500 vrijgeven');
    });

    it('noemt wie besloot bij naam, niet met een UUID', async () => {
      /**
       * LOW-02 in `audit.md`. De lijst gaf `decidedBy` terug als kale UUID, en
       * dat is geen verantwoording maar een sleutel die je alleen kunt nazoeken
       * als je bij de database kunt. Een goedkeuring is precies de plek waar dat
       * telt: het is de enige handeling in het product waarbij een mens zijn
       * naam onder een financieel besluit zet.
       */
      const id = await requestApproval(tenantA.id, 'Wie drukte er op de knop');

      const besluit = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { decision: 'approved', note: 'Gecontroleerd' },
      });
      expect(besluit.statusCode).toBe(200);

      const list = await context.app.inject({
        method: 'GET',
        url: '/api/approvals?limit=100',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      const rij = (
        JSON.parse(list.body) as {
          id: string;
          decidedBy: string | null;
          decidedByName: string | null;
          decidedByEmail: string | null;
        }[]
      ).find((approval) => approval.id === id);

      expect(rij?.decidedByName).toBe('Test Eigenaar');
      expect(rij?.decidedByEmail).toBe(tenantA.email);
      // De UUID blijft staan: een integratie die erop filtert mag niet omvallen
      // omdat we er een naam bij zijn gaan zetten.
      expect(rij?.decidedBy).toBe(tenantA.userId);
    });

    it('laat een openstaande goedkeuring zonder beslisser leeg', async () => {
      // De andere kant: een `LEFT JOIN` die per ongeluk een `INNER JOIN` wordt,
      // laat elke nog niet besloten aanvraag uit de lijst verdwijnen — en dat is
      // precies de lijst waar de klant op werkt.
      const id = await requestApproval(tenantA.id, 'Nog niemand');

      const list = await context.app.inject({
        method: 'GET',
        url: '/api/approvals?status=pending',
        headers: { authorization: `Bearer ${tokenA}` },
      });
      const rij = (
        JSON.parse(list.body) as { id: string; decidedBy: string | null; decidedByName: string | null }[]
      ).find((approval) => approval.id === id);

      expect(rij).toBeDefined();
      expect(rij?.decidedBy).toBeNull();
      expect(rij?.decidedByName).toBeNull();
    });

    it('weigert een aanvraag zonder servicetoken', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/internal/approvals',
        payload: { tenantId: tenantA.id, title: 'Stiekem' },
      });
      expect(response.statusCode).toBe(401);
    });

    it('hervat de workflow na goedkeuring', async () => {
      const resumeUrl = 'http://127.0.0.1:5678/webhook-waiting/resume-123';
      context.upstream.respond('/webhook-waiting/resume-123', () => jsonResponse({ resumed: true }));
      const id = await requestApproval(tenantA.id, 'Factuur versturen', resumeUrl);

      const response = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { decision: 'approved', note: 'Akkoord na controle' },
      });

      expect(response.statusCode).toBe(200);
      const decided = JSON.parse(response.body) as { status: string; workflowResumed: boolean };
      expect(decided.status).toBe('approved');
      expect(decided.workflowResumed).toBe(true);

      const resume = context.upstream.calls.find((call) => call.url.includes('resume-123'));
      const body = JSON.parse(resume?.body?.toString('utf8') ?? '{}') as { decision: string; note: string };
      expect(body.decision).toBe('approved');
      expect(body.note).toBe('Akkoord na controle');
    });

    it('laat dezelfde goedkeuring niet twee keer beslissen', async () => {
      const id = await requestApproval(tenantA.id, 'Eenmalig besluit');
      await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { decision: 'approved' },
      });
      const second = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { decision: 'rejected' },
      });
      expect(second.statusCode).toBe(409);
    });

    it('laat een andere tenant niet beslissen', async () => {
      const id = await requestApproval(tenantA.id, 'Van tenant A');
      const response = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenB}` },
        payload: { decision: 'approved' },
      });
      expect(response.statusCode).toBe(404);
    });

    it('bewaart de beslissing ook wanneer de motor niet reageert', async () => {
      const resumeUrl = 'http://127.0.0.1:5678/webhook-waiting/kapot';
      context.upstream.respond('/webhook-waiting/kapot', () => {
        throw new Error('motor onbereikbaar');
      });
      const id = await requestApproval(tenantA.id, 'Motor ligt plat', resumeUrl);

      const response = await context.app.inject({
        method: 'POST',
        url: `/api/approvals/${id}/decide`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { decision: 'rejected', note: 'Niet akkoord' },
      });

      expect(response.statusCode).toBe(200);
      const decided = JSON.parse(response.body) as { status: string; workflowResumed: boolean };
      expect(decided.status).toBe('rejected');
      expect(decided.workflowResumed).toBe(false);
    });
  });

  describe('Verrijking', () => {
    it('haalt een KVK-basisprofiel op', async () => {
      context.upstream.respond('/v1/basisprofielen/', () =>
        jsonResponse({
          kvkNummer: '68371091',
          naam: 'Bakkerij De Vries B.V.',
          handelsnamen: [{ naam: 'Bakkerij De Vries', volgorde: 0 }],
          sbiActiviteiten: [{ sbiCode: '1071', sbiOmschrijving: 'Broodfabrieken', indHoofdactiviteit: true }],
        }),
      );
      context.upstream.respond('/v2/zoeken', () =>
        jsonResponse({ pagina: 1, totaal: 1, resultaten: [{ kvkNummer: '68371091', naam: 'Bakkerij De Vries B.V.' }] }),
      );

      const response = await context.app.inject({
        method: 'POST',
        url: '/api/enrichment/kvk',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { kvkNummer: '68371091' },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { profiel: { naam: string; handelsnamen: string[] } };
      expect(body.profiel.naam).toBe('Bakkerij De Vries B.V.');
      expect(body.profiel.handelsnamen).toEqual(['Bakkerij De Vries']);
    });

    it('stuurt de KVK-sleutel mee en gebruikt niet die van de klant', async () => {
      const call = context.upstream.calls.filter((entry) => entry.url.includes('/v1/basisprofielen/')).at(-1);
      expect(call?.headers['apikey']).toBe('kvk-test-key');
    });

    it('controleert een btw-nummer bij VIES', async () => {
      context.upstream.respond('/vies/rest-api/ms/NL/vat/', () =>
        jsonResponse({
          countryCode: 'NL',
          vatNumber: '123456789B01',
          valid: true,
          name: 'BAKKERIJ DE VRIES B.V.',
          address: 'DORPSSTRAAT 1\n3511AA UTRECHT',
          requestIdentifier: 'WAPIAAAAX123456',
        }),
      );

      const response = await context.app.inject({
        method: 'POST',
        url: '/api/enrichment/vies',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { vatNumber: 'NL123456789B01' },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { valid: boolean; requestIdentifier: string };
      expect(body.valid).toBe(true);
      expect(body.requestIdentifier).toBe('WAPIAAAAX123456');
    });

    it('weigert onzin als btw-nummer met een duidelijke melding', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/enrichment/vies',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { vatNumber: '12345' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain('btw-nummer');
    });
  });

  describe('Gezondheid', () => {
    it('meldt de eigen status zonder authenticatie', async () => {
      const response = await context.app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
      expect((JSON.parse(response.body) as { service: string }).service).toBe('stroomlijn-control-plane');
    });

    it('controleert bij de diepe check de motor én de tenant-isolatie', async () => {
      context.upstream.respond('/healthz', () => jsonResponse({ status: 'ok' }));
      const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
      const body = JSON.parse(response.body) as { ok: boolean; database: { ok: boolean; detail: string } };
      expect(body.database.ok).toBe(true);
      expect(body.database.detail).toContain('row level security');
    });
  });

  describe('Foutafhandeling', () => {
    it('geeft een verzoek-id terug bij elke fout', async () => {
      const response = await context.app.inject({ method: 'GET', url: '/api/bestaat-niet' });
      const body = JSON.parse(response.body) as { error: { code: string; requestId: string } };
      expect(response.statusCode).toBe(404);
      expect(body.error.code).toBe('not_found');
      expect(body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('lekt geen interne details bij ongeldige invoer', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { verkeerd: true },
      });
      expect(response.statusCode).toBe(400);
      // De melding benoemt wél het API-veld dat ontbreekt, maar nooit de
      // techniek erachter. `engineWorkflowId` stond hier tot Fase 6; dat veld
      // bestaat niet meer, `graph` is wat een workflow nu nodig heeft.
      expect(response.body).toContain('graph');
      expect(response.body).not.toMatch(/postgres|pg_|SELECT |at Object\.|\.ts:\d+/);
    });
  });
});
