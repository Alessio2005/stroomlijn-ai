import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Housekeeper } from '../src/finance/housekeeping.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * De opruimer, en het gat dat hij dicht.
 *
 * ============================================================================
 * WAAROM DEZE TESTS BESTAAN
 * ============================================================================
 *
 * `purge_expired_audit_log()` en `expire_stale_approvals()` bestaan sinds
 * migratie 007, zijn getest, en werden door **niets** aangeroepen. MED-03 en
 * MED-04 in [audit.md](../../../../docs/00_meta/audit.md) stonden daarom sinds
 * 2026-08-12 op "RESOLVED (code), OPEN (operations)", met precies de zin die het
 * samenvat: een opruimfunctie die niet gepland is, ruimt niets op.
 *
 * De bestaande tests toetsten de **functies**. Deze toetsen dat er iets is dat ze
 * aanroept — en dat is het verschil tussen een bewaartermijn die in het schema
 * staat en een bewaartermijn die geldt.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Opruimen', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let opruimer: Housekeeper;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    opruimer = new Housekeeper({ database: context.database });
  }, 120_000);

  afterAll(async () => {
    opruimer?.stop();
    await context?.close();
  });

  it('ruimt een auditregel op waarvan de bewaartermijn verstreken is', async () => {
    await context.database.withTenant(tenant.id, (tx) =>
      tx.execute(
        `INSERT INTO audit_log (tenant_id, actor_type, actor_id, action, subject, metadata, retain_until)
         VALUES ($1, 'system', NULL, 'test.verlopen', 'x', '{}'::jsonb, now() - interval '1 day')`,
        [tenant.id],
      ),
    );

    const ronde = await opruimer.runOnce();

    expect(ronde.errors).toEqual([]);
    expect(ronde.auditPurged).toBeGreaterThan(0);

    const over = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE tenant_id = $1 AND action = 'test.verlopen'`,
        [tenant.id],
      ),
    );
    expect(Number(over[0]?.n ?? -1)).toBe(0);
  }, 60_000);

  it('laat een auditregel staan waarvan de termijn nog loopt', async () => {
    // Een opruimer die te veel weghaalt is erger dan een die niets doet: het
    // auditspoor is precies wat je nodig hebt op de dag dat iemand vraagt wat
    // er gebeurd is.
    await context.database.withTenant(tenant.id, (tx) =>
      tx.execute(
        `INSERT INTO audit_log (tenant_id, actor_type, actor_id, action, subject, metadata, retain_until)
         VALUES ($1, 'system', NULL, 'test.bewaren', 'y', '{}'::jsonb, now() + interval '30 days')`,
        [tenant.id],
      ),
    );

    await opruimer.runOnce();

    const over = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE tenant_id = $1 AND action = 'test.bewaren'`,
        [tenant.id],
      ),
    );
    expect(Number(over[0]?.n ?? 0)).toBe(1);
  }, 60_000);

  it('draait twee taken los van elkaar en meldt beide uitkomsten', async () => {
    const ronde = await opruimer.runOnce();
    expect(ronde.skipped).toBe(false);
    expect(ronde.errors).toEqual([]);
    expect(typeof ronde.auditPurged).toBe('number');
    expect(typeof ronde.approvalsExpired).toBe('number');
  }, 60_000);

  it('slaat een ronde over die al loopt', async () => {
    // Twee rondes tegelijk zouden dezelfde rijen proberen te verwijderen en op
    // elkaar wachten op precies de tabel waar alles doorheen schrijft.
    const [eerste, tweede] = await Promise.all([opruimer.runOnce(), opruimer.runOnce()]);
    expect([eerste.skipped, tweede.skipped]).toContain(true);
  }, 60_000);

  it('is te starten en te stoppen zonder dat er iets blijft draaien', () => {
    expect(opruimer.isRunning()).toBe(false);
    opruimer.start();
    expect(opruimer.isRunning()).toBe(true);
    opruimer.stop();
    expect(opruimer.isRunning()).toBe(false);
  });
});
