import { describe, expect, it } from 'vitest';
import {
  createDefaultRegistry,
  runWorkflow,
  type JsonObject,
  type JsonValue,
  type NodeServices,
  type RunMetadata,
  type WorkflowGraph,
} from '../src/index.js';

const registry = createDefaultRegistry();

const meta: RunMetadata = {
  executionId: 'exec-1',
  workflowId: 'wf-1',
  tenantId: 'tenant-1',
  now: new Date('2026-08-08T10:00:00.000Z'),
};

interface Recorder extends NodeServices {
  readonly connectorCalls: { connectionId: string; method: string; path: string; body?: JsonValue }[];
  readonly httpCalls: { url: string; method: string }[];
  readonly logs: { level: string; message: string }[];
}

function createServices(overrides: Partial<NodeServices> = {}): Recorder {
  const connectorCalls: Recorder['connectorCalls'] = [];
  const httpCalls: Recorder['httpCalls'] = [];
  const logs: Recorder['logs'] = [];
  return {
    connectorCalls,
    httpCalls,
    logs,
    connectorRequest: async (input) => {
      connectorCalls.push({ ...input });
      return { status: 200, body: { ok: true, path: input.path } };
    },
    httpRequest: async (input) => {
      httpCalls.push({ url: input.url, method: input.method });
      return { status: 200, body: { ok: true } };
    },
    requestApproval: async () => ({ approvalId: 'approval-1' }),
    log: (level, message) => {
      logs.push({ level, message });
    },
    ...overrides,
  };
}

/** Vaste klok: stapduren zijn dan reproduceerbaar in de assertions. */
function fixedClock(): () => number {
  let value = 1_000;
  return () => {
    value += 5;
    return value;
  };
}

const trigger: JsonObject = { factuur: { nummer: 'F-1', bedrag: 250 } };

describe('Runner', () => {
  it('draait een rechte lijn en geeft de laatste uitvoer terug', async () => {
    const graph: WorkflowGraph = {
      version: 1,
      nodes: [
        { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
        {
          id: 'set',
          type: 'transform.set',
          name: 'Velden',
          parameters: { fields: { referentie: '{{ $json.factuur.nummer }}', bedrag: '{{ $json.factuur.bedrag }}' } },
        },
      ],
      edges: [{ from: 'start', to: 'set' }],
    };

    const result = await runWorkflow({ graph, registry, services: createServices(), meta, trigger, clock: fixedClock() });

    expect(result.status).toBe('success');
    expect(result.output).toEqual({ referentie: 'F-1', bedrag: 250 });
    expect(result.steps.map((step) => step.status)).toEqual(['done', 'done']);
  });

  it('injecteert het koppeling-id maar nooit een token', async () => {
    const services = createServices();
    const graph: WorkflowGraph = {
      version: 1,
      nodes: [
        { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
        {
          id: 'mb',
          type: 'connector.request',
          name: 'Moneybird',
          parameters: {
            connectionId: 'c0ffee00-0000-4000-8000-000000000001',
            method: 'POST',
            path: 'sales_invoices',
            body: { reference: '{{ $json.factuur.nummer }}' },
          },
        },
      ],
      edges: [{ from: 'start', to: 'mb' }],
    };

    const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

    expect(result.status).toBe('success');
    expect(services.connectorCalls).toEqual([
      {
        connectionId: 'c0ffee00-0000-4000-8000-000000000001',
        method: 'POST',
        path: 'sales_invoices',
        body: { reference: 'F-1' },
      },
    ]);
    expect(JSON.stringify(graph)).not.toMatch(/token|secret|bearer/i);
  });

  it('stopt de run wanneer een filter niet doorlaat', async () => {
    const graph: WorkflowGraph = {
      version: 1,
      nodes: [
        { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
        {
          id: 'filter',
          type: 'flow.filter',
          name: 'Alleen boven 1000',
          parameters: {
            conditions: [{ left: '{{ $json.factuur.bedrag }}', operator: 'gt', right: 1000 }],
            stopReason: 'Bedrag onder de drempel',
          },
        },
        { id: 'log', type: 'flow.log', name: 'Log', parameters: { message: 'zou niet mogen' } },
      ],
      edges: [
        { from: 'start', to: 'filter' },
        { from: 'filter', to: 'log' },
      ],
    };

    const services = createServices();
    const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

    expect(result.status).toBe('success');
    expect(result.stoppedReason).toBe('Bedrag onder de drempel');
    expect(services.logs).toEqual([]);
    expect(result.steps.at(-1)).toMatchObject({ nodeId: 'log', status: 'skipped' });
  });

  it('volgt bij een splitsing alleen de gekozen tak', async () => {
    const graph: WorkflowGraph = {
      version: 1,
      nodes: [
        { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
        {
          id: 'if',
          type: 'flow.if',
          name: 'Groot bedrag?',
          parameters: { conditions: [{ left: '{{ $json.factuur.bedrag }}', operator: 'gte', right: 100 }] },
        },
        { id: 'ja', type: 'flow.log', name: 'Ja', parameters: { message: 'groot' } },
        { id: 'nee', type: 'flow.log', name: 'Nee', parameters: { message: 'klein' } },
      ],
      edges: [
        { from: 'start', to: 'if' },
        { from: 'if', to: 'ja', branch: 'true' },
        { from: 'if', to: 'nee', branch: 'false' },
      ],
    };

    const services = createServices();
    const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

    expect(result.status).toBe('success');
    expect(services.logs.map((entry) => entry.message)).toEqual(['groot']);
    const statuses = Object.fromEntries(result.steps.map((step) => [step.nodeId, step.status]));
    expect(statuses).toMatchObject({ ja: 'done', nee: 'skipped' });
  });

  describe('Fouten', () => {
    it('stopt standaard en meldt welke node het was', async () => {
      const graph: WorkflowGraph = {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          { id: 'call', type: 'http.request', name: 'Externe API', parameters: { url: 'https://voorbeeld.nl/x' } },
          { id: 'log', type: 'flow.log', name: 'Log', parameters: { message: 'daarna' } },
        ],
        edges: [
          { from: 'start', to: 'call' },
          { from: 'call', to: 'log' },
        ],
      };

      const services = createServices({
        httpRequest: async () => {
          throw new Error('502 van de leverancier');
        },
      });
      const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

      expect(result.status).toBe('error');
      expect(result.error).toBe('Externe API: 502 van de leverancier');
      expect(result.steps.map((step) => step.nodeId)).toEqual(['start', 'call']);
    });

    it('gaat door met onError: continue en bewaart de fout als uitvoer', async () => {
      const graph: WorkflowGraph = {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'call',
            type: 'http.request',
            name: 'Verrijking',
            parameters: { url: 'https://voorbeeld.nl/x' },
            onError: 'continue',
          },
          {
            id: 'set',
            type: 'transform.set',
            name: 'Velden',
            parameters: { fields: { melding: '{{ $node["Verrijking"].error }}' } },
          },
        ],
        edges: [
          { from: 'start', to: 'call' },
          { from: 'call', to: 'set' },
        ],
      };

      const services = createServices({
        httpRequest: async () => {
          throw new Error('tijdelijk niet bereikbaar');
        },
      });
      const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

      expect(result.status).toBe('success');
      expect(result.output).toEqual({ melding: 'tijdelijk niet bereikbaar' });
    });

    it('probeert opnieuw volgens de retry-instelling', async () => {
      let attempts = 0;
      const graph: WorkflowGraph = {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          {
            id: 'call',
            type: 'http.request',
            name: 'Wankele API',
            parameters: { url: 'https://voorbeeld.nl/x' },
            retry: { maxAttempts: 3, backoffMs: 10 },
          },
        ],
        edges: [{ from: 'start', to: 'call' }],
      };

      const slept: number[] = [];
      const services = createServices({
        httpRequest: async () => {
          attempts += 1;
          if (attempts < 3) throw new Error('503');
          return { status: 200, body: { ok: true } };
        },
      });

      const result = await runWorkflow({
        graph,
        registry,
        services,
        meta,
        trigger,
        clock: fixedClock(),
        sleep: async (ms) => {
          slept.push(ms);
        },
      });

      expect(result.status).toBe('success');
      expect(attempts).toBe(3);
      expect(slept).toEqual([10, 20]);
      expect(result.steps.at(-1)?.attempts).toBe(3);
    });

    it('behandelt een kapotte expressie als een fout van die node', async () => {
      const graph: WorkflowGraph = {
        version: 1,
        nodes: [
          { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
          { id: 'set', type: 'transform.set', name: 'Velden', parameters: { fields: { x: '{{ $onbekend.y }}' } } },
        ],
        edges: [{ from: 'start', to: 'set' }],
      };

      const result = await runWorkflow({ graph, registry, services: createServices(), meta, trigger, clock: fixedClock() });
      expect(result.status).toBe('error');
      expect(result.error).toMatch(/Expressie in "Velden"/);
    });
  });

  describe('Onderbreken en hervatten', () => {
    const graph: WorkflowGraph = {
      version: 1,
      nodes: [
        { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
        {
          id: 'goedkeuring',
          type: 'approval.request',
          name: 'Akkoord?',
          parameters: { title: 'Factuur {{ $json.factuur.nummer }} boeken?' },
        },
        {
          id: 'boeken',
          type: 'connector.request',
          name: 'Boeken',
          parameters: {
            connectionId: 'c0ffee00-0000-4000-8000-000000000001',
            method: 'POST',
            path: 'sales_invoices',
            body: { besluit: '{{ $node["Akkoord?"].status }}' },
          },
        },
      ],
      edges: [
        { from: 'start', to: 'goedkeuring' },
        { from: 'goedkeuring', to: 'boeken' },
      ],
    };

    it('onderbreekt bij een goedkeuring en bewaart de tussenstand', async () => {
      const services = createServices();
      const result = await runWorkflow({ graph, registry, services, meta, trigger, clock: fixedClock() });

      expect(result.status).toBe('suspended');
      expect(result.suspension).toEqual({
        nodeId: 'goedkeuring',
        reason: 'Wacht op goedkeuring',
        correlationId: 'approval-1',
      });
      expect(result.state.suspendedNodeId).toBe('goedkeuring');
      expect(services.connectorCalls).toEqual([]);
      // De tussenstand moet ongewijzigd door JSON heen kunnen: hij gaat als
      // jsonb de database in en komt daar weer uit.
      expect(JSON.parse(JSON.stringify(result.state))).toEqual(result.state);
    });

    it('pakt de draad op zonder eerdere nodes opnieuw te draaien', async () => {
      const first = await runWorkflow({ graph, registry, services: createServices(), meta, trigger, clock: fixedClock() });
      const services = createServices();

      const resumed = await runWorkflow({
        graph,
        registry,
        services,
        meta,
        trigger,
        clock: fixedClock(),
        resume: { state: JSON.parse(JSON.stringify(first.state)) as typeof first.state, payload: { status: 'approved' } },
      });

      expect(resumed.status).toBe('success');
      expect(services.connectorCalls).toEqual([
        {
          connectionId: 'c0ffee00-0000-4000-8000-000000000001',
          method: 'POST',
          path: 'sales_invoices',
          body: { besluit: 'approved' },
        },
      ]);
      // De trigger draait niet opnieuw; alleen de hervatte node en wat erna komt.
      expect(resumed.steps.map((step) => step.nodeId)).toEqual(['goedkeuring', 'boeken']);
    });

    it('weigert te hervatten wanneer de node uit de workflow verdwenen is', async () => {
      const first = await runWorkflow({ graph, registry, services: createServices(), meta, trigger, clock: fixedClock() });
      const gewijzigd: WorkflowGraph = {
        version: 1,
        nodes: graph.nodes.filter((node) => node.id !== 'goedkeuring'),
        edges: [],
      };

      await expect(
        runWorkflow({
          graph: gewijzigd,
          registry,
          services: createServices(),
          meta,
          trigger,
          resume: { state: first.state, payload: { status: 'approved' } },
        }),
      ).rejects.toThrow(/bestaat niet meer/);
    });
  });
});
