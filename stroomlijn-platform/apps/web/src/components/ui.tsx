import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';

/** Kleine, gedeelde bouwstenen van het dashboard. */

/**
 * Luistert naar een media query.
 *
 * De werkbank zet lijst en detail naast elkaar zodra er ruimte voor is, en zet
 * het detail daaronder in een sheet als die ruimte er niet is. Dat verschil is
 * niet met CSS alleen te maken: het gaat om ánder gedrag (een sheet sluit, een
 * paneel niet), niet om een andere breedte.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = (): void => setMatches(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    /*
     * Ook op `resize`, als tweede bron voor dezelfde toestand.
     *
     * `change` op een media query is het juiste signaal en werkt in een echte
     * browser. Maar de omgeving waarin dit scherm getest is, verandert het
     * kijkvenster zónder één van beide gebeurtenissen af te vuren — gemeten:
     * `innerWidth` klopt daarna wel, de tellers op `resize` en `change` staan
     * op nul. Een tweede luisteraar kost niets en scheelt een detailpaneel dat
     * blijft hangen op een breedte waar het niet meer past.
     */
    window.addEventListener('resize', onChange);
    return () => {
      media.removeEventListener('change', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, [query]);

  return matches;
}

/**
 * Een sheet over de pagina heen.
 *
 * Escape sluit, een klik naast het paneel sluit, de focus blijft binnen het
 * paneel en gaat daarna terug naar waar hij vandaan kwam. Dat laatste is de
 * regel die het vaakst vergeten wordt en die je het hardst mist: zonder dat
 * belandt de focus na het sluiten weer bovenaan de pagina, en mag je met de
 * tabtoets terug naar de rij waar je was.
 */
export function Sheet(props: { title: string; onClose: () => void; children: ReactNode }): JSX.Element {
  const panel = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnTo.current = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        props.onClose();
        return;
      }
      if (event.key !== 'Tab' || panel.current === null) return;
      const focusable = panel.current.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea');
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
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
      returnTo.current?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="sheet-scrim" onClick={(event) => event.target === event.currentTarget && props.onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={props.title} ref={panel}>
        <header className="sheet-head">
          <h2>{props.title}</h2>
          <button type="button" className="btn small quiet" onClick={props.onClose}>
            Sluiten
          </button>
        </header>
        <div className="sheet-body">{props.children}</div>
      </div>
    </div>
  );
}

export function Section(props: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  padded?: boolean;
  /** Zonder rand, vlak en schaduw — voor als de inhoud zelf al kaarten zijn. */
  plain?: boolean;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const classes = ['section', props.plain === true ? 'plain' : '', props.className ?? '']
    .filter((entry) => entry !== '')
    .join(' ');
  return (
    <section className={classes}>
      {props.title !== undefined && (
        <header className="section-head">
          <div>
            <h2>{props.title}</h2>
            {props.subtitle !== undefined && <p>{props.subtitle}</p>}
          </div>
          <div className="spacer" />
          {props.actions}
        </header>
      )}
      {props.padded === false ? props.children : <div className="section-body">{props.children}</div>}
    </section>
  );
}

/**
 * De kop van een scherm: titel, één zin, en rechts de primaire actie.
 *
 * Die ene zin is geen opsmuk. Hiervoor stond er op elk scherm alleen een
 * woord — "Koppelingen", "Verwerkingen" — en moest je het scherm kennen om te
 * weten waar je naar keek. De zin is de goedkoopste vorm van onboarding die er
 * is: hij staat er altijd, hij verjaart niet, en hij kost niemand een klik.
 *
 * De <h1> staat hier en niet in de balk bovenaan. De balk toont dezelfde tekst
 * pas zodra deze kop is weggescrold, en dan als `aria-hidden` kopie — anders
 * staat de titel twee keer in de toegankelijkheidsboom.
 */
export function PageHeader(props: {
  title: string;
  description?: string;
  actions?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
}): JSX.Element {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1 ref={props.titleRef}>{props.title}</h1>
        {props.description !== undefined && <p>{props.description}</p>}
      </div>
      {props.actions !== undefined && <div className="page-header-actions">{props.actions}</div>}
    </header>
  );
}

export interface TabDefinition {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  /** Alleen tonen als er iets te tellen valt; een badge met een 0 is ruis. */
  readonly count?: number;
  /** Kleurt de telling oranje: dit wacht op iemand. */
  readonly attention?: boolean;
}

/**
 * De tabstrook onder een paginakop.
 *
 * Elk tabblad is een echt adres. Dat is een bewuste keuze en niet de
 * makkelijkste: het betekent dat `/uitzonderingen` blijft werken als
 * bladwijzer, dat de terugknop tussen tabbladen loopt, en dat een link in een
 * e-mail op het juiste tabblad uitkomt. Een tablist met lokale state kan dat
 * geen van drieën.
 *
 * Daarom staat hier semantisch een <nav> met `aria-current` en géén
 * `role="tablist"`: pijltjestoetsen die tussen tabbladen springen zouden hier
 * betekenen dat één pijldruk de pagina verlaat. Tabben en enter is wat mensen
 * van een link verwachten, en dat is wat dit is.
 */
export function Tabs(props: {
  label: string;
  tabs: readonly TabDefinition[];
  activeId: string;
  onSelect: (tab: TabDefinition) => void;
}): JSX.Element {
  return (
    <nav className="tabs page-tabs" aria-label={props.label}>
      {props.tabs.map((tab) => {
        const active = tab.id === props.activeId;
        return (
          <button
            key={tab.id}
            type="button"
            className="tab"
            {...(active ? { 'aria-current': 'page' as const } : {})}
            onClick={() => props.onSelect(tab)}
          >
            {tab.label}
            {tab.count !== undefined && tab.count > 0 && (
              <span className={`tab-count${tab.attention === true ? ' attention' : ''}`}>{tab.count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * Een lege lijst hoort te vertellen wát hier komt te staan, en wat je nu kunt
 * doen. Het tweede ontbrak overal: `action` is er voor de gevallen waarin er
 * echt een volgende stap is. Waar die er niet is, blijft hij weg — een knop
 * die nergens heen gaat is erger dan geen knop.
 */
export function Empty(props: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** Een teken boven de tekst. Zonder blijft de vorm dezelfde, alleen kaler. */
  mark?: ReactNode;
  tone?: 'neutral' | 'danger';
}): JSX.Element {
  return (
    <div className={`empty${props.tone === 'danger' ? ' danger' : ''}`}>
      {props.mark !== undefined && (
        <div className="empty-mark" aria-hidden="true">
          {props.mark}
        </div>
      )}
      <strong>{props.title}</strong>
      {props.children !== undefined && <div className="empty-body">{props.children}</div>}
      {props.action}
    </div>
  );
}

/**
 * Een foutmelding die iets oplost.
 *
 * Oorzaak, gevolg, handeling — in die volgorde. "Er ging iets mis" vertelt
 * alleen dat de code het weet en jij niet; wat iemand nodig heeft is wélk
 * onderdeel het liet afweten, wat daardoor niet gebeurd is, en wat hij nu kan
 * doen. Waar het laatste ontbreekt blijft de knop weg: een knop die nergens
 * heen gaat is erger dan geen knop.
 */
export function ErrorState(props: {
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  busy?: boolean;
}): JSX.Element {
  return (
    <Empty
      title={props.title}
      tone="danger"
      mark={<IconAlert />}
      action={
        props.onRetry === undefined ? undefined : (
          <button type="button" className="btn" disabled={props.busy === true} onClick={props.onRetry}>
            {props.busy === true ? <Spinner /> : (props.retryLabel ?? 'Opnieuw proberen')}
          </button>
        )
      }
    >
      {props.children}
    </Empty>
  );
}

export function Metric(props: {
  label: string;
  value: string;
  hint?: string;
  /** Het verloop ten opzichte van de vorige periode, bijvoorbeeld "+14,2%". */
  delta?: { readonly label: string; readonly tone: 'up' | 'down' | 'flat' };
  /** Kleurt de kaart oranje. Alleen als er echt iets te doen is. */
  attention?: boolean;
}): JSX.Element {
  return (
    <div className={`metric${props.attention === true ? ' attention' : ''}`}>
      <div className="metric-label">{props.label}</div>
      <div className="metric-value tabular">{props.value}</div>
      {props.delta !== undefined && (
        <div>
          <span className={`delta ${props.delta.tone}`}>
            {/* Het pijltje is aria-hidden: de richting staat al in het label,
                en "driehoek omhoog 14,2%" is geen zin. */}
            <span aria-hidden="true">{props.delta.tone === 'up' ? '↑' : props.delta.tone === 'down' ? '↓' : '→'}</span>
            {props.delta.label}
          </span>
        </div>
      )}
      {props.hint !== undefined && <div className="metric-hint">{props.hint}</div>}
    </div>
  );
}

/* ------------------------------- checklist -------------------------------- */

export interface ChecklistStep {
  readonly step: string;
  readonly detail: string;
  readonly done: boolean;
}

/**
 * De inrichtingsstappen, in volgorde.
 *
 * Stond in twee schermen in twee vormen: op het overzicht met een teken en een
 * knop, in de reconciliatie-inrichting als een `<strong>✓ …</strong>` met een
 * losse regel eronder — dezelfde lijst, twee keer getekend, en dus twee keer
 * anders. Dit is de vorm die het wint: het teken links, de tekst ernaast, en
 * alleen de eerstvolgende openstaande stap krijgt nadruk.
 *
 * `action` verschijnt uitsluitend bij die ene stap. Vijf knoppen onder elkaar
 * is vijf beslissingen; wat hier nodig is, is er één.
 */
export function Checklist(props: {
  steps: readonly ChecklistStep[];
  action?: ReactNode;
}): JSX.Element {
  const currentIndex = props.steps.findIndex((entry) => !entry.done);
  return (
    <ol className="checklist">
      {props.steps.map((entry, index) => (
        <li key={entry.step} className={entry.done ? 'done' : index === currentIndex ? 'current' : 'todo'}>
          <span className="checklist-mark" aria-hidden="true">
            {entry.done ? '✓' : index + 1}
          </span>
          <div className="checklist-text">
            <strong>{entry.step}</strong>
            <span>{entry.detail}</span>
          </div>
          {index === currentIndex && props.action}
          <span className="sr-only">{entry.done ? 'klaar' : 'nog te doen'}</span>
        </li>
      ))}
    </ol>
  );
}

/* --------------------------------- laden ---------------------------------- */

/**
 * Skeletons in plaats van een spinner, overal waar de vorm van het antwoord
 * al vaststaat.
 *
 * Het punt is niet dat het mooier is. Het punt is dat de pagina niet springt:
 * een spinner van 16px die plaatsverandert in een tabel van veertig rijen
 * verplaatst alles wat eronder staat op het moment dat iemand net wilde
 * klikken. Het skelet heeft dezelfde hoogte als wat eruit komt.
 */
export function SkeletonRows(props: { rows?: number; label?: string }): JSX.Element {
  return (
    <div className="skeleton-rows" role="status" aria-label={props.label ?? 'Bezig met laden'}>
      {Array.from({ length: props.rows ?? 5 }, (_, index) => (
        <div key={index}>
          <span className="skeleton line" />
          <span className="skeleton short" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonBlock(props: { lines?: number; label?: string }): JSX.Element {
  return (
    <div className="skeleton-stack" role="status" aria-label={props.label ?? 'Bezig met laden'}>
      <span className="skeleton title" />
      {Array.from({ length: props.lines ?? 3 }, (_, index) => (
        <span key={index} className={index % 3 === 2 ? 'skeleton short' : 'skeleton line'} />
      ))}
    </div>
  );
}

export function SkeletonMetrics(props: { count?: number }): JSX.Element {
  return (
    <div className="metric-row" role="status" aria-label="Bezig met laden">
      {Array.from({ length: props.count ?? 4 }, (_, index) => (
        <div className="metric" key={index}>
          <span className="skeleton short" />
          <span className="skeleton metric" />
          <span className="skeleton short" />
        </div>
      ))}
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

/**
 * Een teken per toon, en niet vier kleuren van dezelfde stip.
 *
 * Kleur mag hier nooit de enige drager zijn. Dit staat op de schermen waar
 * iemand een boeking goedkeurt, en de accountant die het achteraf naleest doet
 * dat soms op een afdruk in grijstinten. Vandaar vier vormen náást de kleur en
 * náást het Nederlandse woord.
 */
const TONE_MARK: Readonly<Record<Tone, string>> = {
  ok: '✓',
  warn: '!',
  danger: '✕',
  neutral: '·',
};

export function StatusBadge(props: { status: string }): JSX.Element {
  const tone = STATUS_TONE[props.status] ?? 'neutral';
  return (
    <span className={`badge${tone === 'neutral' ? '' : ` ${tone}`}`}>
      <span className="mark" aria-hidden="true">
        {TONE_MARK[tone]}
      </span>
      {STATUS_LABEL[props.status] ?? props.status}
    </span>
  );
}

export function Spinner(): JSX.Element {
  return <span className="spinner" role="status" aria-label="Bezig met laden" />;
}

/**
 * Draait de dienst, ja of nee.
 *
 * Stond eerst als lokale functie in `views/Overview.tsx`. Sinds het beginscherm
 * hem óók toont staat hij hier: één pil, één formulering, één kleurregel. Twee
 * kopieën zouden binnen een maand twee verschillende zinnen zeggen over
 * dezelfde toestand, en dan gelooft niemand er nog een.
 *
 * `undefined` betekent "nog niet opgehaald" en levert bewust niets op — geen
 * grijze pil die "onbekend" zegt. Een statusaanduiding die vaker "onbekend"
 * toont dan iets anders, leert mensen hem over te slaan.
 *
 * `onOpen` is optioneel. Wie niet is ingelogd kan `/systeem` niet openen, en dan
 * hoort de pil geen knop te zijn die niets doet.
 */
export function SystemPill(props: { ok: boolean | undefined; onOpen?: (() => void) | undefined }): JSX.Element | null {
  if (props.ok === undefined) return null;
  const inhoud = (
    <span className={`badge ${props.ok ? 'ok' : 'danger'}`}>
      <span className="dot" aria-hidden="true" />
      {props.ok ? 'Alle systemen operationeel' : 'Er is een storing'}
    </span>
  );
  if (props.onOpen === undefined) return inhoud;
  return (
    <button type="button" className="btn quiet" onClick={props.onOpen}>
      {inhoud}
    </button>
  );
}

/*
 * Iconen.
 *
 * Eén set, één lijndikte (1,5 op een raster van 16), één betekenis per vorm.
 * Geen emoji tussen de gewone iconen: een emoji verandert per besturingssysteem
 * van vorm én van kleur, en is in een grijstintenafdruk een zwarte vlek.
 *
 * Ze staan hier als losse componenten en niet in een pakket, om dezelfde reden
 * als de lettertypen: elke afhankelijkheid die dit dashboard niet nodig heeft,
 * is een afhankelijkheid die iemand moet bijhouden.
 */

/** Wijst aan dat een rij ergens heen gaat. Nooit als enige aanduiding. */
export function IconChevron(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconSearch(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.2" cy="7.2" r="4.6" stroke="currentColor" strokeWidth="1.5" />
      <path d="m10.6 10.6 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconAlert(): JSX.Element {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 6.2v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10" cy="13.4" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function IconInbox(): JSX.Element {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M3 11.5h3.4l1 2h5.2l1-2H17M3 11.5 5 4.5h10l2 7v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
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
