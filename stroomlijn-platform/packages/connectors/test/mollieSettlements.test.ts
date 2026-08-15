import { describe, expect, it } from 'vitest';
import {
  MollieSettlementsConnector,
  MollieThrottle,
  classifyMollieFailure,
  parseMollieRateLimit,
} from '../src/mollieSettlements.js';
import { ConnectorError } from '../src/errors.js';

/**
 * De Mollie-settlementsconnector.
 *
 * De nadruk ligt op de negatieve paden. Een financiële connector wordt niet
 * bepaald door wat hij doet als alles goed gaat — dat is het makkelijke deel —
 * maar door wat hij doet bij een 401, een 429, een halve pagina en een antwoord
 * dat niet klopt.
 */

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

const noSleep = async (): Promise<void> => undefined;

function connectorWith(fetchImpl: (url: string, init: RequestInit) => Promise<Response>): MollieSettlementsConnector {
  return new MollieSettlementsConnector({
    accessToken: async () => 'test_key',
    baseUrl: 'https://api.mollie.test/v2',
    throttle: { acquire: async () => undefined, observe: () => undefined },
    http: { fetch: fetchImpl, sleep: noSleep, retry: { maxAttempts: 2, jitter: false, baseDelayMs: 1 } },
  });
}

const SETTLEMENT = {
  id: 'stl_jDk30akdN',
  reference: '1234567.2404.03',
  createdAt: '2026-04-01T12:00:00+00:00',
  settledAt: '2026-04-03T09:00:00+00:00',
  status: 'paidout',
  amount: { currency: 'EUR', value: '1980.00' },
  balanceId: 'bal_gVMhHKqSSRYJyPsuoPNFH',
  periods: {},
};

describe('Mollie rate-limit-headers', () => {
  it('leest het structured field zoals Mollie het stuurt', () => {
    const headers = new Headers({
      ratelimit: '"get-v2-payments";r=15;t=2;mollie-burst=60',
    });
    const limit = parseMollieRateLimit(headers);
    expect(limit.policy).toBe('get-v2-payments');
    expect(limit.remaining).toBe(15);
    expect(limit.secondsUntilFull).toBe(2);
    expect(limit.burstRemaining).toBe(60);
  });

  it('geeft undefined terug wanneer de header ontbreekt', () => {
    // Mollie rolt deze headers geleidelijk uit; voor veel accounts zijn ze er
    // nog niet. Een parser die daarop stukloopt maakt de connector onbruikbaar
    // voor precies de accounts die we vandaag hebben.
    const limit = parseMollieRateLimit(new Headers());
    expect(limit.remaining).toBeUndefined();
    expect(limit.policy).toBeUndefined();
  });

  it('overleeft een header in een vorm die we niet verwachtten', () => {
    const limit = parseMollieRateLimit(new Headers({ ratelimit: 'kaboem' }));
    expect(limit.remaining).toBeUndefined();
  });

  it('wacht wanneer het budget op is en niet wanneer er ruimte over is', async () => {
    let now = 1_000_000;
    const slept: number[] = [];
    const throttle = new MollieThrottle({
      now: () => now,
      sleep: async (ms) => {
        slept.push(ms);
        now += ms;
      },
    });

    throttle.observe(new Headers({ ratelimit: '"get";r=10;t=1;mollie-burst=60' }));
    await throttle.acquire();
    expect(slept).toEqual([]);

    // Budget op: nu hoort hij te wachten tot de emmer weer vol is.
    throttle.observe(new Headers({ ratelimit: '"get";r=0;t=3;mollie-burst=0' }));
    await throttle.acquire();
    expect(slept.length).toBe(1);
    expect(slept[0]).toBeGreaterThanOrEqual(3000);
  });
});

describe('Foutclassificatie', () => {
  it('markeert 401 en 403 als niet-herhaalbaar', () => {
    // Dit is de belangrijkste regel in het bestand. Blijven proberen op een
    // ingetrokken sleutel levert geen data op en wél een geblokkeerd account.
    for (const status of [401, 403]) {
      const failure = classifyMollieFailure(
        new ConnectorError('mollie', 'http', `HTTP ${status}`, { status }),
      );
      expect(failure.kind).toBe('auth');
      expect(failure.retryable).toBe(false);
    }
  });

  it('markeert 429 als herhaalbaar', () => {
    const failure = classifyMollieFailure(new ConnectorError('mollie', 'rate_limit', 'te snel', { status: 429 }));
    expect(failure.kind).toBe('rate_limit');
    expect(failure.retryable).toBe(true);
  });

  it('scheidt permanente 4xx van tijdelijke 5xx', () => {
    expect(classifyMollieFailure(new ConnectorError('mollie', 'http', 'x', { status: 422 })).retryable).toBe(false);
    expect(classifyMollieFailure(new ConnectorError('mollie', 'http', 'x', { status: 503 })).retryable).toBe(true);
  });

  it('behandelt een time-out als herhaalbaar netwerkprobleem', () => {
    const failure = classifyMollieFailure(new ConnectorError('mollie', 'timeout', 'te traag'));
    expect(failure.kind).toBe('network');
    expect(failure.retryable).toBe(true);
  });

  it('vertrouwt een onleesbaar antwoord nooit', () => {
    const failure = classifyMollieFailure(new ConnectorError('mollie', 'validation', 'rare json'));
    expect(failure.kind).toBe('malformed');
    expect(failure.retryable).toBe(false);
  });
});

describe('Settlements ophalen', () => {
  it('leest een pagina en haalt de cursor uit _links.next', async () => {
    const connector = connectorWith(async () =>
      jsonResponse({
        _embedded: { settlements: [SETTLEMENT] },
        _links: { next: { href: 'https://api.mollie.com/v2/settlements?from=stl_next&limit=250' } },
      }),
    );

    const page = await connector.listSettlements();
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.id).toBe('stl_jDk30akdN');
    expect(page.items[0]?.reference).toBe('1234567.2404.03');
    // Alleen het id, niet de hele URL: een opgeslagen absolute URL wijst na een
    // omgevingswissel stilletjes naar de verkeerde kant.
    expect(page.nextCursor).toBe('stl_next');
  });

  it('geeft null terug op de laatste pagina', async () => {
    const connector = connectorWith(async () => jsonResponse({ _embedded: { settlements: [SETTLEMENT] } }));
    const page = await connector.listSettlements();
    expect(page.nextCursor).toBeNull();
  });

  it('stuurt de cursor mee als ?from=', async () => {
    let seen = '';
    const connector = connectorWith(async (url) => {
      seen = url;
      return jsonResponse({ _embedded: { settlements: [] } });
    });
    await connector.listSettlements('stl_vorige');
    expect(seen).toContain('from=stl_vorige');
  });

  it('levert een lege lijst wanneer _embedded ontbreekt', async () => {
    // Mollie laat _embedded weg bij nul resultaten. Dat is geen fout en mag
    // geen exception opleveren.
    const connector = connectorWith(async () => jsonResponse({ _links: {} }));
    const page = await connector.listSettlements();
    expect(page.items).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it('meldt een ontbrekende scope als een probleem dat opnieuw koppelen vraagt', async () => {
    const connector = connectorWith(async () =>
      jsonResponse({ status: 403, title: 'Forbidden' }, { status: 403 }),
    );
    const health = await connector.health();
    expect(health.ok).toBe(false);
    expect(health.detail).toContain('settlements.read');
  });

  it('probeert een 401 niet eindeloos opnieuw', async () => {
    let calls = 0;
    const connector = connectorWith(async () => {
      calls += 1;
      return jsonResponse({ status: 401 }, { status: 401 });
    });
    await connector.health();
    // Zonder onUnauthorized-hook mag een 401 niet in de retry-lus belanden.
    expect(calls).toBe(1);
  });
});

describe('Settlementregels', () => {
  it('haalt betalingen, crediteringen en chargebacks los op', async () => {
    const paths: string[] = [];
    const connector = connectorWith(async (url) => {
      paths.push(new URL(url).pathname);
      if (url.includes('/payments')) {
        return jsonResponse({
          _embedded: {
            payments: [
              {
                id: 'tr_1',
                status: 'paid',
                amount: { currency: 'EUR', value: '100.00' },
                settlementAmount: { currency: 'EUR', value: '99.71' },
                description: 'Order 1023',
                createdAt: '2026-04-01T10:00:00+00:00',
                paidAt: '2026-04-01T10:01:00+00:00',
                metadata: { order_id: '1023' },
              },
            ],
          },
        });
      }
      if (url.includes('/refunds')) {
        return jsonResponse({
          _embedded: {
            refunds: [
              {
                id: 're_1',
                paymentId: 'tr_1',
                amount: { currency: 'EUR', value: '20.00' },
                settlementAmount: { currency: 'EUR', value: '-20.00' },
                createdAt: '2026-04-02T10:00:00+00:00',
              },
            ],
          },
        });
      }
      return jsonResponse({ _embedded: { chargebacks: [] } });
    });

    const payments = await connector.listSettlementPayments('stl_1');
    const refunds = await connector.listSettlementRefunds('stl_1');
    const chargebacks = await connector.listSettlementChargebacks('stl_1');

    expect(payments.items[0]?.settlementAmount?.value).toBe('99.71');
    expect(refunds.items[0]?.paymentId).toBe('tr_1');
    expect(chargebacks.items).toEqual([]);
    expect(paths).toHaveLength(3);
  });
});
