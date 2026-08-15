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
      api<{ items: ExceptionSummary[]; nextCursor: string | null }>(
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
        {items.length === 0 ? (
          <Empty title={showResolved ? 'Nog niets afgehandeld' : 'Alles klopt'}>
            {showResolved
              ? 'Zodra u een uitzondering afhandelt, komt hij hier te staan.'
              : 'Er staan geen uitzonderingen open. Alle betalingen zijn gekoppeld aan een openstaande post.'}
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
                    <strong>{item.title}</strong>
                    {item.whatHappened !== null && <div className="muted small">{item.whatHappened}</div>}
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
    <Card title={detail.title} subtitle={`Vastgesteld op ${formatDateTime(detail.detectedAt)}`}>
      <div className="stack">
        <section>
          <h4>Wat er gebeurde</h4>
          <p>{detail.whatHappened ?? 'Geen nadere omschrijving beschikbaar.'}</p>
        </section>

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
