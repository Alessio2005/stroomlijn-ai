import {
  MAIN_BRANCH,
  NodeRegistry,
  BUILTIN_NODES,
  branchOf,
  edgeKey,
  validateGraph,
  type GraphIssue,
  type JsonObject,
  type JsonValue,
  type NodeField,
  type NodeType,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@stroomlijn/engine';
import type { EngineNodeType } from '../api.js';

/**
 * De graafbewerkingen achter de editor — puur, zonder React.
 *
 * Twee dingen zijn hier bewust geregeld:
 *
 *  1. **De validatie is dezelfde code als op de server.** `validateGraph` komt
 *     uit `@stroomlijn/engine`, het pakket dat het Control Plane ook gebruikt.
 *     Daardoor ziet de klant tijdens het tekenen exact de melding die hij bij
 *     opslaan zou krijgen, in plaats van een tweede, net iets andere lijst
 *     regels die na een wijziging aan de motor stilletjes achterloopt.
 *  2. **De catalogus komt van de server.** Wat een klant op het canvas mag
 *     zetten bepaalt `GET /api/engine/nodes`, niet deze bundel. Kent de server
 *     een nodetype dat hier nog niet in zit, dan valideren we dat type
 *     structureel mee (verbindingen, takken, kringen) en laat de server het
 *     laatste woord over de parameters.
 */

const LOCAL_TYPES = new Map(BUILTIN_NODES.map((type) => [type.type, type]));

/**
 * Bouwt de registry waarmee de editor valideert.
 *
 * Voor elk type uit de catalogus pakt hij het echte `NodeType` als de bundel
 * dat kent. Zo niet, dan komt er een plaatsvervanger die alleen de takken kent:
 * genoeg voor de structuurcontrole, en zonder te doen alsof we de parameters
 * van dat type kunnen beoordelen. `execute` wordt in de browser nooit
 * aangeroepen — de editor voert niets uit, hij tekent alleen.
 */
export function registryFor(catalogue: readonly EngineNodeType[]): NodeRegistry {
  const types: NodeType[] = catalogue.map((entry) => {
    const local = LOCAL_TYPES.get(entry.type);
    if (local !== undefined) return local;
    return {
      type: entry.type,
      label: entry.label,
      kind: entry.kind,
      branches: entry.branches.length === 0 ? [MAIN_BRANCH] : entry.branches,
      description: entry.description,
      fields: entry.fields,
      validate: () => [],
      execute: async () => {
        throw new Error('De editor voert geen nodes uit');
      },
    };
  });
  return new NodeRegistry(types);
}

export const EMPTY_GRAPH: WorkflowGraph = { version: 1, nodes: [], edges: [] };

export function inspect(graph: WorkflowGraph, registry: NodeRegistry): readonly GraphIssue[] {
  return validateGraph(graph, registry);
}

export function blockingIssues(issues: readonly GraphIssue[]): readonly GraphIssue[] {
  return issues.filter((issue) => issue.severity === 'error');
}

/** Bevindingen op node-id, zodat het canvas ze naast de juiste node kan zetten. */
export function issuesByNode(issues: readonly GraphIssue[]): ReadonlyMap<string, readonly GraphIssue[]> {
  const map = new Map<string, GraphIssue[]>();
  for (const issue of issues) {
    if (issue.nodeId === null) continue;
    const list = map.get(issue.nodeId);
    if (list === undefined) map.set(issue.nodeId, [issue]);
    else list.push(issue);
  }
  return map;
}

/* ------------------------------- Nodes erbij ------------------------------- */

/** Beginwaarde per veldsoort, zodat het formulier meteen iets te tonen heeft. */
function defaultValue(field: NodeField): JsonValue | undefined {
  switch (field.kind) {
    case 'text':
    case 'textarea':
    case 'connection':
      return '';
    case 'select':
      return field.options?.[0]?.value ?? '';
    case 'boolean':
      return false;
    case 'keyValue':
      return {};
    case 'conditions':
      return [];
    case 'json':
      // Bewust weglaten: een lege `body` is iets anders dan `{}`. Bij een GET
      // hoort er helemaal geen inhoud mee te gaan.
      return undefined;
    default:
      return undefined;
  }
}

export function defaultParameters(fields: readonly NodeField[]): JsonObject {
  const parameters: { [key: string]: JsonValue } = {};
  for (const field of fields) {
    const value = defaultValue(field);
    if (value !== undefined) parameters[field.key] = value;
  }
  return parameters;
}

function nextNodeId(graph: WorkflowGraph): string {
  const taken = new Set(graph.nodes.map((node) => node.id));
  let counter = graph.nodes.length + 1;
  while (taken.has(`node-${counter}`)) counter += 1;
  return `node-${counter}`;
}

/**
 * Een unieke naam. Namen moeten uniek zijn omdat expressies erop verwijzen
 * (`$node["Naam"]`); twee stappen met dezelfde naam is daarom een fout en niet
 * alleen onhandig.
 */
function uniqueName(graph: WorkflowGraph, base: string): string {
  const taken = new Set(graph.nodes.map((node) => node.name));
  if (!taken.has(base)) return base;
  let counter = 2;
  while (taken.has(`${base} ${counter}`)) counter += 1;
  return `${base} ${counter}`;
}

export function addNode(
  graph: WorkflowGraph,
  entry: EngineNodeType,
  position: { x: number; y: number },
): { graph: WorkflowGraph; nodeId: string } {
  const node: WorkflowNode = {
    id: nextNodeId(graph),
    type: entry.type,
    name: uniqueName(graph, entry.label),
    parameters: defaultParameters(entry.fields),
    position,
  };
  return { graph: { ...graph, nodes: [...graph.nodes, node] }, nodeId: node.id };
}

export function patchNode(graph: WorkflowGraph, id: string, patch: Partial<WorkflowNode>): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
  };
}

export function setParameter(graph: WorkflowGraph, id: string, key: string, value: JsonValue | undefined): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.id !== id) return node;
      const parameters: { [key: string]: JsonValue } = { ...node.parameters };
      if (value === undefined) delete parameters[key];
      else parameters[key] = value;
      return { ...node, parameters };
    }),
  };
}

export function removeNode(graph: WorkflowGraph, id: string): WorkflowGraph {
  return {
    version: 1,
    nodes: graph.nodes.filter((node) => node.id !== id),
    edges: graph.edges.filter((edge) => edge.from !== id && edge.to !== id),
  };
}

/* ---------------------------------- Takken --------------------------------- */

export function connect(graph: WorkflowGraph, edge: WorkflowEdge): WorkflowGraph {
  const key = edgeKey(edge.from, edge.branch, edge.to);
  if (graph.edges.some((existing) => edgeKey(existing.from, existing.branch, existing.to) === key)) {
    return graph;
  }
  return { ...graph, edges: [...graph.edges, edge] };
}

export function disconnect(graph: WorkflowGraph, key: string): WorkflowGraph {
  return {
    ...graph,
    edges: graph.edges.filter((edge) => edgeKey(edge.from, edge.branch, edge.to) !== key),
  };
}

/**
 * Alle nodes die vóór deze node kunnen draaien.
 *
 * De expressiehulp gebruikt dit: `$node["…"]` mag alleen verwijzen naar een
 * stap die in dezelfde run al een uitvoer heeft. Een node verderop in de graaf
 * aanbieden levert gegarandeerd een fout tijdens de run.
 */
export function ancestorsOf(graph: WorkflowGraph, id: string): readonly WorkflowNode[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const edge of graph.edges) {
      if (edge.to !== current || seen.has(edge.from)) continue;
      seen.add(edge.from);
      queue.push(edge.from);
    }
  }
  return graph.nodes.filter((node) => seen.has(node.id) && byId.has(node.id));
}

/** De directe voorganger over de hoofdtak; dat is wat `$json` straks bevat. */
export function predecessorOf(graph: WorkflowGraph, id: string): WorkflowNode | undefined {
  const incoming = graph.edges.find((edge) => edge.to === id);
  if (incoming === undefined) return undefined;
  return graph.nodes.find((node) => node.id === incoming.from);
}

export { branchOf, edgeKey, MAIN_BRANCH };
