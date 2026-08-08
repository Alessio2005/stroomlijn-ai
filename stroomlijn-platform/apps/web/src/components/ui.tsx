import type { ReactNode } from 'react';

/** Kleine, gedeelde bouwstenen van het dashboard. */

export function Card(props: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  padded?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="card">
      {props.title !== undefined && (
        <header className="card-head">
          <div>
            <h2>{props.title}</h2>
            {props.subtitle !== undefined && <p>{props.subtitle}</p>}
          </div>
          <div className="spacer" />
          {props.actions}
        </header>
      )}
      {props.padded === false ? props.children : <div className="card-body">{props.children}</div>}
    </section>
  );
}

export function Empty(props: { title: string; children?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      <strong>{props.title}</strong>
      {props.children}
    </div>
  );
}

export function Stat(props: { label: string; value: string; hint?: string }): JSX.Element {
  return (
    <div className="stat">
      <div className="stat-label">{props.label}</div>
      <div className="stat-value">{props.value}</div>
      {props.hint !== undefined && <div className="stat-hint">{props.hint}</div>}
    </div>
  );
}

type Tone = 'ok' | 'warn' | 'danger' | 'neutral';

const STATUS_TONE: Readonly<Record<string, Tone>> = {
  success: 'ok',
  connected: 'ok',
  approved: 'ok',
  valid: 'ok',
  active: 'ok',
  queued: 'neutral',
  accepted: 'neutral',
  not_connected: 'neutral',
  unavailable: 'neutral',
  inactive: 'neutral',
  running: 'warn',
  waiting: 'warn',
  pending: 'warn',
  expired: 'warn',
  not_required: 'neutral',
  error: 'danger',
  canceled: 'danger',
  rejected: 'danger',
  revoked: 'danger',
  invalid: 'danger',
  absent: 'danger',
};

/** Nederlandse weergave van de statussen die de API gebruikt. */
const STATUS_LABEL: Readonly<Record<string, string>> = {
  accepted: 'ontvangen',
  queued: 'in wachtrij',
  running: 'bezig',
  success: 'geslaagd',
  error: 'mislukt',
  canceled: 'geannuleerd',
  waiting: 'wacht',
  rejected: 'afgewezen',
  pending: 'open',
  approved: 'goedgekeurd',
  connected: 'gekoppeld',
  expired: 'verlopen',
  revoked: 'ingetrokken',
  valid: 'geldig',
  invalid: 'ongeldig',
  absent: 'ontbreekt',
  not_required: 'n.v.t.',
  not_connected: 'niet ingesteld',
  unavailable: 'nog niet beschikbaar',
  active: 'aan',
  inactive: 'uit',
};

export function StatusBadge(props: { status: string }): JSX.Element {
  const tone = STATUS_TONE[props.status] ?? 'neutral';
  return (
    <span className={`badge${tone === 'neutral' ? '' : ` ${tone}`}`}>
      <span className="dot" />
      {STATUS_LABEL[props.status] ?? props.status}
    </span>
  );
}

export function Spinner(): JSX.Element {
  return <span className="spinner" role="status" aria-label="Bezig met laden" />;
}

/**
 * Aan/uit-schakelaar.
 *
 * Een `button` met `role="switch"` in plaats van een checkbox: het gaat hier om
 * een handeling die meteen effect heeft op de motor, niet om een veld dat pas
 * bij "opslaan" telt. Screenreaders lezen dat verschil ook zo voor.
 */
export function Toggle(props: {
  checked: boolean;
  busy?: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.busy === true || props.disabled === true}
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="toggle-track">
        <span className="toggle-knob" />
      </span>
      <span className="toggle-label">{props.busy === true ? 'bezig…' : props.checked ? 'Aan' : 'Uit'}</span>
    </button>
  );
}

/* --------------------------------- opmaak --------------------------------- */

const dateTime = new Intl.DateTimeFormat('nl-NL', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDateTime(value: string | null): string {
  if (value === null) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateTime.format(date);
}

/**
 * Hoe lang iets al ligt te wachten, in gewone taal.
 *
 * Voor een wachtende goedkeuring is "3 uur" het antwoord op de vraag die de
 * ondernemer stelt; het exacte tijdstip van aanvragen zegt hem niets over de
 * urgentie. Bewust grof: onder het uur volstaan minuten, daarboven telt een
 * kwartier niet meer mee.
 */
export function formatWaiting(since: string): string {
  const started = new Date(since).getTime();
  if (Number.isNaN(started)) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - started) / 60_000));
  if (minutes < 1) return 'zojuist';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 uur' : `${hours} uur`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 dag' : `${days} dagen`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });

export function formatEuro(value: number): string {
  return euro.format(value);
}

export function formatMinutes(value: number): string {
  if (value < 60) return `${Math.round(value)} min`;
  const hours = value / 60;
  return `${hours.toFixed(1).replace('.', ',')} uur`;
}
