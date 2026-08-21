import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string };
  tenant: { id: string; slug: string } | null;
}

describe.skipIf(!DATABASE_AVAILABLE)('Authenticatie en sessiebeheer', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    other = await context.createTenant();
  });

  afterAll(async () => {
    await context.close();
  });

  async function login(who: TestTenant = tenant): Promise<LoginResponse> {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: who.email, password: who.password },
    });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body) as LoginResponse;
  }

  it('logt in en levert een access- en refresh-token', async () => {
    const body = await login();
    expect(body.accessToken.split('.')).toHaveLength(3);
    expect(body.refreshToken.length).toBeGreaterThan(20);
    expect(body.tenant?.id).toBe(tenant.id);
    expect(body.user.role).toBe('owner');
  });

  it('geeft bij een fout wachtwoord dezelfde melding als bij een onbekend adres', async () => {
    const wrongPassword = await context.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: tenant.email, password: 'volstrekt-verkeerd-wachtwoord' },
    });
    const unknownUser = await context.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bestaat.niet@test.local', password: 'volstrekt-verkeerd-wachtwoord' },
    });

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect((JSON.parse(wrongPassword.body) as { error: { message: string } }).error.message).toBe(
      (JSON.parse(unknownUser.body) as { error: { message: string } }).error.message,
    );
  });

  it('weigert een verzoek zonder token', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/workflows' });
    expect(response.statusCode).toBe(401);
  });

  it('weigert een token met een geknoeide handtekening', async () => {
    const { accessToken } = await login();
    const parts = accessToken.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${'A'.repeat((parts[2] ?? '').length)}`;
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/workflows',
      headers: { authorization: `Bearer ${tampered}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('koppelt de aanvraag aan de tenant uit het token, niet aan een header', async () => {
    const mine = await login();
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: {
        authorization: `Bearer ${mine.accessToken}`,
        // Een poging om via headers een andere tenant af te dwingen.
        'x-tenant-id': other.id,
      },
    });
    const body = JSON.parse(response.body) as { tenant: { id: string } };
    expect(body.tenant.id).toBe(tenant.id);
  });

  it('rouleert de refresh-token bij elk gebruik', async () => {
    const first = await login();
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: first.refreshToken },
    });
    expect(response.statusCode).toBe(200);
    const second = JSON.parse(response.body) as LoginResponse;
    expect(second.refreshToken).not.toBe(first.refreshToken);
  });

  it('trekt alle sessies in wanneer een ingeleverde refresh-token opnieuw wordt gebruikt', async () => {
    const victim = await context.createTenant();
    const first = await login(victim);
    const rotated = await context.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: first.refreshToken },
    });
    const second = JSON.parse(rotated.body) as LoginResponse;

    // De aanvaller gebruikt de al ingeleverde token.
    const replay = await context.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: first.refreshToken },
    });
    expect(replay.statusCode).toBe(401);

    // Gevolg: ook de rechtmatige, net uitgegeven token is nu waardeloos.
    const afterwards = await context.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: second.refreshToken },
    });
    expect(afterwards.statusCode).toBe(401);
  });

  it('maakt het access-token direct waardeloos na uitloggen', async () => {
    const session = await login();
    const before = await context.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    expect(before.statusCode).toBe(200);

    await context.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${session.accessToken}` },
    });

    const after = await context.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    expect(after.statusCode).toBe(401);
  });

  describe('API-sleutels', () => {
    it('geeft de sleutel één keer terug en werkt daarna als authenticatie', async () => {
      const session = await login();
      const created = await context.app.inject({
        method: 'POST',
        url: '/api/auth/api-keys',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { name: 'CI-koppeling', scopes: ['workflows:read'] },
      });
      expect(created.statusCode).toBe(201);
      const key = JSON.parse(created.body) as { token: string; prefix: string; id: string };
      expect(key.token.startsWith(`${key.prefix}_`)).toBe(true);

      const used = await context.app.inject({
        method: 'GET',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${key.token}` },
      });
      expect(used.statusCode).toBe(200);

      // Het bewaarde overzicht bevat het geheim niet.
      const listed = await context.app.inject({
        method: 'GET',
        url: '/api/auth/api-keys',
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(listed.body).not.toContain(key.token);
    });

    it('houdt zich aan de toegekende rechten', async () => {
      const session = await login();
      const created = await context.app.inject({
        method: 'POST',
        url: '/api/auth/api-keys',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { name: 'Alleen lezen', scopes: ['workflows:read'] },
      });
      const key = (JSON.parse(created.body) as { token: string }).token;

      const forbidden = await context.app.inject({
        method: 'GET',
        url: '/api/credentials',
        headers: { authorization: `Bearer ${key}` },
      });
      expect(forbidden.statusCode).toBe(403);
    });

    it('weigert een ingetrokken sleutel', async () => {
      const session = await login();
      const created = await context.app.inject({
        method: 'POST',
        url: '/api/auth/api-keys',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { name: 'Tijdelijk' },
      });
      const key = JSON.parse(created.body) as { token: string; id: string };

      await context.app.inject({
        method: 'DELETE',
        url: `/api/auth/api-keys/${key.id}`,
        headers: { authorization: `Bearer ${session.accessToken}` },
      });

      const after = await context.app.inject({
        method: 'GET',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${key.token}` },
      });
      expect(after.statusCode).toBe(401);
    });

    it('weigert een sleutel met onbekende rechten bij het aanmaken', async () => {
      const session = await login();
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/auth/api-keys',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { name: 'Te veel', scopes: ['alles:mag'] },
      });
      expect(response.statusCode).toBe(400);
    });
  });

  describe('CORS-allowlist', () => {
    it('staat een origin van de lijst toe', async () => {
      const response = await context.app.inject({
        method: 'OPTIONS',
        url: '/api/health',
        headers: {
          origin: 'https://app.stroomlijn.test',
          'access-control-request-method': 'GET',
        },
      });
      expect(response.headers['access-control-allow-origin']).toBe('https://app.stroomlijn.test');
    });

    it('weerkaatst een onbekende origin niet', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { origin: 'https://kwaadaardig.example' },
      });
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('staat server-naar-server verkeer zonder Origin toe', async () => {
      const response = await context.app.inject({ method: 'GET', url: '/api/health' });
      expect(response.statusCode).toBe(200);
    });
  });

  describe('Brute-force-rem', () => {
    it('sluit het account af na te veel mislukte pogingen', async () => {
      const victim = await context.createTenant();
      for (let attempt = 0; attempt < context.config.maxFailedLogins; attempt += 1) {
        const response = await context.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: victim.email, password: 'fout-wachtwoord-hier' },
        });
        expect(response.statusCode).toBe(401);
      }

      // Zelfs mét het juiste wachtwoord blijft het slot dicht.
      const afterLock = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: victim.email, password: victim.password },
      });
      expect(afterLock.statusCode).toBe(429);
      expect((JSON.parse(afterLock.body) as { error: { code: string } }).error.code).toBe('account_locked');
    });

    it('begrenst het aantal inlogpogingen per minuut', async () => {
      const limited = await createTestContext({ authRateLimitPerMinute: 3 });
      try {
        const who = await limited.createTenant();
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await limited.app.inject({
            method: 'POST',
            url: '/api/auth/login',
            payload: { email: who.email, password: 'fout' },
          });
          statuses.push(response.statusCode);
        }
        expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0);
      } finally {
        await limited.close();
      }
    });
  });

  describe('Beveiligingsheaders', () => {
    it('zet nosniff, no-referrer en DENY op elk antwoord', async () => {
      const response = await context.app.inject({ method: 'GET', url: '/api/health' });
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['x-frame-options']).toBe('DENY');
    });
  });

  describe('Registratie van een nieuwe omgeving', () => {
    /** Tenants die deze tests via de API aanmaken; opruimen doen we zelf. */
    const registered: string[] = [];

    afterAll(async () => {
      for (const tenantId of registered) {
        await context.database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenantId]));
      }
    });

    async function register(payload: Record<string, unknown>) {
      const response = await context.app.inject({ method: 'POST', url: '/api/auth/register', payload });
      if (response.statusCode === 201) {
        registered.push((JSON.parse(response.body) as LoginResponse).tenant?.id as string);
      }
      return response;
    }

    function uniqueEmail(): string {
      return `nieuw-${Math.random().toString(36).slice(2, 10)}@test.stroomlijn.local`;
    }

    /**
     * De tests draaien tegen een gedeelde database die ook echte omgevingen
     * bevat. Een vaste bedrijfsnaam zou botsen met wat er al staat en dan een
     * slug met `-2` opleveren; een eigen naam per test houdt de verwachting
     * onafhankelijk van wat er toevallig in de database zit.
     */
    function uniqueCompany(): string {
      return `Testbedrijf ${Math.random().toString(36).slice(2, 8)}`;
    }

    it('maakt tenant en eigenaar aan en logt direct in', async () => {
      const email = uniqueEmail();
      const companyName = uniqueCompany();
      const response = await register({
        companyName,
        email,
        password: 'Zeer-Lang-Wachtwoord-2026',
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body) as LoginResponse;
      expect(body.user.email).toBe(email);
      expect(body.user.role).toBe('owner');
      expect(body.tenant?.slug).toBe(companyName.toLowerCase().replace(' ', '-'));
      expect(body.accessToken.split('.')).toHaveLength(3);

      // Het teruggegeven access-token moet meteen bruikbaar zijn: dat is het
      // hele punt van direct inloggen na registratie.
      const me = await context.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${body.accessToken}` },
      });
      expect(me.statusCode).toBe(200);
      expect((JSON.parse(me.body) as { tenant: { name: string } }).tenant.name).toBe(companyName);
    });

    it('geeft een tweede bedrijf met dezelfde naam een eigen slug', async () => {
      const companyName = uniqueCompany();
      const first = await register({
        companyName,
        email: uniqueEmail(),
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      const second = await register({
        companyName,
        email: uniqueEmail(),
        password: 'Zeer-Lang-Wachtwoord-2026',
      });

      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      const slugA = (JSON.parse(first.body) as LoginResponse).tenant?.slug;
      const slugB = (JSON.parse(second.body) as LoginResponse).tenant?.slug;
      expect(slugA).toBe(companyName.toLowerCase().replace(' ', '-'));
      expect(slugB).toBe(`${slugA as string}-2`);
    });

    it('maakt een bruikbare slug van accenten en leestekens', async () => {
      const suffix = Math.random().toString(36).slice(2, 8);
      const response = await register({
        companyName: `Café 't Hoekje & Zn. ${suffix}`,
        email: uniqueEmail(),
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      expect(response.statusCode).toBe(201);
      expect((JSON.parse(response.body) as LoginResponse).tenant?.slug).toBe(`cafe-t-hoekje-zn-${suffix}`);
    });

    it('weigert een e-mailadres dat al bij een omgeving hoort', async () => {
      const response = await register({
        companyName: uniqueCompany(),
        email: tenant.email,
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      expect(response.statusCode).toBe(409);
      expect((JSON.parse(response.body) as { error: { code: string } }).error.code).toBe('conflict');
    });

    it('weigert een te kort wachtwoord zonder iets aan te maken', async () => {
      const email = uniqueEmail();
      const companyName = uniqueCompany();
      const response = await register({ companyName, email, password: 'kort' });
      expect(response.statusCode).toBe(400);
      expect((JSON.parse(response.body) as { error: { code: string } }).error.code).toBe('weak_password');

      // En het adres is daarna nog gewoon vrij.
      const retry = await register({ companyName, email, password: 'Zeer-Lang-Wachtwoord-2026' });
      expect(retry.statusCode).toBe(201);
    });

    it('weigert een onvolledig of ongeldig formulier', async () => {
      const withoutCompany = await register({ email: uniqueEmail(), password: 'Zeer-Lang-Wachtwoord-2026' });
      const badEmail = await register({
        companyName: uniqueCompany(),
        email: 'geen-adres',
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      expect(withoutCompany.statusCode).toBe(400);
      expect(badEmail.statusCode).toBe(400);
    });

    it('levert een refresh-token op die meteen te verzilveren is', async () => {
      const created = await register({
        companyName: uniqueCompany(),
        email: uniqueEmail(),
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      const body = JSON.parse(created.body) as LoginResponse;

      const refreshed = await context.app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        payload: { refreshToken: body.refreshToken },
      });
      expect(refreshed.statusCode).toBe(200);
      const next = JSON.parse(refreshed.body) as LoginResponse;
      expect(next.refreshToken).not.toBe(body.refreshToken);
    });

    it('houdt de nieuwe omgeving gescheiden van bestaande tenants', async () => {
      const created = await register({
        companyName: uniqueCompany(),
        email: uniqueEmail(),
        password: 'Zeer-Lang-Wachtwoord-2026',
      });
      const body = JSON.parse(created.body) as LoginResponse;

      // De verse eigenaar mag niets van een andere tenant zien.
      const workflows = await context.app.inject({
        method: 'GET',
        url: '/api/workflows',
        headers: { authorization: `Bearer ${body.accessToken}` },
      });
      expect(workflows.statusCode).toBe(200);
      expect(JSON.parse(workflows.body)).toEqual([]);
      expect(body.tenant?.id).not.toBe(other.id);
    });
  });

  /**
   * Een origin buiten de allowlist wordt geweigerd — met een leesbare 403.
   *
   * Aanleiding, gemeten op 2026-08-20 tijdens de browserdoorloop van fase 11:
   * een inlogpoging vanaf een origin die niet in `STROOMLIJN_CORS_ORIGINS`
   * stond, leverde **500 "Er ging intern iets mis"** op. De weigering zelf was
   * juist — de beveiliging was nooit in het geding — maar de melding wees
   * nergens heen. Wie na een deploy de verkeerde origin heeft ingesteld, zoekt
   * dan in de verkeerde hoek: dit lijkt een storing en het is configuratie.
   *
   * De test toetst allebei de kanten, want alleen de foutkant zou ook groen zijn
   * als CORS per ongeluk helemaal uitstond.
   */
  describe('CORS', () => {
    it('laat een origin van de allowlist door', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'https://app.stroomlijn.test' },
        payload: { email: tenant.email, password: tenant.password },
      });
      expect(response.statusCode).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('https://app.stroomlijn.test');
    });

    it('weigert een onbekende origin met 403 en zegt waar het aan ligt', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: 'https://kwaadaardig.example' },
        payload: { email: tenant.email, password: tenant.password },
      });

      expect(response.statusCode).toBe(403);
      const body = JSON.parse(response.body) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('forbidden');
      // De melding moet naar de oorzaak wijzen, niet naar "er ging iets mis".
      expect(body.error.message).toContain('STROOMLIJN_CORS_ORIGINS');
      // En hij mag de origin niet alsnog toestaan.
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
