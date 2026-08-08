import { describe, expect, it } from 'vitest';
import { ConnectorError } from '../src/errors.js';
import { HttpClient, backoffDelay, parseRetryAfter } from '../src/http.js';
import { fetchSequence, networkError, recordingSleep } from './helpers.js';

const identity = (payload: unknown): unknown => payload;

describe('parseRetryAfter', () => {
  it('leest een aantal seconden', () => {
    expect(parseRetryAfter('30')).toBe(30_000);
  });

  it('leest een HTTP-datum als afstand tot nu', () => {
    const now = Date.UTC(2026, 7, 5, 12, 0, 0);
    expect(parseRetryAfter('Wed, 05 Aug 2026 12:00:45 GMT', now)).toBe(45_000);
  });

  it('geeft undefined bij onzin', () => {
    expect(parseRetryAfter('binnenkort')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('backoffDelay', () => {
  it('verdubbelt exponentieel tot het plafond', () => {
    const policy = { maxAttempts: 9, baseDelayMs: 100, maxDelayMs: 1000, jitter: false, retryOnStatus: () => true };
    expect(backoffDelay(1, policy)).toBe(100);
    expect(backoffDelay(2, policy)).toBe(200);
    expect(backoffDelay(3, policy)).toBe(400);
    expect(backoffDelay(9, policy)).toBe(1000);
  });

  it('trekt met full jitter uit [0, exponentieel)', () => {
    const policy = { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 1000, jitter: true, retryOnStatus: () => true };
    expect(backoffDelay(3, policy, () => 0)).toBe(0);
    expect(backoffDelay(3, policy, () => 0.5)).toBe(200);
  });
});

describe('HttpClient', () => {
  it('herhaalt bij 500 en levert daarna het resultaat', async () => {
    const { fetch, requests } = fetchSequence([
      { status: 500, text: 'boem' },
      { status: 502, text: 'boem' },
      { status: 200, json: { ok: true } },
    ]);
    const { sleep, waits } = recordingSleep();
    const client = new HttpClient({
      connector: 'test',
      baseUrl: 'https://api.example.test',
      fetch,
      sleep,
      retry: { jitter: false, baseDelayMs: 100 },
    });

    const result = await client.request({ method: 'GET', path: '/ping', parse: identity });

    expect(result).toEqual({ ok: true });
    expect(requests).toHaveLength(3);
    expect(waits).toEqual([100, 200]);
  });

  it('respecteert Retry-After boven de eigen backoff', async () => {
    const { fetch } = fetchSequence([
      { status: 429, headers: { 'retry-after': '7' }, text: 'te snel' },
      { status: 200, json: [] },
    ]);
    const { sleep, waits } = recordingSleep();
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test', fetch, sleep });

    await client.request({ method: 'GET', path: '/x', parse: identity });

    expect(waits).toEqual([7000]);
  });

  it('stopt na maxAttempts en geeft een ConnectorError met status', async () => {
    const { fetch, requests } = fetchSequence([{ status: 503, text: 'onderhoud' }]);
    const { sleep } = recordingSleep();
    const client = new HttpClient({
      connector: 'test',
      baseUrl: 'https://api.example.test',
      fetch,
      sleep,
      retry: { maxAttempts: 3 },
    });

    await expect(client.request({ method: 'GET', path: '/x', parse: identity })).rejects.toMatchObject({
      name: 'ConnectorError',
      status: 503,
      retryable: true,
      kind: 'http',
    });
    expect(requests).toHaveLength(3);
  });

  it('herhaalt niet bij een 400', async () => {
    const { fetch, requests } = fetchSequence([{ status: 400, text: 'ongeldig' }]);
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test', fetch });

    await expect(client.request({ method: 'GET', path: '/x', parse: identity })).rejects.toBeInstanceOf(
      ConnectorError,
    );
    expect(requests).toHaveLength(1);
  });

  it('herhaalt bij herstelbare netwerkfouten', async () => {
    const { fetch, requests } = fetchSequence([
      { error: networkError('ECONNRESET') },
      { status: 200, json: { ok: 1 } },
    ]);
    const { sleep } = recordingSleep();
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test', fetch, sleep });

    await expect(client.request({ method: 'GET', path: '/x', parse: identity })).resolves.toEqual({ ok: 1 });
    expect(requests).toHaveLength(2);
  });

  it('zet de Idempotency-Key op muterende requests', async () => {
    const { fetch, requests } = fetchSequence([{ status: 201, json: { id: 'a' } }]);
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test', fetch });

    await client.request({
      method: 'POST',
      path: '/dingen',
      body: { kind: 'json', value: { naam: 'test' } },
      idempotencyKey: 'sleutel-1',
      acceptedStatus: [201],
      parse: identity,
    });

    expect(requests[0]?.headers['idempotency-key']).toBe('sleutel-1');
    expect(requests[0]?.headers['content-type']).toBe('application/json');
    expect(requests[0]?.body).toBe('{"naam":"test"}');
  });

  it('ververst het token bij een 401 en probeert precies één keer opnieuw', async () => {
    let token = 'oud';
    const { fetch, requests } = fetchSequence([
      { status: 401, text: 'verlopen' },
      { status: 200, json: { ok: true } },
    ]);
    const client = new HttpClient({
      connector: 'test',
      baseUrl: 'https://api.example.test',
      fetch,
      authorize: async () => ({ authorization: `Bearer ${token}` }),
      onUnauthorized: async () => {
        token = 'nieuw';
        return true;
      },
    });

    await expect(client.request({ method: 'GET', path: '/x', parse: identity })).resolves.toEqual({ ok: true });
    expect(requests[0]?.headers['authorization']).toBe('Bearer oud');
    expect(requests[1]?.headers['authorization']).toBe('Bearer nieuw');
  });

  it('geeft een auth-fout wanneer verversen niet lukt', async () => {
    const { fetch } = fetchSequence([{ status: 401, text: 'verlopen' }]);
    const client = new HttpClient({
      connector: 'test',
      baseUrl: 'https://api.example.test',
      fetch,
      authorize: async () => ({ authorization: 'Bearer oud' }),
      onUnauthorized: async () => false,
    });

    await expect(client.request({ method: 'GET', path: '/x', parse: identity })).rejects.toMatchObject({
      kind: 'auth',
      status: 401,
    });
  });

  it('bouwt query-parameters en slaat undefined over', async () => {
    const { fetch, requests } = fetchSequence([{ status: 200, json: {} }]);
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test/', fetch });

    await client.request({
      method: 'GET',
      path: 'zoeken',
      query: { naam: 'De Vries & Zn', pagina: 2, leeg: undefined },
      parse: identity,
    });

    const url = new URL(requests[0]?.url ?? '');
    expect(url.pathname).toBe('/zoeken');
    expect(url.searchParams.get('naam')).toBe('De Vries & Zn');
    expect(url.searchParams.get('pagina')).toBe('2');
    expect(url.searchParams.has('leeg')).toBe(false);
  });

  it('geeft null terug bij een 204 zonder body', async () => {
    const { fetch } = fetchSequence([{ status: 204 }]);
    const client = new HttpClient({ connector: 'test', baseUrl: 'https://api.example.test', fetch });

    await expect(
      client.request({ method: 'DELETE', path: '/x', acceptedStatus: [204], parse: identity }),
    ).resolves.toBeNull();
  });
});
