import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import {
  api,
  fetchHealth,
  fetchSubscription,
  type Approval,
  type Execution,
  type MeResponse,
  type RoiSummary,
} from '../api.js';
import { GettingStarted } from '../components/gettingStarted.js';
import { IntegrationStatus } from '../components/integrations.js';
import {
  Empty,
  ErrorState,
  IconInbox,
  Metric,
  PageHeader,
  Section,
  SkeletonMetrics,
  SkeletonRows,
  Spinner,
  SystemPill,
  StatusBadge,
  formatDateTime,
  formatEuro,
  formatMinutes,
  formatWaiting,
} from '../components/ui.js';
import type { ScreenMeta } from './screen.js';

/**
 * Het openingsscherm: wat leverde de automatisering op, is er iets dat aandacht
 * vraagt, en waar wacht het platform op mij? Die drie vragen moeten binnen één
 * blik beantwoord zijn — de rest van het dashboard is er voor de details.
 *
 * De volgorde op dit scherm is een prioriteitsvolgorde en geen indeling:
 * eerst wat blokkeert, dan wat je moet inrichten, dan de cijfers, dan wat op
 * jou wacht, dan wat het opleverde. Mo opent dit scherm om te zien of er iets
 * op hem wacht — niet om te lezen hoeveel koppelingen actief zijn.
 */
export function Overview(props: {
  destination: ScreenMeta;
  onSessionLoaded: (session: MeResponse) => void;
  onNavigate: (path: string) => void;
}): JSX.Element {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<MeResponse>('/api/auth/me') });
  const roi = useQuery({ queryKey: ['roi', 30], queryFn: () => api<RoiSummary>('/api/roi?days=30') });

  /*
   * De vorige dertig dagen, om er één getal uit te halen: gaat het beter of
   * slechter dan de maand ervoor?
   *
   * De server kent geen "vorige periode", maar wel een venster. Zestig dagen
   * min dertig dagen ís de vorige dertig dagen — dat is aftrekken en niet
   * schatten. Als het venster ervoor leeg was, verschijnt er geen verloop:
   * een percentage ten opzichte van nul bestaat niet, en "+∞%" op een
   * financieel dashboard is erger dan geen cijfer.
   */
  const roi60 = useQuery({ queryKey: ['roi', 60], queryFn: () => api<RoiSummary>('/api/roi?days=60') });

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

  /* De gezondheidscontrole draait ongeauthenticeerd en is goedkoop; hij levert
     de enige regel op dit scherm die de vraag "doet het het nog?" beantwoordt
     zonder dat iemand ergens heen hoeft. */
  const health = useQuery({ queryKey: ['health'], queryFn: () => fetchHealth(), retry: false, staleTime: 30_000 });

  const session = me.data;
  useEffect(() => {
    if (session !== undefined) props.onSessionLoaded(session);
  }, [session, props]);

  const header = (
    <PageHeader
      title={props.destination.title}
      description={greeting(session?.user?.email ?? null)}
      actions={<SystemPill ok={health.data?.ok} onOpen={() => props.onNavigate('/systeem')} />}
    />
  );

  if (me.isPending || roi.isPending) {
    return (
      <>
        {header}
        <SkeletonMetrics />
        <Section padded={false}>
          <SkeletonRows rows={4} label="Het overzicht wordt opgehaald" />
        </Section>
      </>
    );
  }

  if (roi.isError) {
    return (
      <>
        {header}
        <Section padded={false}>
          <ErrorState title="Het overzicht kon niet worden opgehaald" onRetry={() => void roi.refetch()} busy={roi.isFetching}>
            Het Control Plane antwoordde niet op de vraag wat er de afgelopen dertig dagen is verwerkt. Uw
            automatiseringen draaien hier los van door.
          </ErrorState>
        </Section>
      </>
    );
  }

  const totals = roi.data?.totals;
  const successRate =
    totals === undefined || totals.runs === 0 ? null : Math.round((totals.successes / totals.runs) * 100);
  const failures = totals?.failures ?? 0;
  const runs = totals?.runs ?? 0;
  const openApprovals = approvals.data ?? [];
  // Een viewer mag executies en goedkeuringen zien, maar niet bij de sleutels.
  // Zonder deze controle zou het startscherm hem een 403 voorschotelen op iets
  // waar hij toch niets aan kan veranderen.
  const maySeeConnections = (session?.scopes ?? []).includes('credentials:read');

  const role = session?.role ?? '';
  const needsPlan =
    (role === 'owner' || role === 'admin') && subscription.isSuccess && subscription.data.subscription === null;

  const previous = previousPeriod(roi.data, roi60.data);

  return (
    <>
      {header}

      {needsPlan && (
        <div className="alert info" role="status">
          <strong>Kies nog een pakket.</strong>
          <p>
            U kunt alles al gebruiken; zodra u een pakket kiest gaat het verbruik van deze maand mee in de eerste
            factuur.
          </p>
          <button type="button" className="btn" onClick={() => props.onNavigate('/facturatie')}>
            Pakketten bekijken
          </button>
        </div>
      )}

      {maySeeConnections && <GettingStarted onOpenSetup={() => props.onNavigate('/reconciliatie')} />}

      {/*
        Een nul die er staat omdat er nog niets gebeurd is, leest als een
        uitkomst: "€ 0,00 bespaard" klinkt als een gemeten resultaat, terwijl er
        niets gemeten is. Een liggend streepje zegt wat er werkelijk aan de hand
        is. Alleen "Uitgevoerd" houdt zijn nul — dat is de eerlijke nul die de
        andere drie verklaart.

        De vierde kaart kleurt alleen wanneer er echt iets is misgegaan. Een
        kaart die altijd oranje is, is behang.
      */}
      <div className="metric-row">
        <Metric
          label="Bespaard (30 dagen)"
          value={runs === 0 ? '—' : formatEuro(totals?.euroSaved ?? 0)}
          {...(previous?.euro !== undefined ? { delta: previous.euro } : {})}
          hint={runs === 0 ? 'nog niets verwerkt' : `${formatMinutes(totals?.minutesSaved ?? 0)} handwerk uitgespaard`}
        />
        <Metric
          label="Uitgevoerd"
          value={String(runs)}
          {...(previous?.runs !== undefined ? { delta: previous.runs } : {})}
          hint="workflow-verwerkingen"
        />
        <Metric
          label="Geslaagd"
          value={successRate === null ? '—' : `${successRate}%`}
          hint={runs === 0 ? 'nog geen runs' : `${totals?.successes ?? 0} van ${runs}`}
        />
        <Metric
          label="Aandacht vereist"
          value={runs === 0 ? '—' : String(failures)}
          attention={failures > 0}
          hint={
            runs === 0
              ? 'nog geen runs'
              : failures === 0
                ? 'alles liep door'
                : failures === 1
                  ? '1 verwerking is mislukt'
                  : `${failures} verwerkingen zijn mislukt`
          }
        />
      </div>

      {failures > 0 && (
        <div className="alert warn" role="status">
          <strong>Er is werk blijven liggen.</strong>
          <p>
            {failures === 1
              ? 'Eén verwerking is de afgelopen 30 dagen mislukt. Wat er precies misging, staat bij de verwerking zelf.'
              : `${failures} verwerkingen zijn de afgelopen 30 dagen mislukt. Wat er precies misging, staat per verwerking.`}
          </p>
          <button type="button" className="btn" onClick={() => props.onNavigate('/executies')}>
            Bekijken
          </button>
        </div>
      )}

      <ApprovalQueue
        approvals={openApprovals}
        loading={approvals.isPending}
        onOpen={() => props.onNavigate('/goedkeuringen')}
      />

      {maySeeConnections && <IntegrationStatus onOpenConnections={() => props.onNavigate('/koppelingen')} />}

      <Section title="Opbrengst per workflow" subtitle="Geslaagde runs × bespaarde tijd × uurtarief" padded={false}>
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
                    <td>
                      <strong>{row.workflowName ?? 'Zonder naam'}</strong>
                    </td>
                    <td className="numeric">{row.runs}</td>
                    <td className="numeric">{row.successes}</td>
                    <td className="numeric">{row.failures}</td>
                    <td className="numeric">{formatMinutes(row.minutesSaved)}</td>
                    <td className="numeric">{formatEuro(row.euroSaved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title="Laatste verwerkingen"
        subtitle="De acht meest recente"
        actions={
          <button type="button" className="btn small" onClick={() => props.onNavigate('/executies')}>
            Alles bekijken
          </button>
        }
        padded={false}
      >
        {executions.isPending ? (
          <SkeletonRows rows={4} label="De verwerkingen worden opgehaald" />
        ) : (executions.data?.length ?? 0) === 0 ? (
          <Empty title="Nog geen verwerkingen">Zodra er een workflow draait, ziet u hier het verloop.</Empty>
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
                    <td>
                      <strong>{execution.workflowName ?? '—'}</strong>
                    </td>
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
      </Section>
    </>
  );
}

/** Goedemorgen, goedemiddag, goedenavond — plus waar dit scherm over gaat. */
function greeting(email: string | null): string {
  const hour = new Date().getHours();
  const moment = hour < 6 ? 'Goedenacht' : hour < 12 ? 'Goedemorgen' : hour < 18 ? 'Goedemiddag' : 'Goedenavond';
  const naam = email === null ? '' : `, ${email.split('@')[0]}`;
  return `${moment}${naam}. Hier staat wat de automatisering opleverde en wat er op u wacht.`;
}

type Delta = { readonly label: string; readonly tone: 'up' | 'down' | 'flat' };

/**
 * Het verloop ten opzichte van de vorige dertig dagen.
 *
 * `window60 − window30` is de periode ervoor. Was die leeg, dan is er geen
 * noemer en dus geen percentage; dan geeft deze functie niets terug en toont de
 * kaart alleen het getal van nu.
 */
function previousPeriod(
  current: RoiSummary | undefined,
  wide: RoiSummary | undefined,
): { euro?: Delta; runs?: Delta } | null {
  if (current === undefined || wide === undefined) return null;

  const change = (now: number, before: number): Delta | undefined => {
    if (before <= 0) return undefined;
    const pct = ((now - before) / before) * 100;
    const rounded = Math.round(Math.abs(pct) * 10) / 10;
    if (rounded < 0.1) return { label: 'gelijk aan vorige 30 dagen', tone: 'flat' };
    const label = `${rounded.toFixed(1).replace('.', ',')}% vs vorige 30 dagen`;
    return { label, tone: pct > 0 ? 'up' : 'down' };
  };

  const euro = change(current.totals.euroSaved, wide.totals.euroSaved - current.totals.euroSaved);
  const runs = change(current.totals.runs, wide.totals.runs - current.totals.runs);
  return {
    ...(euro !== undefined ? { euro } : {}),
    ...(runs !== undefined ? { runs } : {}),
  };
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
    <Section
      title="Wacht op uw beslissing"
      subtitle={
        waiting
          ? 'Deze workflows staan stil tot u ze goedkeurt of afwijst'
          : 'Taken waarvoor het platform uw akkoord nodig heeft, komen hier te staan'
      }
      actions={
        waiting ? (
          <button type="button" className="btn primary" onClick={props.onOpen}>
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
        <Empty title="Niets wacht op u" mark={<IconInbox />}>
          {/*
            Deze tekst zei eerder dat het platform "op dit moment alles zelfstandig
            afhandelt". In een omgeving waar nog niets gekoppeld is, is dat niet
            geruststellend maar onwaar — er wordt niets afgehandeld — en het
            suggereert bovendien dat er zelfstandig geboekt wordt, terwijl DEC-018
            juist zegt dat alleen een exacte match zonder mens door mag.
          */}
          Zodra er uitbetalingen binnenkomen die niet vanzelf kloppen — een afwijkend bedrag, een betaling zonder
          order — komen ze hier te staan met een uitleg erbij. Tot die tijd is deze lijst leeg.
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
    </Section>
  );
}
