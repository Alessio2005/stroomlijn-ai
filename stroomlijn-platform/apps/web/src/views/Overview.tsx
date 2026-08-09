import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, fetchSubscription, type Approval, type Execution, type MeResponse, type RoiSummary } from '../api.js';
import { IntegrationStatus } from '../components/integrations.js';
import {
  Card,
  Empty,
  Spinner,
  Stat,
  StatusBadge,
  formatDateTime,
  formatEuro,
  formatMinutes,
  formatWaiting,
} from '../components/ui.js';

/**
 * Het openingsscherm: wat leverde de automatisering op, is er iets dat aandacht
 * vraagt, en waar wacht het platform op mij? Die drie vragen moeten binnen één
 * blik beantwoord zijn — de rest van het dashboard is er voor de details.
 */
export function Overview(props: {
  onSessionLoaded: (session: MeResponse) => void;
  onNavigate: (view: 'executies' | 'goedkeuringen' | 'koppelingen' | 'facturatie') => void;
}): JSX.Element {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/api/auth/me') });
  const roi = useQuery({ queryKey: ['roi', 30], queryFn: () => api<RoiSummary>('/api/roi?days=30') });
  const executions = useQuery({
    queryKey: ['executions', 'recent'],
    queryFn: () => api<Execution[]>('/api/executions?limit=8'),
    refetchInterval: 20_000,
  });
  const approvals = useQuery({
    queryKey: ['approvals', 'pending'],
    queryFn: () => api<Approval[]>('/api/approvals?status=pending&limit=5'),
    refetchInterval: 30_000,
  });
  /**
   * Wie zich net heeft aangemeld, heeft nog geen pakket. De site verwijst hem
   * hierheen; zonder deze stap eindigt de aanmelding in een dashboard zonder
   * vervolgstap, en weet niemand dat er nog iets gekozen moet worden.
   */
  const subscription = useQuery({ queryKey: ['billing-subscription'], queryFn: fetchSubscription, retry: false });

  const session = me.data;
  useEffect(() => {
    if (session !== undefined) props.onSessionLoaded(session);
  }, [session, props]);

  if (me.isPending || roi.isPending) {
    return (
      <div className="card">
        <div className="empty">
          <Spinner />
        </div>
      </div>
    );
  }

  const totals = roi.data?.totals;
  const successRate =
    totals === undefined || totals.runs === 0 ? null : Math.round((totals.successes / totals.runs) * 100);
  const failures = totals?.failures ?? 0;
  const openApprovals = approvals.data ?? [];
  // Een viewer mag executies en goedkeuringen zien, maar niet bij de sleutels.
  // Zonder deze controle zou het startscherm hem een 403 voorschotelen op iets
  // waar hij toch niets aan kan veranderen.
  const maySeeConnections = (session?.scopes ?? []).includes('credentials:read');

  const role = session?.role ?? '';
  const needsPlan =
    (role === 'owner' || role === 'admin') &&
    subscription.isSuccess &&
    subscription.data.subscription === null;

  return (
    <>
      {needsPlan && (
        <div className="alert info" role="status">
          <strong>Kies nog een pakket.</strong> U kunt alles al gebruiken; zodra u een pakket kiest gaat het verbruik
          van deze maand mee in de eerste factuur.{' '}
          <button type="button" className="btn small" onClick={() => props.onNavigate('facturatie')}>
            Pakketten bekijken
          </button>
        </div>
      )}

      {failures > 0 && (
        <div className="alert" role="status">
          {failures === 1
            ? 'Er is de afgelopen 30 dagen 1 executie mislukt.'
            : `Er zijn de afgelopen 30 dagen ${failures} executies mislukt.`}{' '}
          <button type="button" className="btn small" onClick={() => props.onNavigate('executies')}>
            Bekijken
          </button>
        </div>
      )}

      <div className="stat-grid">
        <Stat
          label="Bespaard (30 dagen)"
          value={formatEuro(totals?.euroSaved ?? 0)}
          hint={`${formatMinutes(totals?.minutesSaved ?? 0)} handwerk uitgespaard`}
        />
        <Stat label="Uitgevoerd" value={String(totals?.runs ?? 0)} hint="workflow-executies" />
        <Stat
          label="Geslaagd"
          value={successRate === null ? '—' : `${successRate}%`}
          hint={`${totals?.successes ?? 0} van ${totals?.runs ?? 0}`}
        />
        <Stat label="Mislukt" value={String(failures)} hint={failures === 0 ? 'alles liep door' : 'vraagt aandacht'} />
      </div>

      {maySeeConnections && <IntegrationStatus onOpenConnections={() => props.onNavigate('koppelingen')} />}

      <ApprovalQueue
        approvals={openApprovals}
        loading={approvals.isPending}
        onOpen={() => props.onNavigate('goedkeuringen')}
      />

      <Card title="Opbrengst per workflow" subtitle="Geslaagde runs × bespaarde tijd × uurtarief" padded={false}>
        {(roi.data?.workflows.length ?? 0) === 0 ? (
          <Empty title="Nog geen workflows gekoppeld">
            Zodra Stroomlijn een automatisering voor u inricht, verschijnt hier wat die oplevert.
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
                    <td className="right mono">{formatMinutes(row.minutesSaved)}</td>
                    <td className="right mono">{formatEuro(row.euroSaved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Laatste executies" padded={false}>
        {(executions.data?.length ?? 0) === 0 ? (
          <Empty title="Nog geen executies">Zodra er een workflow draait, ziet u hier het verloop.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Status</th>
                  <th>Bron</th>
                  <th>Gestart</th>
                </tr>
              </thead>
              <tbody>
                {executions.data?.map((execution) => (
                  <tr key={execution.id}>
                    <td>{execution.workflowName ?? '—'}</td>
                    <td>
                      <StatusBadge status={execution.status} />
                    </td>
                    <td className="mono">{execution.source}</td>
                    <td className="mono">{formatDateTime(execution.startedAt)}</td>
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

/**
 * De mens in de lus.
 *
 * Alles op dit scherm kijkt terug; dit blok is het enige dat iets van de
 * ondernemer vráágt. Een workflow staat écht stil zolang hier iets in staat,
 * en dat is precies waarom er geen bedragen of knoppen omheen staan die de
 * aandacht wegtrekken.
 *
 * Beslissen gebeurt bewust niet hier maar op de goedkeuringenpagina. Niet uit
 * gemakzucht: daar staat de volledige payload waarop iemand zijn oordeel
 * baseert, plus het veld voor de toelichting die in het auditlog belandt. Een
 * "Goedkeuren"-knop naast een samenvatting van drie regels nodigt uit tot
 * tekenen zonder lezen — bij een betaalopdracht is dat het verschil tussen een
 * controle en een formaliteit.
 */
function ApprovalQueue(props: {
  approvals: readonly Approval[];
  loading: boolean;
  onOpen: () => void;
}): JSX.Element {
  const { approvals } = props;
  const waiting = approvals.length > 0;

  return (
    <Card
      title="Wacht op uw beslissing"
      subtitle={
        waiting
          ? 'Deze workflows staan stil tot u ze goedkeurt of afwijst'
          : 'Taken waarvoor het platform uw akkoord nodig heeft, komen hier te staan'
      }
      actions={
        waiting ? (
          <button type="button" className="btn small primary" onClick={props.onOpen}>
            Beoordelen
          </button>
        ) : undefined
      }
      padded={false}
    >
      {props.loading ? (
        <div className="empty">
          <Spinner />
        </div>
      ) : !waiting ? (
        <Empty title="Niets wacht op u">
          Het platform handelt op dit moment alles zelfstandig af. Bij twijfelgevallen — een ongebruikelijk bedrag of
          een onbekende leverancier — vraagt het eerst uw akkoord.
        </Empty>
      ) : (
        <ul className="approval-queue">
          {approvals.map((approval) => (
            <li key={approval.id}>
              <button type="button" className="approval-row" onClick={props.onOpen}>
                <span className="approval-body">
                  <strong>{approval.title}</strong>
                  {approval.description !== '' && <span>{approval.description}</span>}
                </span>
                <span className="approval-age" title={`Aangevraagd ${formatDateTime(approval.requestedAt)}`}>
                  wacht {formatWaiting(approval.requestedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
