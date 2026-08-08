import * as Sentry from '@sentry/node';
import type { Config } from '../config.js';

/**
 * Error-tracking met Sentry.
 *
 * Het nut is duidelijk: een fout bij een klant om drie uur 's nachts moet niet
 * pas opvallen als hij belt. Het risico is even duidelijk, en daar gaat het
 * meeste van dit bestand over: een crashrapport bevat standaard de request, de
 * headers en soms lokale variabelen — en dus precies de tokens, wachtwoorden en
 * kluisdozen die we overal elders zorgvuldig afschermen.
 *
 * Daarom:
 *
 *  - `sendDefaultPii: false` — geen IP-adressen, geen cookies, geen body's;
 *  - een `beforeSend` die alles wat naar een geheim ruikt vervangt door
 *    `[verwijderd]`, ongeacht waar in het rapport het staat;
 *  - `tenantId` wordt wél meegestuurd, als tag. Dat is geen persoonsgegeven en
 *    het is het enige waarmee je een melding aan een klantsituatie koppelt.
 *
 * Zonder DSN gebeurt er niets. Sentry is dan volledig uit, niet "stil aan".
 */

/** Veldnamen die nooit in een rapport thuishoren, ongeacht de waarde. */
const SECRET_KEY_PATTERN =
  /(password|passphrase|secret|token|authorization|cookie|api[-_]?key|master[-_]?key|_box|refresh|credential|otp|code)/i;

/** Waarden die er als een geheim uitzien, ook onder een onschuldige naam. */
const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._-]{16,}/gi,
  /\bslk_[0-9a-f]{8}_[A-Za-z0-9_-]{16,}/g, // API-sleutels van het platform
  /\beyJ[A-Za-z0-9._-]{20,}/g, // JWT's
  /\b[A-Za-z0-9+/]{22,}={0,2}\.[A-Za-z0-9+/]{20,}={0,2}\.[A-Za-z0-9+/]{16,}={0,2}\b/g, // kluisdozen (iv.tag.data)
];

export const REDACTED = '[verwijderd]';

export function redactString(value: string): string {
  let result = value;
  for (const pattern of SECRET_VALUE_PATTERNS) result = result.replace(pattern, REDACTED);
  return result;
}

/**
 * Loopt een willekeurige structuur na en haalt geheimen eruit.
 *
 * `seen` vangt kringen op: Sentry-gebeurtenissen bevatten soms objecten die
 * naar zichzelf verwijzen, en zonder die controle loopt dit oneindig door.
 */
export function redact(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[kring]';
  seen.add(value);

  if (Array.isArray(value)) return value.map((entry) => redact(entry, seen));

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[key] = SECRET_KEY_PATTERN.test(key) ? REDACTED : redact(entry, seen);
  }
  return result;
}

let active = false;

export function initSentry(config: Config): boolean {
  if (config.sentryDsn === undefined) return false;

  Sentry.init({
    dsn: config.sentryDsn,
    environment: config.sentryEnvironment,
    release: config.release,
    // Geen IP's, cookies of request-body's. Wat we nodig hebben voegen we zelf
    // toe; wat we niet expliciet toevoegen, willen we niet weten.
    sendDefaultPii: false,
    tracesSampleRate: config.sentryTracesSampleRate,
    // Fastify's eigen 4xx-fouten zijn normaal gedrag van een API, geen incident.
    ignoreErrors: ['FST_ERR_VALIDATION', 'FST_ERR_CTP_INVALID_MEDIA_TYPE'],
    beforeSend(event) {
      return redact(event) as typeof event;
    },
    beforeBreadcrumb(breadcrumb) {
      return redact(breadcrumb) as typeof breadcrumb;
    },
  });

  active = true;
  return true;
}

export function sentryActive(): boolean {
  return active;
}

/**
 * Meldt een fout, met de tenant erbij.
 *
 * De tenant als tag maakt het verschil tussen "er gaat iets mis" en "bij deze
 * klant gaat iets mis" — en dat laatste is wat je nodig hebt om te bellen
 * voordat zij bellen.
 */
export function captureError(
  error: unknown,
  context: { tenantId?: string | undefined; route?: string | undefined; requestId?: string | undefined } = {},
): void {
  if (!active) return;
  Sentry.withScope((scope) => {
    if (context.tenantId !== undefined) scope.setTag('tenant', context.tenantId);
    if (context.route !== undefined) scope.setTag('route', context.route);
    if (context.requestId !== undefined) scope.setTag('request_id', context.requestId);
    Sentry.captureException(error);
  });
}

/** Wacht tot openstaande meldingen verstuurd zijn; hoort bij het afsluiten. */
export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!active) return;
  await Sentry.flush(timeoutMs);
}
