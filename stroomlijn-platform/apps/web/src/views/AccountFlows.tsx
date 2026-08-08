import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ApiError,
  acceptInvitation,
  lookupInvitation,
  requestPasswordReset,
  resetPassword,
  verifyEmailAddress,
  type InvitationPreview,
} from '../api.js';
import { BackToSite, PortalFooter } from '../components/portalFooter.js';
import { Spinner } from '../components/ui.js';

/**
 * De schermen die je bereikt via een link uit een e-mail.
 *
 * Ze hebben geen sessie nodig en delen daarom de opzet van het inlogscherm.
 * Wat ze ook delen: het token komt uit de adresbalk en wordt nergens
 * opgeslagen. Na gebruik stuurt elk scherm de gebruiker naar `/login`, zodat er
 * geen adres met een verbruikt token in de geschiedenis blijft staan.
 */

function tokenFromLocation(): string {
  return new URLSearchParams(window.location.search).get('token') ?? '';
}

function PortalShell(props: { children: ReactNode }): JSX.Element {
  return (
    <div className="login-page">
      <div className="app-orbs" aria-hidden="true">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
      </div>
      <div className="portal-stack">
        <BackToSite />
        {props.children}
        <PortalFooter />
      </div>
    </div>
  );
}

function messageOf(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback;
}

/* ========================================================================== */

export function ForgotPassword(props: { onBackToLogin: () => void }): JSX.Element {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    // Geen foutafhandeling die iets prijsgeeft: dit scherm bevestigt altijd,
    // ook bij een onbekend adres. Anders is het een gratis ledenlijst.
    try {
      await requestPasswordReset(email.trim());
    } finally {
      setBusy(false);
      setSent(true);
    }
  }

  return (
    <PortalShell>
      {sent ? (
        <div className="login-card">
          <h1>Kijk in uw mailbox</h1>
          <p className="sub">
            Hoort <strong>{email}</strong> bij een account, dan staat er nu een herstellink klaar. De link is een uur
            geldig en werkt één keer.
          </p>
          <button
            type="button"
            className="btn primary"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={props.onBackToLogin}
          >
            Terug naar inloggen
          </button>
        </div>
      ) : (
        <form className="login-card" onSubmit={(event) => void submit(event)}>
          <h1>Wachtwoord vergeten</h1>
          <p className="sub">Vul uw e-mailadres in; u ontvangt een link om een nieuw wachtwoord te kiezen.</p>

          <div className="field">
            <label htmlFor="forgot-email">E-mailadres</label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="username"
              required
              autoFocus
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="naam@bedrijf.nl"
            />
          </div>

          <button type="submit" className="btn primary" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
            {busy ? <Spinner /> : 'Stuur de herstellink'}
          </button>

          <p className="switch">
            <button type="button" className="link" onClick={props.onBackToLogin}>
              Terug naar inloggen
            </button>
          </p>
        </form>
      )}
    </PortalShell>
  );
}

/* ========================================================================== */

export function ResetPassword(props: { onDone: () => void }): JSX.Element {
  const [token] = useState(tokenFromLocation);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const tooShort = password.length > 0 && password.length < 12;
  const mismatch = repeat.length > 0 && password !== repeat;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (mismatch || tooShort) return;
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (caught) {
      setError(messageOf(caught, 'Het instellen van het wachtwoord is niet gelukt.'));
    } finally {
      setBusy(false);
    }
  }

  if (token === '') {
    return (
      <PortalShell>
        <div className="login-card">
          <h1>Onvolledige link</h1>
          <p className="sub">Deze link mist het herstel-token. Vraag een nieuwe herstelmail aan.</p>
          <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={props.onDone}>
            Naar inloggen
          </button>
        </div>
      </PortalShell>
    );
  }

  return (
    <PortalShell>
      {done ? (
        <div className="login-card">
          <h1>Wachtwoord gewijzigd</h1>
          <p className="sub">
            Alle openstaande sessies zijn beëindigd — ook op uw andere apparaten. Log opnieuw in met uw nieuwe
            wachtwoord.
          </p>
          <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={props.onDone}>
            Naar inloggen
          </button>
        </div>
      ) : (
        <form className="login-card" onSubmit={(event) => void submit(event)}>
          <h1>Nieuw wachtwoord</h1>
          <p className="sub">Kies een wachtwoord van minstens twaalf tekens. Een zin werkt beter dan een woord.</p>

          <div className="field">
            <label htmlFor="new-password">Nieuw wachtwoord</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {tooShort && <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>Nog {12 - password.length} tekens te gaan.</p>}
          </div>

          <div className="field">
            <label htmlFor="repeat-password">Herhaal het wachtwoord</label>
            <input
              id="repeat-password"
              type="password"
              autoComplete="new-password"
              required
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
            />
            {mismatch && <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>De twee wachtwoorden zijn niet gelijk.</p>}
          </div>

          {error !== null && (
            <div className="alert" role="alert" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn primary"
            disabled={busy || tooShort || mismatch || password === ''}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            {busy ? <Spinner /> : 'Wachtwoord instellen'}
          </button>
        </form>
      )}
    </PortalShell>
  );
}

/* ========================================================================== */

export function VerifyEmail(props: { onDone: () => void }): JSX.Element {
  const [state, setState] = useState<'bezig' | 'gelukt' | 'mislukt'>('bezig');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = tokenFromLocation();
    if (token === '') {
      setError('Deze link mist het bevestigings-token.');
      setState('mislukt');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await verifyEmailAddress(token);
        if (!cancelled) setState('gelukt');
      } catch (caught) {
        if (cancelled) return;
        setError(messageOf(caught, 'Bevestigen is niet gelukt.'));
        setState('mislukt');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PortalShell>
      <div className="login-card">
        {state === 'bezig' && (
          <>
            <h1>Even geduld</h1>
            <p className="sub">Uw e-mailadres wordt bevestigd.</p>
            <Spinner />
          </>
        )}
        {state === 'gelukt' && (
          <>
            <h1>E-mailadres bevestigd</h1>
            <p className="sub">Dank u. We kunnen u nu bereiken als een automatisering aandacht nodig heeft.</p>
          </>
        )}
        {state === 'mislukt' && (
          <>
            <h1>Bevestigen lukte niet</h1>
            <p className="sub">{error}</p>
            <p className="sub">Vraag een nieuwe bevestigingsmail aan via Beveiliging in het dashboard.</p>
          </>
        )}
        {state !== 'bezig' && (
          <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={props.onDone}>
            Naar het dashboard
          </button>
        )}
      </div>
    </PortalShell>
  );
}

/* ========================================================================== */

const ROLE_LABEL: Readonly<Record<string, string>> = {
  admin: 'beheerder',
  member: 'medewerker',
  viewer: 'meekijker',
};

export function AcceptInvitation(props: { onDone: () => void }): JSX.Element {
  const [token] = useState(tokenFromLocation);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (token === '') {
      setLoadError('Deze uitnodigingslink is onvolledig.');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const found = await lookupInvitation(token);
        if (!cancelled) setPreview(found);
      } catch (caught) {
        if (!cancelled) setLoadError(messageOf(caught, 'Deze uitnodiging is niet (meer) geldig.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const tooShort = password.length > 0 && password.length < 12;
  const mismatch = repeat.length > 0 && password !== repeat;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (tooShort || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await acceptInvitation({
        token,
        password,
        ...(displayName.trim() === '' ? {} : { displayName: displayName.trim() }),
      });
      setDone(true);
    } catch (caught) {
      setError(messageOf(caught, 'Het accepteren van de uitnodiging is niet gelukt.'));
    } finally {
      setBusy(false);
    }
  }

  if (loadError !== null) {
    return (
      <PortalShell>
        <div className="login-card">
          <h1>Uitnodiging niet geldig</h1>
          <p className="sub">{loadError}</p>
          <p className="sub">Vraag uw beheerder om een nieuwe uitnodiging.</p>
          <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={props.onDone}>
            Naar inloggen
          </button>
        </div>
      </PortalShell>
    );
  }

  if (done) {
    return (
      <PortalShell>
        <div className="login-card">
          <h1>Welkom bij {preview?.tenantName}</h1>
          <p className="sub">Uw account staat klaar. Log in met uw e-mailadres en het wachtwoord dat u zojuist koos.</p>
          <button type="button" className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={props.onDone}>
            Naar inloggen
          </button>
        </div>
      </PortalShell>
    );
  }

  if (preview === null) {
    return (
      <PortalShell>
        <div className="login-card">
          <Spinner />
        </div>
      </PortalShell>
    );
  }

  return (
    <PortalShell>
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <h1>Uitnodiging voor {preview.tenantName}</h1>
        <p className="sub">
          {preview.inviterName ?? 'Een beheerder'} nodigt u uit als {ROLE_LABEL[preview.role] ?? preview.role}. Kies zelf
          uw wachtwoord — niemand anders krijgt het te zien.
        </p>

        <div className="field">
          <label htmlFor="invite-email">E-mailadres</label>
          {/* Vast: het hoort bij de uitnodiging. Wijzigen zou de uitnodiging
              overdraagbaar maken aan een adres dat niemand heeft goedgekeurd. */}
          <input id="invite-email" type="email" value={preview.email} readOnly disabled />
        </div>

        <div className="field">
          <label htmlFor="invite-name">Uw naam</label>
          <input
            id="invite-name"
            type="text"
            autoComplete="name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Jan Jansen"
          />
        </div>

        <div className="field">
          <label htmlFor="invite-password">Wachtwoord</label>
          <input
            id="invite-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {tooShort && <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>Minstens twaalf tekens.</p>}
        </div>

        <div className="field">
          <label htmlFor="invite-repeat">Herhaal het wachtwoord</label>
          <input
            id="invite-repeat"
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
          {mismatch && <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>De twee wachtwoorden zijn niet gelijk.</p>}
        </div>

        {error !== null && (
          <div className="alert" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <button
          type="submit"
          className="btn primary"
          disabled={busy || tooShort || mismatch || password === ''}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          {busy ? <Spinner /> : 'Account aanmaken'}
        </button>
      </form>
    </PortalShell>
  );
}
