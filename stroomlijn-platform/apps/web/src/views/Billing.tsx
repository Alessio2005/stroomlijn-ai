import { useMutation, useQuery } from '@tanstack/react-query';
import {
  fetchPlans,
  fetchSubscription,
  fetchUsageDays,
  openBillingPortal,
  startCheckout,
  type BillingPlan,
  type BillingSubscription,
  type BillingUsage,
} from '../api.js';
import { useToast } from '../components/toast.js';
import { Card, Empty, Spinner, Stat, StatusBadge, formatDateTime, formatEuro, formatMinutes } from '../components/ui.js';

/**
 * Pakket, verbruik en facturen.
 *
 * De backend regelde de facturatie al volledig, maar er was geen enkel scherm
 * dat het toonde: een klant kon nergens een pakket kiezen of zien wat zijn
 * verbruik hem gaat kosten.
 *
 * Twee dingen zijn hier bewust niet gedaan:
 *
 *  - **De bedragen worden niet opnieuw uitgerekend.** `estimatedOverageEur` en
 *    `estimatedTotalEur` komen van de server, die met centen rekent. Hier nog
 *    eens vermenigvuldigen levert een afrondingsverschil op tussen wat de klant
 *    leest en wat er wordt afgeschreven.
 *  - **Er wordt niets nagebootst als Stripe ontbreekt.** Staan de sleutels niet
 *    ingesteld, dan zegt dit scherm dat, in plaats van knoppen te tonen die een
 *    503 opleveren.
 */

const STATUS_HINT: Readonly<Record<string, string>> = {
  trialing: 'U zit in de proefperiode.',
  active: 'Het abonnement loopt.',
  past_due: 'De laatste betaling is niet gelukt. Werk uw betaalmethode bij in het Stripe-portaal.',
  canceled: 'Dit abonnement is opgezegd.',
  unpaid: 'Er staat een factuur open.',
  incomplete: 'De betaling is nog niet afgerond.',
};

export function Billing(): JSX.Element {
  const toast = useToast();

  const plans = useQuery({ queryKey: ['billing-plans'], queryFn: fetchPlans });
  const current = useQuery({ queryKey: ['billing-subscription'], queryFn: fetchSubscription });
  const usage = useQuery({ queryKey: ['billing-usage'], queryFn: () => fetchUsageDays(31) });

  /**
   * Stripe host het betaalscherm zelf; wij sturen de klant erheen. Bewust
   * dezelfde tab: dit is een betaling en geen zijstap, en na afloop komt hij
   * via de success-URL terug op dit scherm.
   */
  const checkout = useMutation({
    mutationFn: (planCode: string) => startCheckout(planCode),
    onSuccess: (result) => {
      window.location.assign(result.url);
    },
    onError: (caught) => toast.fromError(caught, 'Het bestelscherm kon niet geopend worden.'),
  });

  const portal = useMutation({
    mutationFn: () => openBillingPortal(),
    onSuccess: (result) => {
      window.location.assign(result.url);
    },
    onError: (caught) => toast.fromError(caught, 'Het facturenportaal kon niet geopend worden.'),
  });

  if (plans.isPending || current.isPending) {
    return (
      <Card title="Abonnement">
        <Spinner />
      </Card>
    );
  }

  const billingEnabled = plans.data?.billingEnabled === true && current.data?.billingEnabled === true;
  const subscription = current.data?.subscription ?? null;
  const period = current.data?.usage ?? null;
  const rows = plans.data?.plans ?? [];

  return (
    <>
      {!billingEnabled && (
        <div className="alert info" role="status">
          <strong>Facturatie loopt op dit platform nog niet via Stripe.</strong>
          <p style={{ margin: '6px 0 0' }}>
            U ziet hieronder wel de pakketten en uw verbruik, maar zelf een pakket afsluiten kan pas als Stroomlijn de
            betaalkoppeling heeft ingericht. Neem contact op en wij zetten het voor u klaar.
          </p>
        </div>
      )}

      {subscription === null ? (
        <Card title="Nog geen pakket gekozen" subtitle="Kies hieronder wat bij uw gebruik past">
          <p style={{ marginTop: 0 }}>
            U kunt het platform nu al gebruiken. Zodra u een pakket kiest, gaat het verbruik van deze maand mee in de
            eerste factuur.
          </p>
        </Card>
      ) : (
        <CurrentPlan subscription={subscription} usage={period} />
      )}

      <Card
        title="Pakketten"
        subtitle="Alle bedragen per maand, exclusief btw"
        actions={
          subscription !== null && billingEnabled ? (
            <button type="button" className="btn small" disabled={portal.isPending} onClick={() => portal.mutate()}>
              {portal.isPending ? <Spinner /> : 'Facturen en betaalmethode'}
            </button>
          ) : undefined
        }
      >
        <div className="tile-grid">
          {rows.map((plan) => (
            <PlanTile
              key={plan.code}
              plan={plan}
              current={subscription?.planCode === plan.code}
              disabled={!billingEnabled || checkout.isPending}
              busy={checkout.isPending && checkout.variables === plan.code}
              onChoose={() => checkout.mutate(plan.code)}
            />
          ))}
        </div>
      </Card>

      <Card
        title="Verbruik per dag"
        subtitle="Wat er is uitgevoerd; een bevroren dag telt definitief mee op de factuur"
        padded={false}
      >
        {(usage.data ?? []).length === 0 ? (
          <Empty title="Nog geen verbruik vastgelegd">
            Zodra uw workflows draaien, staat hier per dag hoeveel er is uitgevoerd.
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Dag</th>
                  <th className="right">Uitgevoerd</th>
                  <th className="right">Geslaagd</th>
                  <th className="right">Mislukt</th>
                  <th className="right">Tijd bespaard</th>
                  <th>Definitief</th>
                </tr>
              </thead>
              <tbody>
                {(usage.data ?? []).map((day) => (
                  <tr key={day.day}>
                    <td className="mono">{day.day.slice(0, 10)}</td>
                    <td className="right mono">{day.executions}</td>
                    <td className="right mono">{day.successes}</td>
                    <td className="right mono">{day.failures}</td>
                    <td className="right mono">{formatMinutes(day.minutesSaved)}</td>
                    <td>
                      <StatusBadge status={day.frozen ? 'valid' : 'pending'} />
                    </td>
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

/* -------------------------------------------------------------------------- */

function CurrentPlan(props: { subscription: BillingSubscription; usage: BillingUsage | null }): JSX.Element {
  const { subscription, usage } = props;
  const used = usage?.executions ?? 0;
  const share = subscription.includedExecutions === 0 ? 0 : Math.round((used / subscription.includedExecutions) * 100);

  return (
    <>
      <div className="stat-grid">
        <Stat
          label="Uw pakket"
          value={subscription.planName}
          hint={`${formatEuro(subscription.monthlyPriceEur)} per maand`}
        />
        <Stat
          label="Uitgevoerd deze periode"
          value={String(used)}
          hint={`${subscription.includedExecutions} inbegrepen · ${share}% gebruikt`}
        />
        <Stat
          label="Meerverbruik"
          value={formatEuro(usage?.estimatedOverageEur ?? 0)}
          hint={
            (usage?.overageExecutions ?? 0) === 0
              ? 'binnen uw pakket'
              : `${usage?.overageExecutions} executies boven het pakket`
          }
        />
        <Stat
          label="Schatting deze periode"
          value={formatEuro(usage?.estimatedTotalEur ?? subscription.monthlyPriceEur)}
          hint="abonnement plus meerverbruik tot nu toe"
        />
      </div>

      <Card title="Abonnement" subtitle={STATUS_HINT[subscription.status] ?? subscription.status}>
        <div className="row wrap" style={{ gap: 24 }}>
          <div>
            <div className="stat-label">Status</div>
            <StatusBadge status={subscription.status === 'active' ? 'active' : subscription.status} />
          </div>
          <div>
            <div className="stat-label">Periode</div>
            <div className="mono small">
              {formatDateTime(subscription.currentPeriodStart)} — {formatDateTime(subscription.currentPeriodEnd)}
            </div>
          </div>
          <div>
            <div className="stat-label">Workflows</div>
            <div className="mono small">{subscription.maxWorkflows ?? 'onbeperkt'}</div>
          </div>
          <div>
            <div className="stat-label">Gebruikers</div>
            <div className="mono small">{subscription.maxUsers ?? 'onbeperkt'}</div>
          </div>
        </div>

        {subscription.trialEndsAt !== null && (
          <p className="small muted" style={{ marginBottom: 0 }}>
            De proefperiode loopt tot {formatDateTime(subscription.trialEndsAt)}.
          </p>
        )}
        {subscription.cancelAtPeriodEnd && (
          <p className="small" style={{ color: 'var(--warn)', marginBottom: 0 }}>
            Dit abonnement stopt aan het einde van de lopende periode.
          </p>
        )}
      </Card>
    </>
  );
}

function PlanTile(props: {
  plan: BillingPlan;
  current: boolean;
  disabled: boolean;
  busy: boolean;
  onChoose: () => void;
}): JSX.Element {
  const { plan } = props;

  return (
    <article className="tile">
      <div className="tile-head">
        <div className="tile-title">
          <strong>{plan.name}</strong>
          <span>{formatEuro(plan.monthlyPriceEur)} per maand</span>
        </div>
        {props.current && <span className="badge ok">huidig pakket</span>}
      </div>

      <p className="tile-note">{plan.description}</p>

      <ul className="plan-features">
        <li>{plan.includedExecutions.toLocaleString('nl-NL')} uitvoeringen inbegrepen</li>
        <li>daarna {formatEuro(plan.overagePriceEur)} per uitvoering</li>
        <li>{plan.maxWorkflows === null ? 'onbeperkt workflows' : `${plan.maxWorkflows} workflows`}</li>
        <li>{plan.maxUsers === null ? 'onbeperkt gebruikers' : `${plan.maxUsers} gebruikers`}</li>
        {plan.features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>

      <div className="tile-actions">
        <button
          type="button"
          className={props.current ? 'btn small' : 'btn small primary'}
          disabled={props.disabled || props.busy}
          onClick={props.onChoose}
        >
          {props.busy ? <Spinner /> : props.current ? 'Verlengen of wijzigen' : 'Dit pakket kiezen'}
        </button>
      </div>
    </article>
  );
}
