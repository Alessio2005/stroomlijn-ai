import { ApiError } from './errors.js';

/**
 * Validatie van binnenkomende JSON. Fastify levert de body als `unknown`;
 * deze helpers maken er getypeerde waarden van met een foutmelding die de klant
 * daadwerkelijk verder helpt ("veld X ontbreekt") in plaats van een stacktrace.
 */

export type Body = Readonly<Record<string, unknown>>;

export function asObject(value: unknown, what = 'body'): Body {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw ApiError.badRequest(`De ${what} moet een JSON-object zijn`);
  }
  return value as Body;
}

export function requireString(body: Body, key: string, options: { maxLength?: number; pattern?: RegExp } = {}): string {
  const value = body[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw ApiError.badRequest(`Veld "${key}" is verplicht`);
  }
  const trimmed = value.trim();
  if (options.maxLength !== undefined && trimmed.length > options.maxLength) {
    throw ApiError.badRequest(`Veld "${key}" mag hoogstens ${options.maxLength} tekens bevatten`);
  }
  if (options.pattern !== undefined && !options.pattern.test(trimmed)) {
    throw ApiError.badRequest(`Veld "${key}" heeft een ongeldige vorm`);
  }
  return trimmed;
}

export function optionalString(
  body: Body,
  key: string,
  options: { maxLength?: number; pattern?: RegExp } = {},
): string | undefined {
  if (body[key] === undefined || body[key] === null) return undefined;
  return requireString(body, key, options);
}

export function optionalBoolean(body: Body, key: string): boolean | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw ApiError.badRequest(`Veld "${key}" moet true of false zijn`);
  return value;
}

export function optionalNumber(
  body: Body,
  key: string,
  options: { min?: number; max?: number } = {},
): number | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw ApiError.badRequest(`Veld "${key}" moet een getal zijn`);
  }
  if (options.min !== undefined && value < options.min) {
    throw ApiError.badRequest(`Veld "${key}" mag niet kleiner zijn dan ${options.min}`);
  }
  if (options.max !== undefined && value > options.max) {
    throw ApiError.badRequest(`Veld "${key}" mag niet groter zijn dan ${options.max}`);
  }
  return value;
}

export function optionalStringArray(body: Body, key: string): readonly string[] | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw ApiError.badRequest(`Veld "${key}" moet een lijst met tekst zijn`);
  }
  return value as readonly string[];
}

export function requireOneOf<T extends string>(
  body: Body,
  key: string,
  allowed: readonly T[],
): T {
  const value = requireString(body, key);
  if (!allowed.includes(value as T)) {
    throw ApiError.badRequest(`Veld "${key}" moet één van ${allowed.join(', ')} zijn`);
  }
  return value as T;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuid(value: unknown, what: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw ApiError.badRequest(`${what} is geen geldig id`);
  }
  return value;
}

export function parseLimit(raw: unknown, fallback: number, max: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw ApiError.badRequest(`limit moet een geheel getal tussen 1 en ${max} zijn`);
  }
  return value;
}
