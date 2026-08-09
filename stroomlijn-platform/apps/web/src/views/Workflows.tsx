import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Workflow } from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Empty, Spinner, Toggle, formatDateTime, formatEuro, formatMinutes } from '../components/ui.js';

/**
 * Workflowbeheer voor de klant: aan- en uitzetten, en vastleggen wat één run
 * aan handwerk bespaart. Dat laatste is geen cosmetica — het is de invoer van
 * de ROI-berekening op het overzicht.
 *
 * De schakelaar zet de workflow in de éérste plaats aan of uit in de motor; pas
 * als dat lukt volgt onze eigen administratie. Andersom zou het dashboard
 * "aan" kunnen tonen terwijl er niets draait. De schakelaar reageert wel meteen
 * — optimistisch — en springt terug zodra de motor nee zegt.
 *
 * Sinds de editor er is, staan hier twee soorten workflows door elkaar. Die op
 * de eigen motor (`editable`) zijn te openen en te wijzigen; die Stroomlijn in
 * de afgeschermde motor heeft ingericht, hebben hier geen graaf en dus ook geen
 * "Bewerken". Het onderscheid komt van de server mee, we raden het niet.
 */
export function Workflows(props: { onOpenEditor: (id: string | null) => void }): JSX.Element {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  /** Welke workflow zit midden in een schakelactie? */
  const [switching, setSwitching] = useState<string | null>(null);

  const workflows = useQuery({ queryKey: ['workflows'], queryFn: () => api<Workflow[]>('/api/workflows') });

  const toggle = useMutation({
    mutationFn: (input: { id: string; active: boolean }) =>
      api<Workflow>(`/api/workflows/${input.id}`, { method: 'PATCH', body: { active: input.active } }),
    onMutate: async (input) => {
      setSwitching(input.id);
      await queryClient.cancelQueries({ queryKey: ['workflows'] });
      const previous = queryClient.getQueryData<Workflow[]>(['workflows']);
      queryClient.setQueryData<Workflow[]>(['workflows'], (current) =>
        (current ?? []).map((row) => (row.id === input.id ? { ...row, active: input.active } : row)),
      );
      return { previous };
    },
    onSuccess: (updated) => {
      toast.success(
        updated.active ? `"${updated.name}" staat aan` : `"${updated.name}" staat uit`,
        updated.active ? 'De motor voert deze workflow weer uit.' : 'Nieuwe aanroepen worden niet meer uitgevoerd.',
      );
    },
    onError: (caught, _input, context) => {
      // De motor is leidend: mislukt het daar, dan mag het dashboard niet doen
      // alsof het gelukt is.
      if (context?.previous !== undefined) queryClient.setQueryData(['workflows'], context.previous);
      toast.fromError(caught, 'De workflow kon niet omgezet worden.');
    },
    onSettled: () => {
      setSwitching(null);
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    },
  });

  const saveRoi = useMutation({
    mutationFn: (input: { id: string; patch: Record<string, unknown> }) =>
      api<Workflow>(`/api/workflows/${input.id}`, { method: 'PATCH', body: input.patch }),
    onSuccess: (updated) => {
      setEditing(null);
      toast.success('De opbrengst is bijgewerkt', `"${updated.name}" telt nu mee met de nieuwe cijfers.`);
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
      void queryClient.invalidateQueries({ queryKey: ['roi'] });
    },
    onError: (caught) => toast.fromError(caught, 'De wijziging is niet doorgevoerd.'),
  });

  if (workflows.isPending) {
    return (
      <Card>
        <div className="empty">
          <Spinner />
        </div>
      </Card>
    );
  }

  const rows = workflows.data ?? [];
  const activeCount = rows.filter((row) => row.active).length;

  return (
    <>
      <Card
        title="Uw workflows"
        subtitle={
          rows.length === 0
            ? 'Bouw er zelf een, rol een template uit, of laat Stroomlijn er een inrichten'
            : `${activeCount} van ${rows.length} staat aan`
        }
        padded={false}
        actions={
          <button type="button" className="btn primary small" onClick={() => props.onOpenEditor(null)}>
            Nieuwe workflow
          </button>
        }
      >
        {rows.length === 0 ? (
          <Empty title="Nog geen workflows">
            Begin met "Nieuwe workflow" om er zelf een te tekenen, of kies een kant-en-klare automatisering onder
            Templates.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Naam</th>
                  <th>Aan / uit</th>
                  <th className="right">Bespaart per run</th>
                  <th className="right">Uurtarief</th>
                  <th className="right">Per 100 runs</th>
                  <th>Bijgewerkt</th>
                  <th className="right">Actie</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((workflow) => (
                  <tr key={workflow.id}>
                    <td>
                      <div>{workflow.name}</div>
                      {workflow.description !== '' && (
                        <div className="small muted" style={{ marginTop: 3 }}>
                          {workflow.description}
                        </div>
                      )}
                    </td>
                    <td>
                      <Toggle
                        checked={workflow.active}
                        busy={switching === workflow.id}
                        disabled={toggle.isPending && switching !== workflow.id}
                        label={`${workflow.name} aan- of uitzetten`}
                        onChange={(next) => toggle.mutate({ id: workflow.id, active: next })}
                      />
                    </td>
                    <td className="right mono">{formatMinutes(workflow.minutesSavedPerRun)}</td>
                    <td className="right mono">{formatEuro(workflow.hourlyRateEur)}</td>
                    <td className="right mono">
                      {formatEuro((100 * workflow.minutesSavedPerRun * workflow.hourlyRateEur) / 60)}
                    </td>
                    <td className="mono">{formatDateTime(workflow.updatedAt)}</td>
                    <td className="right">
                      <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
                        {workflow.editable && (
                          <button type="button" className="btn small" onClick={() => props.onOpenEditor(workflow.id)}>
                            Bewerken
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setEditing(editing === workflow.id ? null : workflow.id)}
                        >
                          {editing === workflow.id ? 'Sluiten' : 'Opbrengst'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing !== null && (
        <RoiForm
          workflow={rows.find((entry) => entry.id === editing) as Workflow}
          busy={saveRoi.isPending}
          onCancel={() => setEditing(null)}
          onSave={(patch) => saveRoi.mutate({ id: editing, patch })}
        />
      )}
    </>
  );
}

function RoiForm(props: {
  workflow: Workflow;
  busy: boolean;
  onCancel: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}): JSX.Element {
  const [minutes, setMinutes] = useState(String(props.workflow.minutesSavedPerRun));
  const [rate, setRate] = useState(String(props.workflow.hourlyRateEur));

  const parsedMinutes = Number(minutes.replace(',', '.'));
  const parsedRate = Number(rate.replace(',', '.'));
  const valid =
    Number.isFinite(parsedMinutes) && parsedMinutes >= 0 && Number.isFinite(parsedRate) && parsedRate >= 0;

  return (
    <Card
      title={`Opbrengst van "${props.workflow.name}"`}
      subtitle="Deze twee getallen bepalen wat er op het overzicht als besparing verschijnt"
    >
      <div className="field-row">
        <div className="field">
          <label htmlFor="minutes">Bespaarde minuten per geslaagde run</label>
          <input
            id="minutes"
            inputMode="decimal"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="rate">Uurtarief van het uitgespaarde werk (€)</label>
          <input id="rate" inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} />
        </div>
      </div>

      <p className="small muted" style={{ marginTop: 0 }}>
        Reken zelf mee: 100 geslaagde runs × {valid ? parsedMinutes : 0} minuten ={' '}
        {valid ? formatEuro((100 * parsedMinutes * parsedRate) / 60) : '—'} per 100 runs.
      </p>

      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="btn primary"
          disabled={!valid || props.busy}
          onClick={() => props.onSave({ minutesSavedPerRun: parsedMinutes, hourlyRateEur: parsedRate })}
        >
          {props.busy ? <Spinner /> : 'Opslaan'}
        </button>
        <button type="button" className="btn" onClick={props.onCancel}>
          Annuleren
        </button>
      </div>
    </Card>
  );
}
