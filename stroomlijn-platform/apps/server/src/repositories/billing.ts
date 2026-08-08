import type { Tx } from '../db/pool.js';

/**
 * Abonnementen, verbruik en facturatiegebeurtenissen.
 *
 * De rode draad: **tellen en factureren zijn gescheiden**. Wat er gedraaid is,
 * weten wij; of het betaald is, weet Stripe. Deze laag houdt die twee uit
 * elkaar, zodat een storing bij Stripe nooit betekent dat verbruik verloren
 * gaat — en een fout in onze telling nooit stilletjes een factuur bijstelt die
 * al verstuurd is.
 */

export interface PlanRow {
  id: string;
  code: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  included_executions: number;
  overage_price_cents: number;
  max_workflows: number | null;
  max_users: number | null;
  stripe_price_id: string | null;
  stripe_metered_price_id: string | null;
  features: unknown;
  active: boolean;
  sort_order: number;
}

export async function listPlans(tx: Tx, includeInactive = false): Promise<readonly PlanRow[]> {
  return tx.query<PlanRow>(
    `SELECT * FROM plans WHERE ($1::boolean OR active) ORDER BY sort_order, monthly_price_cents`,
    [includeInactive],
  );
}

export async function getPlanByCode(tx: Tx, code: string): Promise<PlanRow | undefined> {
  return tx.queryOne<PlanRow>('SELECT * FROM plans WHERE code = $1', [code]);
}

export async function getPlanById(tx: Tx, id: string): Promise<PlanRow | undefined> {
  return tx.queryOne<PlanRow>('SELECT * FROM plans WHERE id = $1', [id]);
}

/* -------------------------------------------------------------------------- */
/*  Abonnementen                                                               */
/* -------------------------------------------------------------------------- */

export interface SubscriptionRow {
  id: string;
  tenant_id: string;
  plan_id: string;
  status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_metered_item_id: string | null;
  current_period_start: Date | null;
  current_period_end: Date | null;
  trial_ends_at: Date | null;
  cancel_at_period_end: boolean;
  canceled_at: Date | null;
}

export interface SubscriptionWithPlan extends SubscriptionRow {
  plan_code: string;
  plan_name: string;
  monthly_price_cents: number;
  included_executions: number;
  overage_price_cents: number;
  max_workflows: number | null;
  max_users: number | null;
}

export async function getSubscription(tx: Tx, tenantId: string): Promise<SubscriptionWithPlan | undefined> {
  return tx.queryOne<SubscriptionWithPlan>(
    `SELECT s.*, p.code AS plan_code, p.name AS plan_name, p.monthly_price_cents,
            p.included_executions, p.overage_price_cents, p.max_workflows, p.max_users
       FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id
      WHERE s.tenant_id = $1 AND s.status <> 'canceled'`,
    [tenantId],
  );
}

/** Zet of werkt het abonnement van een tenant bij. Eén levend per tenant. */
export async function upsertSubscription(
  tx: Tx,
  input: {
    tenantId: string;
    planId: string;
    status: string;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    stripeMeteredItemId?: string | null;
    currentPeriodStart?: Date | null;
    currentPeriodEnd?: Date | null;
    trialEndsAt?: Date | null;
    cancelAtPeriodEnd?: boolean;
  },
): Promise<SubscriptionRow> {
  const row = await tx.queryOne<SubscriptionRow>(
    `INSERT INTO subscriptions
       (tenant_id, plan_id, status, stripe_customer_id, stripe_subscription_id, stripe_metered_item_id,
        current_period_start, current_period_end, trial_ends_at, cancel_at_period_end)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10, false))
     ON CONFLICT (tenant_id) WHERE status <> 'canceled' DO UPDATE
        SET plan_id                = EXCLUDED.plan_id,
            status                 = EXCLUDED.status,
            -- COALESCE: een gedeeltelijke update mag bestaande Stripe-id's niet
            -- wissen. Webhooks leveren lang niet altijd alle velden.
            stripe_customer_id     = COALESCE(EXCLUDED.stripe_customer_id, subscriptions.stripe_customer_id),
            stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, subscriptions.stripe_subscription_id),
            stripe_metered_item_id = COALESCE(EXCLUDED.stripe_metered_item_id, subscriptions.stripe_metered_item_id),
            current_period_start   = COALESCE(EXCLUDED.current_period_start, subscriptions.current_period_start),
            current_period_end     = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
            trial_ends_at          = COALESCE(EXCLUDED.trial_ends_at, subscriptions.trial_ends_at),
            cancel_at_period_end   = EXCLUDED.cancel_at_period_end,
            canceled_at            = CASE WHEN EXCLUDED.status = 'canceled' THEN now() ELSE NULL END,
            updated_at             = now()
     RETURNING *`,
    [
      input.tenantId,
      input.planId,
      input.status,
      input.stripeCustomerId ?? null,
      input.stripeSubscriptionId ?? null,
      input.stripeMeteredItemId ?? null,
      input.currentPeriodStart ?? null,
      input.currentPeriodEnd ?? null,
      input.trialEndsAt ?? null,
      input.cancelAtPeriodEnd ?? null,
    ],
  );
  if (row === undefined) throw new Error('Abonnement opslaan leverde geen rij op');
  return row;
}

/**
 * Zoekt de tenant bij een Stripe-klant. Draait buiten tenant-context: een
 * webhook van Stripe brengt geen tenant mee, net als een webhook van een
 * leverancier.
 */
export async function findTenantByStripeCustomer(tx: Tx, stripeCustomerId: string): Promise<string | undefined> {
  const row = await tx.queryOne<{ tenant_id: string }>(
    'SELECT tenant_id FROM subscriptions WHERE stripe_customer_id = $1 ORDER BY created_at DESC LIMIT 1',
    [stripeCustomerId],
  );
  return row?.tenant_id;
}

/* -------------------------------------------------------------------------- */
/*  Verbruik                                                                   */
/* -------------------------------------------------------------------------- */

export interface UsageDayRow {
  tenant_id: string;
  day: string;
  executions: number;
  successes: number;
  failures: number;
  minutes_saved: string;
  frozen_at: Date | null;
  reported_at: Date | null;
}

/**
 * Sluit één dag af voor één tenant.
 *
 * Idempotent, en dat is hier het belangrijkste: de scheduler mag hier vaker
 * langskomen — na een herstart, na een gemiste nacht — zonder dat een reeds
 * bevroren dag verandert. De `WHERE usage_daily.frozen_at IS NULL` in de
 * conflictafhandeling is precies die grendel: op een afgesloten dag kan al
 * gefactureerd zijn, en dan is bijstellen erger dan een verkeerd getal.
 */
export async function freezeUsageDay(
  tx: Tx,
  input: { tenantId: string; day: string },
): Promise<UsageDayRow | undefined> {
  return tx.queryOne<UsageDayRow>(
    `WITH gemeten AS (
       SELECT count(*)::int AS executions,
              count(*) FILTER (WHERE e.status = 'success')::int AS successes,
              count(*) FILTER (WHERE e.status = 'error')::int AS failures,
              COALESCE(SUM(CASE WHEN e.status = 'success' THEN w.minutes_saved_per_run ELSE 0 END), 0) AS minutes_saved
         FROM executions e
         LEFT JOIN workflows w ON w.id = e.workflow_id
        WHERE e.tenant_id = $1
          AND e.started_at >= $2::date
          AND e.started_at <  ($2::date + INTERVAL '1 day')
     )
     INSERT INTO usage_daily (tenant_id, day, executions, successes, failures, minutes_saved, frozen_at)
     SELECT $1, $2::date, executions, successes, failures, minutes_saved, now() FROM gemeten
     ON CONFLICT (tenant_id, day) DO UPDATE
        SET executions    = EXCLUDED.executions,
            successes     = EXCLUDED.successes,
            failures      = EXCLUDED.failures,
            minutes_saved = EXCLUDED.minutes_saved,
            frozen_at     = now(),
            updated_at    = now()
      WHERE usage_daily.frozen_at IS NULL
     RETURNING *`,
    [input.tenantId, input.day],
  );
}

/** Bevroren dagen die nog niet bij Stripe gemeld zijn. */
export async function listUnreportedUsage(
  tx: Tx,
  limit = 500,
): Promise<
  readonly {
    tenant_id: string;
    day: string;
    executions: number;
    stripe_customer_id: string | null;
    stripe_metered_item_id: string | null;
    status: string;
  }[]
> {
  return tx.query(
    `SELECT u.tenant_id, u.day::text AS day, u.executions,
            s.stripe_customer_id, s.stripe_metered_item_id, s.status
       FROM usage_daily u
       JOIN subscriptions s ON s.tenant_id = u.tenant_id AND s.status <> 'canceled'
      WHERE u.frozen_at IS NOT NULL
        AND u.reported_at IS NULL
        AND s.stripe_subscription_id IS NOT NULL
      ORDER BY u.day
      LIMIT $1`,
    [limit],
  );
}

export async function markUsageReported(
  tx: Tx,
  input: { tenantId: string; day: string; stripeUsageRecordId: string | null },
): Promise<void> {
  await tx.execute(
    `UPDATE usage_daily
        SET reported_at = now(), stripe_usage_record_id = $3, updated_at = now()
      WHERE tenant_id = $1 AND day = $2::date`,
    [input.tenantId, input.day, input.stripeUsageRecordId],
  );
}

/** Verbruik van de lopende maand, voor het dashboard. */
export async function usageThisPeriod(
  tx: Tx,
  input: { tenantId: string; since: Date },
): Promise<{ executions: number; successes: number; failures: number; minutes_saved: string }> {
  const row = await tx.queryOne<{ executions: string; successes: string; failures: string; minutes_saved: string }>(
    `SELECT COALESCE(SUM(executions), 0)::text AS executions,
            COALESCE(SUM(successes), 0)::text AS successes,
            COALESCE(SUM(failures), 0)::text AS failures,
            COALESCE(SUM(minutes_saved), 0)::text AS minutes_saved
       FROM usage_daily
      WHERE tenant_id = $1 AND day >= $2::date`,
    [input.tenantId, input.since],
  );
  return {
    executions: Number(row?.executions ?? '0'),
    successes: Number(row?.successes ?? '0'),
    failures: Number(row?.failures ?? '0'),
    minutes_saved: row?.minutes_saved ?? '0',
  };
}

export async function listUsageDays(tx: Tx, tenantId: string, limit: number): Promise<readonly UsageDayRow[]> {
  // Kolommen expliciet, niet `*` plus een alias: twee uitvoerkolommen die
  // allebei `day` heten maken `ORDER BY day` dubbelzinnig, en dat is een fout
  // die pas bij de eerste echte aanroep opduikt.
  return tx.query<UsageDayRow>(
    `SELECT tenant_id, day::text AS day, executions, successes, failures,
            minutes_saved, frozen_at, reported_at
       FROM usage_daily
      WHERE tenant_id = $1
      ORDER BY usage_daily.day DESC
      LIMIT $2`,
    [tenantId, limit],
  );
}

/* -------------------------------------------------------------------------- */
/*  Gebeurtenissen van Stripe                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Legt een binnengekomen event vast.
 *
 * Levert `undefined` wanneer dit event al bestond — dát is de idempotentie.
 * Stripe levert bij twijfel opnieuw, en zonder deze controle zou een betaling
 * twee keer verwerkt worden. Vastleggen gebeurt dus vóór het verwerken.
 */
export async function recordBillingEvent(
  tx: Tx,
  input: { tenantId: string | null; stripeEventId: string; type: string; payload: unknown },
): Promise<{ id: string } | undefined> {
  return tx.queryOne<{ id: string }>(
    `INSERT INTO billing_events (tenant_id, stripe_event_id, type, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (stripe_event_id) DO NOTHING
     RETURNING id`,
    [input.tenantId, input.stripeEventId, input.type, JSON.stringify(input.payload)],
  );
}

export async function markBillingEventProcessed(
  tx: Tx,
  input: { id: string; tenantId: string | null; error: string | null },
): Promise<void> {
  await tx.execute(
    'UPDATE billing_events SET processed_at = now(), tenant_id = COALESCE($2, tenant_id), error = $3 WHERE id = $1',
    [input.id, input.tenantId, input.error],
  );
}

export async function listBillingEvents(tx: Tx, tenantId: string, limit: number): Promise<readonly Record<string, unknown>[]> {
  return tx.query(
    `SELECT id, type, received_at, processed_at, error
       FROM billing_events WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT $2`,
    [tenantId, limit],
  );
}

/** Alle tenants met een levend abonnement; de scheduler loopt hierlangs. */
export async function listBillableTenants(tx: Tx): Promise<readonly { tenant_id: string }[]> {
  return tx.query<{ tenant_id: string }>(
    `SELECT t.id AS tenant_id
       FROM tenants t
      WHERE t.status = 'active'
      ORDER BY t.created_at`,
  );
}
