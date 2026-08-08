import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Approval } from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Empty, Spinner, StatusBadge, formatDateTime } from '../components/ui.js';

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

  return (
    <>
      {open > 0 && (
        <div className="alert info" role="status">
          {open === 1
            ? 'Eén workflow staat stil tot u een beslissing neemt.'
            : `${open} workflows staan stil tot u een beslissing neemt.`}
        </div>
      )}

      <Card
        title={showHistory ? 'Alle goedkeuringen' : 'Openstaande goedkeuringen'}
        subtitle="Een wachtende workflow gaat pas verder na uw beslissing"
        actions={
          <button type="button" className="btn small" onClick={() => setShowHistory(!showHistory)}>
            {showHistory ? 'Alleen openstaand' : 'Ook afgehandelde tonen'}
          </button>
        }
        padded={false}
      >
        {approvals.isPending ? (
          <div className="empty">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <Empty title="Niets wacht op u">Er staan op dit moment geen beslissingen open.</Empty>
        ) : (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            {rows.map((approval) => (
              <article
                key={approval.id}
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 12,
                  padding: 16,
                  background: 'rgba(0,0,0,0.22)',
                }}
              >
                <div className="row" style={{ marginBottom: 8 }}>
                  <strong style={{ fontSize: 14 }}>{approval.title}</strong>
                  <div className="grow" />
                  <StatusBadge status={approval.status} />
                </div>

                {approval.description !== '' && (
                  <p className="small muted" style={{ margin: '0 0 10px' }}>
                    {approval.description}
                  </p>
                )}

                {Object.keys(approval.payload).length > 0 && (
                  <pre
                    className="mono small"
                    style={{
                      margin: '0 0 12px',
                      padding: 12,
                      background: 'rgba(0,0,0,0.35)',
                      borderRadius: 9,
                      overflowX: 'auto',
                      border: '1px solid var(--line-2)',
                    }}
                  >
                    {JSON.stringify(approval.payload, null, 2)}
                  </pre>
                )}

                <div className="small muted" style={{ marginBottom: 10 }}>
                  Aangevraagd {formatDateTime(approval.requestedAt)}
                  {approval.decidedAt !== null && ` · besloten ${formatDateTime(approval.decidedAt)}`}
                  {approval.decisionNote !== null && approval.decisionNote !== '' && ` · "${approval.decisionNote}"`}
                </div>

                {approval.status === 'pending' && (
                  <>
                    <div className="field" style={{ marginBottom: 10 }}>
                      <label htmlFor={`note-${approval.id}`}>Toelichting (optioneel)</label>
                      <input
                        id={`note-${approval.id}`}
                        value={notes[approval.id] ?? ''}
                        placeholder="Waarom keurt u dit goed of af?"
                        onChange={(event) =>
                          setNotes((current) => ({ ...current, [approval.id]: event.target.value }))
                        }
                      />
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn primary"
                        disabled={decide.isPending}
                        onClick={() =>
                          decide.mutate({
                            id: approval.id,
                            decision: 'approved',
                            note: notes[approval.id] ?? '',
                          })
                        }
                      >
                        {deciding === approval.id ? <Spinner /> : 'Goedkeuren'}
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        disabled={decide.isPending}
                        onClick={() =>
                          decide.mutate({
                            id: approval.id,
                            decision: 'rejected',
                            note: notes[approval.id] ?? '',
                          })
                        }
                      >
                        Afwijzen
                      </button>
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
