import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verificatie van inkomende webhooks.
 *
 * Elke leverancier gebruikt een net andere variant van hetzelfde idee, dus de
 * schema's zijn declaratief. De ruwe bytes zijn hierbij leidend: JSON opnieuw
 * serialiseren verandert de byte-volgorde en breekt élke handtekening. Daarom
 * geeft het Control Plane de onbewerkte body door tot in deze functie.
 *
 * Ondersteunde schema's:
 *  - `hmac-prefixed`  — header `sha256=<hex>`; Mollie's `X-Mollie-Signature`.
 *  - `hmac-raw`       — header bevat alleen de digest (hex of base64).
 *  - `hmac-timestamped` — header `t=<unix>,v1=<hex>` over `"<t>.<body>"`, met
 *                        replay-venster; dit is Stripe's `Stripe-Signature`.
 *  - `shared-token`   — leverancier stuurt een geheim mee in de payload; dat is
 *                        wat Moneybird doet met `webhook_token`.
 */

export type HmacAlgorithm = 'sha1' | 'sha256' | 'sha512';

export type WebhookVerificationSpec =
  | {
      readonly scheme: 'hmac-prefixed';
      readonly header: string;
      readonly prefix: string;
      readonly algorithm: HmacAlgorithm;
    }
  | {
      readonly scheme: 'hmac-raw';
      readonly header: string;
      readonly encoding: 'hex' | 'base64';
      readonly algorithm: HmacAlgorithm;
    }
  | {
      readonly scheme: 'hmac-timestamped';
      readonly header: string;
      readonly timestampKey: string;
      readonly signatureKey: string;
      readonly algorithm: HmacAlgorithm;
      readonly toleranceSeconds: number;
    }
  | {
      readonly scheme: 'shared-token';
      readonly bodyField: string;
    };

export interface WebhookVerificationInput {
  readonly rawBody: Buffer;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly secret: string;
  readonly now?: number;
}

export type WebhookVerificationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: string };

function header(headers: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted && value !== undefined) return value;
  }
  return undefined;
}

function digest(algorithm: HmacAlgorithm, secret: string, payload: Buffer, encoding: 'hex' | 'base64'): string {
  return createHmac(algorithm, secret).update(payload).digest(encoding);
}

/** Constant-time vergelijking die niet lekt via de lengte van de invoer. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) {
    // Vergelijk toch, zodat de looptijd niet afhangt van de lengte.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

function parseStructuredHeader(value: string): Map<string, string> {
  const parts = new Map<string, string>();
  for (const segment of value.split(',')) {
    const index = segment.indexOf('=');
    if (index <= 0) continue;
    parts.set(segment.slice(0, index).trim(), segment.slice(index + 1).trim());
  }
  return parts;
}

export function verifyWebhookSignature(
  spec: WebhookVerificationSpec,
  input: WebhookVerificationInput,
): WebhookVerificationResult {
  if (input.secret === '') {
    return { valid: false, reason: 'Geen webhook-secret geconfigureerd voor deze bron' };
  }

  if (spec.scheme === 'shared-token') {
    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody.toString('utf8')) as unknown;
    } catch {
      return { valid: false, reason: 'Body is geen geldige JSON, token kan niet gelezen worden' };
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return { valid: false, reason: 'Body is geen JSON-object' };
    }
    const token = (payload as Record<string, unknown>)[spec.bodyField];
    if (typeof token !== 'string') {
      return { valid: false, reason: `Veld "${spec.bodyField}" ontbreekt in de payload` };
    }
    return safeEqual(token, input.secret)
      ? { valid: true }
      : { valid: false, reason: 'Webhook-token komt niet overeen' };
  }

  const raw = header(input.headers, spec.header);
  if (raw === undefined) {
    return { valid: false, reason: `Header "${spec.header}" ontbreekt` };
  }

  if (spec.scheme === 'hmac-prefixed') {
    if (!raw.startsWith(spec.prefix)) {
      return { valid: false, reason: `Header "${spec.header}" mist het voorvoegsel "${spec.prefix}"` };
    }
    const expected = digest(spec.algorithm, input.secret, input.rawBody, 'hex');
    return safeEqual(raw.slice(spec.prefix.length).trim(), expected)
      ? { valid: true }
      : { valid: false, reason: 'Handtekening komt niet overeen' };
  }

  if (spec.scheme === 'hmac-raw') {
    const expected = digest(spec.algorithm, input.secret, input.rawBody, spec.encoding);
    return safeEqual(raw.trim(), expected)
      ? { valid: true }
      : { valid: false, reason: 'Handtekening komt niet overeen' };
  }

  const parts = parseStructuredHeader(raw);
  const timestamp = parts.get(spec.timestampKey);
  const signature = parts.get(spec.signatureKey);
  if (timestamp === undefined || signature === undefined) {
    return {
      valid: false,
      reason: `Header "${spec.header}" mist "${spec.timestampKey}" of "${spec.signatureKey}"`,
    };
  }
  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds)) {
    return { valid: false, reason: 'Tijdstempel in de handtekening is geen getal' };
  }
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - timestampSeconds) > spec.toleranceSeconds) {
    return { valid: false, reason: 'Tijdstempel valt buiten het toegestane venster (replay)' };
  }
  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), input.rawBody]);
  const expected = digest(spec.algorithm, input.secret, signedPayload, 'hex');
  return safeEqual(signature, expected)
    ? { valid: true }
    : { valid: false, reason: 'Handtekening komt niet overeen' };
}
