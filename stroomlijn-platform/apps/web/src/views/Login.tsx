import { useState, type FormEvent } from 'react';
import { ApiError, login } from '../api.js';
import { BackToSite, PortalFooter } from '../components/portalFooter.js';
import { Spinner } from '../components/ui.js';

export function Login(props: { onAuthenticated: () => void; onSwitchToRegister: () => void }): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
      props.onAuthenticated();
    } catch (caught) {
      // De server maakt bewust geen onderscheid tussen een onbekend adres en
      // een fout wachtwoord; dat verschil hoort hier dus ook niet te ontstaan.
      setError(caught instanceof ApiError ? caught.message : 'Inloggen is niet gelukt. Probeer het opnieuw.');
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
        <form className="login-card" onSubmit={(event) => void submit(event)}>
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
            Nog geen omgeving?{' '}
            <button type="button" className="link" onClick={props.onSwitchToRegister}>
              Maak er een aan
            </button>
          </p>
        </form>

        <PortalFooter />
      </div>
    </div>
  );
}
