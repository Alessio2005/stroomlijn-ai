import { ConnectorError } from './errors.js';

/**
 * Minimale runtime-validatie voor externe JSON. Externe API's leveren `unknown`;
 * deze helpers versmallen dat naar concrete types zonder `any` en met een
 * bruikbare foutmelding (welk pad in de respons klopte niet).
 */

export type JsonObject = Readonly<Record<string, unknown>>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(connector: string, path: string, expected: string, actual: unknown): never {
  const got = actual === null ? 'null' : Array.isArray(actual) ? 'array' : typeof actual;
  throw new ConnectorError(
    connector,
    'validation',
    `Onverwachte respons: veld "${path}" moet ${expected} zijn, kreeg ${got}`,
  );
}

export function expectObject(connector: string, value: unknown, path = '$'): JsonObject {
  if (!isJsonObject(value)) fail(connector, path, 'een object', value);
  return value;
}

export function expectArray(connector: string, value: unknown, path = '$'): readonly unknown[] {
  if (!Array.isArray(value)) fail(connector, path, 'een array', value);
  return value;
}

export function expectString(connector: string, source: JsonObject, key: string, path = '$'): string {
  const value = source[key];
  if (typeof value !== 'string') fail(connector, `${path}.${key}`, 'een string', value);
  return value;
}

export function expectNumber(connector: string, source: JsonObject, key: string, path = '$'): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(connector, `${path}.${key}`, 'een getal', value);
  }
  return value;
}

/** Accepteert zowel string als getal — veel API's leveren id's als beide. */
export function expectId(connector: string, source: JsonObject, key: string, path = '$'): string {
  const value = source[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fail(connector, `${path}.${key}`, 'een string of getal', value);
}

export function optionalString(source: JsonObject, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

export function optionalNumber(source: JsonObject, key: string): number | undefined {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function optionalBoolean(source: JsonObject, key: string): boolean | undefined {
  const value = source[key];
  return typeof value === 'boolean' ? value : undefined;
}

export function optionalObject(source: JsonObject, key: string): JsonObject | undefined {
  const value = source[key];
  return isJsonObject(value) ? value : undefined;
}

export function optionalArray(source: JsonObject, key: string): readonly unknown[] | undefined {
  const value = source[key];
  return Array.isArray(value) ? value : undefined;
}
