import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REDACTED, redact, redactString } from '../src/observability/sentry.js';
import { routeLabel } from '../src/observability/metrics.js';
import { DATABASE_AVAILABLE, createTestContext, type TestContext } from './setup.js';

/**
 * Observability.
 *
 * De twee dingen die hier fout kunnen gaan zijn allebei erg: een crashrapport
 * dat een klanttoken naar Sentry stuurt, en een `/metrics` die open op internet
 * staat. De rest is boekhouding.
 */

describe('Sentry — geheimen uit de rapporten halen', () => {
  it('vervangt velden die een geheim bevatten, op naam', () => {
    const event = {
      request: {
        headers: { authorization: 'Bearer abcdefghijklmnopqrstuvwxyz', 'content-type': 'application/json' },
        data: { email: 'jan@bakkerij.nl', password: 'geheim-wachtwoord' },
      },
      extra: {
        access_token_box: 'aXY=.dGFn.Y2lwaGVy',
        refreshToken: 'rt_abcdefghijklmnop',
        apiKey: 'slk_12345678_abcdefghijklmnopqrst',
        workflowId: 'wf-1',
      },
    };

    const cleaned = redact(event) as typeof event;

    expect(cleaned.request.headers.authorization).toBe(REDACTED);
    expect(cleaned.request.data.password).toBe(REDACTED);
    expect(cleaned.extra.access_token_box).toBe(REDACTED);
    expect(cleaned.extra.refreshToken).toBe(REDACTED);
    expect(cleaned.extra.apiKey).toBe(REDACTED);

    // Wat geen geheim is, blijft leesbaar — anders is een rapport waardeloos.
    expect(cleaned.request.headers['content-type']).toBe('application/json');
    expect(cleaned.extra.workflowId).toBe('wf-1');
    expect(cleaned.request.data.email).toBe('jan@bakkerij.nl');
  });

  it('herkent geheimen ook onder een onschuldige veldnaam', () => {
    // Dit is het scenario waar naamgebaseerd filteren tekortschiet: een token
    // dat meelift in een foutmelding of een logregel.
    expect(redactString('mislukt: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9abcdefgh')).not.toContain('eyJhbGci');
    expect(redactString('sleutel slk_9f2a1c4d_AbCdEfGhIjKlMnOpQrStUvWx werkt niet')).toContain(REDACTED);
    expect(redactString('kluis: YWJjZGVmZ2hpamtsbW5vcA==.dGFnZ2dnZ2dnZ2dnZ2dnZw==.Y2lwaGVydGV4dGhlcmU=')).toContain(
      REDACTED,
    );
  });

  it('laat een gewone foutmelding intact', () => {
    const message = 'Workflow "Factuurverwerking" is niet uitvoerbaar: de workflow heeft geen starttrigger';
    expect(redactString(message)).toBe(message);
  });

  it('loopt niet vast op een kring', () => {
    const cyclic: Record<string, unknown> = { name: 'root' };
    cyclic['self'] = cyclic;
    expect(() => redact(cyclic)).not.toThrow();
    expect((redact(cyclic) as Record<string, unknown>)['self']).toBe('[kring]');
  });

  it('gaat door geneste structuren en lijsten heen', () => {
    const cleaned = redact({ items: [{ password: 'x' }, { veilig: 'ja' }] }) as {
      items: { password?: string; veilig?: string }[];
    };
    expect(cleaned.items[0]?.password).toBe(REDACTED);
    expect(cleaned.items[1]?.veilig).toBe('ja');
  });
});

describe('Metrics — labels begrensd houden', () => {
  it('gebruikt het routepatroon en nooit het ingevulde pad', () => {
    expect(routeLabel('/api/workflows/:id', 200)).toBe('/api/workflows/:id');
  });

  it('geeft een 404 geen eigen label per geprobeerde URL', () => {
    // Zonder dit maakt een scanner met duizend willekeurige paden duizend
    // tijdreeksen aan, en dat legt Prometheus om.
    expect(routeLabel(undefined, 404)).toBe('unmatched');
    expect(routeLabel('', 404)).toBe('unmatched');
  });
});

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

suite('Metrics-endpoint', () => {
  let beveiligd: TestContext;
  let zonderToken: TestContext;

  beforeAll(async () => {
    beveiligd = await createTestContext({ metricsToken: 'metrics-geheim-token' });
    zonderToken = await createTestContext({ metricsToken: undefined });
  });

  afterAll(async () => {
    await beveiligd.close();
    await zonderToken.close();
  });

  it('bestaat niet zonder ingesteld token', async () => {
    const response = await zonderToken.app.inject({ method: 'GET', url: '/metrics' });
    expect(response.statusCode).toBe(404);
  });

  it('weigert een verzoek zonder of met een verkeerd token', async () => {
    expect((await beveiligd.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
    const verkeerd = await beveiligd.app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer iets-anders' },
    });
    expect(verkeerd.statusCode).toBe(401);
  });

  it('levert de metrics met het juiste token', async () => {
    // Eerst een verzoek dat geteld moet worden.
    await beveiligd.app.inject({ method: 'GET', url: '/api/health' });

    const response = await beveiligd.app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer metrics-geheim-token' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.body).toContain('stroomlijn_http_requests_total');
    expect(response.body).toContain('route="/api/health"');
    // Standaardmetrics van Node horen er ook in te zitten.
    expect(response.body).toContain('stroomlijn_process_cpu_user_seconds_total');
  });

  it('telt zichzelf niet mee', async () => {
    const token = { authorization: 'Bearer metrics-geheim-token' };
    await beveiligd.app.inject({ method: 'GET', url: '/metrics', headers: token });
    const response = await beveiligd.app.inject({ method: 'GET', url: '/metrics', headers: token });
    // Anders groeit er een tijdreeks puur doordat Prometheus staat te pollen.
    expect(response.body).not.toContain('route="/metrics"');
  });
});
