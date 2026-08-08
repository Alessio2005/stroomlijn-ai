import type { FastifyInstance } from 'fastify';

/**
 * Ruwe body vasthouden.
 *
 * Elke HMAC-handtekening — Mollie, Stripe — is berekend over de exacte bytes
 * die de leverancier verstuurde. `JSON.parse` gevolgd door `JSON.stringify`
 * levert semantisch dezelfde data op maar andere bytes (spaties, volgorde,
 * escaping van unicode), en dus een andere digest. Daarom bewaren de parsers
 * hier altijd het originele buffer op de request, náást de geparste vorm die de
 * gewone API-routes gebruiken.
 */

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export interface RawBodyOptions {
  /** Maximale bodygrootte in bytes. */
  readonly bodyLimit: number;
}

export function registerRawBodyParsers(app: FastifyInstance, options: RawBodyOptions): void {
  app.removeAllContentTypeParsers();

  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer', bodyLimit: options.bodyLimit },
    (request, body, done) => {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
      request.rawBody = buffer;
      if (buffer.length === 0) {
        done(null, null);
        return;
      }
      try {
        done(null, JSON.parse(buffer.toString('utf8')) as unknown);
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );

  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'buffer', bodyLimit: options.bodyLimit },
    (request, body, done) => {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
      request.rawBody = buffer;
      const parsed: Record<string, string> = {};
      for (const [key, value] of new URLSearchParams(buffer.toString('utf8'))) parsed[key] = value;
      done(null, parsed);
    },
  );

  // Alles wat verder binnenkomt (XML, tekst, octet-stream) blijft onbewerkt.
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: options.bodyLimit }, (request, body, done) => {
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    request.rawBody = buffer;
    done(null, buffer);
  });
}

/** Headers die nooit in de database of in een log terecht mogen komen. */
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-n8n-api-key',
  'x-stroomlijn-internal-token',
]);

/**
 * Maakt headers geschikt voor opslag. De handtekening-headers blijven wél
 * staan: die zijn niet geheim en onmisbaar bij het naspelen van een probleem.
 */
export function redactHeaders(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const name = key.toLowerCase();
    result[name] = SENSITIVE_HEADERS.has(name) ? '[weggelaten]' : Array.isArray(value) ? value.join(', ') : value;
  }
  return result;
}
