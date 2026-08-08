import { useState, type FormEvent } from 'react';
import { ApiError, completeTotpLogin, login, type MfaChallenge } from '../api.js';
import { BackToSite, PortalFooter } from '../components/portalFooter.js';
import { Spinner } from '../components/ui.js';

/**
 * Inloggen, in één of twee stappen.
 *
 * Staat er tweefactorauthenticatie aan, dan levert de eerste stap géén sessie
 * op maar een tussentoken. Dat token wordt hier in de component-state gehouden
 * en nergens opgeslagen: raakt de gebruiker het scherm kwijt, dan begint hij
 * gewoon opnieuw. Vijf minuten geldig, en daarna zegt het scherm dat ook.
 */
export function Login(props: {
  onAuthenticated: () => void;
  onSwitchToRegister: () => void;
  onForgotPassword: () => void;
}): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submitPassword(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const outcome = await login(email.trim(), password);
      if (outcome.kind === 'tweede-factor') {
        setChallenge(outcome.challenge);
        setPassword('');
      } else {
        props.onAuthenticated();
      }
    } catch (caught) {
      // De server maakt bewust geen onderscheid tussen een onbekend adres en
      // een fout wachtwoord; dat verschil hoort hier dus ook niet te ontstaan.
      setError(caught instanceof ApiError ? caught.message : 'Inloggen is niet gelukt. Probeer het opnieuw.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (challenge === null) return;
    setBusy(true);
    setError(null);
    try {
      await completeTotpLogin(challenge.mfaToken, code.trim());
      props.onAuthenticated();
    } catch (caught) {
      const message = caught instanceof ApiError ? caught.message : 'De code is niet geaccepteerd.';
      setError(message);
      // Het tussentoken is verlopen: terug naar stap één, anders blijft de
      // gebruiker codes intypen die per definitie geweigerd worden.
      if (caught instanceof ApiError && caught.status === 401 && message.includes('verlopen')) {
        setChallenge(null);
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <div className="app-orbs" aria-hidden="true">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
      </div>

      <div className="portal-stack">
        <BackToSite />

        {challenge === null ? (
          <form className="login-card" onSubmit={(event) => void submitPassword(event)}>
            <h1>Stroomlijn</h1>
            <p className="sub">Log in op uw automatiseringsomgeving.</p>

            <div className="field">
              <label htmlFor="email">E-mailadres</label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="naam@bedrijf.nl"
              />
            </div>

            <div className="field">
              <label htmlFor="password">Wachtwoord</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>

            {error !== null && (
              <div className="alert" role="alert" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn primary"
              disabled={busy}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              {busy ? <Spinner /> : 'Inloggen'}
            </button>

            <p className="switch">
              <button type="button" className="link" onClick={props.onForgotPassword}>
                Wachtwoord vergeten?
              </button>
            </p>
            <p className="switch">
              Nog geen omgeving?{' '}
              <button type="button" className="link" onClick={props.onSwitchToRegister}>
                Maak er een aan
              </button>
            </p>
          </form>
        ) : (
          <form className="login-card" onSubmit={(event) => void submitCode(event)}>
            <h1>Verificatiecode</h1>
            <p className="sub">Vul de code van zes cijfers uit uw authenticator-app in.</p>

            <div className="field">
              <label htmlFor="code">Code</label>
              <input
                id="code"
                // `one-time-code` laat iOS en Android de code aanbieden vanuit
                // de authenticator, en `numeric` opent het cijfertoetsenbord.
                autoComplete="one-time-code"
                inputMode="numeric"
                autoFocus
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="123456"
                style={{ letterSpacing: '0.3em', fontSize: 18 }}
              />
            </div>

            {error !== null && (
              <div className="alert" role="alert" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn primary"
              disabled={busy}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              {busy ? <Spinner /> : 'Bevestigen'}
            </button>

            <p className="switch">
              Telefoon kwijt? Vul hier een van uw herstelcodes in — die werkt op dezelfde plek.
            </p>
            <p className="switch">
              <button
                type="button"
                className="link"
                onClick={() => {
                  setChallenge(null);
                  setCode('');
                  setError(null);
                }}
              >
                Terug naar inloggen
              </button>
            </p>
          </form>
        )}

        <PortalFooter />
      </div>
    </div>
  );
}
