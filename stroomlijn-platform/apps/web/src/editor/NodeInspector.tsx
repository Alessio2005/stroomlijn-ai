import { CONDITION_OPERATORS, isJsonObject, type GraphIssue, type JsonObject, type JsonValue, type NodeField, type WorkflowGraph, type WorkflowNode } from '@stroomlijn/engine';
import { useState } from 'react';
import type { EngineNodeType } from '../api.js';
import { ExpressionPicker, suggestionsFor, type ExpressionSuggestion } from './expressionHelp.js';

/**
 * Het eigenschappenpaneel.
 *
 * Het formulier wordt niet hier bedacht: het komt uit `fields` van het
 * nodetype, dat de motor meelevert bij `GET /api/engine/nodes`. Zo staat de
 * lijst velden naast de `validate` die erover oordeelt, en niet in een tweede
 * bestand dat na een wijziging aan de motor stilletjes achterloopt.
 *
 * De foutmeldingen boven het formulier zijn dezelfde `GraphIssue`s die de
 * server bij opslaan zou geven — de klant ziet ze dus terwijl hij typt, niet
 * pas na een mislukte poging.
 */

const OPERATOR_LABEL: Readonly<Record<string, string>> = {
  equals: 'is gelijk aan',
  notEquals: 'is niet gelijk aan',
  contains: 'bevat',
  notContains: 'bevat niet',
  startsWith: 'begint met',
  endsWith: 'eindigt op',
  gt: 'is groter dan',
  gte: 'is groter dan of gelijk aan',
  lt: 'is kleiner dan',
  lte: 'is kleiner dan of gelijk aan',
  isEmpty: 'is leeg',
  isNotEmpty: 'is niet leeg',
  isTrue: 'is waar',
  isFalse: 'is onwaar',
};

/** Operatoren die geen rechterwaarde nodig hebben. */
const UNARY_OPERATORS = new Set(['isEmpty', 'isNotEmpty', 'isTrue', 'isFalse']);

export interface ConnectionOption {
  readonly id: string;
  readonly label: string;
}

export function NodeInspector(props: {
  node: WorkflowNode;
  type: EngineNodeType | undefined;
  graph: WorkflowGraph;
  issues: readonly GraphIssue[];
  connections: readonly ConnectionOption[];
  samples: ReadonlyMap<string, unknown>;
  onRename: (name: string) => void;
  onParameter: (key: string, value: JsonValue | undefined) => void;
  onMeta: (patch: Partial<WorkflowNode>) => void;
  onRemove: () => void;
}): JSX.Element {
  const suggestions = suggestionsFor(props.graph, props.node.id, props.samples);

  // Deze <div> droeg de klassenaam `inspector`, die in geen enkele stylesheet
  // stond. De omhullende `.editor-inspector` in WorkflowEditor.tsx doet de
  // opmaak, dus het weghalen verandert niets aan wat je ziet — en dat is precies
  // waarom het er twee fasen lang kon blijven staan.
  return (
    <div>
      <div className="inspector-head">
        <div>
          <strong>{props.type?.label ?? props.node.type}</strong>
          <span className="mono">{props.node.type}</span>
        </div>
        <button type="button" className="btn small danger" onClick={props.onRemove}>
          Verwijderen
        </button>
      </div>

      {props.type !== undefined && <p className="tile-note">{props.type.description}</p>}

      {props.issues.length > 0 && (
        <ul className="inspector-issues">
          {props.issues.map((issue) => (
            <li key={issue.message} className={issue.severity}>
              {issue.message}
            </li>
          ))}
        </ul>
      )}

      <div className="field">
        <label htmlFor="node-name">Naam van deze stap</label>
        <input id="node-name" value={props.node.name} onChange={(event) => props.onRename(event.target.value)} />
        <p className="field-hint">
          Andere stappen verwijzen hiernaar met {'$node["…"]'}. Wijzigt u de naam, pas dan ook die verwijzingen aan.
        </p>
      </div>

      {(props.type?.fields ?? []).map((field) => (
        <FieldControl
          key={field.key}
          field={field}
          value={props.node.parameters[field.key]}
          connections={props.connections}
          suggestions={suggestions}
          onChange={(value) => props.onParameter(field.key, value)}
        />
      ))}

      <details className="inspector-advanced">
        <summary>Wat als deze stap misgaat?</summary>
        <div className="field">
          <label htmlFor="node-onerror">Bij een fout</label>
          <select
            id="node-onerror"
            value={props.node.onError ?? 'stop'}
            onChange={(event) => props.onMeta({ onError: event.target.value === 'continue' ? 'continue' : 'stop' })}
         >
            <option value="stop">De hele run stopt met een fout</option>
            <option value="continue">Doorgaan met een foutmelding als uitvoer</option>
          </select>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="node-attempts">Pogingen</label>
            <input
              id="node-attempts"
              type="number"
              min={1}
              max={10}
              value={props.node.retry?.maxAttempts ?? 1}
              onChange={(event) => {
                const attempts = Math.min(10, Math.max(1, Number(event.target.value) || 1));
                props.onMeta(
                  attempts === 1
                    ? { retry: undefined }
                    : { retry: { maxAttempts: attempts, backoffMs: props.node.retry?.backoffMs ?? 1000 } },
                );
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="node-backoff">Wachttijd tussen pogingen (ms)</label>
            <input
              id="node-backoff"
              type="number"
              min={0}
              max={60000}
              disabled={props.node.retry === undefined}
              value={props.node.retry?.backoffMs ?? 0}
              onChange={(event) => {
                const backoff = Math.min(60_000, Math.max(0, Number(event.target.value) || 0));
                props.onMeta({
                  retry: { maxAttempts: props.node.retry?.maxAttempts ?? 2, backoffMs: backoff },
                });
              }}
            />
          </div>
        </div>
      </details>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function FieldControl(props: {
  field: NodeField;
  value: JsonValue | undefined;
  connections: readonly ConnectionOption[];
  suggestions: readonly ExpressionSuggestion[];
  onChange: (value: JsonValue | undefined) => void;
}): JSX.Element {
  const { field } = props;
  const id = `param-${field.key}`;

  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label}
        {field.required === true && <span className="required"> *</span>}
      </label>

      {field.kind === 'text' && (
        <ExpressionInput
          id={id}
          value={typeof props.value === 'string' ? props.value : ''}
          placeholder={field.placeholder}
          suggestions={props.suggestions}
          onChange={props.onChange}
        />
      )}

      {field.kind === 'textarea' && (
        <ExpressionInput
          id={id}
          multiline
          value={typeof props.value === 'string' ? props.value : ''}
          placeholder={field.placeholder}
          suggestions={props.suggestions}
          onChange={props.onChange}
        />
      )}

      {field.kind === 'select' && (
        <select id={id} value={String(props.value ?? '')} onChange={(event) => props.onChange(event.target.value)}>
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      {field.kind === 'boolean' && (
        <label className="switch-inline" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={props.value === true}
            onChange={(event) => props.onChange(event.target.checked)}
          />
          <span className="small muted">{props.value === true ? 'aan' : 'uit'}</span>
        </label>
      )}

      {field.kind === 'connection' && (
        <select id={id} value={String(props.value ?? '')} onChange={(event) => props.onChange(event.target.value)}>
          <option value="">Kies een koppeling</option>
          {props.connections.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {connection.label}
            </option>
          ))}
        </select>
      )}

      {field.kind === 'keyValue' && (
        <KeyValueEditor
          value={isJsonObject(props.value) ? props.value : {}}
          suggestions={props.suggestions}
          onChange={props.onChange}
        />
      )}

      {field.kind === 'json' && <JsonEditor id={id} value={props.value} onChange={props.onChange} />}

      {field.kind === 'conditions' && (
        <ConditionsEditor
          value={Array.isArray(props.value) ? props.value : []}
          suggestions={props.suggestions}
          onChange={props.onChange}
        />
      )}

      {field.hint !== undefined && <p className="field-hint">{field.hint}</p>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** Tekstveld met de expressiekiezer ernaast; invoegen gebeurt op de cursor. */
function ExpressionInput(props: {
  id?: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  suggestions: readonly ExpressionSuggestion[];
  onChange: (value: string) => void;
}): JSX.Element {
  const [element, setElement] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const insert = (expression: string): void => {
    const start = element?.selectionStart ?? props.value.length;
    const end = element?.selectionEnd ?? props.value.length;
    const next = `${props.value.slice(0, start)}${expression}${props.value.slice(end)}`;
    props.onChange(next);
    // De cursor achter het ingevoegde stuk zetten, zodat doortypen werkt.
    window.requestAnimationFrame(() => {
      if (element === null) return;
      element.focus();
      const cursor = start + expression.length;
      element.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <div className="expr-row">
      {props.multiline === true ? (
        <textarea
          id={props.id}
          ref={setElement}
          rows={3}
          value={props.value}
          placeholder={props.placeholder}
          onChange={(event) => props.onChange(event.target.value)}
        />
      ) : (
        <input
          id={props.id}
          ref={setElement}
          value={props.value}
          placeholder={props.placeholder}
          onChange={(event) => props.onChange(event.target.value)}
        />
      )}
      <ExpressionPicker suggestions={props.suggestions} onPick={insert} />
    </div>
  );
}

function KeyValueEditor(props: {
  value: JsonObject;
  suggestions: readonly ExpressionSuggestion[];
  onChange: (value: JsonValue) => void;
}): JSX.Element {
  const rows = Object.entries(props.value);

  const write = (entries: readonly (readonly [string, JsonValue])[]): void => {
    const next: { [key: string]: JsonValue } = {};
    for (const [key, value] of entries) {
      if (key.trim() === '') continue;
      next[key] = value;
    }
    props.onChange(next);
  };

  return (
    <div className="kv">
      {rows.map(([key, value], index) => (
        <div className="kv-row" key={`${index}-${key}`}>
          <input
            aria-label={`Veldnaam ${index + 1}`}
            value={key}
            placeholder="naam"
            onChange={(event) =>
              write(rows.map((row, position) => (position === index ? ([event.target.value, row[1]] as const) : row)))
            }
          />
          <ExpressionInput
            value={typeof value === 'string' ? value : JSON.stringify(value)}
            suggestions={props.suggestions}
            onChange={(next) =>
              write(rows.map((row, position) => (position === index ? ([row[0], next] as const) : row)))
            }
          />
          <button
            type="button"
            className="btn small"
            aria-label={`Veld ${index + 1} verwijderen`}
            onClick={() => write(rows.filter((_row, position) => position !== index))}
         >
            ×
          </button>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => write([...rows, ['', ''] as const])}>
        Veld toevoegen
      </button>
    </div>
  );
}

/**
 * Vrije JSON, met de fout in beeld in plaats van stilzwijgend negeren.
 *
 * De tekst blijft staan zolang hij ongeldig is; pas bij geldige JSON gaat de
 * waarde de graaf in. Anders zou halverwege typen de helft van een object
 * worden opgeslagen.
 */
function JsonEditor(props: {
  id?: string;
  value: JsonValue | undefined;
  onChange: (value: JsonValue | undefined) => void;
}): JSX.Element {
  const [text, setText] = useState(() => (props.value === undefined ? '' : JSON.stringify(props.value, null, 2)));
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <textarea
        id={props.id}
        rows={4}
        className="mono"
        value={text}
        placeholder={'{\n  "bedrag": "{{ $json.bedrag }}"\n}'}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (next.trim() === '') {
            setError(null);
            props.onChange(undefined);
            return;
          }
          try {
            props.onChange(JSON.parse(next) as JsonValue);
            setError(null);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Dit is nog geen geldige JSON');
          }
        }}
      />
      {error !== null && <p className="field-hint danger">Nog geen geldige JSON: {error}</p>}
    </>
  );
}

function ConditionsEditor(props: {
  value: readonly JsonValue[];
  suggestions: readonly ExpressionSuggestion[];
  onChange: (value: JsonValue) => void;
}): JSX.Element {
  const rows = props.value.map((entry) => (isJsonObject(entry) ? entry : ({} as JsonObject)));

  const write = (next: readonly JsonObject[]): void => props.onChange(next as unknown as JsonValue);

  const patch = (index: number, key: string, value: JsonValue): void =>
    write(rows.map((row, position) => (position === index ? { ...row, [key]: value } : row)));

  return (
    <div className="conditions">
      {rows.map((row, index) => {
        const operator = typeof row['operator'] === 'string' ? row['operator'] : 'equals';
        return (
          <div className="condition-row" key={index}>
            <ExpressionInput
              value={typeof row['left'] === 'string' ? row['left'] : ''}
              placeholder="{{ $json.bedrag }}"
              suggestions={props.suggestions}
              onChange={(value) => patch(index, 'left', value)}
            />
            <select
              aria-label={`Vergelijking ${index + 1}`}
              value={operator}
              onChange={(event) => patch(index, 'operator', event.target.value)}
           >
              {CONDITION_OPERATORS.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {OPERATOR_LABEL[candidate] ?? candidate}
                </option>
              ))}
            </select>
            {UNARY_OPERATORS.has(operator) ? (
              <span className="small muted">geen waarde nodig</span>
            ) : (
              <ExpressionInput
                value={typeof row['right'] === 'string' ? row['right'] : String(row['right'] ?? '')}
                placeholder="1000"
                suggestions={props.suggestions}
                onChange={(value) => patch(index, 'right', value)}
              />
            )}
            <button
              type="button"
              className="btn small"
              aria-label={`Voorwaarde ${index + 1} verwijderen`}
              onClick={() => write(rows.filter((_row, position) => position !== index))}
           >
              ×
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="btn small"
        onClick={() => write([...rows, { left: '', operator: 'equals', right: '' }])}
     >
        Voorwaarde toevoegen
      </button>
    </div>
  );
}
