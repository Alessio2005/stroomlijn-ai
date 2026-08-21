import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingScheduler, isoDay } from '../src/billing/scheduler.js';
import { toFormBody } from '../src/billing/stripe.js';
import { DATABASE_AVAILABLE, createTestContext, jsonResponse, type TestContext, type TestTenant } from './setup.js';

/**
 * Facturatie.
 *
 * Twee dingen mogen hier absoluut niet fout gaan, en daar gaan de meeste tests
 * over: een dag mag nooit twee keer geteld worden, en een afgesloten dag mag
 * nooit meer veranderen. Alles daaromheen is te herstellen; een factuur die
 * achteraf niet meer klopt met de administratie is dat niet.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

const WEBHOOK_SECRET = 'whsec_teststroomlijn';

/** Tekent een payload zoals Stripe dat doet: HMAC over "<t>.<body>". */
function stripeSignature(payload: string, secret = WEBHOOK_SECRET, at = new Date()): string {
  const timestamp = Math.floor(at.getTime() / 1000);
  const digest = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

suite('Facturatie', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let token: string;

  beforeAll(async () => {
    context = await createTestContext({
      stripe: {
        secretKey: 'sk_test_stroomlijn',
        webhookSecret: WEBHOOK_SECRET,
        meterEventName: 'stroomlijn_executies',
        usageMode: 'meter',
      },
    });
    tenant = await context.createTenant();
    token = await context.login(tenant);
  });

  afterAll(async () => {
    await context.close();
  });

  /** Zet executies neer op een bepaalde dag, zoals de motor dat zou doen. */
  async function seedExecutions(
    target: TestTenant,
    day: string,
    counts: { success: number; error: number },
  ): Promise<void> {
    await context.database.withTenant(target.id, async (tx) => {
      const workflow = await tx.queryOne<{ id: string }>(
        `INSERT INTO workflows (tenant_id, name, graph, minutes_saved_per_run, hourly_rate_eur)
         VALUES ($1, 'Factuurverwerking', $2::jsonb, 12, 60) RETURNING id`,
        [target.id, '{"version":1,"nodes":[],"edges":[]}'],
      );
      for (let index = 0; index < counts.success + counts.error; index += 1) {
        await tx.execute(
          `INSERT INTO executions (tenant_id, workflow_id, status, mode, source, started_at)
           VALUES ($1, $2, $3, 'webhook', 'test', ($4::date + INTERVAL '9 hours'))`,
          [target.id, workflow?.id, index < counts.success ? 'success' : 'error', day],
        );
      }
    });
  }

  function schedulerAt(now: Date): BillingScheduler {
    return new BillingScheduler({
      database: context.database,
      stripe: context.services.stripe,
      meterEventName: 'stroomlijn_executies',
      now: () => now,
    });
  }

  describe('Pakketten', () => {
    it('levert de catalogus met bedragen in euro', async () => {
      const response = await context.app.inject({
        method: 'GET',
        url: '/api/billing/plans',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(200);
      const { plans, billingEnabled } = JSON.parse(response.body) as {
        plans: { code: string; monthlyPriceEur: number; includedExecutions: number }[];
        billingEnabled: boolean;
      };
      expect(billingEnabled).toBe(true);
      expect(plans.map((plan) => plan.code)).toEqual(['starter', 'groei', 'schaal']);
      // Centen in de database, euro's naar buiten — nooit floats in de opslag.
      // Het bedrag komt uit 012_pricing_dec013.sql en hoort gelijk te zijn aan
      // wat /prijzen op de site noemt; liepen die uit elkaar, dan zag een klant
      // hier een ander bedrag dan waarop hij binnenkwam.
      expect(plans[0]?.monthlyPriceEur).toBe(99);
      expect(plans[1]?.includedExecutions).toBe(10_000);
    });
  });

  describe('Dagrollup', () => {
    it('telt de executies van een afgelopen dag en bevriest ze', async () => {
      const eigen = await context.createTenant();
      const gisteren = isoDay(new Date(Date.now() - 86_400_000));
      await seedExecutions(eigen, gisteren, { success: 7, error: 2 });

      const report = await schedulerAt(new Date()).runOnce();
      expect(report.skipped).toBe(false);
      expect(report.errors).toEqual([]);

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ executions: number; successes: number; failures: number; minutes_saved: string; frozen_at: Date }>(
          'SELECT executions, successes, failures, minutes_saved, frozen_at FROM usage_daily WHERE tenant_id = $1 AND day = $2::date',
          [eigen.id, gisteren],
        ),
      );

      expect(row?.executions).toBe(9);
      expect(row?.successes).toBe(7);
      expect(row?.failures).toBe(2);
      // Alleen geslaagde runs besparen tijd: 7 × 12 minuten.
      expect(Number(row?.minutes_saved)).toBe(84);
      expect(row?.frozen_at).not.toBeNull();
    });

    it('laat een bevroren dag ongemoeid, ook als er later executies bijkomen', async () => {
      const eigen = await context.createTenant();
      const gisteren = isoDay(new Date(Date.now() - 86_400_000));
      await seedExecutions(eigen, gisteren, { success: 3, error: 0 });

      await schedulerAt(new Date()).runOnce();

      // Een nagekomen executie op een al afgesloten dag. Dat mag de telling
      // niet meer veranderen: er kan al op gefactureerd zijn.
      await seedExecutions(eigen, gisteren, { success: 5, error: 0 });
      await schedulerAt(new Date()).runOnce();

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ executions: number }>(
          'SELECT executions FROM usage_daily WHERE tenant_id = $1 AND day = $2::date',
          [eigen.id, gisteren],
        ),
      );
      expect(row?.executions).toBe(3);
    });

    it('haalt een gemiste nacht in door terug te kijken', async () => {
      const eigen = await context.createTenant();
      const vierDagenTerug = isoDay(new Date(Date.now() - 4 * 86_400_000));
      await seedExecutions(eigen, vierDagenTerug, { success: 4, error: 1 });

      await schedulerAt(new Date()).runOnce();

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ executions: number }>(
          'SELECT executions FROM usage_daily WHERE tenant_id = $1 AND day = $2::date',
          [eigen.id, vierDagenTerug],
        ),
      );
      expect(row?.executions).toBe(5);
    });

    it('sluit de dag van vandaag niet af', async () => {
      const eigen = await context.createTenant();
      const vandaag = isoDay(new Date());
      await seedExecutions(eigen, vandaag, { success: 2, error: 0 });

      await schedulerAt(new Date()).runOnce();

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ day: string }>('SELECT day::text AS day FROM usage_daily WHERE tenant_id = $1 AND day = $2::date', [
          eigen.id,
          vandaag,
        ]),
      );
      // Een halve dag bevriezen betekent dat de rest nooit gefactureerd wordt.
      expect(row).toBeUndefined();
    });
  });

  describe('Verbruik en meerkosten', () => {
    it('rekent de meerkosten voor boven het inbegrepen aantal', async () => {
      const eigen = await context.createTenant();
      const eigenToken = await context.login(eigen);

      await context.database.withTenant(eigen.id, async (tx) => {
        const plan = await tx.queryOne<{ id: string }>("SELECT id FROM plans WHERE code = 'starter'");
        await tx.execute(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, current_period_start, current_period_end)
           VALUES ($1, $2, 'active', now() - INTERVAL '5 days', now() + INTERVAL '25 days')`,
          [eigen.id, plan?.id],
        );
        // Starter heeft 2.000 inbegrepen; 2.300 gebruikt betekent 300 × €0,05.
        await tx.execute(
          `INSERT INTO usage_daily (tenant_id, day, executions, successes, minutes_saved, frozen_at)
           VALUES ($1, current_date - 1, 2300, 2300, 460, now())`,
          [eigen.id],
        );
      });

      const response = await context.app.inject({
        method: 'GET',
        url: '/api/billing/subscription',
        headers: { authorization: `Bearer ${eigenToken}` },
      });
      const body = JSON.parse(response.body) as {
        subscription: { planCode: string; status: string };
        usage: { overageExecutions: number; estimatedOverageEur: number; estimatedTotalEur: number };
      };

      expect(body.subscription.planCode).toBe('starter');
      expect(body.usage.overageExecutions).toBe(300);
      expect(body.usage.estimatedOverageEur).toBe(15);
      // 99 abonnement + 15 meerkosten. Dat die 15 nu 15% van de maand is en
      // vóór DEC-013 2%, is geen rekenfout maar het openstaande punt bij
      // DEC-013: het tarief per uitvoering is nooit opnieuw vastgesteld.
      expect(body.usage.estimatedTotalEur).toBe(114);
    });

    it('toont het verbruik van een andere omgeving niet', async () => {
      const eigen = await context.createTenant();
      const gisteren = isoDay(new Date(Date.now() - 86_400_000));
      await seedExecutions(eigen, gisteren, { success: 6, error: 0 });
      await schedulerAt(new Date()).runOnce();

      const vreemde = await context.app.inject({
        method: 'GET',
        url: '/api/billing/usage',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(vreemde.statusCode, vreemde.body).toBe(200);
      const rows = JSON.parse(vreemde.body) as { executions: number }[];
      expect(Array.isArray(rows), vreemde.body).toBe(true);
      expect(rows.some((row) => row.executions === 6)).toBe(false);
    });
  });

  describe('Stripe-webhook', () => {
    // Het inject-koppelvlak van Fastify heeft een overload met een chainbare
    // vorm; die wint bij `ReturnType`. Het antwoord expliciet typeren houdt het
    // hier eenvoudig.
    async function post(payload: unknown, signature?: string): Promise<{ statusCode: number; body: string }> {
      const body = JSON.stringify(payload);
      return context.app.inject({
        method: 'POST',
        url: '/api/billing/webhook',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signature ?? stripeSignature(body),
        },
        payload: body,
      });
    }

    it('weigert een verkeerd getekende levering', async () => {
      const response = await post({ id: `evt_${randomUUID()}`, type: 'invoice.paid' }, 't=1,v1=nietgoed');
      expect(response.statusCode).toBe(401);
    });

    it('zet het abonnement op actief bij een betaalde factuur', async () => {
      const eigen = await context.createTenant();
      const klantId = `cus_${randomUUID().slice(0, 12)}`;

      await context.database.withTenant(eigen.id, async (tx) => {
        const plan = await tx.queryOne<{ id: string }>("SELECT id FROM plans WHERE code = 'groei'");
        await tx.execute(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, stripe_customer_id, stripe_subscription_id)
           VALUES ($1, $2, 'past_due', $3, $4)`,
          [eigen.id, plan?.id, klantId, `sub_${randomUUID().slice(0, 12)}`],
        );
      });

      const response = await post({
        id: `evt_${randomUUID()}`,
        type: 'invoice.paid',
        data: { object: { customer: klantId } },
      });
      expect(response.statusCode).toBe(200);

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ status: string }>('SELECT status FROM subscriptions WHERE tenant_id = $1', [eigen.id]),
      );
      expect(row?.status).toBe('active');
    });

    it('verwerkt hetzelfde event maar één keer', async () => {
      const eigen = await context.createTenant();
      const klantId = `cus_${randomUUID().slice(0, 12)}`;
      await context.database.withTenant(eigen.id, async (tx) => {
        const plan = await tx.queryOne<{ id: string }>("SELECT id FROM plans WHERE code = 'starter'");
        await tx.execute(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, stripe_customer_id)
           VALUES ($1, $2, 'active', $3)`,
          [eigen.id, plan?.id, klantId],
        );
      });

      const event = {
        id: `evt_${randomUUID()}`,
        type: 'invoice.payment_failed',
        data: { object: { customer: klantId } },
      };

      const eerste = await post(event);
      expect(JSON.parse(eerste.body)).toMatchObject({ received: true });

      // Stripe levert bij twijfel opnieuw. Dat mag niets nog een keer doen.
      const tweede = await post(event);
      expect(JSON.parse(tweede.body)).toMatchObject({ received: true, duplicate: true });

      const aantal = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ n: string }>('SELECT count(*)::text AS n FROM billing_events WHERE tenant_id = $1', [eigen.id]),
      );
      expect(Number(aantal?.n)).toBe(1);
    });

    it('legt een event zonder herleidbare klant tóch vast', async () => {
      const eventId = `evt_${randomUUID()}`;
      const response = await post({
        id: eventId,
        type: 'invoice.paid',
        data: { object: { customer: `cus_onbekend_${randomUUID().slice(0, 8)}` } },
      });
      expect(response.statusCode).toBe(200);

      // Zonder tenant is de rij onzichtbaar voor de applicatierol; hij moet er
      // wél zijn, want juist die wil je kunnen uitzoeken.
      const row = await context.database.withSystem((tx) =>
        tx.queryOne<{ tenant_id: string | null }>('SELECT tenant_id FROM billing_events WHERE stripe_event_id = $1', [
          eventId,
        ]),
      );
      expect(row).toBeDefined();
      expect(row?.tenant_id).toBeNull();
    });
  });

  describe('Melden bij Stripe', () => {
    it('meldt een bevroren dag en markeert hem als gemeld', async () => {
      const eigen = await context.createTenant();
      const klantId = `cus_${randomUUID().slice(0, 12)}`;
      const gisteren = isoDay(new Date(Date.now() - 86_400_000));

      await context.database.withTenant(eigen.id, async (tx) => {
        const plan = await tx.queryOne<{ id: string }>("SELECT id FROM plans WHERE code = 'groei'");
        await tx.execute(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, stripe_customer_id, stripe_subscription_id)
           VALUES ($1, $2, 'active', $3, $4)`,
          [eigen.id, plan?.id, klantId, `sub_${randomUUID().slice(0, 12)}`],
        );
      });
      await seedExecutions(eigen, gisteren, { success: 11, error: 1 });

      const meldingen: { url: string; body: string }[] = [];
      context.upstream.respond('/v1/billing/meter_events', (call) => {
        meldingen.push({ url: call.url, body: call.body?.toString('utf8') ?? '' });
        return jsonResponse({ identifier: 'meter-1' });
      });

      const report = await schedulerAt(new Date()).runOnce();
      expect(report.errors).toEqual([]);
      expect(report.reportedDays).toBeGreaterThanOrEqual(1);

      // Zoeken op de identifier van precies deze dag: dagen zonder executies
      // gaan niet naar Stripe, maar andere tenants melden wél in dezelfde ronde.
      const melding = meldingen.find((entry) => entry.body.includes(encodeURIComponent(`usage:${eigen.id}:${gisteren}`)));
      expect(melding, `geen melding gevonden voor ${gisteren}`).toBeDefined();
      const velden = new URLSearchParams(melding?.body ?? '');
      expect(velden.get('event_name')).toBe('stroomlijn_executies');
      expect(velden.get('payload[value]')).toBe('12');
      // Deterministische sleutel: een herhaling na een time-out telt niet dubbel.
      expect(velden.get('identifier')).toBe(`usage:${eigen.id}:${gisteren}`);

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ reported_at: Date | null }>(
          'SELECT reported_at FROM usage_daily WHERE tenant_id = $1 AND day = $2::date',
          [eigen.id, gisteren],
        ),
      );
      expect(row?.reported_at).not.toBeNull();
    });

    it('laat verbruik niet verloren gaan als Stripe eruit ligt', async () => {
      const eigen = await context.createTenant();
      const klantId = `cus_${randomUUID().slice(0, 12)}`;
      const gisteren = isoDay(new Date(Date.now() - 86_400_000));

      await context.database.withTenant(eigen.id, async (tx) => {
        const plan = await tx.queryOne<{ id: string }>("SELECT id FROM plans WHERE code = 'starter'");
        await tx.execute(
          `INSERT INTO subscriptions (tenant_id, plan_id, status, stripe_customer_id, stripe_subscription_id)
           VALUES ($1, $2, 'active', $3, $4)`,
          [eigen.id, plan?.id, klantId, `sub_${randomUUID().slice(0, 12)}`],
        );
      });
      await seedExecutions(eigen, gisteren, { success: 3, error: 0 });

      context.upstream.respond('/v1/billing/meter_events', () => jsonResponse({ error: { message: 'kapot' } }, 500));

      const report = await schedulerAt(new Date()).runOnce();
      expect(report.errors.length).toBeGreaterThan(0);

      const row = await context.database.withTenant(eigen.id, (tx) =>
        tx.queryOne<{ executions: number; frozen_at: Date | null; reported_at: Date | null }>(
          'SELECT executions, frozen_at, reported_at FROM usage_daily WHERE tenant_id = $1 AND day = $2::date',
          [eigen.id, gisteren],
        ),
      );
      // Geteld en bevroren, maar niet gemeld: de volgende ronde pakt het op.
      expect(row?.executions).toBe(3);
      expect(row?.frozen_at).not.toBeNull();
      expect(row?.reported_at).toBeNull();
    });
  });

  describe('Stripe-formaat', () => {
    it('codeert genest in accolade-notatie, niet als JSON', () => {
      // Dit is de klassieke fout bij een eigen Stripe-cliënt: de API neemt geen
      // JSON aan, en een verkeerd gecodeerde body geeft een onduidelijke 400.
      const body = toFormBody({
        mode: 'subscription',
        line_items: [{ price: 'price_1', quantity: 1 }],
        metadata: { tenant_id: 'abc' },
      });
      const velden = new URLSearchParams(body);
      expect(velden.get('line_items[0][price]')).toBe('price_1');
      expect(velden.get('line_items[0][quantity]')).toBe('1');
      expect(velden.get('metadata[tenant_id]')).toBe('abc');
    });

    it('laat undefined en null weg in plaats van ze als tekst te sturen', () => {
      const body = toFormBody({ a: 'x', b: undefined, c: null });
      expect(body).toBe('a=x');
    });
  });
});
