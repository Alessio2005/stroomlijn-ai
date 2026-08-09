import { useState } from 'react';
import type { WorkflowGraph } from '@stroomlijn/engine';
import { ancestorsOf, predecessorOf } from './graph.js';

/**
 * De expressiehulp.
 *
 * De expressietaal van de motor kan één ding: een waarde opzoeken via een pad.
 * Dat is precies weinig genoeg om er een kiezer van te maken in plaats van een
 * code-editor met aanvulling — en dat is hier ook de bewuste keuze. Een
 * boekhouder hoeft `$node["Moneybird ophalen"].data[0].id` niet uit zijn hoofd
 * te kennen; hij moet het kunnen aanwijzen.
 *
 * Draaide de workflow al een keer, dan komen de sleutels uit de écht
 * vastgelegde uitvoer van die run (`GET /api/executions/:id/steps`). Is er nog
 * geen run, dan blijft de lijst bij de stapnamen zelf. Er wordt niets verzonnen
 * over de vorm van gegevens die we nog nooit gezien hebben.
 */

export interface ExpressionSuggestion {
  readonly group: string;
  readonly label: string;
  readonly expression: string;
}

const MAX_KEYS_PER_SOURCE = 14;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Toont een waarde kort, zodat de kiezer laat zien wát er in het veld zit. */
function preview(value: unknown): string {
  if (value === null || value === undefined) return 'leeg';
  if (typeof value === 'string') return value.length > 28 ? `"${value.slice(0, 28)}…"` : `"${value}"`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `lijst van ${value.length}`;
  return 'object';
}

/** Sleutelpaden uit een vastgelegde uitvoer, hoogstens twee niveaus diep. */
function pathsOf(value: unknown, root: string, group: string): ExpressionSuggestion[] {
  if (!isPlainObject(value)) return [];
  const found: ExpressionSuggestion[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (found.length >= MAX_KEYS_PER_SOURCE) break;
    found.push({ group, label: `${key} — ${preview(entry)}`, expression: `{{ ${root}.${key} }}` });
    if (isPlainObject(entry)) {
      for (const [nested, nestedValue] of Object.entries(entry)) {
        if (found.length >= MAX_KEYS_PER_SOURCE) break;
        found.push({
          group,
          label: `${key}.${nested} — ${preview(nestedValue)}`,
          expression: `{{ ${root}.${key}.${nested} }}`,
        });
      }
    }
  }
  return found;
}

/**
 * Wat mag deze node opzoeken?
 *
 * `samples` bevat per nodenaam de uitvoer uit een eerdere run; leeg laten mag.
 */
export function suggestionsFor(
  graph: WorkflowGraph,
  nodeId: string,
  samples: ReadonlyMap<string, unknown>,
): readonly ExpressionSuggestion[] {
  const suggestions: ExpressionSuggestion[] = [];

  const previous = predecessorOf(graph, nodeId);
  const incoming = previous === undefined ? undefined : samples.get(previous.name);
  suggestions.push({
    group: 'Wat er binnenkomt',
    label:
      previous === undefined
        ? 'alles wat de trigger binnenbracht'
        : `alles wat "${previous.name}" doorgaf`,
    expression: '{{ $json }}',
  });
  suggestions.push(...pathsOf(incoming, '$json', 'Wat er binnenkomt'));

  for (const ancestor of ancestorsOf(graph, nodeId)) {
    const group = `Uitvoer van "${ancestor.name}"`;
    suggestions.push({ group, label: 'de hele uitvoer', expression: `{{ $node["${ancestor.name}"] }}` });
    suggestions.push(...pathsOf(samples.get(ancestor.name), `$node["${ancestor.name}"]`, group));
  }

  suggestions.push(
    { group: 'Over deze run', label: 'tijdstip van de run', expression: '{{ $now }}' },
    { group: 'Over deze run', label: 'id van deze executie', expression: '{{ $executionId }}' },
    { group: 'Over deze run', label: 'id van deze workflow', expression: '{{ $workflowId }}' },
  );

  return suggestions;
}

/**
 * Knop met uitklapbare lijst. Bewust geen popover-bibliotheek: het is een lijst
 * knoppen onder een veld, en die hoort ook zonder muis te werken.
 */
export function ExpressionPicker(props: {
  suggestions: readonly ExpressionSuggestion[];
  onPick: (expression: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);

  const groups = new Map<string, ExpressionSuggestion[]>();
  for (const suggestion of props.suggestions) {
    const list = groups.get(suggestion.group);
    if (list === undefined) groups.set(suggestion.group, [suggestion]);
    else list.push(suggestion);
  }

  return (
    <div className="expr">
      <button
        type="button"
        className="btn small"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        title="Verwijzing naar gegevens invoegen"
      >
        {'{ }'}
      </button>
      {open && (
        <div className="expr-menu" role="menu">
          {[...groups.entries()].map(([group, items]) => (
            <div key={group} className="expr-group">
              <div className="expr-group-title">{group}</div>
              {items.map((item) => (
                <button
                  key={item.expression + item.label}
                  type="button"
                  role="menuitem"
                  className="expr-item"
                  onClick={() => {
                    props.onPick(item.expression);
                    setOpen(false);
                  }}
                >
                  <span className="expr-item-label">{item.label}</span>
                  <code>{item.expression}</code>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
