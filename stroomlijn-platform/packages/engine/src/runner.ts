import { type ExpressionScope, resolveParameters } from './expression.js';
import { branchOf, edgeKey, topologicalOrder } from './graph.js';
import type { NodeRegistry } from './registry.js';
import {
  MAIN_BRANCH,
  type JsonValue,
  type NodeOutcome,
  type NodeServices,
  type NodeStatus,
  type RunMetadata,
  type RunResult,
  type RunState,
  type StepRecord,
  type WorkflowGraph,
  type WorkflowNode,
} from './types.js';

/**
 * De runner.
 *
 * Eén doorloop in topologische volgorde. Omdat elke node pas aan de beurt komt
 * als al zijn voorgangers een oordeel hebben, kan er per node in één keer
 * besloten worden: draaien, of overslaan omdat er geen enkele actieve
 * verbinding naartoe loopt. Dat maakt takken en filters een gevolg van de
 * volgorde in plaats van een aparte mechaniek.
 *
 * Er wordt niets in het geheugen vastgehouden tussen twee runs. Onderbreken
 * (goedkeuring) schrijft de volledige tussenstand weg; hervatten leest hem
 * terug. Een herstart van de server midden in een wachtende workflow kost
 * daardoor niets.
 */

export interface RunOptions {
  readonly graph: WorkflowGraph;
  readonly registry: NodeRegistry;
  readonly services: NodeServices;
  readonly meta: RunMetadata;
  /** Wat de trigger binnenbracht; bij een webhook de ontvangen payload. */
  readonly trigger: JsonValue;
  /** Hervatten na een onderbreking. */
  readonly resume?: { readonly state: RunState; readonly payload: JsonValue };
  /** Injecteerbaar zodat tests niet echt hoeven te wachten. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly clock?: () => number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function runWorkflow(options: RunOptions): Promise<RunResult> {
  const { graph, registry, services, meta, trigger } = options;
  const sleep = options.sleep ?? defaultSleep;
  const clock = options.clock ?? ((): number => Date.now());

  const ordered = topologicalOrder(graph);
  const outputs: Record<string, JsonValue> = { ...(options.resume?.state.outputs ?? {}) };
  const statuses: Record<string, NodeStatus> = { ...(options.resume?.state.statuses ?? {}) };
  const activeEdges = new Set<string>(options.resume?.state.activeEdges ?? []);
  const steps: StepRecord[] = [];

  const nodesByName: Record<string, JsonValue> = {};
  const nameOf = new Map(graph.nodes.map((node) => [node.id, node.name]));
  for (const [id, value] of Object.entries(outputs)) {
    const name = nameOf.get(id);
    if (name !== undefined) nodesByName[name] = value;
  }

  const activate = (node: WorkflowNode, branch: string): void => {
    for (const edge of graph.edges) {
      if (edge.from === node.id && branchOf(edge) === branch) {
        activeEdges.add(edgeKey(edge.from, edge.branch, edge.to));
      }
    }
  };

  const record = (
    node: WorkflowNode,
    status: StepRecord['status'],
    startedAt: number,
    attempts: number,
    output: JsonValue,
    error: string | null,
  ): void => {
    const finished = clock();
    steps.push({
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      status,
      attempts,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date(finished).toISOString(),
      durationMs: finished - startedAt,
      output,
      error,
    });
  };

  /* --- Hervatten: de onderbroken node krijgt zijn antwoord alsnog ---------- */
  const resumeState = options.resume;
  if (resumeState !== undefined) {
    const nodeId = resumeState.state.suspendedNodeId;
    const node = graph.nodes.find((candidate) => candidate.id === nodeId);
    if (node === undefined) {
      throw new Error(`Kan niet hervatten: node "${String(nodeId)}" bestaat niet meer in deze workflow`);
    }
    const startedAt = clock();
    outputs[node.id] = resumeState.payload;
    nodesByName[node.name] = resumeState.payload;
    statuses[node.id] = 'done';
    activate(node, MAIN_BRANCH);
    record(node, 'done', startedAt, 1, resumeState.payload, null);
  }

  let lastOutput: JsonValue = trigger;
  let stoppedReason: string | null = null;

  for (const node of ordered) {
    if (statuses[node.id] !== undefined) continue;

    const type = registry.get(node.type);
    if (type === undefined) {
      const startedAt = clock();
      statuses[node.id] = 'error';
      record(node, 'error', startedAt, 0, null, `Onbekend nodetype "${node.type}"`);
      return {
        status: 'error',
        steps,
        state: { outputs, statuses, activeEdges: [...activeEdges] },
        output: lastOutput,
        error: `Onbekend nodetype "${node.type}"`,
        stoppedReason,
        suspension: null,
      };
    }

    /* --- Is deze node aan de beurt? --------------------------------------- */
    //
    // Overslaan wordt net zo goed vastgelegd als draaien. Voor de klant is
    // "deze stap is niet uitgevoerd omdat het filter tegenhield" precies zo
    // belangrijk als wat er wél gebeurde; zonder die regel eindigt het
    // executiescherm halverwege zonder uitleg.
    const incoming = graph.edges.filter((edge) => edge.to === node.id);
    let input: JsonValue;
    if (incoming.length === 0) {
      if (type.kind !== 'trigger') {
        // Losse node zonder inkomende verbinding: hij hoort nergens bij.
        const skippedAt = clock();
        statuses[node.id] = 'skipped';
        record(node, 'skipped', skippedAt, 0, null, null);
        continue;
      }
      input = trigger;
    } else {
      const active = incoming.filter((edge) => activeEdges.has(edgeKey(edge.from, edge.branch, edge.to)));
      if (active.length === 0) {
        const skippedAt = clock();
        statuses[node.id] = 'skipped';
        record(node, 'skipped', skippedAt, 0, null, null);
        continue;
      }
      const source = active[0];
      input = source === undefined ? null : (outputs[source.from] ?? null);
    }

    /* --- Parameters invullen ---------------------------------------------- */
    const startedAt = clock();
    const scope: ExpressionScope = { json: input, nodes: nodesByName, meta };
    let parameters;
    try {
      parameters = resolveParameters(node.parameters, scope);
    } catch (cause) {
      const message = `Expressie in "${node.name}": ${errorMessage(cause)}`;
      if (node.onError === 'continue') {
        outputs[node.id] = { error: message };
        nodesByName[node.name] = { error: message };
        statuses[node.id] = 'done';
        activate(node, MAIN_BRANCH);
        record(node, 'error', startedAt, 1, { error: message }, message);
        continue;
      }
      statuses[node.id] = 'error';
      record(node, 'error', startedAt, 1, null, message);
      return {
        status: 'error',
        steps,
        state: { outputs, statuses, activeEdges: [...activeEdges] },
        output: lastOutput,
        error: message,
        stoppedReason,
        suspension: null,
      };
    }

    /* --- Uitvoeren, met eventuele nieuwe pogingen -------------------------- */
    const maxAttempts = node.retry?.maxAttempts ?? 1;
    const backoffMs = node.retry?.backoffMs ?? 0;
    let outcome: NodeOutcome | undefined;
    let failure: string | undefined;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      try {
        outcome = await type.execute({ json: input, parameters }, { node, services, meta });
        failure = undefined;
        break;
      } catch (cause) {
        failure = errorMessage(cause);
        if (attempt < maxAttempts) {
          services.log('warn', `"${node.name}" mislukte (poging ${attempt}/${maxAttempts}): ${failure}`, {
            nodeId: node.id,
          });
          // Lineaire backoff. Exponentieel klinkt beter maar levert bij de
          // maximaal 10 pogingen die een node mag doen niets extra's op.
          await sleep(backoffMs * attempt);
        }
      }
    }

    if (failure !== undefined || outcome === undefined) {
      const message = failure ?? 'De node leverde geen resultaat';
      if (node.onError === 'continue') {
        outputs[node.id] = { error: message };
        nodesByName[node.name] = { error: message };
        statuses[node.id] = 'done';
        activate(node, MAIN_BRANCH);
        record(node, 'error', startedAt, attempts, { error: message }, message);
        continue;
      }
      statuses[node.id] = 'error';
      record(node, 'error', startedAt, attempts, null, message);
      return {
        status: 'error',
        steps,
        state: { outputs, statuses, activeEdges: [...activeEdges] },
        output: lastOutput,
        error: `${node.name}: ${message}`,
        stoppedReason,
        suspension: null,
      };
    }

    /* --- Uitkomst verwerken ----------------------------------------------- */
    if (outcome.kind === 'suspend') {
      record(node, 'suspended', startedAt, attempts, null, null);
      return {
        status: 'suspended',
        steps,
        state: {
          outputs,
          statuses,
          activeEdges: [...activeEdges],
          suspendedNodeId: node.id,
          correlationId: outcome.correlationId,
        },
        output: lastOutput,
        error: null,
        stoppedReason,
        suspension: { nodeId: node.id, reason: outcome.reason, correlationId: outcome.correlationId },
      };
    }

    if (outcome.kind === 'stop') {
      statuses[node.id] = 'stopped';
      outputs[node.id] = input;
      nodesByName[node.name] = input;
      stoppedReason = outcome.reason;
      record(node, 'stopped', startedAt, attempts, input, null);
      continue;
    }

    outputs[node.id] = outcome.output;
    nodesByName[node.name] = outcome.output;
    statuses[node.id] = 'done';
    lastOutput = outcome.output;
    activate(node, outcome.branch ?? MAIN_BRANCH);
    record(node, 'done', startedAt, attempts, outcome.output, null);
  }

  return {
    status: 'success',
    steps,
    state: { outputs, statuses, activeEdges: [...activeEdges] },
    output: lastOutput,
    error: null,
    stoppedReason,
    suspension: null,
  };
}
