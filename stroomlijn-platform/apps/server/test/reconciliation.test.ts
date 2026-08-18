import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * Het financiële schema tegen een echte PostgreSQL.
 *
 * Twee dingen worden hier bewezen die alleen in een echte database bestaan:
 *
 *  1. **Tenant-isolatie op de financiële tabellen.** Dit is een release gate
 *     volgens AGENTS.md. Bij de platformtabellen was dat al aangetoond; deze
 *     tabellen bevatten omzet, bankmutaties en boekingen, dus het bewijs mag hier
 *     niet ontbreken.
 *  2. **De invarianten uit het schema.** Een order die zichzelf tegenspreekt en
 *     een dubbele boeking moeten door de database geweigerd worden, niet door de
 *     applicatie — een controle in de applicatie verliest van gelijktijdigheid.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Financieel schema', () => {
  let context: TestContext;
  let tenantA: TestTenant;
  let tenantB: TestTenant;

  beforeAll(async () => {
    context = await createTestContext();
    tenantA = await context.createTenant();
    tenantB = await context.createTenant();
  });

  afterAll(async () => {
    await context.close();
  });

  const insertOrder = (tenantId: string, reference: string, externalId: string) =>
    context.database.withTenant(tenantId, (tx) =>
      tx.execute(
        `INSERT INTO canonical_orders
           (tenant_id, channel, external_id, reference, placed_at, status, currency,
            total_excl_vat, total_vat, total_incl_vat)
         VALUES ($1, 'shopify', $2, $3, now(), 'open', 'EUR', 10000, 2100, 12100)`,
        [tenantId, externalId, reference],
      ),
    );

  describe('Tenant-isolatie', () => {
    it('houdt orders van twee tenants gescheiden', async () => {
      await insertOrder(tenantA.id, 'A-1001', 'ext-a-1');
      await insertOrder(tenantB.id, 'B-1001', 'ext-b-1');

      const seenByA = await context.database.withTenant(tenantA.id, (tx) =>
        tx.query<{ reference: string }>('SELECT reference FROM canonical_orders'),
      );
      expect(seenByA.map((r) => r.reference)).toEqual(['A-1001']);
    });

    it('geeft nul rijen bij een gerichte query naar andermans order', async () => {
      const rows = await context.database.withTenant(tenantA.id, (tx) =>
        tx.query('SELECT id FROM canonical_orders WHERE tenant_id = $1', [tenantB.id]),
      );
      expect(rows).toEqual([]);
    });

    it('weigert een order te schrijven op naam van een andere tenant', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO canonical_orders
               (tenant_id, channel, external_id, reference, placed_at, status, currency,
                total_excl_vat, total_vat, total_incl_vat)
             VALUES ($1, 'shopify', 'smokkel', 'X', now(), 'open', 'EUR', 100, 21, 121)`,
            [tenantB.id],
          ),
        ),
      ).rejects.toThrowError(/row-level security/i);
    });

    it('isoleert betalingen, uitbetalingen, uitzonderingen en uitvoeringen', async () => {
      await context.database.withTenant(tenantA.id, async (tx) => {
        await tx.execute(
          `INSERT INTO canonical_payments
             (tenant_id, provider, external_id, status, amount, currency, occurred_at)
           VALUES ($1, 'mollie', 'tr_a', 'paid', 12100, 'EUR', now())`,
          [tenantA.id],
        );
        await tx.execute(
          `INSERT INTO canonical_payouts
             (tenant_id, provider, external_id, amount, currency, reference, paid_out_at)
           VALUES ($1, 'mollie', 'stl_a', 9671, 'EUR', 'stl_a', now())`,
          [tenantA.id],
        );
        await tx.execute(
          `INSERT INTO financial_exceptions
             (tenant_id, code, severity, subject_type, subject_id)
           VALUES ($1, 'PAYMENT_WITHOUT_ORDER', 'high', 'payment', gen_random_uuid())`,
          [tenantA.id],
        );
        await tx.execute(
          `INSERT INTO financial_executions
             (tenant_id, idempotency_key, action_kind, target_system, target_resource,
              amount, currency, summary, status, policy_rule_id, policy_reason)
           VALUES ($1, 'key-a', 'reconcile_payment', 'exactonline', 'invoice/1',
                   12100, 'EUR', 'Test', 'succeeded', 'POL-000', 'ok')`,
          [tenantA.id],
        );
      });

      for (const table of [
        'canonical_payments',
        'canonical_payouts',
        'financial_exceptions',
        'financial_executions',
      ]) {
        const rows = await context.database.withTenant(tenantB.id, (tx) =>
          tx.query(`SELECT 1 FROM ${table}`),
        );
        expect(rows, `${table} lekte naar een andere tenant`).toEqual([]);
      }
    });

    it('staat FORCE ROW LEVEL SECURITY aan op elke financiële tabel', async () => {
      // Anders dan bij de platformtabellen kan het hier wél, want er komt geen
      // webhook rechtstreeks binnen. Zie migratie 007 voor die afweging.
      const rows = await context.database.withSystem((tx) =>
        tx.query<{ relname: string; relforcerowsecurity: boolean }>(
          `SELECT c.relname, c.relforcerowsecurity
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
              AND (c.relname LIKE 'canonical!_%' ESCAPE '!'
                OR c.relname LIKE 'reconciliation!_%' ESCAPE '!'
                OR c.relname LIKE 'financial!_%' ESCAPE '!')`,
        ),
      );
      expect(rows.length).toBeGreaterThanOrEqual(11);
      expect(rows.filter((r) => !r.relforcerowsecurity)).toEqual([]);
    });
  });

  describe('Invarianten in het schema', () => {
    it('weigert een order waarvan excl. + btw niet gelijk is aan incl.', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO canonical_orders
               (tenant_id, channel, external_id, reference, placed_at, status, currency,
                total_excl_vat, total_vat, total_incl_vat)
             VALUES ($1, 'shopify', 'scheef', 'S-1', now(), 'open', 'EUR', 10000, 2100, 12000)`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrowError(/canonical_orders_balances/i);
    });

    it('weigert een creditering met een negatief bedrag', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO canonical_refunds
               (tenant_id, provider, external_id, payment_external_id, amount, currency, occurred_at)
             VALUES ($1, 'mollie', 're_neg', 'tr_a', -100, 'EUR', now())`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrowError(/check constraint/i);
    });

    it('houdt dezelfde boeking maar één keer tegen via de idempotentiesleutel', async () => {
      const insert = () =>
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO financial_executions
               (tenant_id, idempotency_key, action_kind, target_system, target_resource,
                amount, currency, summary, status, policy_rule_id, policy_reason)
             VALUES ($1, 'dubbel', 'reconcile_payment', 'exactonline', 'invoice/9',
                     12100, 'EUR', 'Test', 'succeeded', 'POL-000', 'ok')`,
            [tenantA.id],
          ),
        );
      await insert();
      await expect(insert()).rejects.toThrowError(/financial_executions_unique_key/i);
    });

    it('laat twee tenants dezelfde idempotentiesleutel gebruiken zonder elkaar te blokkeren', async () => {
      // Anders zou de ene klant de boeking van de andere kunnen onderdrukken —
      // een cross-tenant denial of service via een geraden sleutel.
      const insertFor = (tenantId: string) =>
        context.database.withTenant(tenantId, (tx) =>
          tx.execute(
            `INSERT INTO financial_executions
               (tenant_id, idempotency_key, action_kind, target_system, target_resource,
                amount, currency, summary, status, policy_rule_id, policy_reason)
             VALUES ($1, 'gedeeld', 'reconcile_payment', 'exactonline', 'invoice/1',
                     100, 'EUR', 'Test', 'succeeded', 'POL-000', 'ok')`,
            [tenantId],
          ),
        );
      await expect(insertFor(tenantA.id)).resolves.toBeDefined();
      await expect(insertFor(tenantB.id)).resolves.toBeDefined();
    });

    it('weigert een uitzondering met een bedrag zonder valuta', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO financial_exceptions
               (tenant_id, code, severity, subject_type, subject_id, impact_amount)
             VALUES ($1, 'AMOUNT_MISMATCH', 'critical', 'payment', gen_random_uuid(), 100)`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrowError(/financial_exceptions_impact_pair/i);
    });

    it('weigert een match zonder regels — een match zonder motivering is geen match', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO reconciliation_matches (tenant_id, tier, rules, currency)
             VALUES ($1, 'exact', ARRAY[]::text[], 'EUR')`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrowError(/check constraint/i);
    });

    it('laat per betaling maar één actieve match toe', async () => {
      const paymentId = await context.database.withTenant(tenantA.id, async (tx) => {
        const row = await tx.queryOne<{ id: string }>(
          `INSERT INTO canonical_payments
             (tenant_id, provider, external_id, status, amount, currency, occurred_at)
           VALUES ($1, 'mollie', 'tr_match', 'paid', 12100, 'EUR', now()) RETURNING id`,
          [tenantA.id],
        );
        return row?.id as string;
      });

      const match = () =>
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO reconciliation_matches (tenant_id, payment_id, tier, rules, currency)
             VALUES ($1, $2, 'exact', ARRAY['REF_EXACT'], 'EUR')`,
            [tenantA.id, paymentId],
          ),
        );
      await match();
      await expect(match()).rejects.toThrowError(/reconciliation_matches_one_active/i);

      // Na loskoppelen mag er wél een nieuwe match komen: corrigeren is een
      // nieuw feit, geen overschrijving.
      await context.database.withTenant(tenantA.id, (tx) =>
        tx.execute('UPDATE reconciliation_matches SET superseded_at = now() WHERE payment_id = $1', [paymentId]),
      );
      await expect(match()).resolves.toBeDefined();
    });
  });

  describe('Hardening uit migratie 007', () => {
    it('geeft elke auditregel een bewaartermijn van 24 maanden (MED-03)', async () => {
      const row = await context.database.withTenant(tenantA.id, async (tx) => {
        await tx.execute(
          `INSERT INTO audit_log (tenant_id, actor_type, action) VALUES ($1, 'system', 'test.retention')`,
          [tenantA.id],
        );
        return tx.queryOne<{ months: string }>(
          `SELECT round(extract(epoch FROM (retain_until - created_at)) / 2592000)::text AS months
             FROM audit_log WHERE action = 'test.retention' LIMIT 1`,
        );
      });
      expect(Number(row?.months)).toBeGreaterThanOrEqual(23);
    });

    it('ruimt alleen auditregels op waarvan de termijn verstreken is (MED-03)', async () => {
      const remaining = await context.database.withTenant(tenantA.id, async (tx) => {
        await tx.execute(
          `INSERT INTO audit_log (tenant_id, actor_type, action, retain_until)
           VALUES ($1, 'system', 'test.verlopen', now() - interval '1 day')`,
          [tenantA.id],
        );
        const purged = await tx.queryOne<{ purge_expired_audit_log: number }>(
          'SELECT purge_expired_audit_log(100)',
        );
        expect(Number(purged?.purge_expired_audit_log)).toBeGreaterThanOrEqual(1);
        return tx.query(`SELECT 1 FROM audit_log WHERE action = 'test.retention'`);
      });
      // De niet-verlopen regel staat er nog.
      expect(remaining.length).toBeGreaterThanOrEqual(1);
    });

    it('laat een verlopen goedkeuring verlopen, en een geldige met rust (MED-04)', async () => {
      const statuses = await context.database.withTenant(tenantA.id, async (tx) => {
        const workflow = await tx.queryOne<{ id: string }>(
          // Een graaf is sinds migratie 011 verplicht; deze test gaat over
          // goedkeuringen, niet over de inhoud van de workflow.
          `INSERT INTO workflows (tenant_id, name, graph)
           VALUES ($1, 'Goedkeuringen', $2::jsonb) RETURNING id`,
          [tenantA.id, '{"version":1,"nodes":[],"edges":[]}'],
        );
        await tx.execute(
          `INSERT INTO approvals (tenant_id, workflow_id, title, expires_at)
           VALUES ($1, $2, 'Verlopen', now() - interval '1 hour')`,
          [tenantA.id, workflow?.id],
        );
        await tx.execute(
          `INSERT INTO approvals (tenant_id, workflow_id, title, expires_at)
           VALUES ($1, $2, 'Nog geldig', now() + interval '1 day')`,
          [tenantA.id, workflow?.id],
        );
        await tx.execute(
          `INSERT INTO approvals (tenant_id, workflow_id, title) VALUES ($1, $2, 'Zonder termijn')`,
          [tenantA.id, workflow?.id],
        );

        const expired = await tx.queryOne<{ expire_stale_approvals: number }>(
          'SELECT expire_stale_approvals(100)',
        );
        expect(Number(expired?.expire_stale_approvals)).toBe(1);

        return tx.query<{ title: string; status: string }>(
          'SELECT title, status FROM approvals ORDER BY title',
        );
      });

      expect(statuses).toEqual([
        { title: 'Nog geldig', status: 'pending' },
        { title: 'Verlopen', status: 'expired' },
        { title: 'Zonder termijn', status: 'pending' },
      ]);
    });

    it('laat een verlopen goedkeuring van een andere tenant met rust', async () => {
      // De functie draait onder RLS, dus binnen de context van tenant B mag hij
      // niets van tenant A aanraken.
      const affected = await context.database.withTenant(tenantB.id, (tx) =>
        tx.queryOne<{ expire_stale_approvals: number }>('SELECT expire_stale_approvals(100)'),
      );
      expect(Number(affected?.expire_stale_approvals)).toBe(0);
    });
  });
});
