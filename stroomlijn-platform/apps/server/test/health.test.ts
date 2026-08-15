import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { pingRedis } from '../src/health.js';
import { createTestContext, DATABASE_AVAILABLE, jsonResponse, type TestContext } from './setup.js';

/**
 * De diepe gezondheidscontrole.
 *
 * Deze route is wat het opstartscript afwacht voordat het de browser opent, en
 * wat de Systeemstatus-pagina toont. Twee dingen moeten daarom kloppen: het
 * oordeel (200 of 503) én de reden, want een storing zonder reden helpt
 * niemand verder.
 */

describe('pingRedis', () => {
  let server: Server;
  let port: number;

  /** Een minimale RESP-server: antwoordt op PING met +PONG. */
  function listen(reply: string | null): Promise<{ server: Server; port: number }> {
    return new Promise((resolve) => {
      const created = createServer((socket) => {
        socket.on('data', () => {
          if (reply !== null) socket.write(reply);
        });
      });
      created.listen(0, '127.0.0.1', () => {
        resolve({ server: created, port: (created.address() as { port: number }).port });
      });
    });
  }

  afterAll(() => {
    server?.close();
  });

  it('herkent een levende Redis aan +PONG', async () => {
    const started = await listen('+PONG\r\n');
    server = started.server;
    port = started.port;

    await expect(pingRedis(`redis://127.0.0.1:${port}`)).resolves.toMatchObject({ ok: true });
  });

  it('meldt het wanneer Redis om een wachtwoord vraagt', async () => {
    const started = await listen('-NOAUTH Authentication required.\r\n');
    try {
      const result = await pingRedis(`redis://127.0.0.1:${started.port}`);
      expect(result.ok).toBe(false);
      expect(result.detail).toContain('wachtwoord');
    } finally {
      started.server.close();
    }
  });

  it('faalt netjes op een poort waar niets luistert', async () => {
    // Poort 1 is op geen enkel normaal systeem in gebruik.
    const result = await pingRedis('redis://127.0.0.1:1', 500);
    expect(result.ok).toBe(false);
    expect(result.detail).not.toBe('');
  });

  it('weigert een onleesbare URL zonder te blijven hangen', async () => {
    await expect(pingRedis('dit is geen url')).resolves.toMatchObject({ ok: false });
  });

  it('gebruikt de standaardpoort wanneer de URL er geen noemt', async () => {
    const result = await pingRedis('redis://127.0.0.1', 400);
    // Of Redis daar draait weten we niet; wel dat er een oordeel uit komt.
    expect(typeof result.ok).toBe('boolean');
  });
});

/**
 * De motor is optioneel bij het opstarten.
 *
 * De API-sleutel van n8n is het enige geheim dat niemand kan verzinnen: hij
 * wordt ín n8n aangemaakt. Hem verplicht stellen maakte van de eerste deploy een
 * kip-en-ei-vraag, en van een platform dat prima op zijn eigen motor draait een
 * platform dat niet start.
 */
describe('Configuratie zonder n8n-sleutel', () => {
  const minimaal = {
    NODE_ENV: 'test',
    STROOMLIJN_DATABASE_URL: 'postgresql://owner:pw@127.0.0.1:5432/stroomlijn_control',
    STROOMLIJN_APP_DATABASE_URL: 'postgresql://app:pw@127.0.0.1:5432/stroomlijn_control',
    STROOMLIJN_MASTER_KEY: 'a'.repeat(64),
    STROOMLIJN_JWT_SECRET: 'j'.repeat(48),
    STROOMLIJN_INTERNAL_TOKEN: 'i'.repeat(48),
    STROOMLIJN_CORS_ORIGINS: 'https://app.stroomlijn.test',
  };

  it('start zonder STROOMLIJN_N8N_API_KEY', () => {
    const config = loadConfig(minimaal);
    expect(config.n8nApiKey).toBeUndefined();
  });

  it('leest een lege sleutel als niet ingericht in plaats van als lege sleutel', () => {
    const config = loadConfig({ ...minimaal, STROOMLIJN_N8N_API_KEY: '   ' });
    expect(config.n8nApiKey).toBeUndefined();
  });

  it('neemt de sleutel over wanneer die er wél is', () => {
    const config = loadConfig({ ...minimaal, STROOMLIJN_N8N_API_KEY: 'n8n_api_key' });
    expect(config.n8nApiKey).toBe('n8n_api_key');
  });
});

describe.skipIf(!DATABASE_AVAILABLE)('Diepe gezondheidscontrole', () => {
  let context: TestContext;

  beforeAll(async () => {
    context = await createTestContext();
  });

  afterAll(async () => {
    await context.close();
  });

  it('is bereikbaar zonder authenticatie', async () => {
    context.upstream.respond('/healthz', () => jsonResponse({ status: 'ok' }));
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    expect([200, 503]).toContain(response.statusCode);
  });

  it('noemt elk onderdeel apart met een reactietijd', async () => {
    context.upstream.respond('/healthz', () => jsonResponse({ status: 'ok' }));
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as {
      ok: boolean;
      checkedAt: string;
      components: { id: string; ok: boolean; detail: string; latencyMs: number | null; required: boolean }[];
    };

    expect(body.components.map((entry) => entry.id)).toEqual(['database', 'rls', 'engine', 'queue']);
    expect(body.components.every((entry) => entry.detail !== '')).toBe(true);
    expect(new Date(body.checkedAt).getTime()).toBeGreaterThan(0);

    const database = body.components.find((entry) => entry.id === 'database');
    expect(database?.ok).toBe(true);
    expect(database?.latencyMs).toBeGreaterThanOrEqual(0);

    const rls = body.components.find((entry) => entry.id === 'rls');
    expect(rls?.ok).toBe(true);
    expect(rls?.detail).toContain('row level security');
  });

  it('geeft 503 zodra de motor niet meer antwoordt', async () => {
    context.upstream.respond('/healthz', () => jsonResponse({ status: 'down' }, 503));
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as { ok: boolean; components: { id: string; ok: boolean }[] };

    expect(response.statusCode).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.components.find((entry) => entry.id === 'engine')?.ok).toBe(false);
    // De database mag daar niet in meegesleept worden.
    expect(body.components.find((entry) => entry.id === 'database')?.ok).toBe(true);
  });

  it('telt een niet-ingerichte wachtrij niet mee in het eindoordeel', async () => {
    const zonderRedis = await createTestContext({ redisUrl: undefined });
    try {
      zonderRedis.upstream.respond('/healthz', () => jsonResponse({ status: 'ok' }));
      const response = await zonderRedis.app.inject({ method: 'GET', url: '/api/health/deep' });
      const body = JSON.parse(response.body) as {
        ok: boolean;
        components: { id: string; ok: boolean; required: boolean; detail: string }[];
      };
      const queue = body.components.find((entry) => entry.id === 'queue');

      expect(response.statusCode).toBe(200);
      expect(queue?.required).toBe(false);
      expect(queue?.detail).toContain('niet ingesteld');
    } finally {
      await zonderRedis.close();
    }
  });

  it('meldt een niet-ingerichte motor als not_configured en niet als storing', async () => {
    const zonderSleutel = await createTestContext({ n8nApiKey: undefined });
    try {
      const response = await zonderSleutel.app.inject({ method: 'GET', url: '/api/health/deep' });
      const body = JSON.parse(response.body) as {
        ok: boolean;
        components: { id: string; status: string; required: boolean; detail: string; latencyMs: number | null }[];
        engine: { engine: string; status: string };
      };
      const engine = body.components.find((entry) => entry.id === 'engine');

      // Zonder sleutel draait het platform op zijn eigen motor; dat is geen 503.
      expect(response.statusCode).toBe(200);
      expect(body.ok).toBe(true);
      expect(engine?.status).toBe('not_configured');
      expect(engine?.required).toBe(false);
      expect(engine?.latencyMs).toBeNull();
      expect(engine?.detail).toContain('STROOMLIJN_N8N_API_KEY');
      expect(body.engine.engine).toBe('n8n');
      expect(body.engine.status).toBe('not_configured');

      // En er is niet stiekem tóch een netwerkpoging gedaan.
      expect(zonderSleutel.upstream.calls.some((call) => call.url.includes('/healthz'))).toBe(false);
    } finally {
      await zonderSleutel.close();
    }
  });

  it('noemt een ingerichte maar onbereikbare motor wél een storing', async () => {
    context.upstream.respond('/healthz', () => jsonResponse({ status: 'down' }, 503));
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as { components: { id: string; status: string; required: boolean }[] };
    const engine = body.components.find((entry) => entry.id === 'engine');

    expect(engine?.status).toBe('failing');
    expect(engine?.required).toBe(true);
  });

  it('houdt de platte velden in stand voor bestaande monitors', async () => {
    context.upstream.respond('/healthz', () => jsonResponse({ status: 'ok' }));
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as { database: { ok: boolean; detail: string }; engine: { ok: boolean } };

    expect(body.database.ok).toBe(true);
    expect(body.database.detail).toContain('row level security');
    expect(body.engine.ok).toBe(true);
  });
});
