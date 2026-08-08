import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { Login } from './views/Login.js';
import { Register } from './views/Register.js';
import { Overview } from './views/Overview.js';
import { Workflows } from './views/Workflows.js';
import { Executions } from './views/Executions.js';
import { Approvals } from './views/Approvals.js';
import { Connections } from './views/Connections.js';
import { SystemStatus } from './views/SystemStatus.js';
import { Spinner } from './components/ui.js';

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

export type ViewId = 'overzicht' | 'workflows' | 'executies' | 'goedkeuringen' | 'koppelingen' | 'systeem';

interface ViewDefinition {
  readonly id: ViewId;
  readonly path: string;
  readonly label: string;
  readonly title: string;
  readonly icon: JSX.Element;
  /** Zonder dit recht is het menu-item er niet. */
  readonly scope?: string;
}

const VIEWS: readonly ViewDefinition[] = [
  { id: 'overzicht', path: '/', label: 'Overzicht', title: 'Overzicht', icon: <IconGrid /> },
  { id: 'workflows', path: '/workflows', label: 'Workflows', title: 'Workflows', icon: <IconFlow />, scope: 'workflows:read' },
  { id: 'executies', path: '/executies', label: 'Executies', title: 'Executies', icon: <IconPulse />, scope: 'executions:read' },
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
    return VIEWS.filter((entry) => entry.scope === undefined || scopes.includes(entry.scope));
  }, [session]);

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
      <Login onAuthenticated={onAuthenticated} onSwitchToRegister={() => navigate('/register')} />
    );
  }

  const active = visibleViews.find((entry) => entry.path === path) ?? visibleViews[0];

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
          <h1>{active?.title ?? 'Overzicht'}</h1>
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
          <div className="content-inner">
            {active?.id === 'overzicht' && (
              <Overview
                onSessionLoaded={setSession}
                onNavigate={(view) => {
                  const target = VIEWS.find((entry) => entry.id === view);
                  if (target !== undefined) navigate(target.path);
                }}
              />
            )}
            {active?.id === 'workflows' && <Workflows />}
            {active?.id === 'executies' && <Executions />}
            {active?.id === 'goedkeuringen' && <Approvals />}
            {active?.id === 'koppelingen' && <Connections />}
            {active?.id === 'systeem' && <SystemStatus />}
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
