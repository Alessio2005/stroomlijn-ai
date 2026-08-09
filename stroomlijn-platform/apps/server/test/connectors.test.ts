import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestContext,
  DATABASE_AVAILABLE,
  jsonResponse,
  type TestContext,
  type TestTenant,
} from './setup.js';

/**
 * Het koppelingenoverzicht en de verbindingstest.
 *
 * Wat hier bewezen moet worden is niet dat er HTTP-verkeer plaatsvindt, maar
 * dat de klant een eerlijk antwoord krijgt: een koppeling die niet werkt moet
 * als "werkt niet" terugkomen mét een bruikbare reden, en een koppeling van een
 * andere tenant mag hier nooit doorheen lekken.
 */

interface ConnectorView {
  id: string;
  label: string;
  kind: string;
  status: string;
  available: boolean;
  testable: boolean;
  hasCredential: boolean;
  connections: { id: string; label: string }[];
}

interface TestResult {
  id: string;
  ok: boolean;
  message: string;
  detail: string | null;
  durationMs: number;
}

describe.skipIf(!DATABASE_AVAILABLE)('Koppelingenoverzicht en verbindingstest', () => {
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

  beforeEach(() => {
    context.upstream.calls.length = 0;
  });

  async function list(withToken = token): Promise<ConnectorView[]> {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/connectors',
      headers: { authorization: `Bearer ${withToken}` },
    });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as ConnectorView[];
  }

  async function runTest(id: string, withToken = token) {
    return context.app.inject({
      method: 'POST',
      url: `/api/connectors/${id}/test`,
      headers: { authorization: `Bearer ${withToken}` },
    });
  }

  describe('Overzicht', () => {
    it('toont alle connectoren met hun aard', async () => {
      const connectors = await list();
      expect(connectors.map((entry) => entry.id)).toEqual([
        'moneybird',
        'exactonline',
        'eboekhouden',
        'snelstart',
        'mollie',
        'kvk',
        'vies',
      ]);
      // e-Boekhouden en SnelStart staan bij `api_key` en niet bij `oauth2`: ze
      // hebben geen autorisatie-URL en geen browser-redirect, dus hun geheim
      // hoort in de credential-kluis.
      expect(connectors.map((entry) => entry.kind)).toEqual([
        'oauth2',
        'oauth2',
        'api_key',
        'api_key',
        'api_key',
        'platform',
        'platform',
      ]);
    });

    it('meldt een verse tenant als "niet ingesteld" waar de klant zelf iets moet doen', async () => {
      const connectors = await list();
      const byId = Object.fromEntries(connectors.map((entry) => [entry.id, entry]));

      expect(byId['moneybird']?.status).toBe('not_connected');
      expect(byId['mollie']?.status).toBe('not_connected');
      // KVK en VIES lopen op Stroomlijns eigen abonnement; daar hoeft de klant
      // niets voor te doen.
      expect(byId['kvk']?.status).toBe('connected');
      expect(byId['vies']?.status).toBe('connected');
    });

    it('markeert een connector als niet-testbaar zolang er niets te testen valt', async () => {
      const connectors = await list();
      const byId = Object.fromEntries(connectors.map((entry) => [entry.id, entry]));

      expect(byId['moneybird']?.testable).toBe(false);
      expect(byId['mollie']?.testable).toBe(false);
      expect(byId['vies']?.testable).toBe(true);
    });

    it('zet een connector op "nog niet beschikbaar" zonder platformconfiguratie', async () => {
      const bare = await createTestContext({ oauthClients: {}, kvkApiKey: undefined });
      try {
        const who = await bare.createTenant();
        const bareToken = await bare.login(who);
        const response = await bare.app.inject({
          method: 'GET',
          url: '/api/connectors',
          headers: { authorization: `Bearer ${bareToken}` },
        });
        const byId = Object.fromEntries(
          (JSON.parse(response.body) as ConnectorView[]).map((entry) => [entry.id, entry]),
        );
        expect(byId['moneybird']?.status).toBe('unavailable');
        expect(byId['moneybird']?.available).toBe(false);
        expect(byId['kvk']?.status).toBe('unavailable');
        // VIES is een openbare dienst; die heeft geen sleutel nodig.
        expect(byId['vies']?.status).toBe('connected');
      } finally {
        await bare.close();
      }
    });

    it('houdt SnelStart dicht zolang Stroomlijns subscription key ontbreekt', async () => {
      // Zonder die sleutel geeft de gateway een 401 die niet van een afgewezen
      // koppelsleutel te onderscheiden is. De klant zou dan zijn eigen, juiste
      // sleutel gaan zitten controleren.
      const bare = await createTestContext({ snelstartSubscriptionKey: undefined });
      try {
        const who = await bare.createTenant();
        const bareToken = await bare.login(who);
        const response = await bare.app.inject({
          method: 'GET',
          url: '/api/connectors',
          headers: { authorization: `Bearer ${bareToken}` },
        });
        const byId = Object.fromEntries(
          (JSON.parse(response.body) as ConnectorView[]).map((entry) => [entry.id, entry]),
        );
        expect(byId['snelstart']?.status).toBe('unavailable');
        expect(byId['snelstart']?.available).toBe(false);
        // e-Boekhouden heeft alleen het token van de klant nodig.
        expect(byId['eboekhouden']?.available).toBe(true);
        expect(byId['eboekhouden']?.status).toBe('not_connected');
      } finally {
        await bare.close();
      }
    });
  });

  describe('Verbindingstest', () => {
    it('doet een echte leescall bij VIES en meldt de beschikbaarheid', async () => {
      context.upstream.respond('/check-status', () =>
        jsonResponse({
          vow: { available: true },
          countries: [
            { countryCode: 'NL', availability: 'Available' },
            { countryCode: 'DE', availability: 'Unavailable' },
          ],
        }),
      );

      const response = await runTest('vies');
      const body = JSON.parse(response.body) as TestResult;

      expect(response.statusCode).toBe(200);
      expect(body.ok).toBe(true);
      expect(body.detail).toContain('1 van 2');
      expect(context.upstream.calls.some((call) => call.url.includes('/check-status'))).toBe(true);
    });

    it('doet een proefzoekopdracht bij KVK met de platformsleutel', async () => {
      context.upstream.respond('/v2/zoeken', () => jsonResponse({ pagina: 1, totaal: 3, resultaten: [] }));

      const body = JSON.parse((await runTest('kvk')).body) as TestResult;

      expect(body.ok).toBe(true);
      expect(body.detail).toContain('3 resultaten');
      const call = context.upstream.calls.find((entry) => entry.url.includes('/v2/zoeken'));
      expect(call?.headers['apikey']).toBe('kvk-test-key');
    });

    it('geeft een leesbare reden terug wanneer de leverancier de sleutel weigert', async () => {
      context.upstream.respond('/v2/zoeken', () => jsonResponse({ fout: [{ code: 'IPD0001' }] }, 401));

      const response = await runTest('kvk');
      const body = JSON.parse(response.body) as TestResult;

      // Geen 5xx: de test is uitgevoerd, de uitkomst is "werkt niet".
      expect(response.statusCode).toBe(200);
      expect(body.ok).toBe(false);
      expect(body.message).toContain('verlopen of ingetrokken');
      expect(body.message).not.toMatch(/apikey|kvk-test-key|http:\/\//i);
    });

    it('weigert te testen zolang er geen Mollie-sleutel is opgeslagen', async () => {
      const response = await runTest('mollie');
      expect(response.statusCode).toBe(409);
      expect(response.body).toContain('nog geen Mollie-sleutel');
    });

    it('gebruikt de opgeslagen Mollie-sleutel en laat die nooit terugkomen', async () => {
      const stored = await context.app.inject({
        method: 'PUT',
        url: '/api/credentials/mollie-api-key',
        headers: { authorization: `Bearer ${token}` },
        payload: { value: 'live_geheime-mollie-sleutel', kind: 'api_key', description: 'Betaallinks' },
      });
      expect(stored.statusCode).toBe(200);
      expect(stored.body).not.toContain('live_geheime-mollie-sleutel');

      context.upstream.respond('/payments', () =>
        jsonResponse({ _embedded: { payments: [{ id: 'tr_abc', status: 'paid', amount: { value: '10.00', currency: 'EUR' } }] } }),
      );

      const body = JSON.parse((await runTest('mollie')).body) as TestResult;

      expect(body.ok).toBe(true);
      expect(body.detail).toContain('tr_abc');
      const call = context.upstream.calls.find((entry) => entry.url.includes('/payments'));
      expect(call?.headers['authorization']).toBe('Bearer live_geheime-mollie-sleutel');
    });

    it('toont de opgeslagen sleutel als "gekoppeld" in het overzicht', async () => {
      const byId = Object.fromEntries((await list()).map((entry) => [entry.id, entry]));
      expect(byId['mollie']?.status).toBe('connected');
      expect(byId['mollie']?.hasCredential).toBe(true);
      expect(byId['mollie']?.testable).toBe(true);
    });

    it('weigert te testen zolang er geen e-Boekhouden-token is', async () => {
      const response = await runTest('eboekhouden');
      expect(response.statusCode).toBe(409);
      expect(response.body).toContain('nog geen e-Boekhouden-token');
    });

    it('opent een sessie met het opgeslagen e-Boekhouden-token en leest het grootboek', async () => {
      const stored = await context.app.inject({
        method: 'PUT',
        url: '/api/credentials/eboekhouden-api-token',
        headers: { authorization: `Bearer ${token}` },
        payload: { value: 'eb-geheim-token', kind: 'api_key', description: 'Boekhouding' },
      });
      expect(stored.statusCode).toBe(200);
      expect(stored.body).not.toContain('eb-geheim-token');

      context.upstream.respond('/v1/session', () => jsonResponse({ token: 'eb-sessietoken', expiresIn: 3600 }));
      context.upstream.respond('/v1/ledger', () =>
        jsonResponse({ items: [{ id: 12, code: '8000', description: 'Omzet hoog' }], count: 1 }),
      );

      const body = JSON.parse((await runTest('eboekhouden')).body) as TestResult;

      expect(body.ok).toBe(true);
      expect(body.detail).toContain('Omzet hoog');

      // Het API-token gaat alleen naar de sessie-endpoint; daarna reist het
      // sessietoken mee, kaal — zie de kop van eboekhouden.ts over die keuze.
      const session = context.upstream.calls.find((call) => call.url.includes('/v1/session'));
      expect(JSON.parse(session?.body?.toString('utf8') ?? '{}').accessToken).toBe('eb-geheim-token');
      const ledger = context.upstream.calls.find((call) => call.url.includes('/v1/ledger'));
      expect(ledger?.headers['authorization']).toBe('eb-sessietoken');
    });

    it('bewaart het e-Boekhouden-token versleuteld, niet leesbaar in de database', async () => {
      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ secret_box: string }>('SELECT secret_box FROM credentials WHERE name = $1', [
          'eboekhouden-api-token',
        ]),
      );
      expect(row?.secret_box).toBeDefined();
      expect(row?.secret_box).not.toContain('eb-geheim-token');
      // Opslagvorm van de kluis: base64(iv).base64(tag).base64(ciphertext).
      expect(row?.secret_box.split('.')).toHaveLength(3);
    });

    it('vertaalt een geweigerde e-Boekhouden-sessie naar een leesbare reden', async () => {
      context.upstream.respond('/v1/session', () =>
        jsonResponse({ code: 'SECURITY_011', title: 'Onjuiste toegangscode' }, 401),
      );

      const response = await runTest('eboekhouden');
      const body = JSON.parse(response.body) as TestResult;

      expect(response.statusCode).toBe(200);
      expect(body.ok).toBe(false);
      expect(body.message).toContain('verlopen of ingetrokken');
      expect(body.message).not.toContain('eb-geheim-token');
    });

    it('weigert te testen zolang er geen SnelStart-koppelsleutel is', async () => {
      const response = await runTest('snelstart');
      expect(response.statusCode).toBe(409);
      expect(response.body).toContain('nog geen SnelStart-koppelsleutel');
    });

    it('stuurt bij SnelStart zowel het token als onze subscription key mee', async () => {
      await context.app.inject({
        method: 'PUT',
        url: '/api/credentials/snelstart-client-key',
        headers: { authorization: `Bearer ${token}` },
        payload: { value: 'ss-koppelsleutel', kind: 'api_key', description: 'Boekhouding' },
      });

      context.upstream.respond('auth.snelstart.nl/b2b/token', () =>
        jsonResponse({ access_token: 'ss-bearer', expires_in: 3599 }),
      );
      context.upstream.respond('/grootboeken', () => jsonResponse([{ Id: 'g-1', Nummer: 8000, Omschrijving: 'Omzet' }]));

      const body = JSON.parse((await runTest('snelstart')).body) as TestResult;

      expect(body.ok).toBe(true);
      expect(body.detail).toContain('Omzet');

      const tokenCall = context.upstream.calls.find((call) => call.url.includes('/b2b/token'));
      expect(tokenCall?.body?.toString('utf8')).toContain('grant_type=clientkey');
      expect(tokenCall?.body?.toString('utf8')).toContain('ss-koppelsleutel');

      // Zonder de tweede header geeft de Azure-gateway een 401 die op een
      // auth-fout van de klant lijkt.
      const ledgerCall = context.upstream.calls.find((call) => call.url.includes('/grootboeken'));
      expect(ledgerCall?.headers['authorization']).toBe('Bearer ss-bearer');
      expect(ledgerCall?.headers['ocp-apim-subscription-key']).toBe('ss-subscription-key');
    });

    it('laat de sleutel van de ene klant niet bij de andere terechtkomen', async () => {
      const other = await context.createTenant();
      const otherToken = await context.login(other);

      const byId = Object.fromEntries((await list(otherToken)).map((entry) => [entry.id, entry]));
      expect(byId['eboekhouden']?.hasCredential).toBe(false);
      expect(byId['snelstart']?.hasCredential).toBe(false);

      const response = await runTest('eboekhouden', otherToken);
      expect(response.statusCode).toBe(409);
    });

    it('weigert te testen zolang er geen OAuth2-koppeling is', async () => {
      const response = await runTest('moneybird');
      expect(response.statusCode).toBe(409);
      expect(response.body).toContain('Koppel eerst via OAuth2');
    });

    it('kent geen andere connectoren dan die uit de catalogus', async () => {
      const response = await runTest('stripe');
      expect(response.statusCode).toBe(400);
    });

    it('vereist het recht om geheimen te wijzigen', async () => {
      const viewer = await context.app.inject({
        method: 'POST',
        url: '/api/auth/users',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          email: `kijker-${Math.random().toString(36).slice(2, 8)}@test.stroomlijn.local`,
          password: 'Zeer-Lang-Wachtwoord-2026',
          role: 'viewer',
        },
      });
      expect(viewer.statusCode).toBe(201);
      const created = JSON.parse(viewer.body) as { email: string };

      const session = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: created.email, password: 'Zeer-Lang-Wachtwoord-2026' },
      });
      const viewerToken = (JSON.parse(session.body) as { accessToken: string }).accessToken;

      // Lezen mag een viewer niet eens; testen al helemaal niet.
      expect((await runTest('vies', viewerToken)).statusCode).toBe(403);
    });
  });

  describe('Isolatie tussen tenants', () => {
    it('laat de sleutel van de ene klant niet in het overzicht van de andere zien', async () => {
      const other = await context.createTenant();
      const otherToken = await context.login(other);

      const byId = Object.fromEntries((await list(otherToken)).map((entry) => [entry.id, entry]));
      expect(byId['mollie']?.hasCredential).toBe(false);
      expect(byId['mollie']?.status).toBe('not_connected');

      // En de test valt terug op "er is hier niets opgeslagen", niet op de
      // sleutel van de buurman.
      const response = await runTest('mollie', otherToken);
      expect(response.statusCode).toBe(409);
    });
  });
});
