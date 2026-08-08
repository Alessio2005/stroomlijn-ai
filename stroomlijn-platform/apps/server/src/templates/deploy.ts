import type { JsonObject, JsonValue } from '@stroomlijn/engine';

/**
 * Plaatshouders in een template invullen.
 *
 * Dit gebeurt bij het **uitrollen**, niet tijdens de executie. Het verschil is
 * belangrijk: de opgeslagen workflow bevat daarna alleen concrete waarden, dus
 * de motor hoeft geen begrip te hebben van templates en de klant kan de graaf
 * daarna gewoon aanpassen. Zou de motor `{{@connection:…}}` moeten begrijpen,
 * dan zat de template-mechaniek voorgoed in het uitvoerpad.
 *
 * De syntax is bewust ánders dan die van de motor. `{{ $json.x }}` is een
 * expressie die tijdens de run wordt uitgerekend; `{{@connection:moneybird}}`
 * is een gat dat vóór opslaan verdwijnt. Zonder dat onderscheid zou een
 * onvervangen plaatshouder er als een geldige expressie uitzien en pas bij de
 * eerste echte webhook stuklopen.
 */

const CONNECTION_PATTERN = /\{\{\s*@connection:([a-z0-9_-]+)\s*\}\}/g;
const VARIABLE_PATTERN = /\{\{\s*@var:([a-zA-Z0-9_-]+)\s*\}\}/g;
/** Vangt alles wat op een plaatshouder lijkt maar er geen is. */
const ANY_PLACEHOLDER_PATTERN = /\{\{\s*@([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)\s*\}\}/;

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

export interface TemplateVariable {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'boolean';
  readonly default?: JsonValue;
  readonly suffix?: string;
}

/** Leest de variabelendeclaratie van een template in. */
export function parseVariables(raw: unknown): readonly TemplateVariable[] {
  if (!Array.isArray(raw)) return [];
  const variables: TemplateVariable[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const key = row['key'];
    if (typeof key !== 'string' || key === '') continue;
    const type = row['type'];
    variables.push({
      key,
      label: typeof row['label'] === 'string' ? row['label'] : key,
      type: type === 'number' || type === 'boolean' ? type : 'text',
      ...(row['default'] === undefined ? {} : { default: row['default'] as JsonValue }),
      ...(typeof row['suffix'] === 'string' ? { suffix: row['suffix'] } : {}),
    });
  }
  return variables;
}

export interface FillInput {
  readonly graph: JsonValue;
  /** Provider → id van de koppeling van deze klant. */
  readonly connections: Readonly<Record<string, string>>;
  readonly variables: Readonly<Record<string, JsonValue>>;
  readonly declared: readonly TemplateVariable[];
}

export interface FillResult {
  readonly graph: JsonValue;
  readonly usedConnections: readonly string[];
  readonly usedVariables: readonly string[];
}

/**
 * Vervangt alle plaatshouders in een graaf.
 *
 * Staat een plaatshouder alleen in een veld — `"{{@var:drempel}}"` — dan komt
 * de wáárde terug met behoud van type. Een drempel van 1000 moet een getal
 * blijven, want `flow.if` vergelijkt numeriek; als tekst zou "1000" bij een
 * grootte-vergelijking nog werken maar bij `equals` niet meer.
 */
export function fillTemplate(input: FillInput): FillResult {
  const usedConnections = new Set<string>();
  const usedVariables = new Set<string>();

  const values = new Map<string, JsonValue>();
  for (const declared of input.declared) {
    const provided = input.variables[declared.key];
    const value = provided === undefined ? declared.default : provided;
    if (value === undefined) {
      throw new TemplateError(`Vul "${declared.label}" in`);
    }
    values.set(declared.key, coerce(value, declared));
  }

  const replaceInString = (text: string): JsonValue => {
    // Staat er precies één plaatshouder en verder niets, dan gaat de waarde
    // met zijn eigen type mee.
    const whole = /^\s*\{\{\s*@(connection|var):([a-zA-Z0-9_-]+)\s*\}\}\s*$/.exec(text);
    if (whole !== null) {
      const kind = whole[1] as 'connection' | 'var';
      const name = whole[2] as string;
      if (kind === 'connection') {
        usedConnections.add(name);
        return requireConnection(input.connections, name);
      }
      usedVariables.add(name);
      return requireVariable(values, name);
    }

    let result = text.replace(CONNECTION_PATTERN, (_match, provider: string) => {
      usedConnections.add(provider);
      return requireConnection(input.connections, provider);
    });
    result = result.replace(VARIABLE_PATTERN, (_match, key: string) => {
      usedVariables.add(key);
      const value = requireVariable(values, key);
      return typeof value === 'string' ? value : JSON.stringify(value);
    });

    const leftover = ANY_PLACEHOLDER_PATTERN.exec(result);
    if (leftover !== null) {
      throw new TemplateError(`Onbekende plaatshouder "${leftover[0]}" in dit template`);
    }
    return result;
  };

  const walk = (value: JsonValue): JsonValue => {
    if (typeof value === 'string') return replaceInString(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === 'object') {
      const result: Record<string, JsonValue> = {};
      for (const [key, entry] of Object.entries(value as JsonObject)) result[key] = walk(entry);
      return result;
    }
    return value;
  };

  return {
    graph: walk(input.graph),
    usedConnections: [...usedConnections],
    usedVariables: [...usedVariables],
  };
}

function requireConnection(connections: Readonly<Record<string, string>>, provider: string): string {
  const id = connections[provider];
  if (id === undefined || id === '') {
    throw new TemplateError(`Kies eerst een ${provider}-koppeling`);
  }
  return id;
}

function requireVariable(values: Map<string, JsonValue>, key: string): JsonValue {
  const value = values.get(key);
  if (value === undefined) throw new TemplateError(`Het template verwacht een waarde voor "${key}"`);
  return value;
}

/**
 * Zet een ingevulde waarde om naar het gedeclareerde type.
 *
 * Een formulier levert alles als tekst aan. Een drempel die als `"1000"` in de
 * graaf belandt, doet het bij een groter-dan-vergelijking nog, maar niet bij
 * gelijkheid — en dat soort verschil ontdek je pas bij een klant.
 */
function coerce(value: JsonValue, declared: TemplateVariable): JsonValue {
  if (declared.type === 'number') {
    const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    if (!Number.isFinite(parsed)) throw new TemplateError(`"${declared.label}" moet een getal zijn`);
    return parsed;
  }
  if (declared.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    const text = String(value).toLowerCase();
    if (text === 'true' || text === 'ja' || text === '1') return true;
    if (text === 'false' || text === 'nee' || text === '0') return false;
    throw new TemplateError(`"${declared.label}" moet ja of nee zijn`);
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Alle providers waar een template een koppeling voor nodig heeft. */
export function connectionsRequiredBy(graph: JsonValue): readonly string[] {
  const found = new Set<string>();
  const walk = (value: JsonValue): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(CONNECTION_PATTERN)) found.add(match[1] as string);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const entry of Object.values(value as JsonObject)) walk(entry);
    }
  };
  walk(graph);
  return [...found];
}
