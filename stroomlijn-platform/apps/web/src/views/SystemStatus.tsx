import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchHealth, type HealthReport } from '../api.js';
import { Section, Empty, Spinner, formatDateTime } from '../components/ui.js';

/**
 * Systeemstatus.
 *
 * Deze pagina is er voor het moment waarop iets níét werkt. Dan is de vraag
 * nooit "is het platform stuk", maar "welk stuk". Vandaar vier losse regels met
 * elk een eigen oordeel, een reactietijd, en — als er iets mis is — de melding
 * die het onderdeel zelf teruggaf, plus wat je eraan kunt doen.
 *
 * De check draait ongeauthenticeerd op het Control Plane, dus hij werkt ook als
 * de database eruit ligt en niemand meer kan inloggen.
 */

const REPAIR_HINT: Readonly<Record<string, string>> = {
  database: 'Draait PostgreSQL op de ingestelde poort? Start de stack met `npm run dev:start`.',
  rls: 'Wijst STROOMLIJN_APP_DATABASE_URL naar de applicatierol (stroomlijn_cp) en niet naar de eigenaar? Draai `npm run db:prepare`.',
  engine:
    'De motor draait binnen het Control Plane. Staat hij stil, dan is het proces herstart zonder de worker: ' +
    'controleer STROOMLIJN_SCHEDULER_ENABLED en de logregels bij het opstarten.',
  queue:
    'Er staat werk klaar dat niemand oppakt. Dat betekent bijna altijd dat de worker niet draait — zie de regel ' +
    'hierboven. Wat in de wachtrij staat gaat niet verloren; het wacht tot er weer een worker is.',
};

export function SystemStatus(): JSX.Element {
  const [autoRefresh, setAutoRefresh] = useState(true);

  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => fetchHealth(),
    refetchInterval: autoRefresh ? 15_000 : false,
    retry: false,
  });

  const report = health.data;

  return (
    <>
      <Section
        title="Systeemstatus"
        subtitle="Live controle van de onderdelen waar het platform op draait"
        actions={
          <div className="row">
            <label className="switch-inline" htmlFor="auto-health">
              <input
                id="auto-health"
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
              />
              <span className="small muted">elke 15 s verversen</span>
            </label>
            <button
              type="button"
              className="btn small"
              disabled={health.isFetching}
              onClick={() => void health.refetch()}
           >
              {health.isFetching ? <Spinner /> : 'Nu controleren'}
            </button>
          </div>
        }
        padded={false}
     >
        {health.isPending ? (
          <div className="empty">
            <Spinner />
          </div>
        ) : report === undefined ? (
          <Empty title="Geen antwoord van het Control Plane">
            De API op poort 4000 reageert niet. Start het platform met <code className="mono">npm run dev:start</code>.
          </Empty>
        ) : (
          <>
            <div className={`status-banner ${report.ok ? 'ok' : 'danger'}`}>
              <span className="status-dot" aria-hidden="true" />
              <div>
                <strong>{report.ok ? 'Alles werkt' : 'Er is een storing'}</strong>
                <span className="small muted">
                  {' '}
                  · laatst gecontroleerd {formatDateTime(report.checkedAt)}
                </span>
              </div>
            </div>

            <div className="health-list">
              {report.components.map((component) => (
                <ComponentRow key={component.id} component={component} />
              ))}
            </div>
          </>
        )}
      </Section>

      <Section title="Hoe dit is opgebouwd" subtitle="Zodat een storing te plaatsen is">
        <ol className="prose">
          <li>
            <strong>PostgreSQL</strong> bewaart alles van het Control Plane: tenants, workflows, executies en
            versleutelde geheimen.
          </li>
          <li>
            <strong>Tenant-isolatie</strong> is Row Level Security in de database. De applicatie verbindt met een rol
            die de tabellen niet bezit en de policies dus niet kan omzeilen. Staat dit op rood, dan weigert het
            Control Plane te starten — met opzet.
          </li>
          <li>
            <strong>De executiemotor</strong> draait binnen dit Control Plane. Twee onderdelen moeten lopen: de
            worker die werk oppakt en de planner die werk klaarzet. Staat één van beide stil, dan wordt er nog wel
            werk aangenomen maar niets meer uitgevoerd.
          </li>
          <li>
            <strong>De wachtrij</strong> staat in PostgreSQL. Hier is te zien hoeveel werk klaarstaat en hoe lang het
            oudste daarvan al wacht. Loopt die tijd op, dan draait de worker niet — er gaat niets verloren, maar er
            gebeurt ook niets.
          </li>
        </ol>
      </Section>
    </>
  );
}

function ComponentRow(props: { component: HealthReport['components'][number] }): JSX.Element {
  const { component } = props;
  const tone = component.ok ? 'ok' : component.required ? 'danger' : 'warn';

  return (
    <div className="health-row">
      <span className={`health-mark ${tone}`} aria-hidden="true">
        {component.ok ? '✓' : '!'}
      </span>
      <div className="health-body">
        <div className="row">
          <strong>{component.label}</strong>
          {!component.required && <span className="badge">optioneel</span>}
          <div className="grow" />
          {component.latencyMs !== null && <span className="mono small">{component.latencyMs} ms</span>}
        </div>
        <p className="small muted">{component.detail}</p>
        {!component.ok && REPAIR_HINT[component.id] !== undefined && (
          <p className="small hint">{REPAIR_HINT[component.id]}</p>
        )}
      </div>
    </div>
  );
}
