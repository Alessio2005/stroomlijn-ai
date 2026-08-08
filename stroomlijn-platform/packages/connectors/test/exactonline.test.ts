import { describe, expect, it } from 'vitest';
import { ExactOnlineConnector, createExactOnlineThrottle, readExactRateLimit } from '../src/exactonline.js';
import { fetchSequence, recordingSleep } from './helpers.js';

function connector(specs: Parameters<typeof fetchSequence>[0], division = 3010101) {
  const recorder = fetchSequence(specs);
  const { sleep, waits } = recordingSleep();
  const client = new ExactOnlineConnector({
    division,
    accessToken: async () => 'eo_access_token',
    throttle: createExactOnlineThrottle({ sleep }),
    http: { fetch: recorder.fetch, sleep },
  });
  return { client, recorder, waits };
}

describe('ExactOnlineConnector — divisie-scoping', () => {
  it('zet het divisienummer in elk pad', async () => {
    const { client, recorder } = connector([{ status: 200, json: { d: { results: [] } } }]);

    await client.listAccounts();

    expect(recorder.requests[0]?.url).toContain('/api/v1/3010101/crm/Accounts');
  });

  it('gebruikt /current/Me zonder divisie en leest CurrentDivision', async () => {
    const { client, recorder } = connector([
      {
        status: 200,
        json: { d: { results: [{ UserID: 'u-1', FullName: 'A. Bakker', Email: 'a@b.nl', CurrentDivision: 3010101 }] } },
      },
    ]);

    const me = await client.me();

    expect(recorder.requests[0]?.url).toContain('/api/v1/current/Me');
    expect(me.currentDivision).toBe(3010101);
    expect(me.fullName).toBe('A. Bakker');
  });

  it('levert met forDivision een connector voor een andere administratie', async () => {
    const { client, recorder } = connector([{ status: 200, json: { d: { results: [] } } }]);

    await client.forDivision(4020202).listAccounts();

    expect(recorder.requests[0]?.url).toContain('/api/v1/4020202/');
  });

  it('weigert een ongeldig divisienummer bij constructie', () => {
    expect(
      () => new ExactOnlineConnector({ division: 0, accessToken: async () => 't' }),
    ).toThrowError(/positief geheel getal/);
  });
});

describe('ExactOnlineConnector — OData', () => {
  it('pakt het d/results-omhulsel uit', async () => {
    const { client } = connector([
      {
        status: 200,
        json: {
          d: {
            results: [
              { ID: 'a-1', Code: '  1001  ', Name: 'Bakkerij De Vries', VATNumber: 'NL123456789B01' },
            ],
          },
        },
      },
    ]);

    const accounts = await client.listAccounts();

    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.code).toBe('1001');
    expect(accounts[0]?.vatNumber).toBe('NL123456789B01');
  });

  it('volgt __next tot maxPages bereikt is', async () => {
    const { client, recorder } = connector([
      {
        status: 200,
        json: {
          d: {
            results: [{ ID: 'a-1' }],
            __next: 'https://start.exactonline.nl/api/v1/3010101/crm/Accounts?$skiptoken=x',
          },
        },
      },
      { status: 200, json: { d: { results: [{ ID: 'a-2' }] } } },
    ]);

    const rows = await client.query('crm/Accounts', { maxPages: 5 });

    expect(rows).toHaveLength(2);
    expect(recorder.requests[1]?.url).toContain('$skiptoken=x');
  });

  it('stopt bij maxPages ook als er nog een __next is', async () => {
    const { client, recorder } = connector([
      {
        status: 200,
        json: { d: { results: [{ ID: 'a-1' }], __next: 'https://start.exactonline.nl/api/v1/3010101/crm/Accounts?$skiptoken=x' } },
      },
    ]);

    const rows = await client.query('crm/Accounts', { maxPages: 1 });

    expect(rows).toHaveLength(1);
    expect(recorder.requests).toHaveLength(1);
  });

  it('escaped enkele quotes in een OData-filter', async () => {
    const { client, recorder } = connector([{ status: 200, json: { d: { results: [] } } }]);

    await client.findAccountByVatNumber("NL'123");

    const filter = new URL(recorder.requests[0]?.url ?? '').searchParams.get('$filter');
    expect(filter).toBe("VATNumber eq 'NL''123'");
  });
});

describe('ExactOnlineConnector — rate limiting', () => {
  it('wacht tot het opgegeven resetmoment wanneer het minuutbudget op is', async () => {
    const now = 1_800_000_000_000;
    const recorder = fetchSequence([
      {
        status: 200,
        json: { d: { results: [] } },
        headers: {
          'x-ratelimit-minutely-remaining': '0',
          'x-ratelimit-minutely-reset': String(now + 15_000),
        },
      },
      { status: 200, json: { d: { results: [] } } },
    ]);
    const { sleep, waits } = recordingSleep();
    const client = new ExactOnlineConnector({
      division: 3010101,
      accessToken: async () => 't',
      throttle: createExactOnlineThrottle({ sleep, now: () => now }),
      http: { fetch: recorder.fetch, sleep },
    });

    await client.listAccounts();
    await client.listAccounts();

    expect(waits).toContain(15_000);
  });

  it('remt na het bereiken van de eigen vensterlimiet', async () => {
    const now = 1_800_000_000_000;
    const recorder = fetchSequence([{ status: 200, json: { d: { results: [] } } }]);
    const { sleep, waits } = recordingSleep();
    const client = new ExactOnlineConnector({
      division: 3010101,
      accessToken: async () => 't',
      throttle: createExactOnlineThrottle({ limit: 2, sleep, now: () => now }),
      http: { fetch: recorder.fetch, sleep },
    });

    await client.listAccounts();
    await client.listAccounts();
    await client.listAccounts();

    expect(waits.length).toBeGreaterThan(0);
    expect(waits[0]).toBe(60_000);
  });

  it('leest de resterende limieten uit de headers', () => {
    const headers = new Headers({
      'x-ratelimit-minutely-remaining': '12',
      'x-ratelimit-remaining': '4880',
    });
    expect(readExactRateLimit(headers)).toEqual({ minutelyRemaining: 12, dailyRemaining: 4880 });
  });
});
