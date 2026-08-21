import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Execution, type RoiSummary, type Workflow } from '../api.js';
import { useToast } from '../components/toast.js';
import {
  Empty,
  ErrorState,
  Metric,
  Section,
  SkeletonRows,
  Spinner,
  StatusBadge,
  formatDateTime,
  formatDuration,
} from '../components/ui.js';

const STATUS_FILTERS = [
  { value: '', label: 'Alles' },
  { value: 'success', label: 'Geslaagd' },
  { value: 'error', label: 'Mislukt' },
  { value: 'running', label: 'Bezig' },
  { value: 'queued', label: 'In wachtrij' },
] as const;

/** Statussen waarbij de motor nog aan het werk is. */
const IN_FLIGHT = new Set(['queued', 'running', 'waiting']);

const AUTO_SYNC_INTERVAL_MS = 20_000;

type SyncTrigger = 'handmatig' | 'automatisch';

/**
 * De live-executiemonitor.
 *
 * Twee soorten actualiteit lopen hier door elkaar en dat is bewust:
 *
 *  - **Ophalen uit onze eigen database** gebeurt elke tien seconden. Daar staat
 *    elke executie al in vanaf het moment dat de webhook binnenkwam.
 *  - **Synchroniseren met de motor** (`/api/executions/sync`) bestond voor een
 *    motor die buiten dit proces draaide en zijn eindstand niet zelf
 *    terugmeldde. Die motor is er sinds Fase 6 niet meer, dus de knop haalt
 *    niets meer op. Hij blijft staan omdat hij de lijst ververst en omdat
 *    weghalen een aparte productbeslissing is.
 */
export function Executions(): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const workflows = useQuery({ queryKey: ['workflows'], queryFn: () => api<Workflow[]>('/api/workflows') });

  const executions = useQuery({
    queryKey: ['executions', status, workflowId],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '100' });
      if (status !== '') params.set('status', status);
      if (workflowId !== '') params.set('workflowId', workflowId);
      return api<Execution[]>(`/api/executions?${params.toString()}`);
    },
    refetchInterval: 10_000,
  });

  const roi = useQuery({ queryKey: ['roi', 30], queryFn: () => api<RoiSummary>('/api/roi?days=30') });

  const sync = useMutation({
    // Het argument is puur het onderscheid tussen een knopdruk en de automaat;
    // alleen het eerste verdient een melding, anders verschijnt er elke twintig
    // seconden een toast met "niets veranderd".
    mutationFn: (_trigger: SyncTrigger) =>
      api<{ inspected: number; updated: number; claimed: number }>('/api/executions/sync', { method: 'POST' }),
    onSuccess: (result, trigger) => {
      setLastSync(new Date());
      void queryClient.invalidateQueries({ queryKey: ['executions'] });
      void queryClient.invalidateQueries({ queryKey: ['roi'] });
      if (trigger !== 'handmatig') return;
      const changed = result.updated + result.claimed;
      toast.success(
        changed === 0
          ? `${result.inspected} executies gecontroleerd`
          : `${changed} van ${result.inspected} executies bijgewerkt`,
        changed === 0 ? 'Alles was al bij.' : 'De statussen komen nu uit de motor.',
      );
    },
    onError: (caught, trigger) => {
      if (trigger === 'handmatig') toast.fromError(caught, 'Bijwerken is niet gelukt.');
    },
  });

  const rows = executions.data ?? [];
  const busyCount = rows.filter((row) => IN_FLIGHT.has(row.status)).length;

  // Auto-sync draait alleen zolang er iets te synchroniseren valt.
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    if (!autoSync || busyCount === 0) return;
    const timer = setInterval(() => {
      if (!syncRef.current.isPending) syncRef.current.mutate('automatisch');
    }, AUTO_SYNC_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [autoSync, busyCount]);

  const totals = roi.data?.totals;
  const successRate =
    totals === undefined || totals.runs === 0 ? null : Math.round((totals.successes / totals.runs) * 100);
  const averageDuration = averageOf(rows);
  const filtered = status !== '' || workflowId !== '';

  return (
    <>
      {/*
        Vier operationele cijfers, en bewust geen bespaard bedrag meer.
        Dat stond hier én op het overzicht — twee schermen die hetzelfde getal
        tonen zijn twee plekken waar iemand het kan lezen en één plek waar het
        verouderd raakt. Dit scherm gaat over wat er nú draait; het bedrag hoort
        bij de terugblik.
      */}
      <div className="metric-row">
        <Metric
          label="Getoond"
          value={String(rows.length)}
          hint={filtered ? 'binnen het huidige filter' : 'de laatste 100 verwerkingen'}
        />
        <Metric
          label="Nu bezig"
          value={String(busyCount)}
          hint={busyCount === 0 ? 'de motor staat stil' : 'wordt live bijgewerkt'}
        />
        <Metric
          label="Geslaagd"
          value={successRate === null ? '—' : `${successRate}%`}
          hint={`${totals?.successes ?? 0} van ${totals?.runs ?? 0} runs, 30 dagen`}
        />
        <Metric
          label="Gemiddelde looptijd"
          value={averageDuration === null ? '—' : formatDuration(averageDuration)}
          hint="over de getoonde verwerkingen"
        />
      </div>

      <Section
        title="Alle verwerkingen"
        subtitle="Elke run van een workflow, met status en doorlooptijd"
        padded={false}
        actions={
          <button
            type="button"
            className="btn small"
            disabled={sync.isPending}
            onClick={() => sync.mutate('handmatig')}
         >
            {sync.isPending ? <Spinner /> : 'Nu synchroniseren'}
          </button>
        }
     >
        {/*
          De filters staan in de kaart en niet in de kop ernaast. Ze horen bij de
          tabel eronder, en een rij bediening naast een titel leest als
          gereedschap van de pagina in plaats van van de lijst.
        */}
        <div className="toolbar">
          <div className="field">
            <label htmlFor="filter-workflow">Workflow</label>
            <select
              id="filter-workflow"
              value={workflowId}
              onChange={(event) => setWorkflowId(event.target.value)}
            >
              <option value="">Alle workflows</option>
              {(workflows.data ?? []).map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflow.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-status">Status</label>
            <select id="filter-status" value={status} onChange={(event) => setStatus(event.target.value)}>
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>
          <div className="spacer" />
          <label className="switch-inline" htmlFor="auto-sync">
            <input
              id="auto-sync"
              type="checkbox"
              checked={autoSync}
              onChange={(event) => setAutoSync(event.target.checked)}
            />
            <span className="small muted">auto-sync</span>
          </label>
        </div>

        {lastSync !== null && (
          <div className="sync-line small muted">
            Laatst gesynchroniseerd met de motor om{' '}
            {lastSync.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            {autoSync && busyCount > 0 && ' · auto-sync loopt zolang er verwerkingen bezig zijn'}
          </div>
        )}

        {executions.isPending ? (
          <SkeletonRows rows={6} label="De verwerkingen worden opgehaald" />
        ) : executions.isError ? (
          <ErrorState
            title="De verwerkingen konden niet worden opgehaald"
            onRetry={() => void executions.refetch()}
            busy={executions.isFetching}
          >
            Het Control Plane antwoordde niet. Wat er draait, draait door — dit scherm weet alleen even niet wat.
          </ErrorState>
        ) : rows.length === 0 ? (
          <Empty
            title={filtered ? 'Geen verwerkingen binnen dit filter' : 'Nog geen verwerkingen'}
            action={
              filtered ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setStatus('');
                    setWorkflowId('');
                  }}
                >
                  Filter wissen
                </button>
              ) : undefined
            }
          >
            {filtered
              ? 'Er is niets dat aan deze combinatie van workflow en status voldoet.'
              : 'Zodra een workflow wordt aangeroepen, verschijnt elke run hier met zijn status en doorlooptijd.'}
          </Empty>
        ) : (
          <div className="table-scroll sticky">
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Status</th>
                  <th>Aanleiding</th>
                  <th>Gestart</th>
                  <th className="right">Duur</th>
                  <th>Melding</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((execution) => (
                  <tr key={execution.id}>
                    <td>
                      <strong>{execution.workflowName ?? '—'}</strong>
                    </td>
                    <td>
                      <StatusBadge status={execution.status} />
                    </td>
                    <td className="mono">
                      {execution.mode} · {execution.source}
                    </td>
                    <td className="mono">{formatDateTime(execution.startedAt)}</td>
                    {/*
                      Eén kolom voor de duur, niet twee. Hier stonden "Duur" en
                      "ms" naast elkaar met hetzelfde getal in twee notaties;
                      onder de seconde toont `formatDuration` de milliseconden
                      toch al, dus de tweede kolom voegde alleen breedte toe.
                    */}
                    <td className="right mono">{formatDuration(execution.durationMs)}</td>
                    <td className="small muted">{execution.errorMessage ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

/** Gemiddelde looptijd over de executies die er al één hebben. */
function averageOf(rows: readonly Execution[]): number | null {
  const measured = rows.filter((row): row is Execution & { durationMs: number } => row.durationMs !== null);
  if (measured.length === 0) return null;
  return Math.round(measured.reduce((sum, row) => sum + row.durationMs, 0) / measured.length);
}
