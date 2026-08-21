import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Billing } from '../src/views/Billing.js';
import { renderWithProviders, stubFetch, type RouteMap } from './harness.js';

/**
 * Het facturatiescherm.
 *
 * Drie dingen moeten kloppen, en alle drie kosten geld als ze fout gaan: de
 * pakketten met de juiste bedragen, een pakketkeuze die bij het juiste
 * endpoint uitkomt, en een eerlijk verhaal wanneer Stripe niet is ingericht —
 * in plaats van knoppen die een 503 opleveren.
 */

const PLANS = [
  {
    code: 'starter',
    name: 'Starter',
    description: 'Voor wie begint met automatiseren.',
    monthlyPriceEur: 750,
    includedExecutions: 2000,
    overagePriceEur: 0.05,
    maxWorkflows: 5,
    maxUsers: 3,
    features: ['1 koppeling'],
  },
  {
    code: 'groei',
    name: 'Groei',
    description: 'Meerdere processen en eigen workflows.',
    monthlyPriceEur: 1500,
    includedExecutions: 10000,
    overagePriceEur: 0.04,
    maxWorkflows: 25,
    maxUsers: 10,
    features: ['Zelf workflows bouwen'],
  },
  {
    code: 'schaal',
    name: 'Schaal',
    description: 'Voor organisaties die op automatisering draaien.',
    monthlyPriceEur: 2500,
    includedExecutions: 40000,
    overagePriceEur: 0.03,
    maxWorkflows: null,
    maxUsers: null,
    features: ['Kwartaalreview'],
  },
];

function routes(extra: RouteMap = {}, billingEnabled = true): RouteMap {
  return {
    'GET /api/billing/plans': { plans: PLANS, billingEnabled },
    'GET /api/billing/subscription': { billingEnabled, subscription: null, usage: null },
    'GET /api/billing/usage?limit=31': [],
    ...extra,
  };
}

describe('abonnement en verbruik', () => {
  beforeEach(() => {
    // Doorsturen naar Stripe zou de testomgeving wegnavigeren.
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...window.location, assign: vi.fn() },
    });
  });

  it('toont de drie pakketten met hun maandbedrag', async () => {
    stubFetch(routes());
    renderWithProviders(<Billing />);

    expect(await screen.findByText('Starter')).toBeInTheDocument();
    expect(screen.getByText('Groei')).toBeInTheDocument();
    expect(screen.getByText('Schaal')).toBeInTheDocument();
    expect(screen.getByText('€ 750,00 per maand')).toBeInTheDocument();
    expect(screen.getByText('€ 1.500,00 per maand')).toBeInTheDocument();
    expect(screen.getByText('€ 2.500,00 per maand')).toBeInTheDocument();
  });

  it('stuurt een pakketkeuze naar checkout en volgt de Stripe-URL', async () => {
    const user = userEvent.setup();
    const fetch = stubFetch(routes({ 'POST /api/billing/checkout': { url: 'https://checkout.stripe.com/c/pay/abc' } }));

    renderWithProviders(<Billing />);

    const tile = (await screen.findByText('Groei')).closest('article') as HTMLElement;
    await user.click(tile.querySelector('button') as HTMLButtonElement);

    await waitFor(() => expect(fetch.calls.some((call) => call.url === '/api/billing/checkout')).toBe(true));
    const call = fetch.calls.find((entry) => entry.url === '/api/billing/checkout');
    expect(call?.method).toBe('POST');
    expect(call?.body).toEqual({ planCode: 'groei' });
    expect(window.location.assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/abc');
  });

  it('toont het lopende pakket met de meerkosten zoals de server ze berekende', async () => {
    stubFetch(
      routes({
        'GET /api/billing/subscription': {
          billingEnabled: true,
          subscription: {
            planCode: 'groei',
            planName: 'Groei',
            status: 'active',
            monthlyPriceEur: 1500,
            includedExecutions: 10000,
            currentPeriodStart: '2026-08-01T00:00:00.000Z',
            currentPeriodEnd: '2026-09-01T00:00:00.000Z',
            trialEndsAt: null,
            cancelAtPeriodEnd: false,
            maxWorkflows: 25,
            maxUsers: 10,
          },
          usage: {
            executions: 12500,
            successes: 12400,
            failures: 100,
            minutesSaved: 4200,
            overageExecutions: 2500,
            estimatedOverageEur: 100,
            estimatedTotalEur: 1600,
          },
        },
      }),
    );

    renderWithProviders(<Billing />);

    expect(await screen.findByText('12500')).toBeInTheDocument();
    // Precies de bedragen van de server; niet hier opnieuw uitgerekend.
    expect(screen.getByText('€ 100,00')).toBeInTheDocument();
    expect(screen.getByText('€ 1.600,00')).toBeInTheDocument();
    expect(screen.getByText('huidig pakket')).toBeInTheDocument();
  });

  it('wijst zonder Stripe naar de prijzenpagina in plaats van een dode knop', async () => {
    const fetch = stubFetch(routes({}, false));
    renderWithProviders(<Billing />);

    expect(await screen.findByText(/loopt op dit platform nog niet via Stripe/)).toBeInTheDocument();

    /*
     * Hier stonden drie uitgeschakelde knoppen. Die zagen eruit als een keuze
     * en deden niets, en een klant die wilde kopen liep erop dood. Nu is elke
     * tegel een link naar de prijzenpagina van de site — ook omdat de bedragen
     * hierboven uit `004_billing.sql` komen (DEC-002) en de site de geldende
     * prijsstelling noemt (DEC-013).
     */
    const links = screen.getAllByRole('link', { name: /Bekijk dit pakket op/ });
    expect(links).toHaveLength(PLANS.length);
    for (const link of links) {
      expect(link).toHaveAttribute('href', expect.stringContaining('/prijzen'));
      // Verlaat het portaal: nieuw tabblad, en zonder toegang tot window.opener.
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    // Er valt nog steeds niets te bestellen: er gaat geen enkel verzoek uit.
    expect(screen.queryByRole('button', { name: 'Dit pakket kiezen' })).toBeNull();
    expect(fetch.calls.some((call) => call.url === '/api/billing/checkout')).toBe(false);
  });

  it('zet de drie pakketten in één rij naast elkaar', async () => {
    stubFetch(routes({}, false));
    const { container } = renderWithProviders(<Billing />);

    /*
     * `tile-grid` alleen vult met `auto-fill` en een minimumbreedte van 288px,
     * en dat liet de derde tegel op een eigen regel vallen zodra de inhoud net
     * te smal werd — alsof het duurste pakket iets anders was dan de andere
     * twee. De modifier dwingt drie kolommen af; zie components.css.
     */
    await screen.findByText('Groei');
    const grid = container.querySelector('.tile-grid--plans');
    expect(grid).not.toBeNull();
    expect(grid?.querySelectorAll('.tile')).toHaveLength(PLANS.length);
  });
});
