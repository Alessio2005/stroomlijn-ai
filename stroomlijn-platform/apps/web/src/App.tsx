import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  clearSession,
  logout,
  restoreSession,
  setUnauthenticatedHandler,
  type Approval,
  type MeResponse,
} from './api.js';
import { useRoute } from './router.js';
import { ErrorBoundary } from './components/errorBoundary.js';
import { IconExternal, NewTabHint } from './components/portalFooter.js';
import {
  IconChevronUpDown,
  IconGear,
  IconGrid,
  IconLink,
  IconFlow,
  IconLogout,
  IconMenu,
  IconScale,
  IconShield,
  IconTray,
} from './components/icons.js';
import { EXTERNAL_LINK, SITE } from './site.js';
import { AcceptInvitation, ForgotPassword, ResetPassword, VerifyEmail } from './views/AccountFlows.js';
import { Home } from './views/Home.js';
import { Login } from './views/Login.js';
import { Register } from './views/Register.js';
import { Overview } from './views/Overview.js';
import { PageHeader, SkeletonBlock, Spinner } from './components/ui.js';

/**
 * Schermen die pas geladen worden wanneer iemand ze opent.
 *
 * Zonder dit zat álles in één bundel, inclusief de workflow-editor die de
 * meeste gebruikers nooit openen. Iedereen betaalde bij elke eerste pagina voor
 * code die hij niet gebruikt.
 *
 * De keuze is niet "splits alles". Het overzicht en inloggen blijven in de
 * eerste chunk: dat is waar een sessie begint, en die achteraf laden ruilt
 * bundelgrootte in voor een lege pagina op het moment dat het het meest
 * opvalt. Wat hier staat is wat groot is én zelden als eerste geopend wordt.
 *
 * Sinds de tabbladen zijn dit de knooppunten en niet meer de losse schermen:
 * `Work` sleept Verwerkingen, Uitzonderingen en Goedkeuringen mee, en dat is
 * precies goed — wie op één van die drie komt, springt bijna altijd naar de
 * andere twee.
 */
const WorkflowEditor = lazy(async () => ({ default: (await import('./views/WorkflowEditor.js')).WorkflowEditor }));
const Work = lazy(async () => ({ default: (await import('./views/Work.js')).Work }));
const Automation = lazy(async () => ({ default: (await import('./views/Automation.js')).Automation }));
const Connections = lazy(async () => ({ default: (await import('./views/Connections.js')).Connections }));
const ReconciliationSetup = lazy(async () => ({ default: (await import('./views/ReconciliationSetup.js')).ReconciliationSetup }));
const SettingsHub = lazy(async () => ({ default: (await import('./views/SettingsHub.js')).SettingsHub }));
const SystemStatus = lazy(async () => ({ default: (await import('./views/SystemStatus.js')).SystemStatus }));

/**
 * Het klantdashboard.
 *
 * Dit is het énige gezicht van het platform. De executiemotor draait
 * afgeschermd op het interne netwerk; alles wat hier staat komt via het
 * Stroomlijn Control Plane binnen.
 *
 * Elk scherm én elk tabblad heeft een eigen adres. Dat is niet alleen netjes:
 * het maakt `/uitzonderingen` deelbaar, laat de terugknop werken, en zorgt dat
 * een herlaadbeurt op "Goedkeuringen" ook op "Goedkeuringen" uitkomt.
 */

export type ViewId = 'overzicht' | 'werk' | 'koppelingen' | 'workflows' | 'reconciliatie' | 'instellingen';

/**
 * Vier groepen, zes bestemmingen.
 *
 * Hiervoor stonden er veertien bestemmingen in het menu, allemaal even zwaar
 * aangezet. Dat is een gereedschapskist voor wie hem gebouwd heeft en geen
 * product voor wie hem koopt: het dagelijkse werk — de uitzonderingenwachtrij —
 * stond tussen systeemstatus en templates in.
 *
 * Wat eruit is, is niet weg. Uitzonderingen, goedkeuringen, verwerkingen,
 * templates, team, abonnement, activiteit, beveiliging en systeemstatus zitten
 * één niveau dieper, op de pagina waar ze thuishoren, achter een tabstrook of
 * een subnavigatie. Hun adressen zijn ongewijzigd gebleven — `/uitzonderingen`
 * werkt nog steeds als bladwijzer en komt uit op het juiste tabblad.
 *
 * Zie DEC-019 in docs/00_meta/decisions.md voor de afweging.
 */
type NavGroup = 'werk' | 'automatisering' | 'financieel' | 'beheer';

const GROUP_LABEL: Readonly<Record<NavGroup, string>> = {
  werk: 'Dagelijks werk',
  automatisering: 'Automatisering',
  financieel: 'Financieel',
  beheer: 'Beheer',
};

const GROUP_ORDER: readonly NavGroup[] = ['werk', 'automatisering', 'financieel', 'beheer'];

interface Destination {
  readonly id: ViewId;
  readonly path: string;
  readonly label: string;
  readonly title: string;
  /** De zin onder de titel. Staat er altijd; hij verjaart niet en kost geen klik. */
  readonly description: string;
  readonly icon: JSX.Element;
  readonly group: NavGroup;
  /**
   * De adressen die óók op deze bestemming uitkomen: de tabbladen en
   * subpagina's. Ze staan hier zodat het menu weet wat het moet markeren
   * wanneer iemand rechtstreeks op `/facturatie` binnenkomt.
   */
  readonly owns?: readonly string[];
  /** Zonder dit recht is de bestemming er niet. */
  readonly scope?: string;
  /** Of één van deze rechten volstaat — voor een pagina die twee dingen bundelt. */
  readonly anyScope?: readonly string[];
  /** Alleen zichtbaar voor deze rollen; leeg betekent iedereen. */
  readonly roles?: readonly string[];
}

/**
 * Schermen die je bereikt via een link uit een e-mail.
 *
 * Ze staan bewust vóór elke sessiecontrole: wie een uitnodiging accepteert heeft
 * per definitie nog geen account, en wie zijn wachtwoord herstelt moet dat juist
 * kunnen zonder in te loggen.
 */
const PUBLIC_PATHS = ['/wachtwoord-vergeten', '/wachtwoord-herstellen', '/e-mail-bevestigen', '/uitnodiging'] as const;

const DESTINATIONS: readonly Destination[] = [
  /* --- Dagelijks werk ----------------------------------------------------- */
  {
    id: 'overzicht',
    path: '/',
    label: 'Overzicht',
    title: 'Overzicht',
    description: 'Wat de automatisering opleverde, wat er op u wacht, en of alles het doet.',
    icon: <IconGrid />,
    group: 'werk',
  },
  {
    /*
     * Drie schermen die één ding waren.
     *
     * "Verwerkingen", "Uitzonderingen" en "Goedkeuringen" stonden als drie
     * gelijkwaardige bestemmingen naast elkaar, terwijl ze samen één vraag
     * beantwoorden: wat heeft het platform gedaan, en wat wil het van mij? Dat
     * is één werkplek met drie filters, geen drie werkplekken.
     */
    id: 'werk',
    path: '/executies',
    label: 'Verwerkingen & taken',
    title: 'Verwerkingen & taken',
    description: 'Alles wat Stroomlijn uitvoert, controleert of aan u vraagt.',
    icon: <IconTray />,
    group: 'werk',
    owns: ['/uitzonderingen', '/goedkeuringen'],
    anyScope: ['executions:read', 'approvals:read'],
  },

  /* --- Automatisering ----------------------------------------------------- */
  {
    id: 'koppelingen',
    path: '/koppelingen',
    label: 'Koppelingen',
    title: 'Koppelingen',
    description: 'Verbind Stroomlijn met uw boekhouding, betalingen en bedrijfsgegevens.',
    icon: <IconLink />,
    group: 'automatisering',
    owns: ['/koppelingen/geheimen', '/koppelingen/webhooks'],
    scope: 'credentials:read',
  },
  {
    id: 'workflows',
    path: '/workflows',
    label: 'Workflows',
    title: 'Workflows',
    description: 'De automatiseringen die voor u draaien, en de kant-en-klare varianten om mee te beginnen.',
    icon: <IconFlow />,
    group: 'automatisering',
    owns: ['/templates'],
    scope: 'workflows:read',
  },

  /* --- Financieel --------------------------------------------------------- */
  {
    id: 'reconciliatie',
    path: '/reconciliatie',
    label: 'Reconciliatie',
    title: 'Reconciliatie',
    description: 'Uw betalingen tegen uw boekhouding, en wat er nodig is voordat Stroomlijn mag boeken.',
    icon: <IconScale />,
    group: 'financieel',
    scope: 'credentials:read',
  },

  /* --- Beheer ------------------------------------------------------------- */
  {
    id: 'instellingen',
    path: '/instellingen',
    label: 'Instellingen',
    title: 'Instellingen',
    description: 'Uw omgeving, uw team, uw abonnement en de beveiliging van dit account.',
    icon: <IconGear />,
    group: 'beheer',
    owns: ['/team', '/facturatie', '/beveiliging', '/activiteit', '/systeem'],
  },
];

/** Vindt de bestemming die bij een adres hoort, inclusief zijn tabbladen. */
function destinationFor(path: string, available: readonly Destination[]): Destination | undefined {
  if (path.startsWith('/workflows/')) return available.find((entry) => entry.id === 'workflows');
  return available.find((entry) => entry.path === path || (entry.owns ?? []).includes(path));
}

/**
 * `offline` is bewust geen `anonymous`. De sessie ís er nog — alleen de server
 * antwoordt niet. Iemand dan een inlogscherm voorschotelen suggereert dat hij
 * is uitgelogd en lokt een tweede inlogpoging uit die net zo goed strandt.
 */
type Phase = 'restoring' | 'offline' | 'anonymous' | 'authenticated';

export function App(): JSX.Element {
  const queryClient = useQueryClient();
  const { path, navigate } = useRoute();
  /**
   * Altijd eerst proberen te herstellen.
   *
   * Sinds de refresh-token in een `HttpOnly`-cookie zit, kan deze code niet
   * meer zien óf er een sessie is — en dat is precies het punt van dat cookie.
   * De server weet het wel, dus die vragen we het: één POST die of een sessie
   * teruggeeft of een 401. Een anonieme bezoeker ziet daardoor kort de
   * laadstand in plaats van meteen het inlogscherm. Dat is de prijs, en hij is
   * één verzoek van een paar milliseconden groot.
   */
  const [phase, setPhase] = useState<Phase>('restoring');
  const [session, setSession] = useState<MeResponse | null>(null);
  const [showStatusWhileOffline, setShowStatusWhileOffline] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const railRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** Waar iemand naartoe wilde voordat hij moest inloggen. */
  const intended = useRef<string>('/');

  const signOut = useCallback(async () => {
    await logout();
    queryClient.clear();
    setSession(null);
    setPhase('anonymous');
    navigate('/login');
  }, [queryClient, navigate]);

  useEffect(() => {
    setUnauthenticatedHandler(() => {
      clearSession();
      queryClient.clear();
      setSession(null);
      setPhase('anonymous');
    });
  }, [queryClient]);

  // Bij het openen van het dashboard: probeer de opgeslagen sessie te hervatten.
  useEffect(() => {
    if (phase !== 'restoring') return;
    let cancelled = false;
    void (async () => {
      const outcome = await restoreSession();
      if (cancelled) return;
      setPhase(outcome === 'hersteld' ? 'authenticated' : outcome === 'offline' ? 'offline' : 'anonymous');
    })();
    return () => {
      cancelled = true;
    };
  }, [phase]);

  /**
   * Wie de gebruiker is bepaalt welke menu-items er zijn, dus dat moet hier
   * staan en niet in één scherm. Dezelfde `queryKey` als de rest van het
   * dashboard gebruikt, dus dit kost geen tweede verzoek.
   */
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<MeResponse>('/api/auth/me'),
    enabled: phase === 'authenticated',
  });
  useEffect(() => {
    if (me.data !== undefined) setSession(me.data);
  }, [me.data]);

  /**
   * Het getal naast "Verwerkingen & taken".
   *
   * Alleen goedkeuringen worden geteld, en alleen de openstaande. Dat is de
   * enige lijst waar iemand persoonlijk aan de beurt is; uitzonderingen zijn
   * werk, maar ze staan niet stil te wachten op één persoon. Een telling die
   * álles optelt staat binnen een week op 47 en wordt dan genegeerd — en dan is
   * hij erger dan geen telling.
   *
   * Dezelfde sleutel als het goedkeuringenscherm zelf, dus geen extra verzoek
   * zodra iemand daar is geweest.
   */
  const pendingApprovals = useQuery({
    queryKey: ['approvals', false],
    queryFn: () => api<Approval[]>('/api/approvals?limit=100&status=pending'),
    enabled: phase === 'authenticated' && (session?.scopes ?? []).includes('approvals:read'),
    refetchInterval: 60_000,
    retry: false,
  });
  const waitingCount = (pendingApprovals.data ?? []).filter((entry) => entry.status === 'pending').length;

  /**
   * Onthoud waar de gebruiker heen wilde, zodat inloggen daar uitkomt.
   *
   * `/` staat er bewust bij de uitzonderingen sinds DEC-024. Het is geen
   * bestemming meer maar het beginscherm, en het is toch al de standaardwaarde
   * hieronder — als intentie opslaan zou alleen betekenen dat een oude intentie
   * gewist wordt zodra iemand langs het beginscherm loopt.
   */
  useEffect(() => {
    if (phase === 'anonymous' && path !== '/' && path !== '/login' && path !== '/register') {
      intended.current = path;
    }
  }, [phase, path]);

  const onAuthenticated = useCallback(() => {
    setPhase('authenticated');
    const target = intended.current === '/login' || intended.current === '/register' ? '/' : intended.current;
    intended.current = '/';
    navigate(target, { replace: true });
  }, [navigate]);

  /**
   * De scroll-rand, en de titel die inklapt.
   *
   * Eén luisteraar, passief, die twee schakelaars op het raamwerk zet. De
   * hoogte van de titel wordt onthouden in plaats van bij elke scrollstap
   * opgemeten: een layout-uitlezing per gebeurtenis is precies waar een pagina
   * van gaat haperen.
   *
   * De <h1> wordt opgezocht in plaats van doorgegeven. Sinds elk scherm zijn
   * eigen paginakop tekent — met een eigen omschrijving en eigen acties — is er
   * geen enkele plek meer waar het raamwerk die kop zou kunnen vasthouden. Eén
   * querySelector per navigatie is daar een lage prijs voor.
   *
   * Het effect draait opnieuw bij elke navigatie, en zet de kolom dan meteen
   * bovenaan. Zonder dat begon een nieuw scherm halverwege, op de hoogte waar
   * je het vorige achterliet.
   */
  useEffect(() => {
    const content = contentRef.current;
    const main = mainRef.current;
    if (content === null || main === null) return;

    let titleHeight = 40;
    const measure = (): void => {
      titleHeight = content.querySelector('h1')?.offsetHeight ?? 40;
    };
    const onScroll = (): void => {
      const top = content.scrollTop;
      main.setAttribute('data-scrolled', top > 4 ? 'true' : 'false');
      main.setAttribute('data-collapsed', top > titleHeight ? 'true' : 'false');
    };

    content.scrollTop = 0;
    measure();
    onScroll();
    content.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    /* Het scherm komt lui binnen; de kop bestaat pas na de eerste tekenbeurt. */
    const settle = window.setTimeout(measure, 250);
    return () => {
      window.clearTimeout(settle);
      content.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
    };
  }, [path, phase]);

  /**
   * Het menu buiten beeld, onder 768px.
   *
   * Escape sluit het, navigeren sluit het, een klik ernaast sluit het, en de
   * focus blijft binnen het paneel zolang het openstaat. Dezelfde afspraken als
   * het menu van de website — dat gedrag is daar al goed. Nagebouwd en niet
   * geïmporteerd: site en platform delen bewust geen code.
   */
  useEffect(() => {
    setRailOpen(false);
    setAccountOpen(false);
  }, [path]);

  useEffect(() => {
    if (!railOpen) return;
    const panel = railRef.current;

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setRailOpen(false);
        toggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || panel === null) return;
      const focusable = panel.querySelectorAll<HTMLElement>('button, a[href]');
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    panel?.querySelector<HTMLElement>('button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [railOpen]);

  /* Het accountmenu sluit op Escape en op een klik ernaast — de twee dingen die
     iemand probeert wanneer hij het per ongeluk opende. */
  useEffect(() => {
    if (!accountOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setAccountOpen(false);
    };
    const onClick = (event: MouseEvent): void => {
      if (accountRef.current?.contains(event.target as Node) !== true) setAccountOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [accountOpen]);

  const visible = useMemo(() => {
    const scopes = session?.scopes ?? [];
    const role = session?.role ?? '';
    return DESTINATIONS.filter(
      (entry) =>
        (entry.scope === undefined || scopes.includes(entry.scope)) &&
        (entry.anyScope === undefined || entry.anyScope.some((scope) => scopes.includes(scope))) &&
        (entry.roles === undefined || entry.roles.includes(role)),
    );
  }, [session]);

  /**
   * De e-maillinks eerst. Zonder deze voorrang zou iemand die zijn wachtwoord
   * herstelt eerst het inlogscherm zien — precies waar hij niet langs kan.
   */
  if ((PUBLIC_PATHS as readonly string[]).includes(path)) {
    const toLogin = (): void => navigate('/login', { replace: true });
    if (path === '/wachtwoord-vergeten') return <ForgotPassword onBackToLogin={toLogin} />;
    if (path === '/wachtwoord-herstellen') return <ResetPassword onDone={toLogin} />;
    if (path === '/uitnodiging') return <AcceptInvitation onDone={toLogin} />;
    // Bevestigen mag ook mét sessie: veel mensen klikken de link terwijl ze
    // ingelogd zijn. Daarna terug naar het dashboard in plaats van naar login.
    return <VerifyEmail onDone={() => navigate(phase === 'authenticated' ? '/beveiliging' : '/login', { replace: true })} />;
  }

  if (phase === 'restoring') {
    return (
      <div className="login-page">
        <Spinner />
      </div>
    );
  }

  if (phase === 'offline') {
    return (
      <div className={showStatusWhileOffline ? 'offline-page' : 'login-page'}>
        {showStatusWhileOffline ? (
          // De gezondheidscontrole draait ongeauthenticeerd, dus die werkt hier
          // wél — juist als er verder niets werkt.
          <div className="content-inner offline-status">
            <Suspense fallback={<Spinner />}>
              <SystemStatus />
            </Suspense>
            <div className="row">
              <button type="button" className="btn primary" onClick={() => setPhase('restoring')}>
                Opnieuw verbinden
              </button>
              <button type="button" className="btn" onClick={() => setShowStatusWhileOffline(false)}>
                Terug
              </button>
            </div>
          </div>
        ) : (
          <div className="login-card">
            <h1>Even niet bereikbaar</h1>
            <p className="sub">
              Uw sessie is nog geldig, maar het Stroomlijn Control Plane antwoordt op dit moment niet. U bent niet
              uitgelogd; dit lost zich meestal vanzelf op.
            </p>
            <button
              type="button"
              className="btn primary block large"
              onClick={() => setPhase('restoring')}
           >
              Opnieuw proberen
            </button>
            <p className="switch">
              Blijft dit staan?{' '}
              <button type="button" className="link" onClick={() => setShowStatusWhileOffline(true)}>
                Bekijk de systeemstatus
              </button>
            </p>
          </div>
        )}
      </div>
    );
  }

  /**
   * Zonder sessie: drie gevallen in plaats van twee.
   *
   * Hiervoor kwam élk adres dat niet `/register` was uit op het inlogscherm,
   * inclusief `/` — dus zag een vreemde een wachtwoordveld voordat er iets
   * gezegd was. Sinds DEC-024:
   *
   *   `/`         → het beginscherm: één zin, drie deuren, de status
   *   `/login`    → het inlogformulier, ongewijzigd
   *   `/register` → het aanmeldformulier, ongewijzigd
   *   al het rest → het inlogformulier, mét de mededeling dat dít adres een
   *                 sessie vraagt; `intended` onthoudt waar hij heen wilde
   *
   * De vier `PUBLIC_PATHS` gaan hier al langs, want die worden hierboven
   * afgehandeld — vóór elke sessiecontrole, en dat blijft zo.
   */
  if (phase === 'anonymous') {
    if (path === '/') return <Home onLogin={() => navigate('/login')} onRegister={() => navigate('/register')} />;
    if (path === '/register') {
      return <Register onAuthenticated={onAuthenticated} onSwitchToLogin={() => navigate('/login')} />;
    }
    return (
      <Login
        onAuthenticated={onAuthenticated}
        onSwitchToRegister={() => navigate('/register')}
        onForgotPassword={() => navigate('/wachtwoord-vergeten')}
        {...(path === '/login' ? {} : { requestedPath: path })}
      />
    );
  }

  /**
   * De editor is het enige scherm met een adres onder een ander scherm:
   * `/workflows/nieuw` en `/workflows/<id>`. Het menu blijft daarbij op
   * "Workflows" staan — je bent immers nog steeds in dat deel van het
   * dashboard, alleen een niveau dieper.
   */
  const editorPath = path.startsWith('/workflows/') ? path.slice('/workflows/'.length) : null;
  const active = destinationFor(path, visible) ?? visible[0];
  const title = editorPath !== null ? 'Workflow tekenen' : (active?.title ?? 'Overzicht');
  const email = session?.user?.email ?? '—';

  return (
    <div className="app">
      <a className="skip-link" href="#hoofd">
        Naar de inhoud
      </a>
      {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}
      <nav className="rail" id="hoofdmenu" ref={railRef} data-open={railOpen ? 'true' : 'false'} aria-label="Hoofdmenu">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            S
          </span>
          <span className="brand-text">
            <span className="brand-name">Stroomlijn</span>
            <span className="brand-sub">{session?.tenant?.name ?? 'Dashboard'}</span>
          </span>
        </div>
        <div className="nav">
          {GROUP_ORDER.map((group) => {
            const entries = visible.filter((entry) => entry.group === group);
            // Een viewer ziet geen enkel item onder 'Automatisering'. Een kopje
            // boven niets is erger dan geen kopje.
            if (entries.length === 0) return null;
            return (
              <div className="nav-group" key={group} role="group" aria-label={GROUP_LABEL[group]}>
                <div className="nav-group-label" aria-hidden="true">
                  {GROUP_LABEL[group]}
                </div>
                {entries.map((entry) => {
                  const count = entry.id === 'werk' ? waitingCount : 0;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className="nav-item"
                      title={entry.label}
                      {...(entry.id === active?.id ? { 'aria-current': 'page' as const } : {})}
                      onClick={() => navigate(entry.path)}
                   >
                      {entry.icon}
                      {/*
                        Het label blijft altijd staan. Op een smal scherm klapt de
                        balk in tot iconen, maar dan wordt dit uit beeld geknipt en
                        niet met `display:none` weggehaald: dat laatste haalde alle
                        bestemmingen ook uit de toegankelijkheidsboom, en dan is het
                        menu een rij naamloze knoppen.
                      */}
                      <span className="nav-label">{entry.label}</span>
                      {count > 0 && (
                        <>
                          <span className="nav-count" aria-hidden="true">
                            {count}
                          </span>
                          <span className="sr-only">
                            {count === 1 ? '1 taak wacht op u' : `${count} taken wachten op u`}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/*
          Het account onderaan, met een streep erboven.

          Hier stonden "Website" en "Uitloggen" als twee losse knoppen in de
          bovenbalk — twee van de drie dingen die je daar zag, terwijl je ze
          allebei bijna nooit gebruikt. Ze staan nu waar je ze zoekt: onder je
          eigen naam.
        */}
        <div className="rail-foot" ref={accountRef}>
          <button
            type="button"
            className="account"
            aria-expanded={accountOpen}
            aria-haspopup="menu"
            onClick={() => setAccountOpen((open) => !open)}
         >
            <span className="avatar" aria-hidden="true">
              {email.slice(0, 1)}
            </span>
            <span className="account-text">
              <strong>{email}</strong>
              <span>{session?.role ?? ''}</span>
            </span>
            <IconChevronUpDown />
          </button>
          {accountOpen && (
            <div className="menu" role="menu">
              <button
                type="button"
                className="menu-item"
                role="menuitem"
                onClick={() => {
                  setAccountOpen(false);
                  navigate('/beveiliging');
                }}
             >
                <IconShield />
                Beveiliging van uw account
              </button>
              {/* De weg naar buiten zonder de sessie op te geven. Zonder deze
                  link was uitloggen de enige zichtbare manier om bij de website
                  te komen — een hoge prijs voor het opzoeken van een
                  telefoonnummer. */}
              <a className="menu-item" role="menuitem" href={SITE.home} {...EXTERNAL_LINK}>
                <IconExternal />
                Naar stroomlijn.ai
                <NewTabHint />
              </a>
              <div className="menu-sep" />
              <button type="button" className="menu-item" role="menuitem" onClick={() => void signOut()}>
                <IconLogout />
                Uitloggen
              </button>
            </div>
          )}
        </div>
      </nav>

      <main className="main" ref={mainRef}>
        <header className="topbar">
          <button
            type="button"
            className="rail-toggle"
            ref={toggleRef}
            aria-expanded={railOpen}
            aria-controls="hoofdmenu"
            onClick={() => setRailOpen((open) => !open)}
         >
            <IconMenu />
            <span className="sr-only">Menu</span>
          </button>
          {/* De kop van het scherm staat als <h1> in de inhoud. Dit is zijn
              kopie voor als die weggescrold is; voor een schermlezer bestaat
              alleen de <h1>, anders staat de titel er twee keer. */}
          <span className="topbar-title" aria-hidden="true">
            {title}
          </span>
          <div className="spacer" />
        </header>
        <div className="content" id="hoofd" ref={contentRef} tabIndex={-1}>
          <div className={editorPath === null ? 'content-inner' : 'content-inner wide'}>
            {/*
              Eén grens om alle luie schermen heen, binnen het raamwerk en niet
              eromheen. Breekt één scherm af, dan blijven het menu, de kop en het
              accountmenu staan — iemand die vastloopt op Uitzonderingen kan nog
              steeds naar het overzicht. Een grens om de hele applicatie zou
              precies dat wegnemen op het moment dat het nodig is.

              De `key` op het pad zorgt dat de grens zichzelf herstelt zodra je
              ergens anders heen navigeert; zonder die key blijft de foutmelding
              staan tot je herlaadt.
            */}
            <ErrorBoundary key={path} what={active?.title ?? 'Dit scherm'}>
              <Suspense fallback={<ScreenLoading title={title} />}>
                {editorPath !== null ? (
                  <WorkflowEditor
                    key={editorPath}
                    workflowId={editorPath === 'nieuw' ? null : editorPath}
                    onBack={() => navigate('/workflows')}
                    onCreated={(id) => navigate(`/workflows/${id}`, { replace: true })}
                  />
                ) : (
                  <>
                    {active?.id === 'overzicht' && (
                      <Overview
                        destination={active}
                        onSessionLoaded={setSession}
                        onNavigate={(to) => navigate(to)}
                      />
                    )}
                    {active?.id === 'werk' && <Work destination={active} path={path} navigate={navigate} />}
                    {active?.id === 'koppelingen' && (
                      <Connections destination={active} path={path} navigate={navigate} />
                    )}
                    {active?.id === 'workflows' && (
                      <Automation destination={active} path={path} navigate={navigate} />
                    )}
                    {active?.id === 'reconciliatie' && <ReconciliationSetup destination={active} />}
                    {active?.id === 'instellingen' && (
                      <SettingsHub destination={active} path={path} navigate={navigate} />
                    )}
                  </>
                )}
              </Suspense>
            </ErrorBoundary>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Wat er staat terwijl een scherm nog binnenkomt.
 *
 * De titel is al bekend — die komt uit het menu — dus die verschijnt meteen.
 * Alleen de inhoud eronder is nog een skelet. Zo verspringt de pagina niet
 * zodra het scherm er is: de kop staat dan al op zijn plek.
 */
function ScreenLoading(props: { title: string }): JSX.Element {
  return (
    <>
      <PageHeader title={props.title} />
      <div className="section">
        <SkeletonBlock lines={4} label="Het scherm wordt geladen" />
      </div>
    </>
  );
}
