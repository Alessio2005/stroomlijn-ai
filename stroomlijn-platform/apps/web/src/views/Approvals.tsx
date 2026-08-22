import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type KeyboardEvent } from 'react';
import { api, type Approval } from '../api.js';
import { useToast } from '../components/toast.js';
import {
  Empty,
  ErrorState,
  IconInbox,
  Section,
  Sheet,
  SkeletonRows,
  Spinner,
  StatusBadge,
  formatDateTime,
  formatWaiting,
  useMediaQuery,
} from '../components/ui.js';

/**
 * Goedkeuringen: de menselijke rem op een geautomatiseerd proces.
 *
 * De workflow staat stil tot hier iemand beslist. De beslissing wordt eerst
 * vastgelegd en daarna pas aan de motor doorgegeven — mislukt dat laatste, dan
 * is nog steeds navolgbaar wie wat besloot.
 */
export function Approvals(): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [showHistory, setShowHistory] = useState(false);
  /** Welke goedkeuring staat open in het detail? */
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  /** Welke goedkeuring wordt op dit moment beslist? */
  const [deciding, setDeciding] = useState<string | null>(null);

  const approvals = useQuery({
    queryKey: ['approvals', showHistory],
    queryFn: () =>
      api<Approval[]>(`/api/approvals?limit=100${showHistory ? '' : '&status=pending'}`),
    refetchInterval: 30_000,
  });

  const decide = useMutation({
    mutationFn: (input: { id: string; decision: 'approved' | 'rejected'; note: string }) =>
      api<{ status: string; workflowResumed: boolean | null }>(`/api/approvals/${input.id}/decide`, {
        method: 'POST',
        body: { decision: input.decision, note: input.note },
      }),
    onMutate: (input) => setDeciding(input.id),
    onSuccess: (result, input) => {
      const verb = input.decision === 'approved' ? 'goedgekeurd' : 'afgewezen';
      // Het onderscheid is echt: de beslissing staat hoe dan ook vast, maar of
      // de workflow doorloopt is een aparte belofte die kan mislukken.
      if (result.workflowResumed === false) {
        toast.error(
          `De aanvraag is ${verb}, maar de workflow liep niet door`,
          'De beslissing is vastgelegd. Stroomlijn pakt het hervatten op.',
        );
      } else {
        toast.success(
          `De aanvraag is ${verb}`,
          result.workflowResumed === true ? 'De workflow gaat verder.' : 'Vastgelegd in het auditlog.',
        );
      }
      setNotes((current) => {
        const next = { ...current };
        delete next[input.id];
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['executions'] });
    },
    onError: (caught) => toast.fromError(caught, 'De beslissing is niet doorgekomen.'),
    onSettled: () => setDeciding(null),
  });

  const rows = approvals.data ?? [];
  const open = rows.filter((row) => row.status === 'pending').length;

  /*
   * Onder 1024px past lijst plus detail niet naast elkaar; daar wordt het
   * detail een sheet met dezelfde knoppen.
   */
  const narrow = useMediaQuery('(max-width: 1023px)');
  const current = rows.find((row) => row.id === selected) ?? null;

  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const index = rows.findIndex((entry) => entry.id === selected);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    const target = rows[next < 0 ? 0 : next >= rows.length ? rows.length - 1 : next];
    if (target === undefined) return;
    setSelected(target.id);
    document.getElementById(`goedkeuring-${target.id}`)?.focus();
  };

  const detail = current === null ? null : (
    <div className="workbench-detail">
      <div>
        <div className="row">
          <h2 className="grow">{current.title}</h2>
          <StatusBadge status={current.status} />
        </div>
        <p className="small muted">
          Aangevraagd {formatDateTime(current.requestedAt)}
          {current.decidedAt !== null && ` · besloten ${formatDateTime(current.decidedAt)}`}
          {/* De naam erbij, niet de UUID: zie LOW-02. Ontbreekt de naam, dan is
              de gebruiker verwijderd — dan liever niets dan een lege "door". */}
          {current.decidedByName !== null && ` door ${current.decidedByName}`}
          {current.decisionNote !== null && current.decisionNote !== '' && ` · "${current.decisionNote}"`}
        </p>
      </div>

      <div className="detail-blocks">
        {current.description !== '' && (
          <section className="detail-block">
            <h3>Waar dit over gaat</h3>
            <p>{current.description}</p>
          </section>
        )}

        {Object.keys(current.payload).length > 0 && (
          <section className="detail-block">
            {/*
              De volledige payload, en niet een samenvatting. Dit is het scherm
              waar iemand tekent; wie tekent hoort te kunnen zien waarvoor.
            */}
            <h3>Wat er precies is aangevraagd</h3>
            <pre className="code-block">{JSON.stringify(current.payload, null, 2)}</pre>
          </section>
        )}

        {current.status === 'pending' && (
          <section className="detail-block">
            <div className="field">
              <label htmlFor={`note-${current.id}`}>Toelichting (optioneel)</label>
              <input
                id={`note-${current.id}`}
                value={notes[current.id] ?? ''}
                placeholder="Waarom keurt u dit goed of af?"
                onChange={(event) => setNotes((state) => ({ ...state, [current.id]: event.target.value }))}
              />
              <p className="field-hint">Wat u hier invult komt in het auditlog te staan.</p>
            </div>
          </section>
        )}
      </div>

      {current.status === 'pending' && (
        <div className="workbench-foot">
          <button
            type="button"
            className="btn primary"
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate({ id: current.id, decision: 'approved', note: notes[current.id] ?? '' })
            }
          >
            {deciding === current.id ? <Spinner /> : 'Goedkeuren'}
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate({ id: current.id, decision: 'rejected', note: notes[current.id] ?? '' })
            }
          >
            Afwijzen
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {open > 0 && (
        <div className="alert info" role="status">
          {open === 1
            ? 'Eén workflow staat stil tot u een beslissing neemt.'
            : `${open} workflows staan stil tot u een beslissing neemt.`}
        </div>
      )}

      <div className="row wrap">
        <p className="small muted grow">Een wachtende workflow gaat pas verder na uw beslissing.</p>
        <button type="button" className="btn quiet" onClick={() => setShowHistory(!showHistory)}>
          {showHistory ? 'Alleen openstaand' : 'Ook afgehandelde tonen'}
        </button>
      </div>

      {approvals.isPending ? (
        <Section padded={false}>
          <SkeletonRows rows={4} label="De goedkeuringen worden opgehaald" />
        </Section>
      ) : approvals.isError ? (
        <Section padded={false}>
          <ErrorState
            title="De goedkeuringen konden niet worden opgehaald"
            onRetry={() => void approvals.refetch()}
            busy={approvals.isFetching}
          >
            Het Control Plane antwoordde niet. Wat op uw akkoord wacht, blijft wachten — er is niets besloten of
            vervallen.
          </ErrorState>
        </Section>
      ) : rows.length === 0 ? (
        <Section padded={false}>
          <Empty title="Niets wacht op u" mark={<IconInbox />}>
            Zodra een workflow uw akkoord nodig heeft, komt hij hier te staan — met de volledige aanvraag
            erbij, zodat u weet waarvoor u tekent. Tot die tijd loopt alles door zonder u.
          </Empty>
        </Section>
      ) : (
        <div className="workbench">
          <div className="workbench-list" onKeyDown={onListKey}>
            {rows.map((approval) => (
              <button
                key={approval.id}
                id={`goedkeuring-${approval.id}`}
                type="button"
                className="workbench-row"
                aria-current={selected === approval.id}
                onClick={() => setSelected(approval.id)}
              >
                <span className="workbench-row-text">
                  <strong>{approval.title}</strong>
                  <span>{formatWaiting(approval.requestedAt)}</span>
                </span>
                <span className="workbench-row-side">
                  <StatusBadge status={approval.status} />
                </span>
              </button>
            ))}
          </div>

          {!narrow &&
            (detail ?? (
              <div className="workbench-detail">
                <Empty title="Kies een aanvraag">
                  Links staat wat er op u wacht. Klik een regel aan — of loop er met de pijltjestoetsen
                  doorheen — en hier komt de volledige aanvraag te staan, met de knoppen om te beslissen.
                </Empty>
              </div>
            ))}
        </div>
      )}

      {narrow && current !== null && (
        <Sheet title={current.title} onClose={() => setSelected(null)}>
          {detail}
        </Sheet>
      )}
    </>
  );
}
