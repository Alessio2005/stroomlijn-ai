import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { vaultAad } from '../src/security/vault.js';
import {
  createTestContext,
  DATABASE_AVAILABLE,
  jsonResponse,
  type TestContext,
  type TestTenant,
} from './setup.js';

/**
 * Het OAuth2-credentialsysteem.
 *
 * De kern van wat hier bewezen wordt: tokens liggen versleuteld en aan hun
 * tenant gebonden, verversen gebeurt automatisch, providers die hun
 * refresh-token roteren worden correct afgehandeld, en de motor krijgt het
 * klanttoken nooit te zien — dat wordt pas in de uitgaande call ingevoegd.
 */
describe.skipIf(!DATABASE_AVAILABLE)('OAuth2-koppelingen', () => {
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

  function stubMoneybird(options: { accessToken: string; refreshToken?: string; expiresIn?: number }): void {
    context.upstream.respond('moneybird.com/oauth/token', () =>
      jsonResponse({
        access_token: options.accessToken,
        refresh_token: options.refreshToken,
        token_type: 'bearer',
        expires_in: options.expiresIn,
        scope: 'sales_invoices documents',
      }),
    );
    context.upstream.respond('/api/v2/administrations.json', () =>
      jsonResponse([{ id: '123456789', name: 'Demo Administratie', currency: 'EUR' }]),
    );
  }

  async function connect(provider = 'moneybird', label = 'Boekhouding'): Promise<string> {
    const authorize = await context.app.inject({
      method: 'POST',
      url: `/api/oauth/${provider}/authorize`,
      headers: { authorization: `Bearer ${token}` },
      payload: { label },
    });
    expect(authorize.statusCode).toBe(200);
    const { authorizationUrl } = JSON.parse(authorize.body) as { authorizationUrl: string };
    const state = new URL(authorizationUrl).searchParams.get('state');
    expect(state).not.toBeNull();

    const callback = await context.app.inject({
      method: 'GET',
      url: `/api/oauth/callback/${provider}?code=auth-code-123&state=${encodeURIComponent(state as string)}`,
    });
    expect(callback.statusCode).toBe(200);
    return state as string;
  }

  async function connections(): Promise<
    readonly { id: string; provider: string; label: string; status: string; externalAccountId: string | null }[]
  > {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/oauth/connections',
      headers: { authorization: `Bearer ${token}` },
    });
    return JSON.parse(response.body) as never;
  }

  it('bouwt een autorisatie-URL met alle verplichte parameters', async () => {
    const response = await context.app.inject({
      method: 'POST',
      url: '/api/oauth/moneybird/authorize',
      headers: { authorization: `Bearer ${token}` },
      payload: { label: 'Boekhouding' },
    });
    expect(response.statusCode).toBe(200);
    const url = new URL((JSON.parse(response.body) as { authorizationUrl: string }).authorizationUrl);

    expect(url.origin + url.pathname).toBe('https://moneybird.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('mb-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://app.stroomlijn.test/api/oauth/callback/moneybird',
    );
    expect((url.searchParams.get('state') ?? '').length).toBeGreaterThan(20);
  });

  it('wisselt de code in en ontdekt de administratie', async () => {
    stubMoneybird({ accessToken: 'mb-access-1', refreshToken: 'mb-refresh-1' });
    await connect('moneybird', 'Boekhouding');

    const list = await connections();
    const connection = list.find((entry) => entry.label === 'Boekhouding');
    expect(connection?.provider).toBe('moneybird');
    expect(connection?.status).toBe('connected');
    expect(connection?.externalAccountId).toBe('123456789');
  });

  it('stuurt client_id en client_secret mee naar het token-endpoint', async () => {
    stubMoneybird({ accessToken: 'mb-access-2', refreshToken: 'mb-refresh-2' });
    const before = context.upstream.calls.length;
    await connect('moneybird', 'Tweede administratie');

    const call = context.upstream.calls
      .slice(before)
      .find((entry) => entry.url.includes('moneybird.com/oauth/token'));
    const body = new URLSearchParams(call?.body?.toString('utf8') ?? '');
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('auth-code-123');
    expect(body.get('client_id')).toBe('mb-client-id');
    expect(body.get('client_secret')).toBe('mb-client-secret');
    expect(body.get('redirect_uri')).toBe('https://app.stroomlijn.test/api/oauth/callback/moneybird');
  });

  it('bewaart tokens versleuteld met AES-256-GCM en niet in leesbare vorm', async () => {
    stubMoneybird({ accessToken: 'geheim-access-token-xyz', refreshToken: 'geheim-refresh-token-xyz' });
    await connect('moneybird', 'Versleuteld');

    const rows = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ id: string; access_token_box: string; refresh_token_box: string | null }>(
        "SELECT id, access_token_box, refresh_token_box FROM oauth_connections WHERE label = 'Versleuteld'",
      ),
    );
    const row = rows[0];
    expect(row).toBeDefined();

    // Opslagformaat iv.tag.ciphertext met de voorgeschreven maten.
    const parts = (row?.access_token_box ?? '').split('.');
    expect(parts).toHaveLength(3);
    expect(Buffer.from(parts[0] as string, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[1] as string, 'base64')).toHaveLength(16);

    // Het geheim staat nergens leesbaar in de rij.
    expect(row?.access_token_box).not.toContain('geheim-access-token-xyz');
    expect(row?.refresh_token_box).not.toContain('geheim-refresh-token-xyz');

    // En het is alleen te openen met de juiste tenant-context.
    const plaintext = context.services.vault.decrypt(
      row?.access_token_box ?? '',
      vaultAad(tenant.id, 'oauth-access', 'moneybird'),
    );
    expect(plaintext).toBe('geheim-access-token-xyz');
    expect(() =>
      context.services.vault.decrypt(
        row?.access_token_box ?? '',
        vaultAad('00000000-0000-0000-0000-000000000000', 'oauth-access', 'moneybird'),
      ),
    ).toThrowError();
  });

  it('accepteert een state maar één keer', async () => {
    stubMoneybird({ accessToken: 'mb-access-3', refreshToken: 'mb-refresh-3' });
    const state = await connect('moneybird', 'Eenmalig');

    const replay = await context.app.inject({
      method: 'GET',
      url: `/api/oauth/callback/moneybird?code=auth-code-123&state=${encodeURIComponent(state)}`,
    });
    expect(replay.statusCode).toBe(400);
    expect(replay.body).toContain('verlopen of al gebruikt');
  });

  it('weigert een verzonnen state', async () => {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/oauth/callback/moneybird?code=x&state=zelf-verzonnen-state',
    });
    expect(response.statusCode).toBe(400);
  });

  it('toont een nette melding wanneer de klant de autorisatie afbreekt', async () => {
    const response = await context.app.inject({
      method: 'GET',
      url: '/api/oauth/callback/moneybird?error=access_denied&error_description=Geweigerd',
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('afgebroken');
  });

  describe('Verversen', () => {
    it('ververst een verlopen token automatisch en slaat de nieuwe op', async () => {
      stubMoneybird({ accessToken: 'oud-token', refreshToken: 'refresh-a', expiresIn: 3600 });
      await connect('moneybird', 'Auto-refresh');
      const list = await connections();
      const connectionId = list.find((entry) => entry.label === 'Auto-refresh')?.id as string;

      // Zet het token in het verleden, zodat de volgende aanroep moet verversen.
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute("UPDATE oauth_connections SET expires_at = now() - interval '1 hour' WHERE id = $1", [
          connectionId,
        ]),
      );

      stubMoneybird({ accessToken: 'vers-token', refreshToken: 'refresh-b', expiresIn: 3600 });
      const result = await context.services.oauth.getAccessToken(tenant.id, connectionId);
      expect(result.accessToken).toBe('vers-token');

      const stored = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ access_token_box: string }>('SELECT access_token_box FROM oauth_connections WHERE id = $1', [
          connectionId,
        ]),
      );
      expect(
        context.services.vault.decrypt(
          stored[0]?.access_token_box ?? '',
          vaultAad(tenant.id, 'oauth-access', 'moneybird'),
        ),
      ).toBe('vers-token');
    });

    it('gebruikt een nog geldig token zonder te verversen', async () => {
      stubMoneybird({ accessToken: 'nog-geldig', refreshToken: 'refresh-c', expiresIn: 3600 });
      await connect('moneybird', 'Nog geldig');
      const connectionId = (await connections()).find((entry) => entry.label === 'Nog geldig')?.id as string;

      const before = context.upstream.calls.filter((call) => call.url.includes('/oauth/token')).length;
      const result = await context.services.oauth.getAccessToken(tenant.id, connectionId);
      const after = context.upstream.calls.filter((call) => call.url.includes('/oauth/token')).length;

      expect(result.accessToken).toBe('nog-geldig');
      expect(after).toBe(before);
    });

    it('slaat de geroteerde refresh-token van Exact Online op', async () => {
      context.upstream.respond('exactonline.nl/api/oauth2/token', () =>
        jsonResponse({
          access_token: 'eo-access-1',
          refresh_token: 'eo-refresh-ROTATIE-1',
          token_type: 'bearer',
          expires_in: 600,
        }),
      );
      context.upstream.respond('/api/v1/current/Me', () =>
        jsonResponse({ d: { results: [{ UserID: 'u1', CurrentDivision: 3010101 }] } }),
      );

      await connect('exactonline', 'Exact administratie');
      const connectionId = (await connections()).find((entry) => entry.label === 'Exact administratie')
        ?.id as string;

      context.upstream.respond('exactonline.nl/api/oauth2/token', () =>
        jsonResponse({
          access_token: 'eo-access-2',
          refresh_token: 'eo-refresh-ROTATIE-2',
          token_type: 'bearer',
          expires_in: 600,
        }),
      );
      await context.services.oauth.refresh(tenant.id, connectionId);

      const stored = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ refresh_token_box: string }>('SELECT refresh_token_box FROM oauth_connections WHERE id = $1', [
          connectionId,
        ]),
      );
      const refreshToken = context.services.vault.decrypt(
        stored[0]?.refresh_token_box ?? '',
        vaultAad(tenant.id, 'oauth-refresh', 'exactonline'),
      );
      // De oude refresh-token is bij Exact per direct dood; hij mag hier niet
      // meer staan.
      expect(refreshToken).toBe('eo-refresh-ROTATIE-2');
    });

    it('markeert de koppeling als verlopen wanneer verversen faalt', async () => {
      stubMoneybird({ accessToken: 'gaat-stuk', refreshToken: 'refresh-d', expiresIn: 3600 });
      await connect('moneybird', 'Kapotte koppeling');
      const connectionId = (await connections()).find((entry) => entry.label === 'Kapotte koppeling')
        ?.id as string;

      context.upstream.respond('moneybird.com/oauth/token', () =>
        jsonResponse({ error: 'invalid_grant', error_description: 'refresh token ingetrokken' }, 400),
      );

      await expect(context.services.oauth.refresh(tenant.id, connectionId)).rejects.toThrowError(/invalid_grant/);

      const list = await connections();
      expect(list.find((entry) => entry.id === connectionId)?.status).toBe('expired');
    });
  });

  describe('Token-injectie richting de motor', () => {
    let connectionId: string;

    beforeAll(async () => {
      stubMoneybird({ accessToken: 'injectie-token', refreshToken: 'refresh-e', expiresIn: 3600 });
      await connect('moneybird', 'Proxy-koppeling');
      connectionId = (await connections()).find((entry) => entry.label === 'Proxy-koppeling')?.id as string;
    });

    /**
     * Deze test toetste dat het Control Plane een servicesleutel aanmaakte in
     * een externe motor, en dat het klanttoken daar níet in terechtkwam. Die
     * motor is in Fase 6 verwijderd (DEC-008); de route bestaat nog en zegt nu
     * expliciet dat er niets te koppelen valt.
     *
     * De eigenschap die de oude test bewaakte is niet vervallen maar verplaatst:
     * dat het klanttoken pas op de uitgaande call verschijnt, staat in de test
     * hieronder. Die is dus wat er van deze assertie overblijft.
     */
    it('meldt dat koppelen aan een externe motor niet meer bestaat', async () => {
      const response = await context.app.inject({
        method: 'POST',
        url: `/api/oauth/connections/${connectionId}/link-engine`,
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(410);
      const body = JSON.parse(response.body) as {
        error: { code: string; message: string };
        proxyBaseUrl: string;
      };
      expect(body.error.code).toBe('engine_link_not_needed');
      expect(body.proxyBaseUrl).toContain(`/internal/connectors/${connectionId}`);
      // En er is geen enkele poging gedaan om ergens een credential te maken.
      expect(context.upstream.calls.some((call) => call.url.includes('/credentials'))).toBe(false);
    });

    it('voegt het access token pas toe op de uitgaande call', async () => {
      context.upstream.respond('moneybird.com/api/v2/123456789/contacts.json', () => jsonResponse([]));

      const response = await context.app.inject({
        method: 'GET',
        url: `/internal/connectors/${connectionId}/contacts.json`,
        headers: { 'x-stroomlijn-internal-token': context.config.internalToken },
      });
      expect(response.statusCode).toBe(200);

      const outbound = context.upstream.calls.filter((call) => call.url.includes('/contacts.json')).at(-1);
      expect(outbound?.url).toBe('https://moneybird.com/api/v2/123456789/contacts.json');
      expect(outbound?.headers['authorization']).toBe('bearer injectie-token');
    });

    it('weigert de proxy zonder geldig servicetoken', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: `/internal/connectors/${connectionId}/contacts.json`,
        headers: { 'x-stroomlijn-internal-token': 'fout-token' },
      });
      expect(response.statusCode).toBe(401);
    });

    it('weigert de proxy zonder enige header', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: `/internal/connectors/${connectionId}/contacts.json`,
      });
      expect(response.statusCode).toBe(401);
    });
  });

  describe('Isolatie tussen tenants', () => {
    it('toont de koppelingen van een andere tenant niet', async () => {
      const other = await context.createTenant();
      const otherToken = await context.login(other);

      const response = await context.app.inject({
        method: 'GET',
        url: '/api/oauth/connections',
        headers: { authorization: `Bearer ${otherToken}` },
      });
      expect(JSON.parse(response.body)).toEqual([]);
    });

    it('laat een andere tenant een koppeling niet verversen of verwijderen', async () => {
      const list = await connections();
      const connectionId = list[0]?.id as string;
      const other = await context.createTenant();
      const otherToken = await context.login(other);

      const refresh = await context.app.inject({
        method: 'POST',
        url: `/api/oauth/connections/${connectionId}/refresh`,
        headers: { authorization: `Bearer ${otherToken}` },
      });
      const remove = await context.app.inject({
        method: 'DELETE',
        url: `/api/oauth/connections/${connectionId}`,
        headers: { authorization: `Bearer ${otherToken}` },
      });

      expect(refresh.statusCode).toBe(404);
      expect(remove.statusCode).toBe(404);
    });
  });
});
