import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { GettingStarted } from '../src/components/gettingStarted.js';
import { renderWithProviders, stubFetch } from './harness.js';

/**
 * De checklist op het overzicht.
 *
 * Wat hier getoetst wordt is niet of het blok rendert, maar of het de drie
 * regels naleeft waarvoor het bestaat: één actie tegelijk, verdwijnen zodra het
 * werk klaar is, en stil blijven wanneer de server niet antwoordt of de
 * gebruiker er niet bij mag.
 */

const STAPPEN = [
  { step: 'Mollie koppelen', done: false, detail: 'Een live API-sleutel met leesrechten op uitbetalingen.' },
  { step: 'Exact Online koppelen', done: false, detail: 'Autoriseer Stroomlijn voor uw administratie.' },
  { step: 'Administratie kiezen', done: false, detail: 'Welke administratie wordt bijgewerkt.' },
  { step: 'Bankdagboek kiezen', done: false, detail: 'Waar de uitbetaling van Mollie als bankregel landt.' },
  { step: 'Tegenrekening kiezen', done: false, detail: 'Op welke grootboekrekening de tegenboeking komt.' },
];

function status(overrides: {
  stappen?: typeof STAPPEN;
  syncEnabled?: boolean;
}): Record<string, unknown> {
  return {
    mollie: { ready: false, detail: 'Geen sleutel' },
    exact: { ready: false, detail: 'Niet gekoppeld', missing: [] },
    settings: {
      exactDivision: null,
      exactBankJournalCode: null,
      exactSuspenseGlAccount: null,
      syncEnabled: overrides.syncEnabled ?? false,
      syncIntervalMinutes: 60,
    },
    nextSteps: overrides.stappen ?? STAPPEN,
  };
}

describe('aan de slag', () => {
  it('geeft precies één stap een knop: de eerstvolgende die openstaat', async () => {
    stubFetch({ 'GET /api/reconciliation/setup': status({}) });

    renderWithProviders(<GettingStarted onOpenSetup={vi.fn()} />);

    await screen.findByText('Mollie koppelen');
    // Vijf stappen van de server plus de zesde die het dashboard toevoegt.
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getAllByRole('button', { name: 'Deze stap doen' })).toHaveLength(1);
  });

  it('schuift de knop op naar de eerste stap die nog niet klaar is', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const half = STAPPEN.map((stap, index) => (index < 2 ? { ...stap, done: true } : stap));
    stubFetch({ 'GET /api/reconciliation/setup': status({ stappen: half }) });

    renderWithProviders(<GettingStarted onOpenSetup={open} />);

    const knop = await screen.findByRole('button', { name: 'Deze stap doen' });
    // De derde stap staat als eerste open; de knop hoort in dat blok te zitten.
    expect(knop.closest('li')).toHaveTextContent('Administratie kiezen');

    await user.click(knop);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('telt de voortgang mee in de voortgangsbalk', async () => {
    const half = STAPPEN.map((stap, index) => (index < 3 ? { ...stap, done: true } : stap));
    stubFetch({ 'GET /api/reconciliation/setup': status({ stappen: half }) });

    renderWithProviders(<GettingStarted onOpenSetup={vi.fn()} />);

    const balk = await screen.findByRole('progressbar');
    expect(balk).toHaveAttribute('aria-valuenow', '3');
    expect(balk).toHaveAttribute('aria-valuemax', '6');
  });

  it('houdt de synchronisatiestap open zolang die uitstaat, ook als de rest klaar is', async () => {
    const klaar = STAPPEN.map((stap) => ({ ...stap, done: true }));
    stubFetch({ 'GET /api/reconciliation/setup': status({ stappen: klaar, syncEnabled: false }) });

    renderWithProviders(<GettingStarted onOpenSetup={vi.fn()} />);

    // Zonder deze stap zou de checklist verdwijnen terwijl er nog niets
    // opgehaald wordt: sync_enabled staat per tenant standaard uit.
    const knop = await screen.findByRole('button', { name: 'Deze stap doen' });
    expect(knop.closest('li')).toHaveTextContent('Synchronisatie aanzetten');
  });

  it('verdwijnt zodra alles klaar is', async () => {
    const klaar = STAPPEN.map((stap) => ({ ...stap, done: true }));
    const stub = stubFetch({ 'GET /api/reconciliation/setup': status({ stappen: klaar, syncEnabled: true }) });
    const { container } = renderWithProviders(<GettingStarted onOpenSetup={vi.fn()} />);

    // Wachten tot het antwoord binnen is — daarna hoort het blok er nog steeds
    // niet te zijn, in plaats van kort op te flitsen.
    await waitFor(() => expect(stub.calls).toHaveLength(1));
    expect(container.querySelector('.getting-started')).toBeNull();
  });

  it('zegt niets wanneer de server het scherm niet toestaat', async () => {
    // Een viewer heeft geen `credentials:read`; de route geeft dan 403. Een
    // foutmelding over een scherm waar hij toch niet mag komen, is ruis.
    const stub = stubFetch({});

    const { container } = renderWithProviders(<GettingStarted onOpenSetup={vi.fn()} />);

    await waitFor(() => expect(stub.calls).toHaveLength(1));
    expect(container.querySelector('.getting-started')).toBeNull();
    expect(screen.queryByText(/fout/i)).toBeNull();
  });
});
