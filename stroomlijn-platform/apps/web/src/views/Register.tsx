import { useMemo, useState, type FormEvent } from 'react';
import { ApiError, register } from '../api.js';
import { BackToSite, PortalFooter } from '../components/portalFooter.js';
import { Spinner } from '../components/ui.js';

/**
 * Een nieuwe omgeving openen.
 *
 * Dit scherm maakt in één handeling een tenant én de eigenaar aan, en logt die
 * daarna direct in. Wie zich net heeft aangemeld hoeft dezelfde gegevens niet
 * meteen nog een keer in te typen op een inlogscherm.
 *
 * De wachtwoordeis (twaalf tekens) staat hier expliciet in beeld vóór het
 * versturen. De server controleert hem opnieuw — dat is waar de regel écht
 * geldt — maar een afwijzing achteraf op iets dat vooraf te zien was, is
 * onnodig vervelend.
 */

const MINIMUM_PASSWORD_LENGTH = 12;

export function Register(props: { onAuthenticated: () => void; onSwitchToLogin: () => void }): JSX.Element {
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const problems = useMemo(() => {
    const list: string[] = [];
    if (companyName.trim().length < 2) list.push('Vul de naam van uw bedrijf in.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) list.push('Vul een geldig e-mailadres in.');
    if (password.length < MINIMUM_PASSWORD_LENGTH) {
      list.push(`Het wachtwoord moet minstens ${MINIMUM_PASSWORD_LENGTH} tekens lang zijn.`);
    }
    if (repeat !== '' && repeat !== password) list.push('De twee wachtwoorden zijn niet gelijk.');
    return list;
  }, [companyName, email, password, repeat]);

  const canSubmit = problems.length === 0 && repeat === password && !busy;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await register({
        companyName: companyName.trim(),
        email: email.trim(),
        password,
      });
      props.onAuthenticated();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'Aanmelden is niet gelukt. Probeer het zo nog eens.',
      );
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

      <div className="portal-stack wide">
        <BackToSite />
        <form className="login-card wide" onSubmit={(event) => void submit(event)}>
          <h1>Nieuwe omgeving</h1>
          <p className="sub">Maak uw eigen Stroomlijn-omgeving aan. Dit duurt een halve minuut.</p>

          <div className="field">
            <label htmlFor="company">Bedrijfsnaam</label>
            <input
              id="company"
              autoComplete="organization"
              required
              value={companyName}
              onChange={(event) => setCompanyName(event.target.value)}
              placeholder="Bakkerij Jansen BV"
            />
          </div>

          <div className="field">
            <label htmlFor="register-email">E-mailadres van de beheerder</label>
            <input
              id="register-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="naam@bedrijf.nl"
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label htmlFor="register-password">Wachtwoord</label>
              <input
                id="register-password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="register-repeat">Herhaal wachtwoord</label>
              <input
                id="register-repeat"
                type="password"
                autoComplete="new-password"
                required
                value={repeat}
                onChange={(event) => setRepeat(event.target.value)}
              />
            </div>
          </div>

          <PasswordMeter password={password} />

          {problems.length > 0 && (companyName !== '' || email !== '' || password !== '') && (
            <ul className="hint-list">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}

          {error !== null && (
            <div className="alert" role="alert" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn primary"
            disabled={!canSubmit}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            {busy ? <Spinner /> : 'Omgeving aanmaken'}
          </button>

          <p className="switch">
            Heeft u al een omgeving?{' '}
            <button type="button" className="link" onClick={props.onSwitchToLogin}>
              Inloggen
            </button>
          </p>
        </form>

        <PortalFooter />
      </div>
    </div>
  );
}

/** Grove sterkte-indicatie: lengte weegt het zwaarst, variatie telt mee. */
function PasswordMeter(props: { password: string }): JSX.Element | null {
  const { password } = props;
  if (password === '') return null;

  const variety =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^a-zA-Z0-9]/.test(password) ? 1 : 0);
  const score = Math.min(4, Math.floor(password.length / 6) + (variety >= 3 ? 1 : 0));
  const labels = ['te kort', 'zwak', 'redelijk', 'sterk', 'zeer sterk'];

  return (
    <div className="meter" aria-hidden="true">
      <div className="meter-track">
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className={index < score ? `meter-fill s${score}` : 'meter-empty'} />
        ))}
      </div>
      <span className="small muted">{labels[score]}</span>
    </div>
  );
}
