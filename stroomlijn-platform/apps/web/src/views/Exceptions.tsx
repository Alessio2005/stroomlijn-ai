import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Empty, Spinner, StatusBadge, formatDateTime } from '../components/ui.js';

/**
 * Uitzonderingen — volgens DEC-015 het eigenlijke product.
 *
 * Reconciliatie is een commodity; het afletteren zelf verkoopt voor een tientje
 * per maand. Waar de onbetaalde uren zitten is de rest: de betalingen die
 * nérgens bij passen. Dit scherm is dus geen bijlage bij de reconciliatie, het
 * ís de reconciliatie zoals de klant hem ervaart.
 *
 * Twee ontwerpregels volgen daaruit.
 *
 * **1. Een uitzondering vertelt zichzelf.** Niet "kon niet matchen" maar wat er
 * gebeurde, waarom dat gebeurt, welk bewijs we hebben en wat er verandert als
 * je akkoord gaat. Een wachtrij die alleen codes toont verplaatst het werk naar
 * de klant in plaats van het weg te nemen.
 *
 * **2. Uitstellen is een echte knop.** Zonder die derde optie kiest een
 * goedkeurder tussen fout goedkeuren en fout afwijzen wanneer hij het simpelweg
 * nog niet weet — en dan wint "goedkeuren", want dat voelt productief.
 */

interface Evidence {
  readonly label: string;
  readonly value: string;
}

interface ExceptionSummary {
  readonly id: string;
  readonly code: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly status: string;
  readonly subject: { type: string; id: string };
  readonly impact: { amount: number; currency: string } | null;
  readonly title: string;
  readonly whatHappened: string | null;
  /**
   * De vier velden die van een melding een handeling maken. `title` en
   * `whatHappened` horen bij de uitzonderingscode en zijn dus algemeen; deze
   * vier gaan over dít voorval, met de bedragen en datums erin.
   */
  readonly probleem: string | null;
  readonly oorzaak: string | null;
  readonly actie: string | null;
  readonly gevolg: string | null;
  readonly allowedResolutions: readonly string[];
  readonly evidence: readonly Evidence[];
  readonly approvalId: string | null;
  readonly detectedAt: string;
}

interface ExceptionDetail extends ExceptionSummary {
  readonly proposedAction: {
    readonly approvalId: string;
    readonly title: string;
    readonly why: string;
    readonly status: string;
    readonly deferredUntil: string | null;
  } | null;
  readonly auditHistory: readonly {
    readonly action: string;
    readonly actorType: string;
    readonly at: string;
  }[];
}

/** Bedragen komen als minor units binnen; hier pas worden ze leesbaar. */
function formatAmount(value: { amount: number; currency: string } | null): string {
  if (value === null) return '—';
  return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: value.currency }).format(
    value.amount / 100,
  );
}

const SEVERITY_LABEL: Readonly<Record<string, string>> = {
  critical: 'Kritiek',
  high: 'Hoog',
  medium: 'Gemiddeld',
  low: 'Laag',
};

/**
 * Wat de klant hierover moet weten, in zijn taal.
 *
 * De technische code staat er bewust niet in. `PAYMENT_WITHOUT_OPEN_ITEM` is
 * voor ons; voor de boekhouder is het "een betaling zonder factuur".
 */
const RESOLUTION_LABEL: Readonly<Record<string, string>> = {
  manual_match: 'Handmatig koppelen',
  create_invoice: 'Factuur aanmaken',
  write_off: 'Verschil afboeken',
  refund: 'Terugbetalen',
  ignore: 'Negeren',
  escalate: 'Voorleggen aan de accountant',
  await_data: 'Wachten op gegevens',
};

export function Exceptions(): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['reconciliation-exceptions', showResolved],
    queryFn: () =>
      api<{
        items: ExceptionSummary[];
        nextCursor: string | null;
        setup: { complete: boolean; reason: string | null };
        lastWeek: { count: number; amount: number; currency: string } | null;
      }>(
        `/api/reconciliation/exceptions?limit=100&status=${showResolved ? 'resolved' : 'open'}`,
      ),
    refetchInterval: 30_000,
  });

  const detail = useQuery({
    queryKey: ['reconciliation-exception', selected],
    queryFn: () => api<ExceptionDetail>(`/api/reconciliation/exceptions/${selected ?? ''}`),
    enabled: selected !== null,
  });

  const decide = useMutation({
    mutationFn: (input: { approvalId: string; verdict: 'approve' | 'reject' | 'defer' }) =>
      api<{ status: string; detail?: string }>(
        `/api/reconciliation/approvals/${input.approvalId}/${input.verdict}`,
        { method: 'POST', body: {} },
      ),
    onMutate: (input) => setBusy(input.approvalId),
    onSuccess: (result, input) => {
      if (input.verdict === 'approve') {
        // Bewust geen "geboekt": de handler zet het klaar, de worker boekt, en
        // vlak daarvoor wordt er nog hervalideerd. Beloven dat het al gebeurd is
        // zou onwaar zijn.
        toast.success(
          'Goedgekeurd en klaargezet',
          'Stroomlijn controleert vlak vóór het boeken nog of de situatie ongewijzigd is.',
        );
      } else if (input.verdict === 'reject') {
        toast.success('Afgewezen', 'Er wordt niets geboekt.');
      } else {
        toast.success('Uitgesteld', 'Dit voorstel komt morgen opnieuw langs.');
      }
      void queryClient.invalidateQueries({ queryKey: ['reconciliation-exceptions'] });
      void queryClient.invalidateQueries({ queryKey: ['reconciliation-exception'] });
    },
    onError: (caught) => toast.fromError(caught, 'De beslissing is niet doorgekomen.'),
    onSettled: () => setBusy(null),
  });

  if (list.isLoading) return <Spinner />;

  const items = list.data?.items ?? [];

  return (
    <div className="stack">
      <Card
        title="Uitzonderingen"
        subtitle={
          showResolved
            ? 'Afgehandelde uitzonderingen.'
            : 'Betalingen en uitbetalingen die niet vanzelf klopten. Dit is het werk dat anders met de hand gebeurt.'
        }
        actions={
          <button type="button" className="btn btn-ghost" onClick={() => setShowResolved((value) => !value)}>
            {showResolved ? 'Toon openstaande' : 'Toon afgehandelde'}
          </button>
        }
      >
        {/*
          De stille stand, hardop.

          Zonder bankdagboek en tegenrekening maakt het platform géén voorstellen.
          Dat is de juiste keuze -- die twee volgen uit het rekeningschema van de
          klant -- maar zonder deze melding ziet het eruit als een product dat
          niets doet: de uitzonderingen staan er, de knoppen niet, en niemand
          weet waarom.
        */}
        {list.data?.setup.complete === false && (
          <div className="alert warn" style={{ marginBottom: 14 }}>
            <strong>Er worden geen voorstellen gemaakt.</strong>
            <p>
              {list.data.setup.reason ??
                'Het bankdagboek en de tussenrekening zijn nog niet ingesteld.'}{' '}
              U ziet hieronder wél alles wat er speelt; alleen de knop om het met één klik te boeken
              ontbreekt tot dat is ingevuld.
            </p>
          </div>
        )}

        {items.length === 0 ? (
          <Empty title={showResolved ? 'Nog niets afgehandeld' : 'Alles is afgeletterd'}>
            {showResolved ? (
              'Zodra u een uitzondering afhandelt, komt hij hier te staan.'
            ) : (
              <>
                Elke binnengekomen betaling is gekoppeld aan een openstaande post. Er is niets dat om uw
                aandacht vraagt.
                {/*
                  Wat de leegte betekent. Zonder dit is "geen items" niet te
                  onderscheiden van een product dat stilstaat -- en dat is
                  precies de twijfel die iemand heeft die dit net in gebruik
                  neemt. Het getal komt uit de database en wordt weggelaten
                  wanneer er niets te melden valt; een verzonnen getal is hier
                  erger dan geen getal.
                */}
                {list.data?.lastWeek != null && (
                  <div style={{ marginTop: 10 }}>
                    De afgelopen zeven dagen zijn <strong>{list.data.lastWeek.count}</strong> boekingen
                    verwerkt, samen{' '}
                    <strong>{formatAmount(list.data.lastWeek)}</strong>.
                  </div>
                )}
              </>
            )}
          </Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Ernst</th>
                <th>Wat er speelt</th>
                <th>Bedrag</th>
                <th>Sinds</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={selected === item.id ? 'is-selected' : undefined}>
                  <td>
                    <StatusBadge status={SEVERITY_LABEL[item.severity] ?? item.severity} />
                  </td>
                  <td>
                    {/*
                      In de lijst het probleem en de actie, niet de algemene
                      uitleg. Iemand die twintig regels doorloopt wil per regel
                      weten wat er speelt en wat hij moet doen -- de rest staat
                      in het detail.
                    */}
                    <strong>{item.probleem ?? item.title}</strong>
                    {item.actie !== null && <div className="muted small">{item.actie}</div>}
                  </td>
                  <td className="numeric">{formatAmount(item.impact)}</td>
                  <td className="muted small">{formatDateTime(item.detectedAt)}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setSelected(selected === item.id ? null : item.id)}
                    >
                      {selected === item.id ? 'Sluiten' : 'Bekijken'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {selected !== null && detail.data !== undefined && (
        <ExceptionDetailPanel
          detail={detail.data}
          busy={busy === detail.data.proposedAction?.approvalId}
          onDecide={(verdict) => {
            const approvalId = detail.data?.proposedAction?.approvalId;
            if (approvalId === undefined) return;
            decide.mutate({ approvalId, verdict });
          }}
        />
      )}
    </div>
  );
}

/**
 * Het detailscherm, in de volgorde waarin een mens de vraag stelt:
 * wat gebeurde er → waarom → welk bewijs → wat stellen jullie voor → wat
 * verandert er → wat is er eerder gebeurd.
 */
function ExceptionDetailPanel(props: {
  detail: ExceptionDetail;
  busy: boolean;
  onDecide: (verdict: 'approve' | 'reject' | 'defer') => void;
}): JSX.Element {
  const { detail, busy, onDecide } = props;
  const evidence = Array.isArray(detail.evidence) ? detail.evidence : [];

  return (
    <Card title={detail.probleem ?? detail.title} subtitle={`Vastgesteld op ${formatDateTime(detail.detectedAt)}`}>
      <div className="stack">
        {/*
          Probleem staat in de kop, dus hier begint het bij de oorzaak. De
          volgorde is bewust die van iemand die beslist: waarom gebeurde dit,
          wat moet ik doen, en wat kost het me als ik het laat liggen.
        */}
        <section>
          <h4>Waarom dit gebeurde</h4>
          <p>{detail.oorzaak ?? detail.whatHappened ?? 'Geen nadere omschrijving beschikbaar.'}</p>
        </section>

        {detail.actie !== null && (
          <section>
            <h4>Wat u nu moet doen</h4>
            <p>
              <strong>{detail.actie}</strong>
            </p>
          </section>
        )}

        {detail.gevolg !== null && (
          <section>
            {/*
              Het veld dat er meestal niet is. Zonder "wat gebeurt er als ik
              niets doe" is elke regel in de wachtrij even dringend, en dan
              blijft de hele lijst staan.
            */}
            <h4>Als u niets doet</h4>
            <p className="muted">{detail.gevolg}</p>
          </section>
        )}

        {evidence.length > 0 && (
          <section>
            <h4>Waar we dit op baseren</h4>
            <dl className="definitions">
              {evidence.map((entry, index) => (
                <div key={`${entry.label}-${index}`}>
                  <dt>{entry.label}</dt>
                  <dd>{entry.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {detail.proposedAction === null ? (
          <section>
            <h4>Wat u kunt doen</h4>
            {detail.allowedResolutions.length === 0 ? (
              <p className="muted">
                Voor deze uitzondering is geen automatisch voorstel. Hij vraagt om een handmatige beoordeling.
              </p>
            ) : (
              <ul>
                {detail.allowedResolutions.map((resolution) => (
                  <li key={resolution}>{RESOLUTION_LABEL[resolution] ?? resolution}</li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <section>
            <h4>Ons voorstel</h4>
            <p>
              <strong>{detail.proposedAction.title}</strong>
            </p>
            <p className="muted">{detail.proposedAction.why}</p>

            <h4>Wat er verandert als u akkoord gaat</h4>
            <p>
              Stroomlijn maakt de boeking klaar en controleert vlak vóór het boeken opnieuw of de situatie
              in uw boekhouding nog hetzelfde is. Is er inmiddels iets anders geboekt, dan gaat het voorstel
              niet door en krijgt u het opnieuw voorgelegd.
            </p>

            {/*
              De beperking die anders pas weken later opvalt.

              Exact Online's REST API kent geen endpoint om een betaling af te
              letteren tegen een openstaande post; dat kan alleen via de oudere
              XML API (ADR-P4-002). Wij boeken dus de bankregel, en die regel is
              echt -- maar de factuur blijft in Exact als openstaande post staan
              tot iemand hem daar aflettert.
              
              Wie dat niet weet, gaat akkoord in de veronderstelling dat de post
              dichtgaat, ziet weken later een debiteurenoverzicht dat te hoog
              staat, en zoekt de fout bij ons. Dit hoort dus op het moment van
              beslissen te staan en niet in een document.
            */}
            <div className="alert warn">
              <strong>De factuur blijft in Exact openstaan.</strong>
              <p>
                Wij boeken de bankregel; die is na uw akkoord echt geboekt. Het afletteren zelf kan Exact
                Online's API niet — dat blijft handwerk in Exact. Doet u dat niet, dan klopt uw bank wél en
                staat uw debiteurenoverzicht te hoog.
              </p>
            </div>

            {detail.proposedAction.status === 'pending' ? (
              <div className="row gap">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onDecide('approve')}>
                  Akkoord
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => onDecide('reject')}>
                  Niet akkoord
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onDecide('defer')}>
                  Later beslissen
                </button>
              </div>
            ) : (
              <p className="muted">
                Er is al over beslist ({detail.proposedAction.status}).
              </p>
            )}
          </section>
        )}

        {detail.auditHistory.length > 0 && (
          <section>
            <h4>Wat er eerder gebeurde</h4>
            <ul className="timeline">
              {detail.auditHistory.map((entry, index) => (
                <li key={`${entry.action}-${index}`}>
                  <span className="muted small">{formatDateTime(entry.at)}</span> — {entry.action}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Card>
  );
}
