import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string };
  tenant: { id: string; slug: string } | null;
}

/**
 * De oorsprong waarvandaan het dashboard praat.
 *
 * Sinds de refresh-token in een cookie zit, eist `/api/auth/refresh` een
 * `Origin` die op de CORS-allowlist staat — anders kan iedere website een
 * rotatie afdwingen en daarmee de gebruiker uitloggen. `testConfig` zet deze
 * waarde in `STROOMLIJN_CORS_ORIGINS`.
 */
const ORIGIN = 'https://app.stroomlijn.test';

/** De `Set-Cookie`-regels van een antwoord, altijd als lijst. */
function setCookies(response: { headers: Record<string, unknown> }): string[] {
  const kop = response.headers['set-cookie'];
  if (kop === undefined) return [];
  return Array.isArray(kop) ? (kop as string[]) : [String(kop)];
}

/**
 * De refresh-token uit het antwoord vissen.
 *
 * Alleen de test doet dit. De browser doet het niet en de applicatiecode kan het
 * niet — dat is het hele punt van `HttpOnly`.
 */
function refreshCookie(response: { headers: Record<string, unknown> }): string | undefined {
  for (const regel of setCookies(response)) {
    const treffer =
      /^__Secure-stroomlijn_refresh=([^;]*)/.exec(regel) ?? /^stroomlijn_refresh=([^;]*)/.exec(regel);
    if (treffer?.[1] !== undefined && treffer[1] !== '') return treffer[1];
  }
  return undefined;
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

  /** Inloggen, maar met het antwoord erbij zodat de cookies te lezen zijn. */
  async function loginRuw(who: TestTenant = tenant) {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: who.email, password: who.password },
    });
    expect(response.statusCode).toBe(200);
    return response;
  }

  /** Een verversing met een meegegeven cookie, zoals een browser hem stuurt. */
  // `null` betekent "stuur geen Origin mee". Niet `undefined`: dat activeert in
  // JavaScript juist de standaardwaarde, en dan toetst de test het tegenovergestelde
  // van wat er staat — wat hier ook precies gebeurd is.
  async function ververs(cookie: string | undefined, origin: string | null = ORIGIN) {
    return context.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: {
        ...(origin === null ? {} : { origin }),
        ...(cookie === undefined ? {} : { cookie: `__Secure-stroomlijn_refresh=${cookie}` }),
      },
    });
  }

  it('logt in en levert een access-token in de body en de refresh-token in een cookie', async () => {
    const response = await loginRuw();
    const body = JSON.parse(response.body) as LoginResponse;
    expect(body.accessToken.split('.')).toHaveLength(3);
    expect(body.tenant?.id).toBe(tenant.id);
    expect(body.user.role).toBe('owner');

    // De refresh-token staat níét in de body. Zou hij er wel in staan, dan kon
    // JavaScript hem alsnog oppikken en opslaan, en was de hele verhuizing naar
    // een cookie voor niets.
    expect(response.body).not.toContain('refreshToken');
    expect(refreshCookie(response)?.length ?? 0).toBeGreaterThan(20);
  });

  describe('De refresh-token is niet bij JavaScript te krijgen', () => {
    it('zet hem als HttpOnly, Secure, SameSite=Strict en alleen op /api/auth', async () => {
      const response = await loginRuw();
      const regel = setCookies(response).find((r) => r.startsWith('__Secure-stroomlijn_refresh='));
      expect(regel).toBeDefined();

      /*
       * Op de losse attributen toetsen en niet op de hele regel.
       *
       * `expect(regel).toContain('Secure')` slaagde ook zónder het attribuut,
       * want de naam is `__Secure-stroomlijn_refresh` en daar staat het woord
       * al in. De mutatie die `Secure` weghaalde kwam er ongemerkt doorheen.
       * Nu wordt de regel opgeknipt en wordt er per attribuut gekeken.
       */
      const attributen = (regel as string).split(';').map((deel) => deel.trim());

      // Elk van deze vier doet zijn eigen werk; zie refreshCookie.ts.
      expect(attributen).toContain('HttpOnly');
      expect(attributen).toContain('Secure');
      expect(attributen).toContain('SameSite=Strict');
      expect(attributen).toContain('Path=/api/auth');
      // Geen Domain: het cookie hoort bij precies deze host en niet bij elk
      // subdomein dat er ooit bij komt.
      expect(attributen.some((a) => a.startsWith('Domain='))).toBe(false);
      // En een levensduur, want zonder Max-Age is het een sessiecookie dat bij
      // het sluiten van de browser verdwijnt — dan is elke ochtend opnieuw
      // inloggen.
      expect(attributen.some((a) => /^Max-Age=[1-9]/.test(a))).toBe(true);
    });

    it('gebruikt de __Secure-prefix, die de browser laat controleren op Secure', async () => {
      const response = await loginRuw();
      expect(setCookies(response).some((r) => r.startsWith('__Secure-'))).toBe(true);
    });
  });

  describe('CSRF op de verversing', () => {
    it('weigert een verversing zonder Origin', async () => {
      const response = await loginRuw();
      const uitkomst = await ververs(refreshCookie(response), null);
      // Geen Origin betekent geen browser, en dit endpoint bedient niets anders.
      expect(uitkomst.statusCode).toBe(403);
    });

    it('weigert een verversing vanaf een vreemde site — de CORS-laag komt eerst', async () => {
      /*
       * Dit is de aanval: kwaad.nl laat de browser verversen, de rotatie maakt
       * de token van het echte tabblad ongeldig, en de diefstaldetectie gooit
       * de gebruiker er vervolgens overal uit.
       *
       * **En hij wordt hier niet tegengehouden door de controle in de route.**
       * De CORS-allowlist in `app.ts` weigert een onbekende Origin al met een
       * 403 voordat de handler draait. Dat is gemeten: met de allowlistcontrole
       * in `origineIsToegestaan` uitgeschakeld bleef deze test groen.
       *
       * Dat staat hier omdat een test die twee lagen tegelijk dekt en er één
       * noemt, de indruk wekt dat de andere getoetst is. De melding verraadt
       * welke laag antwoordde, dus die wordt hier vastgelegd.
       */
      const response = await loginRuw();
      const uitkomst = await ververs(refreshCookie(response), 'https://kwaad.nl');
      expect(uitkomst.statusCode).toBe(403);
      expect(uitkomst.body).toContain('CORS-allowlist');
    });

    it('laat een verzoek zonder Origin door de CORS-laag, en dáárom controleert de route zelf', async () => {
      /*
       * De reden dat `origineIsToegestaan` bestaat naast CORS.
       *
       * De CORS-hook laat een verzoek zonder `Origin` bewust door: dat is
       * server-naar-server verkeer en valt buiten het CORS-model. Voor de
       * meeste endpoints klopt dat. Voor dit endpoint niet — de sleutel is een
       * browsercookie, dus er ís geen legitieme aanroeper zonder Origin.
       *
       * Deze test bewijst de eerste helft: een ander endpoint zonder Origin
       * komt gewoon binnen. De test hierboven bewijst de tweede: op
       * `/api/auth/refresh` wordt datzelfde verzoek geweigerd.
       */
      const sessie = JSON.parse((await loginRuw()).body) as LoginResponse;
      const zonderOrigin = await context.app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${sessie.accessToken}` },
      });
      expect(zonderOrigin.statusCode).toBe(200);
    });

    it('laat de eigen oorsprong wel door', async () => {
      const response = await loginRuw();
      const uitkomst = await ververs(refreshCookie(response), ORIGIN);
      expect(uitkomst.statusCode).toBe(200);
    });

    it('weigert een verversing zonder cookie, ook met de juiste Origin', async () => {
      const uitkomst = await ververs(undefined, ORIGIN);
      expect(uitkomst.statusCode).toBe(401);
    });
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
    const eerste = await loginRuw();
    const eersteCookie = refreshCookie(eerste);
    const response = await ververs(eersteCookie);
    expect(response.statusCode).toBe(200);

    const tweedeCookie = refreshCookie(response);
    expect(tweedeCookie).toBeDefined();
    expect(tweedeCookie).not.toBe(eersteCookie);
    // En de nieuwe access-token komt gewoon in de body — die mag JavaScript wel
    // zien, want hij leeft een kwartier.
    expect((JSON.parse(response.body) as LoginResponse).accessToken.split('.')).toHaveLength(3);
  });

  it('trekt alle sessies in wanneer een ingeleverde refresh-token opnieuw wordt gebruikt', async () => {
    const victim = await context.createTenant();
    const eerste = refreshCookie(await loginRuw(victim));
    const geroteerd = await ververs(eerste);
    const tweede = refreshCookie(geroteerd);
    expect(tweede).toBeDefined();

    // De aanvaller gebruikt de al ingeleverde token.
    const herhaling = await ververs(eerste);
    expect(herhaling.statusCode).toBe(401);

    // Gevolg: ook de rechtmatige, net uitgegeven token is nu waardeloos. Dit is
    // de reden dat de CSRF-controle hierboven bestaat — zonder die controle kan
    // een vreemde site deze keten van buitenaf in gang zetten.
    const daarna = await ververs(tweede);
    expect(daarna.statusCode).toBe(401);
  });

  it('wist het cookie bij uitloggen', async () => {
    const sessie = await loginRuw();
    const body = JSON.parse(sessie.body) as LoginResponse;

    const uit = await context.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${body.accessToken}`, origin: ORIGIN },
    });
    expect(uit.statusCode).toBe(204);

    // Max-Age=0 op hetzelfde pad; een ander pad zou niets verwijderen.
    const regels = setCookies(uit);
    expect(regels.some((r) => r.includes('stroomlijn_refresh=') && r.includes('Max-Age=0'))).toBe(true);
    expect(regels.every((r) => !r.includes('Path=/api/auth') || r.includes('Max-Age=0'))).toBe(true);
  });

  it('wist het cookie ook wanneer de token niet meer bestaat', async () => {
    // Een dode token die blijft staan, levert bij elke pagina-lading dezelfde
    // fout op en er is niets wat de gebruiker eraan kan doen.
    const uitkomst = await ververs('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(uitkomst.statusCode).toBe(401);
    expect(setCookies(uitkomst).some((r) => r.includes('Max-Age=0'))).toBe(true);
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
      // De body draagt de token niet meer; het cookie wel.
      expect(created.body).not.toContain('refreshToken');

      const cookie = refreshCookie(created);
      expect(cookie).toBeDefined();
      const refreshed = await ververs(cookie);
      expect(refreshed.statusCode).toBe(200);
      expect(refreshCookie(refreshed)).not.toBe(cookie);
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
