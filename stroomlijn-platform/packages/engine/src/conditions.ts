import type { JsonObject, JsonValue } from './types.js';

/**
 * Voorwaarden voor `flow.filter` en `flow.if`.
 *
 * De operatoren zijn met opzet klein gehouden, en er zit **geen reguliere
 * expressie** bij. Een klant die zelf `.*(a+)+$` mag intypen, kan daarmee de
 * hele node-pool laten vastlopen (catastrophic backtracking). `startsWith`,
 * `endsWith` en `contains` dekken in de praktijk hetzelfde en kunnen dat niet.
 */

export const CONDITION_OPERATORS = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'gt',
  'gte',
  'lt',
  'lte',
  'isEmpty',
  'isNotEmpty',
  'isTrue',
  'isFalse',
] as const;

export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export interface Condition {
  readonly left: JsonValue;
  readonly operator: ConditionOperator;
  readonly right?: JsonValue;
}

export type Combinator = 'and' | 'or';

function isOperator(value: unknown): value is ConditionOperator {
  return typeof value === 'string' && (CONDITION_OPERATORS as readonly string[]).includes(value);
}

/**
 * Vergelijkbare weergave van een waarde.
 *
 * Twee getallen vergelijken numeriek, twee teksten als tekst, en al het andere
 * via de JSON-vorm. Dat laatste is grof, maar het is voorspelbaar en het is
 * uit te leggen aan iemand die geen programmeur is — belangrijker dan slim zijn.
 */
function comparable(value: JsonValue | undefined): { kind: 'number' | 'string'; value: number | string } {
  if (typeof value === 'number') return { kind: 'number', value };
  if (typeof value === 'string') return { kind: 'string', value };
  if (typeof value === 'boolean') return { kind: 'string', value: String(value) };
  if (value === null || value === undefined) return { kind: 'string', value: '' };
  return { kind: 'string', value: JSON.stringify(value) };
}

function looksEmpty(value: JsonValue | undefined): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function asText(value: JsonValue | undefined): string {
  const { value: normalized } = comparable(value);
  return String(normalized);
}

function compareNumbers(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
): { ok: true; left: number; right: number } | { ok: false } {
  const a = comparable(left);
  const b = comparable(right);
  const toNumber = (entry: { kind: string; value: number | string }): number | undefined => {
    if (entry.kind === 'number') return entry.value as number;
    const parsed = Number(String(entry.value).replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const leftNumber = toNumber(a);
  const rightNumber = toNumber(b);
  if (leftNumber === undefined || rightNumber === undefined) return { ok: false };
  return { ok: true, left: leftNumber, right: rightNumber };
}

export function evaluateCondition(condition: Condition): boolean {
  const { left, right, operator } = condition;

  switch (operator) {
    case 'equals':
      return comparable(left).value === comparable(right).value;
    case 'notEquals':
      return comparable(left).value !== comparable(right).value;
    case 'contains':
      return asText(left).includes(asText(right));
    case 'notContains':
      return !asText(left).includes(asText(right));
    case 'startsWith':
      return asText(left).startsWith(asText(right));
    case 'endsWith':
      return asText(left).endsWith(asText(right));
    case 'isEmpty':
      return looksEmpty(left);
    case 'isNotEmpty':
      return !looksEmpty(left);
    case 'isTrue':
      return left === true || asText(left) === 'true';
    case 'isFalse':
      return left === false || asText(left) === 'false';
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const compared = compareNumbers(left, right);
      // Niet-vergelijkbare waarden leveren `false`, niet een fout: een
      // ontbrekend bedrag hoort de workflow te laten afslaan, niet te breken.
      if (!compared.ok) return false;
      if (operator === 'gt') return compared.left > compared.right;
      if (operator === 'gte') return compared.left >= compared.right;
      if (operator === 'lt') return compared.left < compared.right;
      return compared.left <= compared.right;
    }
    default:
      return false;
  }
}

export function evaluateConditions(conditions: readonly Condition[], combinator: Combinator): boolean {
  // Geen voorwaarden betekent "laat door": een lege filter hoort niets tegen te
  // houden, anders breekt hij stilletjes elke workflow waar hij in staat.
  if (conditions.length === 0) return true;
  return combinator === 'or'
    ? conditions.some((condition) => evaluateCondition(condition))
    : conditions.every((condition) => evaluateCondition(condition));
}

/** Leest de voorwaardenlijst uit al ingevulde parameters. */
export function readConditions(parameters: JsonObject): readonly Condition[] {
  const raw = parameters['conditions'];
  if (!Array.isArray(raw)) return [];
  const conditions: Condition[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row = entry as JsonObject;
    if (!isOperator(row['operator'])) continue;
    conditions.push({
      left: row['left'] ?? null,
      operator: row['operator'],
      right: row['right'] ?? null,
    });
  }
  return conditions;
}

export function readCombinator(parameters: JsonObject): Combinator {
  return parameters['combinator'] === 'or' ? 'or' : 'and';
}

/** Configuratiecontrole; draait vóórdat er ooit iets uitgevoerd wordt. */
export function validateConditions(parameters: JsonObject): readonly string[] {
  const raw = parameters['conditions'];
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return ['"conditions" moet een lijst zijn'];
  const issues: string[] = [];
  raw.forEach((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push(`Voorwaarde ${index + 1} is geen object`);
      return;
    }
    const operator = (entry as JsonObject)['operator'];
    if (!isOperator(operator)) {
      issues.push(`Voorwaarde ${index + 1} heeft een onbekende operator "${String(operator)}"`);
    }
  });
  return issues;
}
