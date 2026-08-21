import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Connections } from '../src/views/Connections.js';
import { renderWithProviders, stubFetch, type RouteMap } from './harness.js';

/**
 * Wat het raamwerk normaal meegeeft: de titel en de omschrijving uit de
 * bestemmingentabel, plus het adres waaraan het scherm ziet welk tabblad open
 * moet. `/koppelingen` is het eerste tabblad — de integraties — en dat is wat
 * deze tests onderzoeken.
 */
const HUB = {
  destination: { title: 'Koppelingen', description: 'Verbind Stroomlijn met uw systemen.' },
  path: '/koppelingen',
  navigate: (): void => {},
} as const;

/**
 * De koppelingenpagina, met de nadruk op de twee nieuwe.
 *
 * e-Boekhouden en SnelStart hebben geen "Verbinden"-knop — er valt niets te
 * autoriseren in een browser. Wat er wél moet gebeuren is dat het formulier
 * vraagt naar wat de klant vóór zich heeft: een *token* bij e-Boekhouden, een
 * *koppelsleutel* bij SnelStart. Dat verschil in woorden is precies waar een
 * supportgesprek uit ontstaat.
 */

function connector(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'eboekhouden',
    label: 'e-Boekhouden.nl',
    category: 'Boekhouding',
    kind: 'api_key',
    description: 'Relaties, grootboek en mutaties.',
    status: 'not_connected',
    available: true,
    credentialName: 'eboekhouden-api-token',
    hasCredential: false,
    credentialUpdatedAt: null,
    testable: false,
    connections: [],
    ...overrides,
  };
}

const SNELSTART = connector({
  id: 'snelstart',
  label: 'SnelStart',
  credentialName: 'snelstart-client-key',
  description: 'Relaties, grootboek en verkoopboekingen.',
});

function routes(extra: RouteMap = {}): RouteMap {
  return {
    'GET /api/connectors': [connector({}), SNELSTART],
    'GET /api/credentials': [],
    'GET /api/webhook-endpoints': [],
    'GET /api/webhook-events?limit=25': [],
    ...extra,
  };
}

describe('koppelingen', () => {
  it('vraagt bij e-Boekhouden om een token en slaat dat onder de juiste naam op', async () => {
    const user = userEvent.setup();
    const fetch = stubFetch(
      routes({
        'PUT /api/credentials/eboekhouden-api-token': { id: 'c-1', name: 'eboekhouden-api-token', kind: 'api_key' },
        'POST /api/connectors/eboekhouden/test': {
          id: 'eboekhouden',
          ok: true,
          message: 'e-Boekhouden accepteert het token.',
          detail: '3 grootboekrekening(en) gevonden.',
          durationMs: 120,
        },
      }),
    );

    renderWithProviders(<Connections {...HUB} />);

    await user.click(await screen.findByRole('button', { name: 'Token invoeren' }));

    expect(screen.getByLabelText('API-token')).toBeInTheDocument();
    expect(screen.getByText(/Beheer → Instellingen → Koppelingen/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('API-token'), 'eb-token-van-de-klant');
    await user.click(screen.getByRole('button', { name: 'Versleuteld opslaan' }));

    await waitFor(() =>
      expect(fetch.calls.some((call) => call.url === '/api/credentials/eboekhouden-api-token')).toBe(true),
    );
    const saved = fetch.calls.find((call) => call.url === '/api/credentials/eboekhouden-api-token');
    expect(saved?.method).toBe('PUT');
    expect(saved?.body).toMatchObject({ value: 'eb-token-van-de-klant', kind: 'api_key' });

    // Meteen bewijzen dat de zojuist ingevoerde sleutel echt werkt.
    await waitFor(() =>
      expect(fetch.calls.some((call) => call.url === '/api/connectors/eboekhouden/test')).toBe(true),
    );
  });

  it('vraagt bij SnelStart om een koppelsleutel, niet om een API-sleutel', async () => {
    const user = userEvent.setup();
    stubFetch(routes());

    renderWithProviders(<Connections {...HUB} />);

    await user.click(await screen.findByRole('button', { name: 'Koppelsleutel invoeren' }));

    expect(screen.getByLabelText('Koppelsleutel')).toBeInTheDocument();
    expect(screen.queryByLabelText('API-sleutel')).not.toBeInTheDocument();
    expect(screen.getByText(/Extra → Koppelingen → Koppelsleutel/)).toBeInTheDocument();
  });

  it('laat geen sleutel invoeren voor een koppeling die Stroomlijn nog moet inrichten', async () => {
    stubFetch(
      routes({
        'GET /api/connectors': [connector({}), { ...SNELSTART, available: false, status: 'unavailable' }],
      }),
    );

    renderWithProviders(<Connections {...HUB} />);

    expect(await screen.findByRole('button', { name: 'Koppelsleutel invoeren' })).toBeDisabled();
    expect(screen.getByText('Stroomlijn moet deze koppeling eerst inrichten.')).toBeInTheDocument();
  });
});
