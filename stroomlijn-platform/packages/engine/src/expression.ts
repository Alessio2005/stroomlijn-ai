import type { JsonObject, JsonValue, RunMetadata } from './types.js';

/**
 * De expressietaal van de motor.
 *
 * Dit is bewust géén programmeertaal. Er is precies één ding mogelijk: een
 * waarde uit de lopende run opzoeken via een pad. Geen functieaanroepen, geen
 * rekenkunde, geen `eval`. De reden is dat elke klant deze expressies straks
 * zelf in de editor typt: alles wat hier meer kan dan opzoeken, kan ook meer
 * kapot maken.
 *
 *   {{ $json.factuur.bedrag }}
 *   {{ $node["Moneybird ophalen"].data[0].id }}
 *   {{ $now }}   {{ $executionId }}   {{ $workflowId }}   {{ $tenantId }}
 *
 * Staat er precies één expressie en verder niets, dan komt de wáárde terug met
 * behoud van type (een getal blijft een getal). Staat er tekst omheen, dan
 * wordt het resultaat als tekst tussengevoegd.
 */

export class ExpressionError extends Error {
  readonly expression: string;

  constructor(message: string, expression: string) {
    super(message);
    this.name = 'ExpressionError';
    this.expression = expression;
  }
}

export interface ExpressionScope {
  /** Uitvoer van de actieve voorganger. */
  readonly json: JsonValue;
  /** Uitvoer van elke node die al gedraaid heeft, op naam. */
  readonly nodes: { readonly [name: string]: JsonValue };
  readonly meta: RunMetadata;
}

/**
 * Sleutels die nooit opgezocht mogen worden.
 *
 * `{{ $json.constructor.prototype }}` zou anders bij het prototype van Object
 * uitkomen. Op zichzelf is dat "maar" lezen, maar het is de eerste helft van
 * elke prototype-vervuiling en het hoort simpelweg niet bij data opzoeken.
 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const TEMPLATE_PATTERN = /\{\{(.*?)\}\}/gs;
const WHOLE_TEMPLATE_PATTERN = /^\s*\{\{(.*?)\}\}\s*$/s;

type Segment = { readonly kind: 'key'; readonly key: string } | { readonly kind: 'index'; readonly index: number };

interface ParsedExpression {
  readonly root: string;
  /** Alleen gevuld bij `$node["..."]`. */
  readonly rootArgument: string | undefined;
  readonly segments: readonly Segment[];
}

/** Ontleedt `$json.a[0]["b c"]` tot een wortel plus padsegmenten. */
export function parseExpression(raw: string): ParsedExpression {
  const source = raw.trim();
  if (source === '') throw new ExpressionError('Lege expressie', raw);

  let cursor = 0;

  const peek = (): string => source[cursor] ?? '';

  const readIdentifier = (): string => {
    const start = cursor;
    while (cursor < source.length && /[A-Za-z0-9_$]/.test(source[cursor] ?? '')) cursor += 1;
    if (cursor === start) throw new ExpressionError(`Onverwacht teken op positie ${cursor}`, raw);
    return source.slice(start, cursor);
  };

  const readQuoted = (): string => {
    const quote = source[cursor];
    if (quote !== '"' && quote !== "'") throw new ExpressionError('Verwachtte een aanhalingsteken', raw);
    cursor += 1;
    let value = '';
    while (cursor < source.length && source[cursor] !== quote) {
      if (source[cursor] === '\\' && cursor + 1 < source.length) {
        value += source[cursor + 1];
        cursor += 2;
        continue;
      }
      value += source[cursor];
      cursor += 1;
    }
    if (source[cursor] !== quote) throw new ExpressionError('Niet-afgesloten tekst in de expressie', raw);
    cursor += 1;
    return value;
  };

  const root = readIdentifier();
  if (!root.startsWith('$')) {
    throw new ExpressionError(`Een expressie begint met $, niet met "${root}"`, raw);
  }

  let rootArgument: string | undefined;
  if (root === '$node') {
    if (peek() !== '[') throw new ExpressionError('$node vereist een nodenaam: $node["Naam"]', raw);
    cursor += 1;
    rootArgument = readQuoted();
    if (peek() !== ']') throw new ExpressionError('Ontbrekende ] na de nodenaam', raw);
    cursor += 1;
  }

  const segments: Segment[] = [];
  while (cursor < source.length) {
    const character = peek();
    if (character === '.') {
      cursor += 1;
      const key = readIdentifier();
      if (FORBIDDEN_KEYS.has(key)) throw new ExpressionError(`"${key}" mag niet opgezocht worden`, raw);
      segments.push({ kind: 'key', key });
      continue;
    }
    if (character === '[') {
      cursor += 1;
      if (peek() === '"' || peek() === "'") {
        const key = readQuoted();
        if (FORBIDDEN_KEYS.has(key)) throw new ExpressionError(`"${key}" mag niet opgezocht worden`, raw);
        segments.push({ kind: 'key', key });
      } else {
        const start = cursor;
        while (cursor < source.length && /[0-9]/.test(source[cursor] ?? '')) cursor += 1;
        const digits = source.slice(start, cursor);
        if (digits === '') throw new ExpressionError('Verwachtte een index of tekst tussen [ ]', raw);
        segments.push({ kind: 'index', index: Number(digits) });
      }
      if (peek() !== ']') throw new ExpressionError('Ontbrekende ]', raw);
      cursor += 1;
      continue;
    }
    throw new ExpressionError(`Onverwacht teken "${character}" op positie ${cursor}`, raw);
  }

  return { root, rootArgument, segments };
}

function walk(value: JsonValue | undefined, segments: readonly Segment[]): JsonValue | undefined {
  let current: JsonValue | undefined = value;
  for (const segment of segments) {
    if (current === undefined || current === null) return undefined;
    if (segment.kind === 'index') {
      if (!Array.isArray(current)) return undefined;
      current = current[segment.index];
      continue;
    }
    if (Array.isArray(current) || typeof current !== 'object') return undefined;
    // Eigen sleutels alleen: niets van de prototypeketen.
    if (!Object.prototype.hasOwnProperty.call(current, segment.key)) return undefined;
    current = (current as { [key: string]: JsonValue })[segment.key];
  }
  return current;
}

/** Zoekt één expressie op. Levert `undefined` wanneer het pad niet bestaat. */
export function evaluateExpression(raw: string, scope: ExpressionScope): JsonValue | undefined {
  const parsed = parseExpression(raw);

  switch (parsed.root) {
    case '$json':
      return walk(scope.json, parsed.segments);
    case '$node': {
      const name = parsed.rootArgument ?? '';
      if (!Object.prototype.hasOwnProperty.call(scope.nodes, name)) {
        throw new ExpressionError(`Node "${name}" heeft in deze run (nog) geen uitvoer`, raw);
      }
      return walk(scope.nodes[name], parsed.segments);
    }
    case '$now':
      return walk(scope.meta.now.toISOString(), parsed.segments);
    case '$executionId':
      return walk(scope.meta.executionId, parsed.segments);
    case '$workflowId':
      return walk(scope.meta.workflowId, parsed.segments);
    case '$tenantId':
      return walk(scope.meta.tenantId, parsed.segments);
    default:
      throw new ExpressionError(`Onbekende wortel "${parsed.root}"`, raw);
  }
}

function asText(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * Vult expressies in één tekst in. Bestaat de tekst uit precies één expressie,
 * dan komt de waarde terug met het oorspronkelijke type.
 */
export function resolveText(text: string, scope: ExpressionScope): JsonValue | undefined {
  const whole = WHOLE_TEMPLATE_PATTERN.exec(text);
  if (whole !== null) return evaluateExpression(whole[1] ?? '', scope);
  if (!text.includes('{{')) return text;
  return text.replace(TEMPLATE_PATTERN, (_match, inner: string) => asText(evaluateExpression(inner, scope)));
}

/**
 * Vult expressies in een hele parameterstructuur in — inclusief geneste
 * objecten en lijsten. Waarden die geen tekst zijn, blijven ongemoeid.
 */
export function resolveValue(value: JsonValue, scope: ExpressionScope): JsonValue {
  if (typeof value === 'string') return resolveText(value, scope) ?? null;
  if (Array.isArray(value)) return value.map((item) => resolveValue(item, scope));
  if (value !== null && typeof value === 'object') {
    const result: { [key: string]: JsonValue } = {};
    for (const [key, item] of Object.entries(value as JsonObject)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      result[key] = resolveValue(item, scope);
    }
    return result;
  }
  return value;
}

export function resolveParameters(parameters: JsonObject, scope: ExpressionScope): JsonObject {
  return resolveValue(parameters, scope) as JsonObject;
}
