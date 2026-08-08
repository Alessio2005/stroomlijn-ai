import { STRIPE_WEBHOOK_SPEC, verifyWebhookSignature } from '@stroomlijn/connectors';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, parseLimit, requireString } from '../http/validate.js';
import { authOf, requireAuth, requireRole } from '../auth/context.js';
import { mapSubscriptionStatus, parseSubscription } from '../billing/stripe.js';
import { captureError } from '../observability/sentry.js';
import { getTenant, getUser, writeAudit } from '../repositories/identity.js';
import {
  findTenantByStripeCustomer,
  getPlanByCode,
  getSubscription,
  listBillingEvents,
  listPlans,
  listUsageDays,
  markBillingEventProcessed,
  recordBillingEvent,
  upsertSubscription,
  usageThisPeriod,
  type PlanRow,
} from '../repositories/billing.js';
import type { Services } from '../services.js';

/**
 * Facturatie.
 *
 * De taakverdeling: **wij tellen, Stripe int.** Het verbruik komt uit onze eigen
 * executies en wordt door de scheduler bevroren; Stripe weet of er betaald is
 * en meldt dat via webhooks. Die scheiding maakt dat een storing aan de ene
 * kant nooit de andere kant corrumpeert.
 *
 * De webhook hieronder volgt hetzelfde patroon als de webhook-ingress voor
 * leveranciers: handtekening over de ruwe bytes, vastleggen vóór verwerken, en
 * idempotentie op het id dat de afzender meestuurt.
 */

/** Wat een klant van een pakket te zien krijgt. */
function presentPlan(plan: PlanRow): Record<string, unknown> {
  return {
    code: plan.code,
    name: plan.name,
    description: plan.description,
    monthlyPriceEur: plan.monthly_price_cents / 100,
    includedExecutions: plan.included_executions,
    overagePriceEur: plan.overage_price_cents / 100,
    maxWorkflows: plan.max_workflows,
    maxUsers: plan.max_users,
    features: plan.features,
  };
}

export function registerBillingRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, stripe, scheduler, authenticator } = services;

  app.get('/api/billing/plans', {
    preHandler: requireAuth(authenticator),
    handler: async () => {
      const plans = await database.withSystem((tx) => listPlans(tx));
      return { plans: plans.map(presentPlan), billingEnabled: stripe !== undefined };
    },
  });

  /**
   * Het abonnement van deze klant, met het verbruik van de lopende periode.
   *
   * De schatting van de meerkosten staat er bewust bij: een klant hoort niet
   * aan het eind van de maand verrast te worden door een bedrag dat hij
   * onderweg had kunnen zien aankomen.
   */
  app.get('/api/billing/subscription', {
    preHandler: requireAuth(authenticator),
    handler: async (request) => {
      const auth = authOf(request);
      return database.withTenant(auth.tenantId, async (tx) => {
        const subscription = await getSubscription(tx, auth.tenantId);
        if (subscription === undefined) {
          return { subscription: null, usage: null, billingEnabled: stripe !== undefined };
        }

        const periodStart = subscription.current_period_start ?? startOfMonth(new Date());
        const usage = await usageThisPeriod(tx, { tenantId: auth.tenantId, since: periodStart });

        const overageExecutions = Math.max(0, usage.executions - subscription.included_executions);
        return {
          billingEnabled: stripe !== undefined,
          subscription: {
            planCode: subscription.plan_code,
            planName: subscription.plan_name,
            status: subscription.status,
            monthlyPriceEur: subscription.monthly_price_cents / 100,
            includedExecutions: subscription.included_executions,
            currentPeriodStart: subscription.current_period_start,
            currentPeriodEnd: subscription.current_period_end,
            trialEndsAt: subscription.trial_ends_at,
            cancelAtPeriodEnd: subscription.cancel_at_period_end,
            maxWorkflows: subscription.max_workflows,
            maxUsers: subscription.max_users,
          },
          usage: {
            executions: usage.executions,
            successes: usage.successes,
            failures: usage.failures,
            minutesSaved: Number(usage.minutes_saved),
            overageExecutions,
            estimatedOverageEur: Number(((overageExecutions * subscription.overage_price_cents) / 100).toFixed(2)),
            estimatedTotalEur: Number(
              ((subscription.monthly_price_cents + overageExecutions * subscription.overage_price_cents) / 100).toFixed(2),
            ),
          },
        };
      });
    },
  });

  app.get('/api/billing/usage', {
    preHandler: requireAuth(authenticator, 'executions:read'),
    handler: async (request) => {
      const auth = authOf(request);
      const limit = parseLimit((request.query as { limit?: unknown }).limit, 60, 400);
      const rows = await database.withTenant(auth.tenantId, (tx) => listUsageDays(tx, auth.tenantId, limit));
      return rows.map((row) => ({
        day: row.day,
        executions: row.executions,
        successes: row.successes,
        failures: row.failures,
        minutesSaved: Number(row.minutes_saved),
        // Een bevroren dag is definitief; dat mag de klant zien, want daarop
        // wordt gefactureerd.
        frozen: row.frozen_at !== null,
        reported: row.reported_at !== null,
      }));
    },
  });

  app.get('/api/billing/events', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      const limit = parseLimit((request.query as { limit?: unknown }).limit, 50, 200);
      return database.withTenant(auth.tenantId, (tx) => listBillingEvents(tx, auth.tenantId, limit));
    },
  });

  /* ---------------------------- Afsluiten en beheren ------------------------ */

  app.post('/api/billing/checkout', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      if (stripe === undefined) throw new ApiError(503, 'not_configured', 'Facturatie is op dit platform niet ingericht');

      const body = asObject(request.body);
      const planCode = requireString(body, 'planCode', { maxLength: 40 });

      const context = await database.withTenant(auth.tenantId, async (tx) => {
        const plan = await getPlanByCode(tx, planCode);
        if (plan === undefined || !plan.active) throw ApiError.notFound('Dit pakket bestaat niet');
        if (plan.stripe_price_id === null) {
          throw new ApiError(503, 'not_configured', `Voor "${plan.name}" is nog geen Stripe-prijs ingesteld`);
        }
        const tenant = await getTenant(tx, auth.tenantId);
        const user = auth.actorType === 'user' ? await getUser(tx, auth.actorId) : undefined;
        const existing = await getSubscription(tx, auth.tenantId);
        return { plan, tenant, user, existing };
      });

      // Eén Stripe-klant per tenant, hergebruikt bij een pakketwissel. Anders
      // krijgt dezelfde klant twee klantnummers en twee facturenstromen.
      let customerId = context.existing?.stripe_customer_id ?? null;
      if (customerId === null) {
        const created = await stripe.createCustomer({
          email: context.user?.email ?? `facturatie+${auth.tenantId}@stroomlijn.ai`,
          name: context.tenant?.name ?? 'Stroomlijn-klant',
          tenantId: auth.tenantId,
        });
        customerId = created.id;
        await database.withTenant(auth.tenantId, (tx) =>
          upsertSubscription(tx, {
            tenantId: auth.tenantId,
            planId: context.plan.id,
            status: context.existing?.status ?? 'trialing',
            stripeCustomerId: customerId,
          }),
        );
      }

      const session = await stripe.createCheckoutSession({
        customerId,
        priceId: context.plan.stripe_price_id as string,
        meteredPriceId: context.plan.stripe_metered_price_id ?? undefined,
        successUrl: `${config.dashboardUrl}/facturatie?status=gelukt`,
        cancelUrl: `${config.dashboardUrl}/facturatie?status=afgebroken`,
        tenantId: auth.tenantId,
      });

      await database.withTenant(auth.tenantId, (tx) =>
        writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'billing.checkout_started',
          subject: context.plan.code,
        }),
      );

      return { url: session.url };
    },
  });

  app.post('/api/billing/portal', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      if (stripe === undefined) throw new ApiError(503, 'not_configured', 'Facturatie is op dit platform niet ingericht');

      const subscription = await database.withTenant(auth.tenantId, (tx) => getSubscription(tx, auth.tenantId));
      if (subscription?.stripe_customer_id == null) {
        throw ApiError.conflict('Er is nog geen abonnement om te beheren');
      }

      const session = await stripe.createPortalSession({
        customerId: subscription.stripe_customer_id,
        returnUrl: `${config.dashboardUrl}/facturatie`,
      });
      return { url: session.url };
    },
  });

  /* --------------------------------- Webhook -------------------------------- */

  /**
   * Stripe's webhook.
   *
   * Zonder authenticatie, want Stripe kan die niet meesturen — de handtekening
   * ís de authenticatie. Het geheim is platformbreed en niet per tenant: dit
   * gaat over ónze Stripe-account, niet over die van een klant.
   */
  app.post('/api/billing/webhook', {
    config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      if (stripe === undefined || config.stripe === undefined) {
        return reply.code(503).send({ error: { code: 'not_configured', message: 'Facturatie staat uit' } });
      }

      const rawBody = request.rawBody ?? Buffer.alloc(0);
      const headers: Record<string, string | undefined> = {};
      for (const [key, value] of Object.entries(request.headers)) {
        headers[key] = Array.isArray(value) ? value[0] : value;
      }

      const verification = verifyWebhookSignature(STRIPE_WEBHOOK_SPEC, {
        rawBody,
        headers,
        secret: config.stripe.webhookSecret,
      });
      if (!verification.valid) {
        request.log.warn({ reason: verification.reason }, 'Stripe-webhook geweigerd');
        return reply.code(401).send({ error: { code: 'invalid_signature', message: 'Handtekening klopt niet' } });
      }

      let event: { id?: unknown; type?: unknown; data?: { object?: Record<string, unknown> } };
      try {
        event = JSON.parse(rawBody.toString('utf8')) as typeof event;
      } catch {
        return reply.code(400).send({ error: { code: 'invalid_body', message: 'Geen geldige JSON' } });
      }

      const eventId = typeof event.id === 'string' ? event.id : '';
      const type = typeof event.type === 'string' ? event.type : '';
      if (eventId === '' || type === '') {
        return reply.code(400).send({ error: { code: 'invalid_body', message: 'Event mist id of type' } });
      }

      const object = event.data?.object ?? {};
      const customerId = readCustomerId(object);
      const tenantId =
        customerId === null
          ? null
          : ((await database.withSystem((tx) => findTenantByStripeCustomer(tx, customerId))) ?? null);

      // Vastleggen vóór verwerken: dat is de idempotentie. Bestond het event
      // al, dan heeft Stripe opnieuw geleverd en is er niets te doen.
      const recorded = await database.withSystem((tx) =>
        recordBillingEvent(tx, { tenantId, stripeEventId: eventId, type, payload: event }),
      );
      if (recorded === undefined) {
        request.log.info({ eventId, type }, 'Stripe-event al verwerkt');
        return reply.code(200).send({ received: true, duplicate: true });
      }

      let failure: string | null = null;
      try {
        await handleEvent({ type, object, tenantId, services });
      } catch (error) {
        failure = (error as Error).message.slice(0, 500);
        request.log.error({ err: error, eventId, type }, 'verwerken van Stripe-event mislukte');
        captureError(error, { tenantId: tenantId ?? undefined, route: '/api/billing/webhook' });
      }

      await database.withSystem((tx) => markBillingEventProcessed(tx, { id: recorded.id, tenantId, error: failure }));

      // Altijd 200, ook bij een interne fout. Een 500 laat Stripe eindeloos
      // herhalen terwijl het event al is vastgelegd; wat misging staat in
      // `billing_events.error` en is daar op te lossen.
      return reply.code(200).send({ received: true });
    },
  });

  /* ------------------------------ Beheer (intern) --------------------------- */

  /**
   * De scheduler met de hand aftrappen.
   *
   * Achter het interne servicetoken, niet achter een klantrol: dit is
   * platformbeheer. Handig na een storing, en het is hoe de tests de nachtelijke
   * ronde nabootsen zonder een dag te wachten.
   */
  app.post('/internal/billing/run', {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const presented = request.headers['x-stroomlijn-internal-token'];
      const token = Array.isArray(presented) ? presented[0] : presented;
      if (typeof token !== 'string' || token !== config.internalToken) {
        throw ApiError.unauthorized('Ongeldig servicetoken');
      }
      return reply.send(await scheduler.runOnce());
    },
  });
}

/** Verwerkt één event. Buiten de route gehouden zodat het te overzien blijft. */
async function handleEvent(input: {
  type: string;
  object: Record<string, unknown>;
  tenantId: string | null;
  services: Services;
}): Promise<void> {
  const { type, object, services } = input;
  const { database } = services;

  // Bij een checkout komt de tenant uit `client_reference_id`; dan bestaat de
  // koppeling klant→tenant nog niet en is dit de enige aanwijzing.
  const tenantId =
    input.tenantId ??
    (typeof object['client_reference_id'] === 'string' ? object['client_reference_id'] : null) ??
    (typeof (object['metadata'] as Record<string, unknown> | undefined)?.['tenant_id'] === 'string'
      ? ((object['metadata'] as Record<string, unknown>)['tenant_id'] as string)
      : null);

  if (tenantId === null) {
    // Geen tenant te herleiden. Het event staat vastgelegd; verder niets doen
    // is beter dan gokken op wiens abonnement dit gaat.
    return;
  }

  switch (type) {
    case 'checkout.session.completed':
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const subscriptionId =
        typeof object['subscription'] === 'string' ? object['subscription'] : String(object['id'] ?? '');
      if (subscriptionId === '') return;

      // Het object uit de webhook kan onvolledig zijn; de bron opnieuw ophalen
      // is de enige manier om zeker te weten wat de stand nú is.
      const fresh =
        services.stripe === undefined
          ? parseSubscription(object)
          : await services.stripe.getSubscription(subscriptionId).catch(() => parseSubscription(object));

      await database.withTenant(tenantId, async (tx) => {
        const existing = await getSubscription(tx, tenantId);
        const planId = existing?.plan_id ?? (await getPlanByCode(tx, 'starter'))?.id;
        if (planId === undefined) return;

        await upsertSubscription(tx, {
          tenantId,
          planId,
          status: type === 'customer.subscription.deleted' ? 'canceled' : mapSubscriptionStatus(fresh.status),
          stripeCustomerId: fresh.customerId === '' ? null : fresh.customerId,
          stripeSubscriptionId: fresh.id === '' ? null : fresh.id,
          stripeMeteredItemId: fresh.meteredItemId,
          currentPeriodStart: fresh.currentPeriodStart,
          currentPeriodEnd: fresh.currentPeriodEnd,
          cancelAtPeriodEnd: fresh.cancelAtPeriodEnd,
        });
      });
      return;
    }

    case 'invoice.payment_failed': {
      // Niet meteen afsluiten: Stripe probeert het meerdere keren. Wel de status
      // zetten, zodat het dashboard het toont vóór de dienst stopt.
      await database.withTenant(tenantId, async (tx) => {
        const existing = await getSubscription(tx, tenantId);
        if (existing === undefined) return;
        await upsertSubscription(tx, { tenantId, planId: existing.plan_id, status: 'past_due' });
      });
      return;
    }

    case 'invoice.paid': {
      await database.withTenant(tenantId, async (tx) => {
        const existing = await getSubscription(tx, tenantId);
        if (existing === undefined || existing.status === 'canceled') return;
        await upsertSubscription(tx, { tenantId, planId: existing.plan_id, status: 'active' });
      });
      return;
    }

    default:
      // Stripe stuurt veel meer dan dit. Vastleggen is genoeg; wat we niet
      // begrijpen hoort geen gedrag te veroorzaken.
      return;
  }
}

function readCustomerId(object: Record<string, unknown>): string | null {
  const customer = object['customer'];
  if (typeof customer === 'string' && customer !== '') return customer;
  if (typeof customer === 'object' && customer !== null) {
    const id = (customer as Record<string, unknown>)['id'];
    if (typeof id === 'string') return id;
  }
  return null;
}

function startOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}
