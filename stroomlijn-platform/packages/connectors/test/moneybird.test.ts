import { describe, expect, it } from 'vitest';
import { MemoryIdempotencyStore } from '../src/idempotency.js';
import {
  MoneybirdConnector,
  moneybirdWebhookIdempotencyKey,
  parseMoneybirdWebhookEvent,
} from '../src/moneybird.js';
import { fetchSequence, recordingSleep } from './helpers.js';

const ADMIN = '123456789';

function connector(
  specs: Parameters<typeof fetchSequence>[0],
  options: { readonly idempotency?: MemoryIdempotencyStore; readonly onRefresh?: () => Promise<boolean> } = {},
) {
  const recorder = fetchSequence(specs);
  const { sleep } = recordingSleep();
  const client = new MoneybirdConnector({
    administrationId: ADMIN,
    accessToken: async () => 'mb_access_token',
    ...(options.onRefresh ? { refreshAccessToken: options.onRefresh } : {}),
    ...(options.idempotency ? { idempotency: options.idempotency } : {}),
    http: { fetch: recorder.fetch, sleep },
  });
  return { client, recorder };
}

describe('MoneybirdConnector', () => {
  it('scoopt elke call op de administratie en stuurt het bearer-token mee', async () => {
    const { client, recorder } = connector([{ status: 200, json: [] }]);

    await client.listContacts({ query: 'Jansen' });

    const request = recorder.requests[0];
    expect(request?.url).toContain(`/api/v2/${ADMIN}/contacts.json`);
    expect(request?.url).toContain('query=Jansen');
    expect(request?.headers['authorization']).toBe('Bearer mb_access_token');
  });

  it('leest een verkoopfactuur uit de respons', async () => {
    const { client } = connector([
      {
        status: 201,
        json: {
          id: '400000000000000001',
          administration_id: ADMIN,
          contact_id: '300000000000000002',
          invoice_id: '2026-0007',
          state: 'draft',
          reference: 'ORD-42',
          currency: 'EUR',
          total_price_excl_tax: '250.0',
          total_price_incl_tax: '302.5',
          total_unpaid: '302.5',
          payment_url: 'https://moneybird.com/pay/abc',
        },
      },
    ]);

    const invoice = await client.createSalesInvoice({
      contactId: '300000000000000002',
      reference: 'ORD-42',
      details: [{ description: 'Automatisering — sprint 1', price: '125.00', amount: '2' }],
    });

    expect(invoice.id).toBe('400000000000000001');
    expect(invoice.state).toBe('draft');
    expect(invoice.totalPriceInclTax).toBe('302.5');
    expect(invoice.paymentUrl).toBe('https://moneybird.com/pay/abc');
  });

  it('stuurt factuurregels als details_attributes-array', async () => {
    const { client, recorder } = connector([{ status: 201, json: { id: '1', state: 'draft' } }]);

    await client.createSalesInvoice({
      contactId: 'c1',
      details: [
        { description: 'Uren', price: '95.00', amount: '8' },
        { description: 'Licentie', price: '49.00' },
      ],
    });

    const body = JSON.parse(recorder.requests[0]?.body ?? '{}') as {
      sales_invoice: { details_attributes: readonly { description: string; amount: string }[] };
    };
    expect(body.sales_invoice.details_attributes).toHaveLength(2);
    expect(body.sales_invoice.details_attributes[0]?.amount).toBe('8');
    expect(body.sales_invoice.details_attributes[1]?.amount).toBe('1');
  });

  it('maakt met dezelfde idempotency-key géén tweede factuur aan', async () => {
    const store = new MemoryIdempotencyStore();
    const first = connector([{ status: 201, json: { id: 'inv-1', state: 'draft' } }], { idempotency: store });
    const created = await first.client.createSalesInvoice(
      { contactId: 'c1', details: [{ description: 'Werk', price: '10.00' }] },
      'order-9911',
    );

    const second = connector([{ status: 201, json: { id: 'inv-2', state: 'draft' } }], { idempotency: store });
    const retried = await second.client.createSalesInvoice(
      { contactId: 'c1', details: [{ description: 'Werk', price: '10.00' }] },
      'order-9911',
    );

    expect(created.id).toBe('inv-1');
    expect(retried.id).toBe('inv-1');
    expect(second.recorder.requests).toHaveLength(0);
  });

  it('geeft undefined bij een onbekend klantnummer in plaats van te falen', async () => {
    const { client } = connector([{ status: 404, text: '{"error":"Not found"}' }]);
    await expect(client.findContactByCustomerId('KLANT-999')).resolves.toBeUndefined();
  });

  it('ververst het token bij een 401 en herhaalt de call', async () => {
    let refreshed = false;
    const { client, recorder } = connector(
      [{ status: 401, text: 'expired' }, { status: 200, json: [] }],
      {
        onRefresh: async () => {
          refreshed = true;
          return true;
        },
      },
    );

    await client.listContacts();

    expect(refreshed).toBe(true);
    expect(recorder.requests).toHaveLength(2);
  });
});

describe('Moneybird-webhooks', () => {
  it('leest de payload uit de ruwe bytes', () => {
    const raw = Buffer.from(
      JSON.stringify({
        administration_id: 123456789,
        webhook_id: '987',
        webhook_token: 'tok',
        entity_type: 'SalesInvoice',
        entity_id: '400000000000000001',
        action: 'sales_invoice_paid',
        entity: { state: 'paid' },
      }),
      'utf8',
    );

    const event = parseMoneybirdWebhookEvent(raw);

    expect(event.administrationId).toBe('123456789');
    expect(event.entityType).toBe('SalesInvoice');
    expect(event.action).toBe('sales_invoice_paid');
    expect(event.state).toBe('paid');
  });

  it('weigert een body die geen JSON is', () => {
    expect(() => parseMoneybirdWebhookEvent(Buffer.from('<html>', 'utf8'))).toThrowError(/geen geldige JSON/);
  });

  it('leest de Idempotency-Key ongeacht hoofdlettergebruik', () => {
    expect(moneybirdWebhookIdempotencyKey({ 'Idempotency-Key': 'abc' })).toBe('abc');
    expect(moneybirdWebhookIdempotencyKey({ 'idempotency-key': 'abc' })).toBe('abc');
    expect(moneybirdWebhookIdempotencyKey({})).toBeUndefined();
  });
});
