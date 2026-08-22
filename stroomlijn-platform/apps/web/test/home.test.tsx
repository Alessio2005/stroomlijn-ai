import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { renderWithProviders, stubFetch, type RouteMap } from './harness.js';

/**
 * Het beginscherm en de drie deuren (DEC-024).
 *
 * Deze tests draaien op `<App />` en niet op `<Home />`, en dat is het punt: wat
 * hier stukgaat is niet hoe het beginscherm eruitziet maar **wanneer het
 * verschijnt**. De regel zit in de `phase === 'anonymous'`-tak van `App.tsx`,
 * naast de sessieherstelling, de vier e-maillinks en het onthouden van waar
 * iemand heen wilde. Een test op het component alleen zou al die takken
 * overslaan en precies niets bewijzen over de fout die hier hersteld is.
 */

/**
 * Wie vraagt of er een sessie is, vraagt het de server.
 *
 * De refresh-token zit in een `HttpOnly`-cookie, dus `App` kan niet meer in
 * `localStorage` kijken of er iets ligt. Hij begint altijd in `restoring` en
 * laat `POST /api/auth/refresh` beslissen. Voor deze tests betekent dat: een
 * anonieme bezoeker is een 401 op die route, een ingelogde een 200.
 */
const GEEN_SESSIE = new Response(
  JSON.stringify({ error: { code: 'unauthorized', message: 'Geen refresh-token meegestuurd' } }),
  { status: 401, headers: { 'content-type': 'application/json' } },
);

/** Een sessie zoals `/api/auth/me` hem teruggeeft, met net genoeg erin. */
const SESSIE = {
  user: { id: 'u1', email: 'mo@webshop.nl', name: 'Mo' },
  tenant: { id: 't1', name: 'Webshop B.V.' },
  role: 'owner',
  scopes: ['executions:read', 'approvals:read', 'credentials:read', 'workflows:read'],
};

const GEZOND = { ok: true, components: [] };

/** Routes voor een bezoeker zonder sessie: de verversing wordt afgewezen. */
function routes(extra: RouteMap = {}): RouteMap {
  return {
    'GET /api/health/deep': GEZOND,
    'GET /api/auth/me': SESSIE,
    // Een nieuwe `Response` per aanroep: een `Response` kan maar één keer
    // gelezen worden, en `restoreSession` probeert het meer dan eens.
    'POST /api/auth/refresh': () => GEEN_SESSIE.clone(),
    ...extra,
  };
}

/** Routes voor iemand die al ingelogd is: de verversing slaagt. */
function routesMetSessie(extra: RouteMap = {}): RouteMap {
  return routes({
    'POST /api/auth/refresh': {
      accessToken: 'toegang',
      expiresIn: 900,
      user: SESSIE.user,
      tenant: SESSIE.tenant,
    },
    ...extra,
  });
}

/** Zet het adres zonder de router te hoeven starten. */
function op(pad: string): void {
  window.history.replaceState(null, '', pad);
}

beforeEach(() => {
  op('/');
});

describe('Zonder sessie', () => {
  it('toont op / het beginscherm en geen wachtwoordveld', async () => {
    stubFetch(routes());
    renderWithProviders(<App />);

    expect(await screen.findByRole('heading', { name: 'Stroomlijn', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inloggen' })).toBeInTheDocument();
    // De kern van de fout die dit scherm herstelt: een vreemde kreeg een vraag
    // voordat er iets gezegd was.
    expect(screen.queryByLabelText('Wachtwoord')).not.toBeInTheDocument();
  });

  it('toont op /login het inlogformulier en niet het beginscherm', async () => {
    op('/login');
    stubFetch(routes());
    renderWithProviders(<App />);

    expect(await screen.findByLabelText('Wachtwoord')).toBeInTheDocument();
    // Het beginscherm heeft een knop "Omgeving aanmaken"; het inlogscherm een
    // tekstlink om te wisselen. Die knop hoort hier dus niet te staan.
    expect(screen.queryByRole('button', { name: 'Omgeving aanmaken' })).not.toBeInTheDocument();
  });

  it('stuurt een diep adres naar het inlogscherm en komt na inloggen dáár uit', async () => {
    op('/uitzonderingen');
    const stub = stubFetch(
      routes({
        'POST /api/auth/login': {
          accessToken: 'toegang',
          expiresIn: 900,
          user: SESSIE.user,
          tenant: SESSIE.tenant,
        },
        'GET /api/approvals?limit=100&status=pending': [],
      }),
    );
    renderWithProviders(<App />);

    expect(await screen.findByLabelText('Wachtwoord')).toBeInTheDocument();
    // De extra zin die uitlegt waarom er een formulier staat op een adres dat
    // geen inlogadres is.
    expect(screen.getByText(/Dit adres hoort bij een omgeving/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('E-mailadres'), 'mo@webshop.nl');
    await userEvent.type(screen.getByLabelText('Wachtwoord'), 'geheim-genoeg');
    await userEvent.click(screen.getByRole('button', { name: 'Inloggen' }));

    // Na inloggen op het adres waar hij heen wilde, en niet op `/`.
    await waitFor(() => expect(window.location.pathname).toBe('/uitzonderingen'));
    expect(stub.calls.some((call) => call.url === '/api/auth/login')).toBe(true);
  });

  it('laat de vier publieke adressen vóórgaan op het beginscherm', async () => {
    op('/wachtwoord-vergeten');
    stubFetch(routes());
    renderWithProviders(<App />);

    // Wachtwoord vergeten vraagt om een e-mailadres en niet om een keuze uit
    // drie deuren. Zou het beginscherm vóórgaan, dan kwam iemand die zijn
    // wachtwoord kwijt is nooit bij het formulier dat hem helpt.
    expect(await screen.findByLabelText('E-mailadres')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Omgeving aanmaken' })).not.toBeInTheDocument();
  });

  it('geeft de drie deuren een bereikbare naam en de externe deur een veilige rel', async () => {
    stubFetch(routes());
    renderWithProviders(<App />);

    expect(await screen.findByRole('button', { name: 'Inloggen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Omgeving aanmaken' })).toBeInTheDocument();

    // De naam bevat de aankondiging dat er een tabblad opengaat; die staat er
    // voor wie het pijltje niet ziet.
    const buiten = screen.getByRole('link', { name: /Bekijk hoe het werkt/ });
    expect(buiten).toHaveAttribute('target', '_blank');
    expect(buiten).toHaveAttribute('rel', 'noopener noreferrer');
    expect(buiten.getAttribute('href')).toMatch(/hoe-het-werkt$/);
  });

  it('brengt de eerste deur naar /login', async () => {
    stubFetch(routes());
    renderWithProviders(<App />);

    await userEvent.click(await screen.findByRole('button', { name: 'Inloggen' }));
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(await screen.findByLabelText('Wachtwoord')).toBeInTheDocument();
  });
});

describe('Met een opgeslagen sessie', () => {
  it('toont op / nooit het beginscherm, ook niet één beeld lang', async () => {
    /*
     * De meest waarschijnlijke fout in dit hele werkstuk.
     *
     * De fase begint op `restoring` en gaat pas op `authenticated` staan als
     * de verversing rond is. Zou het beginscherm ergens vóór die uitkomst
     * gerenderd worden, dan ziet iemand met een geldige sessie elke ochtend een
     * flits van "Inloggen · Omgeving aanmaken" voordat zijn overzicht
     * verschijnt. Dat is precies het soort defect dat je in een screenshot niet
     * ziet.
     *
     * Sinds de token in een cookie zit, is er geen `localStorage`-vlag meer om
     * te zetten: de server beslist. Dat maakt deze garantie strenger, want er is
     * geen pad meer waarin de app dénkt dat er geen sessie is terwijl die er wel
     * is.
     *
     * Vandaar: elke render vanaf het eerste beeld nakijken, niet alleen de
     * eindtoestand.
     */
    stubFetch(routesMetSessie({ 'GET /api/approvals?limit=100&status=pending': [] }));

    const gezien: string[] = [];
    const kijk = (): void => {
      if (document.body.textContent?.includes('Omgeving aanmaken') === true) gezien.push('beginscherm');
    };

    const view = renderWithProviders(<App />);
    kijk();
    // Elke microtask-grens meepakken tot de sessie hersteld is. In `act`, want
    // het herstellen van de sessie zet state; zonder dat waarschuwt React
    // terecht dat de test naar een tussenstand kijkt die de gebruiker nooit
    // ziet — en dat is nu net wél wat hier onderzocht wordt.
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
      kijk();
    }
    await waitFor(() => expect(view.container.querySelector('.app')).not.toBeNull());
    kijk();

    expect(gezien).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Omgeving aanmaken' })).not.toBeInTheDocument();
  });
});
