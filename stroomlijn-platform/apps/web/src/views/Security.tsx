import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  ApiError,
  activateTotp,
  disableTotp,
  fetchSecurityStatus,
  replaceRecoveryCodes,
  sendVerificationEmail,
  startTotpSetup,
  type SecurityStatus,
} from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Spinner, formatDateTime } from '../components/ui.js';

/**
 * Beveiliging van het eigen account: e-mailverificatie en tweefactor.
 *
 * Twee dingen waren leidend bij het ontwerp van dit scherm. De herstelcodes zijn
 * één keer zichtbaar en daar wordt niet omheen gedraaid — ze staan groot in
 * beeld met een knop om ze te kopiëren, en het scherm gaat pas verder als de
 * gebruiker bevestigt dat hij ze heeft. En 2FA uitzetten vraagt om wachtwoord
 * én code, want anders is een gestolen sessie genoeg om de grendel weg te halen.
 */

export function Security(): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const status = useQuery<SecurityStatus>({ queryKey: ['security'], queryFn: fetchSecurityStatus });

  if (status.isLoading) {
    return (
      <Card title="Beveiliging">
        <Spinner />
      </Card>
    );
  }

  if (status.data === undefined) {
    return (
      <Card title="Beveiliging">
        <div className="alert" role="alert">
          De beveiligingsinstellingen konden niet worden opgehaald.
        </div>
      </Card>
    );
  }

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['security'] });
  };

  return (
    <>
      {!status.data.mailConfigured && (
        <div className="alert" role="alert" style={{ marginBottom: 16 }}>
          Er is geen e-mailkanaal ingericht op dit platform. Wachtwoordherstel en uitnodigingen komen daardoor niet aan.
          Stel <code>STROOMLIJN_POSTMARK_TOKEN</code> en <code>STROOMLIJN_MAIL_FROM</code> in.
        </div>
      )}

      <EmailVerification status={status.data} onChanged={refresh} toast={toast} />
      <TwoFactor status={status.data} onChanged={refresh} toast={toast} />
    </>
  );
}

type Toast = ReturnType<typeof useToast>;

function messageOf(caught: unknown, fallback: string): string {
  return caught instanceof ApiError ? caught.message : fallback;
}

/* -------------------------------------------------------------------------- */

function EmailVerification(props: { status: SecurityStatus; onChanged: () => void; toast: Toast }): JSX.Element {
  const send = useMutation({
    mutationFn: sendVerificationEmail,
    onSuccess: (result) => {
      if (result.alreadyVerified === true) {
        props.toast.info('Dit adres was al bevestigd.');
        props.onChanged();
        return;
      }
      if (result.delivery === 'sent') props.toast.success('De bevestigingsmail is onderweg.');
      else props.toast.error('De bevestigingsmail kon niet worden verzonden.');
    },
    onError: (caught: unknown) => props.toast.error(messageOf(caught, 'Versturen is niet gelukt.')),
  });

  return (
    <Card title="E-mailadres" subtitle={props.status.email}>
      {props.status.emailVerified ? (
        <p className="muted" style={{ margin: 0 }}>
          Bevestigd op {formatDateTime(props.status.emailVerifiedAt)}.
        </p>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>
            Dit adres is nog niet bevestigd. Zonder bevestiging werkt wachtwoordherstel niet en kunnen we u niet
            bereiken als een automatisering stilvalt.
          </p>
          <button type="button" className="btn primary" disabled={send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? <Spinner /> : 'Stuur de bevestigingsmail'}
          </button>
        </>
      )}
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

function TwoFactor(props: { status: SecurityStatus; onChanged: () => void; toast: Toast }): JSX.Element {
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<readonly string[] | null>(null);

  const begin = useMutation({
    mutationFn: startTotpSetup,
    onSuccess: (result) => setSetup(result),
    onError: (caught: unknown) => props.toast.error(messageOf(caught, 'Instellen is niet gelukt.')),
  });

  const activate = useMutation({
    mutationFn: activateTotp,
    onSuccess: (result) => {
      setSetup(null);
      setCode('');
      setCodes(result.recoveryCodes);
      props.onChanged();
    },
    onError: (caught: unknown) => props.toast.error(messageOf(caught, 'De code is niet geaccepteerd.')),
  });

  if (codes !== null) {
    return <RecoveryCodes codes={codes} onDone={() => setCodes(null)} toast={props.toast} />;
  }

  if (props.status.totpEnabled) {
    return <TwoFactorEnabled status={props.status} onChanged={props.onChanged} toast={props.toast} onCodes={setCodes} />;
  }

  return (
    <Card
      title="Tweefactorauthenticatie"
      subtitle="Een extra code bij het inloggen, naast uw wachtwoord."
    >
      {setup === null ? (
        <>
          <p style={{ marginTop: 0 }}>
            Staat dit aan, dan vraagt Stroomlijn bij het inloggen om een code van zes cijfers uit uw
            authenticator-app. Voor een omgeving die aan uw boekhouding hangt, is dat geen overbodige luxe: een gelekt
            wachtwoord alleen is dan niet genoeg.
          </p>
          <button type="button" className="btn primary" disabled={begin.isPending} onClick={() => begin.mutate()}>
            {begin.isPending ? <Spinner /> : 'Instellen'}
          </button>
        </>
      ) : (
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            activate.mutate(code.trim());
          }}
        >
          <p style={{ marginTop: 0 }}>
            Voeg Stroomlijn toe aan uw authenticator-app. Kan uw app een QR-code scannen, gebruik dan de koppellink;
            anders typt u de sleutel over.
          </p>

          <div className="field">
            <label htmlFor="totp-secret">Sleutel</label>
            <input
              id="totp-secret"
              type="text"
              readOnly
              value={setup.secret}
              onFocus={(event) => event.currentTarget.select()}
              style={{ fontFamily: 'ui-monospace, monospace', letterSpacing: '0.08em' }}
            />
          </div>

          <p style={{ margin: '0 0 14px' }}>
            <a href={setup.otpauthUri} className="link">
              Openen in uw authenticator-app
            </a>
          </p>

          <div className="field">
            <label htmlFor="totp-code">Code uit de app</label>
            <input
              id="totp-code"
              autoComplete="one-time-code"
              inputMode="numeric"
              required
              autoFocus
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456"
              style={{ letterSpacing: '0.3em' }}
            />
          </div>

          <div className="row">
            <button type="submit" className="btn primary" disabled={activate.isPending}>
              {activate.isPending ? <Spinner /> : 'Aanzetten'}
            </button>
            <button type="button" className="btn" onClick={() => setSetup(null)}>
              Annuleren
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

function TwoFactorEnabled(props: {
  status: SecurityStatus;
  onChanged: () => void;
  toast: Toast;
  onCodes: (codes: readonly string[]) => void;
}): JSX.Element {
  const [mode, setMode] = useState<'rust' | 'uitzetten' | 'nieuwe-codes'>('rust');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');

  const reset = (): void => {
    setMode('rust');
    setPassword('');
    setCode('');
  };

  const turnOff = useMutation({
    mutationFn: () => disableTotp(password, code.trim()),
    onSuccess: () => {
      reset();
      props.onChanged();
      props.toast.success('Tweefactorauthenticatie staat uit.');
    },
    onError: (caught: unknown) => props.toast.error(messageOf(caught, 'Uitzetten is niet gelukt.')),
  });

  const regenerate = useMutation({
    mutationFn: () => replaceRecoveryCodes(password),
    onSuccess: (result) => {
      reset();
      props.onChanged();
      props.onCodes(result.recoveryCodes);
    },
    onError: (caught: unknown) => props.toast.error(messageOf(caught, 'Nieuwe codes maken is niet gelukt.')),
  });

  return (
    <Card
      title="Tweefactorauthenticatie"
      subtitle="Staat aan"
      actions={<span className="badge ok"><span className="dot" />Actief</span>}
    >
      <p style={{ marginTop: 0 }}>
        U heeft nog <strong>{props.status.recoveryCodesLeft}</strong> ongebruikte herstelcodes.
        {props.status.recoveryCodesLeft <= 2 && ' Maak er nieuwe aan zolang u nog toegang heeft.'}
      </p>

      {mode === 'rust' && (
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => setMode('nieuwe-codes')}>
            Nieuwe herstelcodes
          </button>
          <button type="button" className="btn" onClick={() => setMode('uitzetten')}>
            Uitzetten
          </button>
        </div>
      )}

      {mode === 'nieuwe-codes' && (
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            regenerate.mutate();
          }}
        >
          <p>Uw huidige herstelcodes vervallen zodra u nieuwe aanmaakt.</p>
          <div className="field">
            <label htmlFor="regen-password">Wachtwoord</label>
            <input
              id="regen-password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="row">
            <button type="submit" className="btn primary" disabled={regenerate.isPending}>
              {regenerate.isPending ? <Spinner /> : 'Nieuwe codes maken'}
            </button>
            <button type="button" className="btn" onClick={reset}>
              Annuleren
            </button>
          </div>
        </form>
      )}

      {mode === 'uitzetten' && (
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            turnOff.mutate();
          }}
        >
          <div className="alert" role="alert" style={{ marginBottom: 14 }}>
            Zonder tweede factor is een gelekt wachtwoord genoeg om bij uw boekhoudkoppelingen te komen.
          </div>
          <div className="field">
            <label htmlFor="off-password">Wachtwoord</label>
            <input
              id="off-password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="off-code">Code uit de app of een herstelcode</label>
            <input
              id="off-code"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456"
            />
          </div>
          <div className="row">
            <button type="submit" className="btn primary" disabled={turnOff.isPending}>
              {turnOff.isPending ? <Spinner /> : 'Uitzetten'}
            </button>
            <button type="button" className="btn" onClick={reset}>
              Annuleren
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

function RecoveryCodes(props: { codes: readonly string[]; onDone: () => void; toast: Toast }): JSX.Element {
  const [confirmed, setConfirmed] = useState(false);
  const asText = props.codes.join('\n');

  return (
    <Card title="Uw herstelcodes" subtitle="U ziet deze codes hierna niet meer.">
      <p style={{ marginTop: 0 }}>
        Bewaar ze buiten uw telefoon — op papier of in een wachtwoordmanager. Elke code werkt één keer en vervangt de
        code uit uw app als u die niet bij de hand heeft.
      </p>

      <pre
        style={{
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid var(--line-strong)',
          borderRadius: 8,
          padding: 14,
          fontFamily: 'ui-monospace, monospace',
          lineHeight: 1.8,
          margin: '0 0 14px',
        }}
      >
        {asText}
      </pre>

      <div className="row wrap" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void navigator.clipboard
              .writeText(asText)
              .then(() => props.toast.success('De codes staan op het klembord.'))
              // Zonder https of zonder toestemming werkt het klembord niet;
              // dan is overtypen de terugvaloptie, en dat moet je wél weten.
              .catch(() => props.toast.error('Kopiëren lukte niet. Selecteer de codes en kopieer ze zelf.'));
          }}
        >
          Kopiëren
        </button>
        <a
          className="btn"
          download="stroomlijn-herstelcodes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(asText)}`}
        >
          Downloaden
        </a>
      </div>

      <label className="switch-inline" style={{ marginBottom: 14 }}>
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        Ik heb de codes op een veilige plek bewaard
      </label>

      <div>
        <button type="button" className="btn primary" disabled={!confirmed} onClick={props.onDone}>
          Klaar
        </button>
      </div>
    </Card>
  );
}
