import { describe, expect, it } from 'vitest';
import {
  GraphError,
  createDefaultRegistry,
  parseGraph,
  topologicalOrder,
  validateGraph,
  type WorkflowGraph,
} from '../src/index.js';

const registry = createDefaultRegistry();

function graph(partial: Partial<WorkflowGraph> = {}): WorkflowGraph {
  return {
    version: 1,
    nodes: [
      { id: 'start', type: 'trigger.webhook', name: 'Webhook', parameters: {} },
      { id: 'log', type: 'flow.log', name: 'Log', parameters: { message: 'ok' } },
    ],
    edges: [{ from: 'start', to: 'log' }],
    ...partial,
  };
}

describe('Graaf', () => {
  describe('Inlezen', () => {
    it('leest een geldige graaf', () => {
      const parsed = parseGraph(JSON.parse(JSON.stringify(graph())));
      expect(parsed.nodes).toHaveLength(2);
      expect(parsed.edges[0]?.from).toBe('start');
    });

    it('weigert een andere versie', () => {
      expect(() => parseGraph({ version: 2, nodes: [], edges: [] })).toThrow(GraphError);
    });

    it('weigert een lege graaf', () => {
      expect(() => parseGraph({ version: 1, nodes: [], edges: [] })).toThrow(/minstens één node/);
    });

    it('weigert een node-id met vreemde tekens', () => {
      expect(() =>
        parseGraph({
          version: 1,
          nodes: [{ id: 'a b/c', type: 'trigger.webhook', name: 'X', parameters: {} }],
          edges: [],
        }),
      ).toThrow(/alleen letters/);
    });

    it('weigert een onmogelijke retry-instelling', () => {
      expect(() =>
        parseGraph({
          version: 1,
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'X', parameters: {}, retry: { maxAttempts: 99, backoffMs: 0 } },
          ],
          edges: [],
        }),
      ).toThrow(/maxAttempts/);
    });
  });

  describe('Volgorde', () => {
    it('zet voorgangers vooraan', () => {
      const ordered = topologicalOrder(graph());
      expect(ordered.map((node) => node.id)).toEqual(['start', 'log']);
    });

    it('herkent een kring', () => {
      expect(() =>
        topologicalOrder({
          version: 1,
          nodes: [
            { id: 'a', type: 'flow.log', name: 'A', parameters: { message: 'x' } },
            { id: 'b', type: 'flow.log', name: 'B', parameters: { message: 'x' } },
          ],
          edges: [
            { from: 'a', to: 'b' },
            { from: 'b', to: 'a' },
          ],
        }),
      ).toThrow(/kring/);
    });
  });

  describe('Controle', () => {
    it('keurt een correcte workflow goed', () => {
      expect(validateGraph(graph(), registry)).toEqual([]);
    });

    it('eist precies één trigger', () => {
      const zonder = validateGraph(
        { version: 1, nodes: [{ id: 'log', type: 'flow.log', name: 'Log', parameters: { message: 'x' } }], edges: [] },
        registry,
      );
      expect(zonder.some((issue) => issue.message.includes('geen starttrigger'))).toBe(true);

      const twee = validateGraph(
        graph({
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'A', parameters: {} },
            { id: 'b', type: 'trigger.webhook', name: 'B', parameters: {} },
          ],
          edges: [],
        }),
        registry,
      );
      expect(twee.some((issue) => issue.message.includes('2 triggers'))).toBe(true);
    });

    it('eist unieke namen, omdat expressies erop verwijzen', () => {
      const issues = validateGraph(
        graph({
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'Zelfde', parameters: {} },
            { id: 'b', type: 'flow.log', name: 'Zelfde', parameters: { message: 'x' } },
          ],
          edges: [{ from: 'a', to: 'b' }],
        }),
        registry,
      );
      expect(issues.some((issue) => issue.message.includes('meer dan één node'))).toBe(true);
    });

    it('weigert een tak die de bronnode niet heeft', () => {
      const issues = validateGraph(
        graph({
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'A', parameters: {} },
            { id: 'b', type: 'flow.log', name: 'B', parameters: { message: 'x' } },
          ],
          edges: [{ from: 'a', to: 'b', branch: 'true' }],
        }),
        registry,
      );
      expect(issues.some((issue) => issue.message.includes('geen uitgang'))).toBe(true);
    });

    it('geeft de parametercontrole van de node zelf door', () => {
      const issues = validateGraph(
        graph({
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'A', parameters: {} },
            { id: 'b', type: 'http.request', name: 'Call', parameters: { url: 'http://onveilig.nl' } },
          ],
          edges: [{ from: 'a', to: 'b' }],
        }),
        registry,
      );
      expect(issues.some((issue) => issue.message.includes('https'))).toBe(true);
    });

    it('waarschuwt over een node die nooit aan de beurt komt', () => {
      const issues = validateGraph(
        graph({
          nodes: [
            { id: 'a', type: 'trigger.webhook', name: 'A', parameters: {} },
            { id: 'b', type: 'flow.log', name: 'B', parameters: { message: 'x' } },
            { id: 'los', type: 'flow.log', name: 'Los', parameters: { message: 'x' } },
          ],
          edges: [{ from: 'a', to: 'b' }],
        }),
        registry,
      );
      expect(issues).toContainEqual({ severity: 'warning', nodeId: 'los', message: '"Los" is vanaf de trigger niet bereikbaar' });
    });
  });
});
