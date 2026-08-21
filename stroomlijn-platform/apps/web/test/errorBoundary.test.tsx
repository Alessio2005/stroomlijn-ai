import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../src/components/errorBoundary.js';
import { renderWithProviders } from './harness.js';

/**
 * De vangnetgrens.
 *
 * Zonder deze grens gaf één renderfout een wit scherm. Deze test bewijst dat
 * dat niet meer kan, en — belangrijker — dat de twee soorten storingen uit
 * elkaar gehouden worden: een echte fout in het scherm, en een chunk die na een
 * nieuwe versie niet meer bestaat. Dat tweede is geen storing en hoort ook niet
 * zo te klinken.
 */

function Breekt({ met }: { met: Error }): JSX.Element {
  throw met;
}

describe('foutgrens', () => {
  beforeEach(() => {
    // React logt de fout zelf ook; dat maakt de testuitvoer onleesbaar zonder
    // dat het iets toevoegt aan wat hier getoetst wordt.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toont wat er stukging in plaats van een leeg scherm', () => {
    renderWithProviders(
      <ErrorBoundary what="Uitzonderingen">
        <Breekt met={new TypeError("Cannot read properties of null (reading 'bedrag')")} />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Uitzonderingen kon niet getoond worden');
    // De technische tekst blijft erbij: die moet doorgegeven kunnen worden.
    expect(screen.getByText(/Cannot read properties of null/)).toBeInTheDocument();
  });

  it('zegt bij de financiële boodschap wat er met de gegevens is gebeurd', () => {
    renderWithProviders(
      <ErrorBoundary what="Goedkeuringen">
        <Breekt met={new Error('stuk')} />
      </ErrorBoundary>,
    );

    // Wie een goedkeuring aan het geven was, moet weten of die is doorgegaan.
    expect(screen.getByRole('alert')).toHaveTextContent('niet uitgevoerd');
  });

  it('herkent een verouderde chunk en noemt dat geen storing', () => {
    renderWithProviders(
      <ErrorBoundary what="Facturatie">
        <Breekt met={new TypeError('Failed to fetch dynamically imported module: /assets/Billing-a1b2.js')} />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Er is een nieuwe versie van Stroomlijn');
    expect(screen.getByRole('button', { name: 'Herladen' })).toBeInTheDocument();
    expect(screen.queryByText(/kon niet getoond worden/)).toBeNull();
  });

  it('laat opnieuw proberen de grens terugzetten', async () => {
    const user = userEvent.setup();
    const opnieuw = vi.fn();

    renderWithProviders(
      <ErrorBoundary what="Overzicht" onReset={opnieuw}>
        <Breekt met={new Error('stuk')} />
      </ErrorBoundary>,
    );

    await user.click(screen.getByRole('button', { name: 'Opnieuw proberen' }));
    expect(opnieuw).toHaveBeenCalledTimes(1);
  });

  it('laat een werkend scherm ongemoeid', () => {
    renderWithProviders(
      <ErrorBoundary what="Overzicht">
        <p>alles in orde</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText('alles in orde')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
