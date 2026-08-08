import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Execution, type RoiSummary, type Workflow } from '../api.js';
import { useToast } from '../components/toast.js';
import {
  Card,
  Empty,
  Spinner,
  Stat,
  StatusBadge,
  formatDateTime,
  formatDuration,
  formatEuro,
  formatMinutes,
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
 *  - **Synchroniseren met de motor** (`/api/executions/sync`) haalt de eindstand
 *    op. n8n meldt zelf niets terug — het Control Plane moet ophalen. Dat is een
 *    zwaardere operatie, dus die draait alleen op verzoek, of automatisch zolang
 *    er iets loopt. Staat alles stil, dan stopt de auto-sync vanzelf: blijven
 *    pollen naar onveranderlijke gegevens belast de motor voor niets.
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

  return (
    <>
      <div className="stat-grid">
        <Stat
          label="Bespaard (30 dagen)"
          value={formatEuro(totals?.euroSaved ?? 0)}
          hint={`${formatMinutes(totals?.minutesSaved ?? 0)} handwerk uitgespaard`}
        />
        <Stat
          label="Nu bezig"
          value={String(busyCount)}
          hint={busyCount === 0 ? 'de motor staat stil' : 'wordt live bijgewerkt'}
        />
        <Stat
          label="Geslaagd"
          value={successRate === null ? '—' : `${successRate}%`}
          hint={`${totals?.successes ?? 0} van ${totals?.runs ?? 0} runs`}
        />
        <Stat
          label="Gemiddelde looptijd"
          value={averageDuration === null ? '—' : formatDuration(averageDuration)}
          hint="over de getoonde executies"
        />
      </div>

      <Card
        title="Executies"
        subtitle="Elke run van een workflow, met status en doorlooptijd in milliseconden"
        padded={false}
        actions={
          <div className="row wrap">
            <label className="switch-inline" htmlFor="auto-sync">
              <input
                id="auto-sync"
                type="checkbox"
                checked={autoSync}
                onChange={(event) => setAutoSync(event.target.checked)}
              />
              <span className="small muted">auto-sync</span>
            </label>
            <select value={workflowId} onChange={(event) => setWorkflowId(event.target.value)} style={{ width: 190 }}>
              <option value="">Alle workflows</option>
              {(workflows.data ?? []).map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflow.name}
                </option>
              ))}
            </select>
            <select value={status} onChange={(event) => setStatus(event.target.value)} style={{ width: 140 }}>
              {STATUS_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small"
              disabled={sync.isPending}
              onClick={() => sync.mutate('handmatig')}
            >
              {sync.isPending ? <Spinner /> : 'Nu synchroniseren'}
            </button>
          </div>
        }
      >
        {lastSync !== null && (
          <div className="sync-line small muted">
            Laatst gesynchroniseerd met de motor om{' '}
            {lastSync.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            {autoSync && busyCount > 0 && ' · auto-sync loopt zolang er executies bezig zijn'}
          </div>
        )}

        {executions.isPending ? (
          <div className="empty">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <Empty title="Geen executies gevonden">
            Pas het filter aan, of wacht tot een workflow opnieuw wordt aangeroepen.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Status</th>
                  <th>Aanleiding</th>
                  <th>Gestart</th>
                  <th className="right">Duur</th>
                  <th className="right">ms</th>
                  <th>Melding</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((execution) => (
                  <tr key={execution.id}>
                    <td>{execution.workflowName ?? '—'}</td>
                    <td>
                      <StatusBadge status={execution.status} />
                    </td>
                    <td className="mono">
                      {execution.mode} · {execution.source}
                    </td>
                    <td className="mono">{formatDateTime(execution.startedAt)}</td>
                    <td className="right mono">{formatDuration(execution.durationMs)}</td>
                    <td className="right mono">{execution.durationMs === null ? '—' : execution.durationMs}</td>
                    <td className="small muted">{execution.errorMessage ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Opbrengst per workflow"
        subtitle="Geslaagde runs × bespaarde tijd × uurtarief, over de laatste 30 dagen"
        padded={false}
      >
        {(roi.data?.workflows.length ?? 0) === 0 ? (
          <Empty title="Nog niets te berekenen">
            Zodra er geslaagde runs zijn, staat hier wat die aan handwerk hebben uitgespaard.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th className="right">Runs</th>
                  <th className="right">Geslaagd</th>
                  <th className="right">Mislukt</th>
                  <th className="right">Gem. duur</th>
                  <th className="right">Tijd bespaard</th>
                  <th className="right">Waarde</th>
                </tr>
              </thead>
              <tbody>
                {roi.data?.workflows.map((row) => (
                  <tr key={row.workflowId ?? row.workflowName ?? 'onbekend'}>
                    <td>{row.workflowName ?? 'Zonder naam'}</td>
                    <td className="right mono">{row.runs}</td>
                    <td className="right mono">{row.successes}</td>
                    <td className="right mono">{row.failures}</td>
                    <td className="right mono">{formatDuration(row.averageDurationMs)}</td>
                    <td className="right mono">{formatMinutes(row.minutesSaved)}</td>
                    <td className="right mono">{formatEuro(row.euroSaved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

/** Gemiddelde looptijd over de executies die er al één hebben. */
function averageOf(rows: readonly Execution[]): number | null {
  const measured = rows.filter((row): row is Execution & { durationMs: number } => row.durationMs !== null);
  if (measured.length === 0) return null;
  return Math.round(measured.reduce((sum, row) => sum + row.durationMs, 0) / measured.length);
}
