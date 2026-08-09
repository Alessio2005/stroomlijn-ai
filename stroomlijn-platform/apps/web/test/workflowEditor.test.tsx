import { BUILTIN_NODES } from '@stroomlijn/engine';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { WorkflowEditor } from '../src/views/WorkflowEditor.js';
import { renderWithProviders, stubFetch, type RouteMap } from './harness.js';

/**
 * De editor, getest op het enige dat er echt toe doet: dat een klant geen
 * workflow kan opslaan die de motor niet kan uitvoeren, en dat hij dát ziet
 * terwijl hij bezig is in plaats van pas na een mislukte opslagpoging.
 *
 * De nodecatalogus in deze tests is de echte lijst uit `@stroomlijn/engine`,
 * niet een verzonnen kopie. Een test met een eigen catalogus zou groen blijven
 * terwijl de motor iets anders verlangt.
 */

const CATALOGUE = BUILTIN_NODES.map((type) => ({
  type: type.type,
  label: type.label,
  kind: type.kind,
  description: type.description,
  branches: type.branches,
  fields: type.fields,
}));

const WORKFLOW = {
  id: 'wf-1',
  engine: 'stroomlijn',
  name: 'Factuurcontrole',
  description: '',
  active: false,
  archived: false,
  editable: true,
  minutesSavedPerRun: 10,
  hourlyRateEur: 60,
  createdAt: '2026-08-01T10:00:00.000Z',
  updatedAt: '2026-08-01T10:00:00.000Z',
};

function routes(graph: unknown, extra: RouteMap = {}): RouteMap {
  return {
    'GET /api/engine/nodes': { nodes: CATALOGUE },
    'GET /api/workflows/wf-1': WORKFLOW,
    'GET /api/workflows/wf-1/graph': { graph, issues: [], updatedAt: '2026-08-01T10:00:00.000Z' },
    'GET /api/connectors': [],
    'GET /api/executions': [],
    'GET /api/webhook-endpoints': [],
    ...extra,
  };
}

function open(): void {
  renderWithProviders(<WorkflowEditor workflowId="wf-1" onBack={() => undefined} onCreated={() => undefined} />);
}

describe('de workflow-editor', () => {
  it('toont een onvolledige node als fout zonder dat er opgeslagen hoeft te worden', async () => {
    const fetch = stubFetch(
      routes({
        version: 1,
        nodes: [
          { id: 'trigger', type: 'trigger.webhook', name: 'Melding binnen', parameters: {} },
          { id: 'log', type: 'flow.log', name: 'Notitie', parameters: {} },
        ],
        edges: [{ from: 'trigger', to: 'log' }],
      }),
    );

    open();

    expect(await screen.findByText('Bericht is verplicht')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Opslaan' })).toBeDisabled();
    expect(fetch.calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('weigert een workflow met een kring op te slaan', async () => {
    const fetch = stubFetch(
      routes({
        version: 1,
        nodes: [
          { id: 'trigger', type: 'trigger.webhook', name: 'Melding binnen', parameters: {} },
          { id: 'eerste', type: 'flow.log', name: 'Eerste notitie', parameters: { message: 'een' } },
          { id: 'tweede', type: 'flow.log', name: 'Tweede notitie', parameters: { message: 'twee' } },
        ],
        edges: [
          { from: 'trigger', to: 'eerste' },
          { from: 'eerste', to: 'tweede' },
          { from: 'tweede', to: 'eerste' },
        ],
      }),
    );

    open();

    expect(await screen.findByText(/De workflow bevat een kring/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Opslaan' })).toBeDisabled();
    expect(fetch.calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('laat een stap toevoegen, meldt wat er nog mist en slaat pas op als dat klopt', async () => {
    const user = userEvent.setup();
    // De opgeslagen graaf leeft hier net als op de server: wat de PUT
    // binnenkrijgt, is wat de volgende GET teruggeeft. Zonder dat zou het
    // scherm na opslaan terugvallen op de oude tekening en zou de test iets
    // bewijzen wat een klant nooit ziet.
    let saved: unknown = {
      version: 1,
      nodes: [{ id: 'trigger', type: 'trigger.webhook', name: 'Melding binnen', parameters: {} }],
      edges: [],
    };
    const fetch = stubFetch({
      'GET /api/engine/nodes': { nodes: CATALOGUE },
      'GET /api/workflows/wf-1': WORKFLOW,
      'GET /api/workflows/wf-1/graph': () => ({ graph: saved, issues: [], updatedAt: null }),
      'GET /api/connectors': [],
      'GET /api/executions': [],
      'GET /api/webhook-endpoints': [],
      'PUT /api/workflows/wf-1/graph': (body: unknown) => {
        saved = (body as { graph: unknown }).graph;
        return {
          ...WORKFLOW,
          issues: [
            {
              severity: 'warning',
              nodeId: 'node-2',
              message: '"Notitie in het logboek" is vanaf de trigger niet bereikbaar',
            },
          ],
        };
      },
    });

    open();

    // Een geldige graaf: er valt nog niets op te slaan.
    const save = await screen.findByRole('button', { name: 'Opslaan' });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Notitie in het logboek/ }));

    // De nieuwe stap is meteen geselecteerd; de melding staat zowel bovenaan
    // als in het eigenschappenpaneel van die stap.
    await waitFor(() => expect(screen.getAllByText('Bericht is verplicht').length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: 'Opslaan' })).toBeDisabled();

    await user.type(screen.getByLabelText(/Bericht/), 'Factuur verwerkt');

    await waitFor(() => expect(screen.queryAllByText('Bericht is verplicht')).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: 'Opslaan' }));

    await waitFor(() => expect(fetch.calls.some((call) => call.method === 'PUT')).toBe(true));
    const put = fetch.calls.find((call) => call.method === 'PUT');
    const graph = (put?.body as { graph: { nodes: { type: string; parameters: { message?: string } }[] } }).graph;
    expect(graph.nodes.map((node) => node.type)).toContain('flow.log');
    expect(graph.nodes.at(-1)?.parameters.message).toBe('Factuur verwerkt');

    // Een waarschuwing van de server blokkeert niet, maar wordt wel getoond.
    await waitFor(() =>
      expect(screen.getAllByText(/is vanaf de trigger niet bereikbaar/).length).toBeGreaterThan(0),
    );
    expect(await screen.findByText('Opgeslagen, met kanttekeningen.')).toBeInTheDocument();
  });
});
