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
  /**
   * Het adres waar iemand naartoe wilde, als dat niet `/login` zelf was.
   *
   * Sinds DEC-024 komt een vreemde op `/` op het beginscherm uit; wie een diep
   * adres opent zonder sessie, komt hier. Zonder deze regel lijkt dat op een
   * uitlogbeurt: hij typte `/uitzonderingen` en kreeg zonder uitleg een
   * wachtwoordveld. Eén zin verandert dat in een verwachting — en `App.tsx`
   * onthoudt het adres, dus die zin liegt niet.
   */
  requestedPath?: string;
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
      {/*
        Hier stond een `.app-orbs` met twee `.orb`-elementen: twee vervaagde
        gekleurde cirkels uit het donkere thema van fase 9. Fase 9 haalde ze uit
        de CSS en niet uit de opmaak, dus stonden er sindsdien drie klassenamen
        in het scherm dat elke klant als eerste ziet, die nergens gedefinieerd
        waren. `npm run style:check` faalt nu op elke klassenaam die gebruikt
        wordt en niet bestaat — die regel is het punt van deze verwijdering, niet
        de verwijdering zelf.
      */}
      <div className="portal-stack">
        <BackToSite />

        {challenge === null ? (
          <form className="login-card" onSubmit={(event) => void submitPassword(event)}>
            <h1>Stroomlijn</h1>
            <p className="sub">
              {props.requestedPath === undefined
                ? 'Log in op uw automatiseringsomgeving.'
                : 'Dit adres hoort bij een omgeving. Log in en u komt er meteen uit.'}
            </p>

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
              <div className="alert" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn primary block"
              disabled={busy}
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
                className="code-input"
              />
            </div>

            {error !== null && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn primary block"
              disabled={busy}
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
