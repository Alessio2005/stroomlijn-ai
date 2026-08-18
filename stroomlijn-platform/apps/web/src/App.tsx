import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  clearSession,
  hasStoredSession,
  logout,
  restoreSession,
  setUnauthenticatedHandler,
  type MeResponse,
} from './api.js';
import { useRoute } from './router.js';
import { IconExternal, NewTabHint } from './components/portalFooter.js';
import { EXTERNAL_LINK, SITE } from './site.js';
import { AcceptInvitation, ForgotPassword, ResetPassword, VerifyEmail } from './views/AccountFlows.js';
import { Login } from './views/Login.js';
import { Register } from './views/Register.js';
import { Overview } from './views/Overview.js';
import { Workflows } from './views/Workflows.js';
import { Approvals } from './views/Approvals.js';
import { Spinner } from './components/ui.js';

/**
 * Schermen die pas geladen worden wanneer iemand ze opent.
 *
 * Zonder dit zat álles in één bundel van 528 kB (162 kB gzipped), inclusief de
 * workflow-editor van 662 regels die de meeste gebruikers nooit openen. Iedereen
 * betaalde bij elke eerste pagina voor code die hij niet gebruikt.
 *
 * De keuze is niet "splits alles". Het overzicht, inloggen en de workflowlijst
 * blijven in de eerste chunk: dat is waar een sessie begint, en die achteraf
 * laden ruilt bundelgrootte in voor een lege pagina op het moment dat het het
 * meest opvalt. Wat hier staat is wat groot is én zelden als eerste geopend
 * wordt.
 */
const WorkflowEditor = lazy(async () => ({ default: (await import('./views/WorkflowEditor.js')).WorkflowEditor }));
const Executions = lazy(async () => ({ default: (await import('./views/Executions.js')).Executions }));
const Templates = lazy(async () => ({ default: (await import('./views/Templates.js')).Templates }));
const Connections = lazy(async () => ({ default: (await import('./views/Connections.js')).Connections }));
const Security = lazy(async () => ({ default: (await import('./views/Security.js')).Security }));
const ReconciliationSetup = lazy(async () => ({ default: (await import('./views/ReconciliationSetup.js')).ReconciliationSetup }));
const Exceptions = lazy(async () => ({ default: (await import('./views/Exceptions.js')).Exceptions }));
const Billing = lazy(async () => ({ default: (await import('./views/Billing.js')).Billing }));
const Activity = lazy(async () => ({ default: (await import('./views/Activity.js')).Activity }));
const Settings = lazy(async () => ({ default: (await import('./views/Settings.js')).Settings }));
const Team = lazy(async () => ({ default: (await import('./views/Team.js')).Team }));
const SystemStatus = lazy(async () => ({ default: (await import('./views/SystemStatus.js')).SystemStatus }));

/**
 * Het klantdashboard.
 *
 * Dit is het énige gezicht van het platform. De executiemotor draait
 * afgeschermd op het interne netwerk; alles wat hier staat komt via het
 * Stroomlijn Control Plane binnen.
 *
 * Elk scherm heeft een eigen adres. Dat is niet alleen netjes: het maakt
 * `/register` deelbaar, laat de terugknop werken, en zorgt dat een herlaadbeurt
 * op "Executies" ook op "Executies" uitkomt.
 */

export type ViewId =
  | 'overzicht'
  | 'workflows'
  | 'executies'
  | 'uitzonderingen'
  | 'reconciliatie-setup'
  | 'goedkeuringen'
  | 'koppelingen'
  | 'templates'
  | 'team'
  | 'facturatie'
  | 'activiteit'
  | 'instellingen'
  | 'beveiliging'
  | 'systeem';

interface ViewDefinition {
  readonly id: ViewId;
  readonly path: string;
  readonly label: string;
  readonly title: string;
  readonly icon: JSX.Element;
  /** Zonder dit recht is het menu-item er niet. */
  readonly scope?: string;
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

const VIEWS: readonly ViewDefinition[] = [
  { id: 'overzicht', path: '/', label: 'Overzicht', title: 'Overzicht', icon: <IconGrid /> },
  { id: 'workflows', path: '/workflows', label: 'Workflows', title: 'Workflows', icon: <IconFlow />, scope: 'workflows:read' },
  {
    id: 'templates',
    path: '/templates',
    label: 'Templates',
    title: 'Kant-en-klare automatiseringen',
    icon: <IconSpark />,
    scope: 'workflows:read',
  },
  { id: 'executies', path: '/executies', label: 'Executies', title: 'Executies', icon: <IconPulse />, scope: 'executions:read' },
  {
    // Staat bewust vóór 'Goedkeuringen': volgens DEC-015 is dit het product en
    // niet een bijlage bij de reconciliatie.
    id: 'uitzonderingen',
    path: '/uitzonderingen',
    label: 'Uitzonderingen',
    title: 'Uitzonderingen',
    icon: <IconCheck />,
    scope: 'approvals:read',
  },
  {
    id: 'reconciliatie-setup',
    path: '/reconciliatie',
    label: 'Reconciliatie instellen',
    title: 'Reconciliatie instellen',
    icon: <IconLink />,
    scope: 'credentials:read',
  },
  {
    id: 'goedkeuringen',
    path: '/goedkeuringen',
    label: 'Goedkeuringen',
    title: 'Goedkeuringen',
    icon: <IconCheck />,
    scope: 'approvals:read',
  },
  {
    id: 'koppelingen',
    path: '/koppelingen',
    label: 'Koppelingen',
    title: 'Koppelingen en geheimen',
    icon: <IconLink />,
    scope: 'credentials:read',
  },
  {
    id: 'team',
    path: '/team',
    label: 'Team',
    title: 'Team en uitnodigingen',
    icon: <IconTeam />,
    roles: ['owner', 'admin'],
  },
  {
    id: 'facturatie',
    path: '/facturatie',
    label: 'Abonnement',
    title: 'Abonnement en verbruik',
    icon: <IconCard />,
    // Wie mag betalen, mag het ook zien. Stripe's checkout- en portaalroutes
    // vragen aan de serverkant zelf om de admin-rol.
    roles: ['owner', 'admin'],
  },
  {
    id: 'activiteit',
    path: '/activiteit',
    label: 'Activiteit',
    title: 'Wie deed wat',
    icon: <IconList />,
    scope: 'audit:read',
  },
  { id: 'beveiliging', path: '/beveiliging', label: 'Beveiliging', title: 'Beveiliging van uw account', icon: <IconShield /> },
  {
    id: 'instellingen',
    path: '/instellingen',
    label: 'Instellingen',
    title: 'Instellingen van uw omgeving',
    icon: <IconGear />,
  },
  { id: 'systeem', path: '/systeem', label: 'Systeemstatus', title: 'Systeemstatus', icon: <IconHeart /> },
];

/**
 * `offline` is bewust geen `anonymous`. De sessie ís er nog — alleen de server
 * antwoordt niet. Iemand dan een inlogscherm voorschotelen suggereert dat hij
 * is uitgelogd en lokt een tweede inlogpoging uit die net zo goed strandt.
 */
type Phase = 'restoring' | 'offline' | 'anonymous' | 'authenticated';

export function App(): JSX.Element {
  const queryClient = useQueryClient();
  const { path, navigate } = useRoute();
  const [phase, setPhase] = useState<Phase>(hasStoredSession() ? 'restoring' : 'anonymous');
  const [session, setSession] = useState<MeResponse | null>(null);
  const [showStatusWhileOffline, setShowStatusWhileOffline] = useState(false);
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
   * staan en niet in één scherm. Vroeger kwam dit alleen uit het overzicht;
   * wie rechtstreeks op `/workflows/<id>` binnenkwam, hield daardoor een half
   * menu over tot hij het overzicht opende. Dezelfde `queryKey` als het
   * overzicht gebruikt, dus dit kost geen tweede verzoek.
   */
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<MeResponse>('/api/auth/me'),
    enabled: phase === 'authenticated',
  });
  useEffect(() => {
    if (me.data !== undefined) setSession(me.data);
  }, [me.data]);

  // Onthoud waar de gebruiker heen wilde, zodat inloggen daar uitkomt.
  useEffect(() => {
    if (phase === 'anonymous' && path !== '/login' && path !== '/register') {
      intended.current = path;
    }
  }, [phase, path]);

  const onAuthenticated = useCallback(() => {
    setPhase('authenticated');
    const target = intended.current === '/login' || intended.current === '/register' ? '/' : intended.current;
    intended.current = '/';
    navigate(target, { replace: true });
  }, [navigate]);

  const visibleViews = useMemo(() => {
    const scopes = session?.scopes ?? [];
    const role = session?.role ?? '';
    return VIEWS.filter(
      (entry) =>
        (entry.scope === undefined || scopes.includes(entry.scope)) &&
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
        <Orbs />
        <Spinner />
      </div>
    );
  }

  if (phase === 'offline') {
    return (
      <div className={showStatusWhileOffline ? 'offline-page wide' : 'login-page'}>
        <Orbs />
        {showStatusWhileOffline ? (
          // De gezondheidscontrole draait ongeauthenticeerd, dus die werkt hier
          // wél — juist als er verder niets werkt.
          <div className="content-inner offline-status">
            <SystemStatus />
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
              className="btn primary"
              style={{ width: '100%', justifyContent: 'center' }}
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

  if (phase === 'anonymous') {
    return path === '/register' ? (
      <Register onAuthenticated={onAuthenticated} onSwitchToLogin={() => navigate('/login')} />
    ) : (
      <Login
        onAuthenticated={onAuthenticated}
        onSwitchToRegister={() => navigate('/register')}
        onForgotPassword={() => navigate('/wachtwoord-vergeten')}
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
  const active =
    editorPath === null
      ? (visibleViews.find((entry) => entry.path === path) ?? visibleViews[0])
      : visibleViews.find((entry) => entry.id === 'workflows');

  return (
    <div className="app">
      <Orbs />
      <nav className="rail">
        <div className="brand">
          <div className="brand-name">Stroomlijn</div>
          <div className="brand-sub">{session?.tenant?.name ?? 'Dashboard'}</div>
        </div>
        <div className="nav">
          {visibleViews.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="nav-item"
              {...(entry.id === active?.id ? { 'aria-current': 'page' as const } : {})}
              onClick={() => navigate(entry.path)}
            >
              {entry.icon}
              <span>{entry.label}</span>
            </button>
          ))}
        </div>
        <div className="rail-foot">
          <strong>{session?.user?.email ?? '—'}</strong>
          {session?.role}
        </div>
      </nav>

      <main className="main">
        <header className="topbar">
          <h1>{editorPath !== null ? 'Workflow tekenen' : (active?.title ?? 'Overzicht')}</h1>
          <div className="spacer" />
          {/* De weg naar buiten zonder de sessie op te geven. Zonder deze link
              was uitloggen de enige zichtbare manier om bij de website te komen —
              en dat is een hoge prijs voor het opzoeken van een telefoonnummer. */}
          <a className="btn small" href={SITE.home} {...EXTERNAL_LINK}>
            Website
            <IconExternal />
            <NewTabHint />
          </a>
          <button type="button" className="btn small" onClick={() => void signOut()}>
            Uitloggen
          </button>
        </header>
        <div className="content">
          <div className={editorPath === null ? 'content-inner' : 'content-inner wide'}>
            {/*
              Eén grens om alle luie schermen heen. De fallback is dezelfde
              spinner die de rest van het dashboard gebruikt, zodat een scherm
              dat nog binnenkomt er niet anders uitziet dan een scherm dat nog
              gegevens ophaalt -- voor de gebruiker is dat hetzelfde wachten.
            */}
            <Suspense fallback={<Spinner />}>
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
                    onSessionLoaded={setSession}
                    onNavigate={(view) => {
                      const target = VIEWS.find((entry) => entry.id === view);
                      if (target !== undefined) navigate(target.path);
                    }}
                  />
                )}
                {active?.id === 'workflows' && (
                  <Workflows onOpenEditor={(id) => navigate(`/workflows/${id ?? 'nieuw'}`)} />
                )}
                {active?.id === 'executies' && <Executions />}
                {active?.id === 'uitzonderingen' && <Exceptions />}
                {active?.id === 'reconciliatie-setup' && <ReconciliationSetup />}
                {active?.id === 'goedkeuringen' && <Approvals />}
                {active?.id === 'koppelingen' && <Connections />}
                {active?.id === 'templates' && (
                  <Templates
                    onOpenConnections={() => navigate('/koppelingen')}
                    onOpenWorkflows={() => navigate('/workflows')}
                  />
                )}
                {active?.id === 'team' && <Team />}
                {active?.id === 'facturatie' && <Billing />}
                {active?.id === 'activiteit' && <Activity />}
                {active?.id === 'instellingen' && <Settings onNavigate={(path) => navigate(path)} />}
                {active?.id === 'beveiliging' && <Security />}
                {active?.id === 'systeem' && <SystemStatus />}
              </>
            )}
            </Suspense>
          </div>
        </div>
      </main>
    </div>
  );
}

function Orbs(): JSX.Element {
  // Decoratieve achtergrond in een eigen laag; buiten de scroll-container,
  // anders duwen ze de inhoud weg.
  return (
    <div className="app-orbs" aria-hidden="true">
      <div className="orb orb-1" />
      <div className="orb orb-2" />
    </div>
  );
}

/* ---------------------------------- iconen --------------------------------- */

function IconGrid(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="1.5" y="9" width="5.5" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9" y="9" width="5.5" height="5.5" rx="1.4" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function IconFlow(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="2" width="5" height="4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.5" y="10" width="5" height="4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 6v4a2 2 0 0 0 2 2h3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function IconPulse(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M1.5 8h3l2-4.5L9 12l1.8-4H14.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconCheck(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.3" />
      <path d="m5.4 8.2 1.9 1.9 3.4-3.9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconLink(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.9.9"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.9-.9"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconSpark(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.6 9.4 5.9 13.7 7.3 9.4 8.7 8 13l-1.4-4.3L2.3 7.3 6.6 5.9 8 1.6Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTeam(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="6" cy="5.4" r="2.4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.9 13.2c0-2.3 1.8-3.8 4.1-3.8s4.1 1.5 4.1 3.8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M11 3.4a2.2 2.2 0 0 1 0 4M12.2 9.7c1.3.4 2.2 1.5 2.2 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function IconList(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5.5 4h9M5.5 8h9M5.5 12h9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="2.4" cy="4" r="1" fill="currentColor" />
      <circle cx="2.4" cy="8" r="1" fill="currentColor" />
      <circle cx="2.4" cy="12" r="1" fill="currentColor" />
    </svg>
  );
}

function IconGear(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="2.3" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 1.7v1.6M8 12.7v1.6M14.3 8h-1.6M3.3 8H1.7M12.5 3.5l-1.1 1.1M4.6 11.4l-1.1 1.1M12.5 12.5l-1.1-1.1M4.6 4.6 3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconCard(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="3.2" width="13" height="9.6" rx="1.8" stroke="currentColor" strokeWidth="1.3" />
      <path d="M1.5 6.5h13" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 10h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function IconShield(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 1.8 13 3.6v4.1c0 3.1-2.1 5.5-5 6.5-2.9-1-5-3.4-5-6.5V3.6L8 1.8Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="m5.9 8.1 1.5 1.5 2.8-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconHeart(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 13.2S2.3 9.9 2.3 6.2A3 3 0 0 1 8 4.9a3 3 0 0 1 5.7 1.3c0 3.7-5.7 7-5.7 7Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
