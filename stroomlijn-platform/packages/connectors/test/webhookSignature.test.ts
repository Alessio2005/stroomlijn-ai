import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MOLLIE_WEBHOOK_SPEC } from '../src/mollie.js';
import { MONEYBIRD_WEBHOOK_SPEC } from '../src/moneybird.js';
import { STRIPE_WEBHOOK_SPEC } from '../src/index.js';
import { safeEqual, verifyWebhookSignature } from '../src/webhookSignature.js';

const SECRET = 'wh_secret_9f3a2b';

describe('Mollie — X-Mollie-Signature', () => {
  const body = Buffer.from('{"id":"tr_WDqYK6vllg","type":"payment-link.paid"}', 'utf8');
  const digest = createHmac('sha256', SECRET).update(body).digest('hex');

  it('accepteert een correcte handtekening', () => {
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'X-Mollie-Signature': `sha256=${digest}` },
      secret: SECRET,
    });
    expect(result).toEqual({ valid: true });
  });

  it('weigert een gewijzigde body — dit is de kern van HMAC', () => {
    const tampered = Buffer.from('{"id":"tr_AANVALLER","type":"payment-link.paid"}', 'utf8');
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: tampered,
      headers: { 'x-mollie-signature': `sha256=${digest}` },
      secret: SECRET,
    });
    expect(result).toEqual({ valid: false, reason: 'Handtekening komt niet overeen' });
  });

  it('weigert een ander secret', () => {
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'x-mollie-signature': `sha256=${digest}` },
      secret: 'ander_secret',
    });
    expect(result.valid).toBe(false);
  });

  it('weigert een ontbrekende header', () => {
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: {},
      secret: SECRET,
    });
    expect(result).toEqual({ valid: false, reason: 'Header "x-mollie-signature" ontbreekt' });
  });

  it('weigert een header zonder sha256-voorvoegsel', () => {
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'x-mollie-signature': digest },
      secret: SECRET,
    });
    expect(result.valid).toBe(false);
  });

  it('weigert een leeg secret in plaats van alles door te laten', () => {
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'x-mollie-signature': `sha256=${digest}` },
      secret: '',
    });
    expect(result.valid).toBe(false);
  });

  it('is byte-exact: dezelfde JSON met andere spaties valideert niet', () => {
    const reserialized = Buffer.from(JSON.stringify(JSON.parse(body.toString('utf8')), null, 2), 'utf8');
    const result = verifyWebhookSignature(MOLLIE_WEBHOOK_SPEC, {
      rawBody: reserialized,
      headers: { 'x-mollie-signature': `sha256=${digest}` },
      secret: SECRET,
    });
    expect(result.valid).toBe(false);
  });
});

describe('Stripe — Stripe-Signature met tijdstempel', () => {
  const body = Buffer.from('{"id":"evt_1","object":"event"}', 'utf8');
  const timestamp = 1_764_940_000;
  const signature = createHmac('sha256', SECRET).update(`${timestamp}.${body.toString('utf8')}`).digest('hex');
  const header = `t=${timestamp},v1=${signature}`;

  it('accepteert binnen het tijdsvenster', () => {
    const result = verifyWebhookSignature(STRIPE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'stripe-signature': header },
      secret: SECRET,
      now: (timestamp + 60) * 1000,
    });
    expect(result).toEqual({ valid: true });
  });

  it('weigert een replay buiten het venster', () => {
    const result = verifyWebhookSignature(STRIPE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'stripe-signature': header },
      secret: SECRET,
      now: (timestamp + 3600) * 1000,
    });
    expect(result).toEqual({ valid: false, reason: 'Tijdstempel valt buiten het toegestane venster (replay)' });
  });

  it('weigert een header zonder v1', () => {
    const result = verifyWebhookSignature(STRIPE_WEBHOOK_SPEC, {
      rawBody: body,
      headers: { 'stripe-signature': `t=${timestamp}` },
      secret: SECRET,
      now: timestamp * 1000,
    });
    expect(result.valid).toBe(false);
  });
});

describe('Moneybird — gedeeld webhook_token', () => {
  const token = 'mb_token_abc123';
  const body = Buffer.from(JSON.stringify({ webhook_token: token, entity_id: '42' }), 'utf8');

  it('accepteert het juiste token', () => {
    expect(
      verifyWebhookSignature(MONEYBIRD_WEBHOOK_SPEC, { rawBody: body, headers: {}, secret: token }),
    ).toEqual({ valid: true });
  });

  it('weigert een afwijkend token', () => {
    expect(
      verifyWebhookSignature(MONEYBIRD_WEBHOOK_SPEC, { rawBody: body, headers: {}, secret: 'fout' }).valid,
    ).toBe(false);
  });

  it('weigert een body zonder token', () => {
    const zonder = Buffer.from('{"entity_id":"42"}', 'utf8');
    expect(
      verifyWebhookSignature(MONEYBIRD_WEBHOOK_SPEC, { rawBody: zonder, headers: {}, secret: token }).valid,
    ).toBe(false);
  });

  it('weigert een body die geen JSON is', () => {
    expect(
      verifyWebhookSignature(MONEYBIRD_WEBHOOK_SPEC, {
        rawBody: Buffer.from('geen json', 'utf8'),
        headers: {},
        secret: token,
      }).valid,
    ).toBe(false);
  });
});

describe('safeEqual', () => {
  it('vergelijkt gelijke strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
  });

  it('geeft false bij verschillende lengte zonder te crashen', () => {
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('geeft false bij gelijke lengte maar andere inhoud', () => {
    expect(safeEqual('abc', 'abd')).toBe(false);
  });
});
