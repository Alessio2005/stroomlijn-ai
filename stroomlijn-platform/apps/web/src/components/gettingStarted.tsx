import { useQuery } from '@tanstack/react-query';
import { api, type ReconciliationSetupStatus, type SetupStep } from '../api.js';
import { Checklist } from './ui.js';

/**
 * Wat een nieuwe klant als eerste moet doen.
 *
 * Zonder dit blok opende een verse omgeving op vier nullen — "€ 0,00 bespaard",
 * "0 uitgevoerd", "0 van 0 geslaagd" — met veertien menu-items ernaast en
 * nergens de zin die ertoe doet: *koppel Mollie en Exact, dan kan er geboekt
 * worden*. De server rekende die stappen al uit (`nextSteps` uit
 * `/api/reconciliation/setup`) en alleen het scherm dat je pas vindt als je al
 * weet dat het bestaat, toonde ze.
 *
 * Drie regels waar dit blok zich aan houdt:
 *
 * **Eén knop.** Alleen de eerstvolgende openstaande stap krijgt een actie. Een
 * lijst met vijf knoppen is vijf beslissingen; wat hier nodig is, is er één.
 *
 * **Niets te sluiten.** De voortgang is afgeleid van de server en wordt niet
 * ergens opgeslagen. Het blok verdwijnt vanzelf zodra het werk gedaan is — een
 * wegklikbare checklist is een checklist die je per ongeluk kwijtraakt.
 *
 * **Stil bij twijfel.** Mag deze gebruiker niet bij koppelingen (een viewer), of
 * antwoordt de server niet, dan staat hier niets. Een foutmelding over een
 * scherm waar hij toch niet mag komen, is geen informatie maar ruis.
 */
export function GettingStarted(props: { onOpenSetup: () => void }): JSX.Element | null {
  const setup = useQuery({
    queryKey: ['reconciliation-setup'],
    queryFn: () => api<ReconciliationSetupStatus>('/api/reconciliation/setup'),
    retry: false,
    staleTime: 30_000,
  });

  if (!setup.isSuccess) return null;

  const steps = withSyncStep(setup.data);
  const done = steps.filter((entry) => entry.done).length;
  if (done === steps.length) return null;

  return (
    <section className="section getting-started" aria-labelledby="aan-de-slag">
      <header className="section-head">
        <div>
          <h2 id="aan-de-slag">Aan de slag</h2>
          <p>Nog {steps.length - done} van de {steps.length} stappen tot uw eerste reconciliatie.</p>
        </div>
        <div className="spacer" />
        <div
          className="progress"
          role="progressbar"
          aria-valuenow={done}
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-label={`${done} van ${steps.length} stappen klaar`}
       >
          <span style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </header>
      <div className="section-body">
        <Checklist
          steps={steps}
          action={
            <button type="button" className="btn primary" onClick={props.onOpenSetup}>
              Deze stap doen
            </button>
          }
        />
      </div>
    </section>
  );
}

/**
 * De zesde stap die de server niet meelevert.
 *
 * `buildNextSteps` op de server stopt bij de inrichting: sleutel, koppeling,
 * administratie, dagboek, tegenrekening. Daarna staat alles klaar en gebeurt er
 * nog steeds niets, want `sync_enabled` staat per tenant standaard uit
 * (migratie 009, bewust: geen verkeer naar een leverancier zonder dat iemand
 * dat aanzet). Een checklist die op vijf van de vijf staat terwijl het product
 * stilstaat, is erger dan geen checklist.
 */
function withSyncStep(status: ReconciliationSetupStatus): readonly SetupStep[] {
  const ready = status.nextSteps.every((entry) => entry.done);
  return [
    ...status.nextSteps,
    {
      step: 'Synchronisatie aanzetten',
      done: ready && status.settings.syncEnabled,
      detail: `Stroomlijn haalt dan elke ${status.settings.syncIntervalMinutes} minuten nieuwe uitbetalingen op.`,
    },
  ];
}
