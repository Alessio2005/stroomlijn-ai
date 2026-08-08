import { describe, expect, it } from 'vitest';
import { MemoryIdempotencyStore } from '../src/idempotency.js';
import { MollieConnector, assertMollieAmount, parseMollieWebhookBody } from '../src/mollie.js';
import { fetchSequence, recordingSleep } from './helpers.js';

function connector(specs: Parameters<typeof fetchSequence>[0], idempotency?: MemoryIdempotencyStore) {
  const recorder = fetchSequence(specs);
  const { sleep } = recordingSleep();
  const client = new MollieConnector({
    accessToken: async () => 'test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM',
    ...(idempotency ? { idempotency } : {}),
    http: { fetch: recorder.fetch, sleep },
  });
  return { client, recorder };
}

describe('assertMollieAmount', () => {
  it('accepteert exact twee decimalen', () => {
    expect(assertMollieAmount({ currency: 'EUR', value: '12.50' }).value).toBe('12.50');
  });

  it('weigert een bedrag zonder decimalen', () => {
    expect(() => assertMollieAmount({ currency: 'EUR', value: '12' })).toThrowError(/twee decimalen/);
  });

  it('weigert een bedrag met drie decimalen', () => {
    expect(() => assertMollieAmount({ currency: 'EUR', value: '12.500' })).toThrowError(/twee decimalen/);
  });

  it('weigert een onbekende valuta-notatie', () => {
    expect(() => assertMollieAmount({ currency: 'euro', value: '12.50' })).toThrowError(/ISO-4217/);
  });
});

describe('MollieConnector — betaallinks', () => {
  it('maakt een betaallink en leest de betaal-URL uit _links', async () => {
    const { client, recorder } = connector([
      {
        status: 201,
        json: {
          id: 'pl_4Y0eZitmBnQ6IDoMqZQKh',
          mode: 'test',
          description: 'Factuur 2026-0007',
          amount: { currency: 'EUR', value: '302.50' },
          createdAt: '2026-08-05T10:00:00+00:00',
          _links: { paymentLink: { href: 'https://payment-links.mollie.com/payment/4Y0eZ' } },
        },
      },
    ]);

    const link = await client.createPaymentLink({
      amount: { currency: 'EUR', value: '302.50' },
      description: 'Factuur 2026-0007',
      webhookUrl: 'https://app.stroomlijn.ai/api/webhooks/mollie/tenant-1',
    });

    expect(link.id).toBe('pl_4Y0eZitmBnQ6IDoMqZQKh');
    expect(link.paymentLinkUrl).toBe('https://payment-links.mollie.com/payment/4Y0eZ');
    expect(recorder.requests[0]?.headers['authorization']).toBe('Bearer test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM');
  });

  it('stuurt de Idempotency-Key mee én onthoudt het resultaat', async () => {
    const store = new MemoryIdempotencyStore();
    const first = connector([{ status: 201, json: { id: 'pl_1', status: 'open', mode: 'test' } }], store);
    await first.client.createPaymentLink(
      { amount: { currency: 'EUR', value: '10.00' }, description: 'x' },
      'factuur-2026-0007',
    );
    expect(first.recorder.requests[0]?.headers['idempotency-key']).toBe('factuur-2026-0007');

    const second = connector([{ status: 201, json: { id: 'pl_2', status: 'open', mode: 'test' } }], store);
    const retried = await second.client.createPaymentLink(
      { amount: { currency: 'EUR', value: '10.00' }, description: 'x' },
      'factuur-2026-0007',
    );

    expect(retried.id).toBe('pl_1');
    expect(second.recorder.requests).toHaveLength(0);
  });

  it('valideert het bedrag vóórdat er een request uitgaat', async () => {
    const { client, recorder } = connector([{ status: 201, json: {} }]);

    await expect(
      client.createPayment({
        amount: { currency: 'EUR', value: '10' },
        description: 'x',
        redirectUrl: 'https://stroomlijn.ai/bedankt',
      }),
    ).rejects.toThrowError(/twee decimalen/);
    expect(recorder.requests).toHaveLength(0);
  });

  it('leest de checkout-URL van een betaling', async () => {
    const { client } = connector([
      {
        status: 201,
        json: {
          id: 'tr_WDqYK6vllg',
          mode: 'live',
          status: 'open',
          amount: { currency: 'EUR', value: '99.00' },
          description: 'Onboarding',
          _links: { checkout: { href: 'https://www.mollie.com/checkout/select-method/WDqYK6vllg' } },
        },
      },
    ]);

    const payment = await client.createPayment({
      amount: { currency: 'EUR', value: '99.00' },
      description: 'Onboarding',
      redirectUrl: 'https://stroomlijn.ai/bedankt',
    });

    expect(payment.checkoutUrl).toBe('https://www.mollie.com/checkout/select-method/WDqYK6vllg');
    expect(payment.status).toBe('open');
  });

  it('leest een lijst betalingen uit _embedded', async () => {
    const { client } = connector([
      {
        status: 200,
        json: {
          count: 1,
          _embedded: {
            payments: [
              { id: 'tr_1', mode: 'live', status: 'paid', amount: { currency: 'EUR', value: '1.00' }, description: 'a' },
            ],
          },
        },
      },
    ]);

    await expect(client.listPayments()).resolves.toHaveLength(1);
  });
});

describe('parseMollieWebhookBody', () => {
  it('leest het klassieke form-encoded id', () => {
    const body = parseMollieWebhookBody(Buffer.from('id=tr_WDqYK6vllg', 'utf8'), 'application/x-www-form-urlencoded');
    expect(body).toEqual({ kind: 'resource', id: 'tr_WDqYK6vllg' });
  });

  it('leest een JSON-event', () => {
    const raw = Buffer.from(JSON.stringify({ id: 'event_1', type: 'payment-link.paid' }), 'utf8');
    const body = parseMollieWebhookBody(raw, 'application/json');
    expect(body.kind).toBe('event');
    if (body.kind === 'event') expect(body.type).toBe('payment-link.paid');
  });

  it('weigert een form-body zonder id', () => {
    expect(() => parseMollieWebhookBody(Buffer.from('foo=bar', 'utf8'), 'application/x-www-form-urlencoded')).toThrowError(
      /geen id/,
    );
  });
});
