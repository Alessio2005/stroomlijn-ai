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
import { Section, Empty, Spinner, Metric, StatusBadge, formatDateTime, formatEuro, formatMinutes } from '../components/ui.js';
import { EXTERNAL_LINK, SITE } from '../site.js';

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
      <Section title="Abonnement">
        <Spinner />
      </Section>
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
          <p>
            U ziet hieronder wel uw verbruik en wat elk pakket omvat, maar zelf een pakket afsluiten kan pas als
            Stroomlijn de betaalkoppeling heeft ingericht. De geldende bedragen staan op{' '}
            <a href={SITE.prijzen} {...EXTERNAL_LINK}>
              de prijzenpagina
            </a>
            ; neem contact op en wij zetten het voor u klaar.
          </p>
        </div>
      )}

      {subscription === null ? (
        <Section title="Nog geen pakket gekozen" subtitle="Kies hieronder wat bij uw gebruik past">
          <p>
            U kunt het platform nu al gebruiken. Zodra u een pakket kiest, gaat het verbruik van deze maand mee in de
            eerste factuur.
          </p>
        </Section>
      ) : (
        <CurrentPlan subscription={subscription} usage={period} />
      )}

      <Section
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
        {/*
          Eén uitgelicht pakket, en niet drie concurrerende blauwe knoppen.
          Drie even zware oproepen naast elkaar is geen keuze aanbieden maar de
          keuze teruggeven; het middelste pakket is wat de meeste klanten
          nemen, en dat mag het scherm zeggen. Heeft iemand al een pakket, dan
          is er niets meer uit te lichten en verdwijnt de nadruk.
        */}
        <div className="tile-grid tile-grid--plans">
          {rows.map((plan, index) => (
            <PlanTile
              key={plan.code}
              plan={plan}
              current={subscription?.planCode === plan.code}
              featured={subscription === null && rows.length > 2 && index === 1}
              checkoutAvailable={billingEnabled}
              disabled={checkout.isPending}
              busy={checkout.isPending && checkout.variables === plan.code}
              onChoose={() => checkout.mutate(plan.code)}
            />
          ))}
        </div>
      </Section>

      <Section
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
      </Section>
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
      <div className="metric-row">
        <Metric
          label="Uw pakket"
          value={subscription.planName}
          hint={`${formatEuro(subscription.monthlyPriceEur)} per maand`}
        />
        <Metric
          label="Uitgevoerd deze periode"
          value={String(used)}
          hint={`${subscription.includedExecutions} inbegrepen · ${share}% gebruikt`}
        />
        <Metric
          label="Meerverbruik"
          value={formatEuro(usage?.estimatedOverageEur ?? 0)}
          hint={
            (usage?.overageExecutions ?? 0) === 0
              ? 'binnen uw pakket'
              : `${usage?.overageExecutions} executies boven het pakket`
          }
        />
        <Metric
          label="Schatting deze periode"
          value={formatEuro(usage?.estimatedTotalEur ?? subscription.monthlyPriceEur)}
          hint="abonnement plus meerverbruik tot nu toe"
        />
      </div>

      {/*
        Het verbruik als balk, en niet alleen als getal.
        "2.450 van 10.000" laat zich lezen; het laat zich niet zíen. De balk
        beantwoordt de vraag waar iemand het scherm voor opent — haal ik het
        deze maand — in één blik, en kleurt pas mee zodra het antwoord nee
        dreigt te worden.
      */}
      <Section
        title="Verbruik deze periode"
        subtitle={
          subscription.currentPeriodEnd === null
            ? 'Uitvoeringen binnen uw pakket'
            : `Deze periode loopt tot ${formatDateTime(subscription.currentPeriodEnd)}`
        }
      >
        <div className="row spread spaced">
          <strong className="tabular">
            {used.toLocaleString('nl-NL')} / {subscription.includedExecutions.toLocaleString('nl-NL')} uitvoeringen
          </strong>
          <span className="small subtle tabular">{share}% gebruikt</span>
        </div>
        <div
          className={`usage-bar${share >= 100 ? ' danger' : share >= 80 ? ' warn' : ''}`}
          role="progressbar"
          aria-valuenow={Math.min(share, 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${share} procent van de inbegrepen uitvoeringen gebruikt`}
        >
          {/* De breedte is een uitgerekend percentage en kan daarom per
              definitie niet in een stylesheet staan; de stijlbewaker kent deze
              uitzondering, net als voor de voortgangsbalk van "Aan de slag". */}
          <span style={{ width: `${Math.min(share, 100)}%` }} />
        </div>
        <p className="field-hint">
          {share >= 100
            ? `U zit ${(used - subscription.includedExecutions).toLocaleString('nl-NL')} uitvoeringen boven het pakket. Dat wordt als meerverbruik gefactureerd.`
            : `Er zijn nog ${(subscription.includedExecutions - used).toLocaleString('nl-NL')} uitvoeringen over binnen uw pakket.`}
        </p>
      </Section>

      <Section title="Abonnement" subtitle={STATUS_HINT[subscription.status] ?? subscription.status}>
        <div className="row wrap">
          <div>
            <div className="metric-label">Status</div>
            <StatusBadge status={subscription.status === 'active' ? 'active' : subscription.status} />
          </div>
          <div>
            <div className="metric-label">Periode</div>
            <div className="mono small">
              {formatDateTime(subscription.currentPeriodStart)} — {formatDateTime(subscription.currentPeriodEnd)}
            </div>
          </div>
          <div>
            <div className="metric-label">Workflows</div>
            <div className="mono small">{subscription.maxWorkflows ?? 'onbeperkt'}</div>
          </div>
          <div>
            <div className="metric-label">Gebruikers</div>
            <div className="mono small">{subscription.maxUsers ?? 'onbeperkt'}</div>
          </div>
        </div>

        {subscription.trialEndsAt !== null && (
          <p className="small muted">
            De proefperiode loopt tot {formatDateTime(subscription.trialEndsAt)}.
          </p>
        )}
        {subscription.cancelAtPeriodEnd && (
          <p className="small tone-warn">
            Dit abonnement stopt aan het einde van de lopende periode.
          </p>
        )}
      </Section>
    </>
  );
}

function PlanTile(props: {
  plan: BillingPlan;
  current: boolean;
  featured?: boolean;
  /** Staat de betaalkoppeling klaar? Zo nee, dan wijst de knop naar de site. */
  checkoutAvailable: boolean;
  disabled: boolean;
  busy: boolean;
  onChoose: () => void;
}): JSX.Element {
  const { plan } = props;

  return (
    <article className={`tile${props.featured === true ? ' featured' : ''}`}>
      {props.featured === true && <span className="tile-flag">Meest gekozen</span>}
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
        {/* Alleen het uitgelichte pakket krijgt de blauwe knop. De andere twee
            zijn evengoed te kiezen, maar ze schreeuwen niet mee. */}
        {props.checkoutAvailable ? (
          <button
            type="button"
            className={props.featured === true ? 'btn block primary' : 'btn block'}
            disabled={props.disabled || props.busy}
            onClick={props.onChoose}
         >
            {props.busy ? <Spinner /> : props.current ? 'Verlengen of wijzigen' : 'Dit pakket kiezen'}
          </button>
        ) : (
          /*
           * Zonder betaalkoppeling was dit een uitgeschakelde knop: drie grijze
           * vlakken die er uitzien als een keuze en niets doen. Een klant die
           * wil kopen liep daar dood.
           *
           * Nu wijst hij naar de prijzenpagina van de site. Dat is niet alleen
           * een uitweg maar ook de juiste bron: de bedragen hierboven komen uit
           * `004_billing.sql` en zijn de opgevolgde prijsstelling (DEC-002),
           * terwijl de site de geldende noemt (DEC-013). Zolang die twee niet
           * gelijkgetrokken zijn, hoort de knop naar de plek te gaan waar het
           * bedrag klopt — en niet naar een afrekening die het niet doet.
           */
          <a
            className={props.featured === true ? 'btn block primary' : 'btn block'}
            href={SITE.prijzen}
            {...EXTERNAL_LINK}
         >
            Bekijk dit pakket op {SITE.label}
          </a>
        )}
      </div>
    </article>
  );
}
