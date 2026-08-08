import type { NodeRegistry } from './registry.js';
import { MAIN_BRANCH, type JsonObject, type WorkflowEdge, type WorkflowGraph, type WorkflowNode } from './types.js';

/**
 * De graaf: inlezen, controleren en op volgorde zetten.
 *
 * Een graaf komt uit twee richtingen binnen — uit de database (`jsonb`) en uit
 * een API-verzoek van de editor. Beide zijn `unknown` tot het tegendeel bewezen
 * is, dus `parseGraph` is streng: liever een duidelijke afwijzing bij het
 * opslaan dan een onbegrijpelijke fout halverwege een executie bij een klant.
 */

export class GraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphError';
  }
}

export interface GraphIssue {
  readonly severity: 'error' | 'warning';
  readonly nodeId: string | null;
  readonly message: string;
}

export function edgeKey(from: string, branch: string | undefined, to: string): string {
  return `${from}>${branch ?? MAIN_BRANCH}>${to}`;
}

export function branchOf(edge: WorkflowEdge): string {
  return edge.branch ?? MAIN_BRANCH;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_NODES = 200;
const MAX_EDGES = 500;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new GraphError(`${what} ontbreekt of is geen tekst`);
  }
  return value;
}

/** Leest een onbetrouwbare waarde in als graaf. Gooit bij structurele fouten. */
export function parseGraph(value: unknown): WorkflowGraph {
  if (!isPlainObject(value)) throw new GraphError('De graaf is geen object');
  if (value['version'] !== 1) throw new GraphError('Alleen graafversie 1 wordt ondersteund');

  const rawNodes = value['nodes'];
  const rawEdges = value['edges'] ?? [];
  if (!Array.isArray(rawNodes)) throw new GraphError('"nodes" moet een lijst zijn');
  if (!Array.isArray(rawEdges)) throw new GraphError('"edges" moet een lijst zijn');
  if (rawNodes.length === 0) throw new GraphError('Een workflow heeft minstens één node nodig');
  if (rawNodes.length > MAX_NODES) throw new GraphError(`Een workflow mag hoogstens ${MAX_NODES} nodes hebben`);
  if (rawEdges.length > MAX_EDGES) throw new GraphError(`Een workflow mag hoogstens ${MAX_EDGES} verbindingen hebben`);

  const nodes: WorkflowNode[] = rawNodes.map((entry, index) => {
    if (!isPlainObject(entry)) throw new GraphError(`Node ${index + 1} is geen object`);
    const id = requireString(entry['id'], `Node ${index + 1}: id`);
    if (!ID_PATTERN.test(id)) {
      throw new GraphError(`Node-id "${id}" mag alleen letters, cijfers, - en _ bevatten`);
    }
    const parameters = entry['parameters'] ?? {};
    if (!isPlainObject(parameters)) throw new GraphError(`Node "${id}": parameters moet een object zijn`);

    const onError = entry['onError'];
    if (onError !== undefined && onError !== 'stop' && onError !== 'continue') {
      throw new GraphError(`Node "${id}": onError moet "stop" of "continue" zijn`);
    }

    const retryRaw = entry['retry'];
    let retry: WorkflowNode['retry'];
    if (retryRaw !== undefined) {
      if (!isPlainObject(retryRaw)) throw new GraphError(`Node "${id}": retry moet een object zijn`);
      const maxAttempts = retryRaw['maxAttempts'];
      const backoffMs = retryRaw['backoffMs'];
      if (typeof maxAttempts !== 'number' || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
        throw new GraphError(`Node "${id}": retry.maxAttempts moet tussen 1 en 10 liggen`);
      }
      if (typeof backoffMs !== 'number' || backoffMs < 0 || backoffMs > 60_000) {
        throw new GraphError(`Node "${id}": retry.backoffMs moet tussen 0 en 60000 liggen`);
      }
      retry = { maxAttempts, backoffMs };
    }

    return {
      id,
      type: requireString(entry['type'], `Node "${id}": type`),
      name: requireString(entry['name'], `Node "${id}": naam`),
      parameters: parameters as JsonObject,
      ...(isPlainObject(entry['position']) &&
      typeof entry['position']['x'] === 'number' &&
      typeof entry['position']['y'] === 'number'
        ? { position: { x: entry['position']['x'], y: entry['position']['y'] } }
        : {}),
      ...(onError === undefined ? {} : { onError }),
      ...(retry === undefined ? {} : { retry }),
    };
  });

  const edges: WorkflowEdge[] = rawEdges.map((entry, index) => {
    if (!isPlainObject(entry)) throw new GraphError(`Verbinding ${index + 1} is geen object`);
    const branch = entry['branch'];
    if (branch !== undefined && typeof branch !== 'string') {
      throw new GraphError(`Verbinding ${index + 1}: branch moet tekst zijn`);
    }
    return {
      from: requireString(entry['from'], `Verbinding ${index + 1}: from`),
      to: requireString(entry['to'], `Verbinding ${index + 1}: to`),
      ...(branch === undefined ? {} : { branch }),
    };
  });

  return { version: 1, nodes, edges };
}

export function findTrigger(graph: WorkflowGraph, registry: NodeRegistry): WorkflowNode | undefined {
  return graph.nodes.find((node) => registry.get(node.type)?.kind === 'trigger');
}

/**
 * Kahn: nodes komen pas aan de beurt als al hun voorgangers geweest zijn.
 *
 * Dat is precies de garantie die de runner nodig heeft om in één pass te kunnen
 * beslissen of een node overgeslagen mag worden — bij een node weet hij dan
 * zeker dat élke inkomende verbinding al een oordeel heeft.
 */
export function topologicalOrder(graph: WorkflowGraph): readonly WorkflowNode[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, number>(graph.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>(graph.nodes.map((node) => [node.id, []]));

  for (const edge of graph.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) {
      throw new GraphError(`Verbinding ${edge.from} → ${edge.to} verwijst naar een node die niet bestaat`);
    }
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }

  // Stabiele volgorde: bij gelijke stand telt de volgorde in de graaf. Dat maakt
  // twee runs van dezelfde workflow reproduceerbaar, ook in de stapregistratie.
  const ready = graph.nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).map((node) => node.id);
  const ordered: WorkflowNode[] = [];

  while (ready.length > 0) {
    const id = ready.shift() as string;
    const node = byId.get(id);
    if (node === undefined) continue;
    ordered.push(node);
    for (const next of outgoing.get(id) ?? []) {
      const remaining = (incoming.get(next) ?? 0) - 1;
      incoming.set(next, remaining);
      if (remaining === 0) ready.push(next);
    }
  }

  if (ordered.length !== graph.nodes.length) {
    const stuck = graph.nodes.filter((node) => !ordered.includes(node)).map((node) => node.name);
    throw new GraphError(`De workflow bevat een kring: ${stuck.join(', ')}`);
  }
  return ordered;
}

/**
 * Volledige controle vóór opslaan of activeren.
 *
 * Levert een lijst; leeg betekent goedgekeurd. `warning` mag opgeslagen worden,
 * `error` niet — dat onderscheid staat de editor toe een half afgemaakte
 * workflow te bewaren zonder hem te kunnen activeren.
 */
export function validateGraph(graph: WorkflowGraph, registry: NodeRegistry): readonly GraphIssue[] {
  const issues: GraphIssue[] = [];
  const error = (message: string, nodeId: string | null = null): void => {
    issues.push({ severity: 'error', nodeId, message });
  };
  const warn = (message: string, nodeId: string | null = null): void => {
    issues.push({ severity: 'warning', nodeId, message });
  };

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const node of graph.nodes) {
    if (seenIds.has(node.id)) error(`Node-id "${node.id}" komt meer dan één keer voor`, node.id);
    seenIds.add(node.id);
    // Namen moeten uniek zijn omdat expressies erop verwijzen: $node["Naam"].
    if (seenNames.has(node.name)) error(`De naam "${node.name}" wordt door meer dan één node gebruikt`, node.id);
    seenNames.add(node.name);

    const type = registry.get(node.type);
    if (type === undefined) {
      error(`Onbekend nodetype "${node.type}"`, node.id);
      continue;
    }
    for (const message of type.validate(node.parameters)) error(message, node.id);
  }

  const triggers = graph.nodes.filter((node) => registry.get(node.type)?.kind === 'trigger');
  if (triggers.length === 0) error('De workflow heeft geen starttrigger');
  if (triggers.length > 1) error(`Er zijn ${triggers.length} triggers; een workflow start op precies één plek`);

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const seenEdges = new Set<string>();
  for (const edge of graph.edges) {
    const source = byId.get(edge.from);
    const target = byId.get(edge.to);
    if (source === undefined) {
      error(`Verbinding vanaf onbekende node "${edge.from}"`);
      continue;
    }
    if (target === undefined) {
      error(`Verbinding naar onbekende node "${edge.to}"`, edge.from);
      continue;
    }
    const key = edgeKey(edge.from, edge.branch, edge.to);
    if (seenEdges.has(key)) warn(`Dubbele verbinding ${source.name} → ${target.name}`, edge.from);
    seenEdges.add(key);

    const type = registry.get(source.type);
    if (type !== undefined && !type.branches.includes(branchOf(edge))) {
      error(`"${source.name}" heeft geen uitgang "${branchOf(edge)}"`, edge.from);
    }
    if (registry.get(target.type)?.kind === 'trigger') {
      error(`"${target.name}" is een trigger en kan geen inkomende verbinding hebben`, edge.to);
    }
  }

  // Kringen: alleen melden als de rest klopt, anders krijgt de klant twee
  // foutmeldingen over hetzelfde probleem.
  if (!issues.some((issue) => issue.severity === 'error')) {
    try {
      const ordered = topologicalOrder(graph);
      const trigger = triggers[0];
      if (trigger !== undefined) {
        const reachable = new Set<string>([trigger.id]);
        for (const node of ordered) {
          if (!reachable.has(node.id)) continue;
          for (const edge of graph.edges) {
            if (edge.from === node.id) reachable.add(edge.to);
          }
        }
        for (const node of graph.nodes) {
          if (!reachable.has(node.id)) warn(`"${node.name}" is vanaf de trigger niet bereikbaar`, node.id);
        }
      }
    } catch (cause) {
      error(cause instanceof Error ? cause.message : String(cause));
    }
  }

  return issues;
}

export function assertValidGraph(graph: WorkflowGraph, registry: NodeRegistry): void {
  const blocking = validateGraph(graph, registry).filter((issue) => issue.severity === 'error');
  if (blocking.length > 0) {
    throw new GraphError(blocking.map((issue) => issue.message).join('; '));
  }
}
