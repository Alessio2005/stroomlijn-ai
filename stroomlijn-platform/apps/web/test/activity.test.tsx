import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Activity } from '../src/views/Activity.js';
import { Settings } from '../src/views/Settings.js';
import { renderWithProviders, stubFetch, type RouteMap } from './harness.js';

/**
 * Activiteit en instellingen.
 *
 * Bij het logboek gaat het om twee dingen: dat een handeling in gewone taal
 * verschijnt in plaats van als sleutel, en dat een filter écht naar de server
 * gaat. Filteren in de browser over alleen de opgehaalde regels zou bij
 * "vorige maand" een antwoord geven dat compleet lijkt maar het niet is.
 */

const ENTRIES = [
  {
    id: '3',
    actorType: 'user',
    actorId: 'u-1',
    actorEmail: 'anna@bakkerij.nl',
    actorName: 'Anna',
    action: 'workflow.graph.update',
    subject: 'wf-1',
    metadata: { nodes: 4, edges: 3 },
    createdAt: '2026-08-09T09:30:00.000Z',
  },
  {
    id: '2',
    actorType: 'system',
    actorId: null,
    actorEmail: null,
    actorName: null,
    action: 'oauth.refreshed',
    subject: 'conn-1',
    metadata: {},
    createdAt: '2026-08-09T08:00:00.000Z',
  },
];

function routes(extra: RouteMap = {}): RouteMap {
  return {
    'GET /api/audit': { actions: ['workflow.graph.update', 'oauth.refreshed'], entries: ENTRIES },
    ...extra,
  };
}

describe('activiteit', () => {
  it('toont wie wat deed, in gewone taal', async () => {
    stubFetch(routes());
    renderWithProviders(<Activity />);

    // "wf-1" staat alleen in de tabel; de handeling en de actor komen ook in
    // de filterlijst voor, dus daar is één treffer niet te verwachten.
    expect(await screen.findByText('wf-1')).toBeInTheDocument();
    expect(screen.getAllByText('Workflow bewerkt').length).toBeGreaterThan(1);
    expect(screen.getAllByText('anna@bakkerij.nl').length).toBeGreaterThan(1);
    // Een handeling zonder gebruiker is niet "null" maar het systeem.
    expect(screen.getByText('Stroomlijn (systeem)')).toBeInTheDocument();
    expect(screen.getByText('nodes: 4 · edges: 3')).toBeInTheDocument();
  });

  it('stuurt een filter mee naar de server in plaats van in de browser te zeven', async () => {
    const user = userEvent.setup();
    const fetch = stubFetch(routes());
    renderWithProviders(<Activity />);

    await screen.findByText('wf-1');
    await user.selectOptions(screen.getByDisplayValue('Alle handelingen'), 'oauth.refreshed');

    await waitFor(() => expect(fetch.calls.some((call) => call.url.includes('action=oauth.refreshed'))).toBe(true));
  });

  it('filtert op tijdvak met een datum, niet met een aantal regels', async () => {
    const user = userEvent.setup();
    const fetch = stubFetch(routes());
    renderWithProviders(<Activity />);

    await screen.findByText('wf-1');
    await user.selectOptions(screen.getByDisplayValue('Alles'), '7');

    await waitFor(() => expect(fetch.calls.some((call) => call.url.includes('since='))).toBe(true));
  });
});

describe('instellingen', () => {
  const ME = {
    actorType: 'user',
    role: 'owner',
    scopes: ['audit:read'],
    user: { id: 'u-1', email: 'anna@bakkerij.nl', displayName: 'Anna', role: 'owner' },
    tenant: { id: 't-1', slug: 'bakkerij', name: 'Bakkerij BV' },
  };

  it('wijzigt de naam van de omgeving en laat het kenmerk met rust', async () => {
    const user = userEvent.setup();
    const fetch = stubFetch({
      'GET /api/auth/me': ME,
      'PATCH /api/auth/tenant': { id: 't-1', slug: 'bakkerij', name: 'Bakkerij De Vroege Vogel' },
    });

    renderWithProviders(<Settings onNavigate={() => undefined} />);

    const nameField = await screen.findByLabelText('Naam van de organisatie');
    expect(screen.getByLabelText('Kenmerk')).toHaveValue('bakkerij');
    expect(screen.getByLabelText('Kenmerk')).toHaveAttribute('readonly');

    await user.clear(nameField);
    await user.type(nameField, 'Bakkerij De Vroege Vogel');
    await user.click(screen.getByRole('button', { name: 'Naam opslaan' }));

    await waitFor(() => expect(fetch.calls.some((call) => call.method === 'PATCH')).toBe(true));
    expect(fetch.calls.find((call) => call.method === 'PATCH')?.body).toEqual({ name: 'Bakkerij De Vroege Vogel' });
  });

  it('laat een viewer de naam wel zien maar niet wijzigen', async () => {
    stubFetch({ 'GET /api/auth/me': { ...ME, role: 'viewer' } });
    renderWithProviders(<Settings onNavigate={() => undefined} />);

    expect(await screen.findByLabelText('Naam van de organisatie')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Naam opslaan' })).not.toBeInTheDocument();
  });
});
