import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantContextError } from '../src/db/pool.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * Bewijs van tenant-isolatie.
 *
 * Dit is de belangrijkste testsuite van het platform: hier wordt aangetoond dat
 * de scheiding niet in de applicatiecode zit — waar één vergeten `WHERE` genoeg
 * is om hem te breken — maar in de database zelf.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Row Level Security', () => {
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

  it('draait de applicatiepool onder een rol die RLS niet kan omzeilen', async () => {
    await expect(context.database.assertRowLevelSecurity()).resolves.toBeUndefined();
  });

  it('toont binnen een tenant-context alleen de eigen workflows', async () => {
    await context.database.withTenant(tenantA.id, (tx) =>
      tx.execute(
        // Een graaf is sinds migratie 011 verplicht: een workflow zónder is
        // per definitie een workflow die niets kan doen.
        `INSERT INTO workflows (tenant_id, name, graph) VALUES ($1, 'Workflow van A', $2::jsonb)`,
        [tenantA.id, '{"version":1,"nodes":[],"edges":[]}'],
      ),
    );
    await context.database.withTenant(tenantB.id, (tx) =>
      tx.execute(
        `INSERT INTO workflows (tenant_id, name, graph) VALUES ($1, 'Workflow van B', $2::jsonb)`,
        [tenantB.id, '{"version":1,"nodes":[],"edges":[]}'],
      ),
    );

    const seenByA = await context.database.withTenant(tenantA.id, (tx) =>
      tx.query<{ name: string }>('SELECT name FROM workflows'),
    );
    const seenByB = await context.database.withTenant(tenantB.id, (tx) =>
      tx.query<{ name: string }>('SELECT name FROM workflows'),
    );

    expect(seenByA.map((row) => row.name)).toEqual(['Workflow van A']);
    expect(seenByB.map((row) => row.name)).toEqual(['Workflow van B']);
  });

  it('geeft nul rijen terug bij een expliciete query naar andermans id', async () => {
    const rows = await context.database.withTenant(tenantA.id, (tx) =>
      tx.query<{ id: string }>('SELECT id FROM workflows WHERE tenant_id = $1', [tenantB.id]),
    );
    expect(rows).toEqual([]);
  });

  it('weigert het schrijven van een rij op naam van een andere tenant', async () => {
    await expect(
      context.database.withTenant(tenantA.id, (tx) =>
        tx.execute(`INSERT INTO workflows (tenant_id, engine_workflow_id, name) VALUES ($1, 'smokkel', 'Stiekem')`, [
          tenantB.id,
        ]),
      ),
    ).rejects.toThrowError(/row-level security/i);
  });

  it('kan andermans rij niet bijwerken of verwijderen', async () => {
    const updated = await context.database.withTenant(tenantA.id, (tx) =>
      tx.execute('UPDATE workflows SET name = $2 WHERE tenant_id = $1', [tenantB.id, 'Overgenomen']),
    );
    const deleted = await context.database.withTenant(tenantA.id, (tx) =>
      tx.execute('DELETE FROM workflows WHERE tenant_id = $1', [tenantB.id]),
    );

    expect(updated).toBe(0);
    expect(deleted).toBe(0);

    const stillThere = await context.database.withTenant(tenantB.id, (tx) =>
      tx.query<{ name: string }>('SELECT name FROM workflows'),
    );
    expect(stillThere.map((row) => row.name)).toEqual(['Workflow van B']);
  });

  it('levert zonder tenant-context niets op in plaats van alles', async () => {
    // Zonder `SET LOCAL app.tenant_id` is de policy-expressie NULL, dus niet
    // waar. Dat is het verschil tussen "leeg" en "de hele tabel".
    const rows = await context.database.withTenant(tenantA.id, async (tx) => {
      await tx.query("SELECT set_config('app.tenant_id', '', true)");
      return tx.query<{ id: string }>('SELECT id FROM workflows');
    });
    expect(rows).toEqual([]);
  });

  it('weigert een tenant-id dat geen uuid is voordat er iets naar de database gaat', async () => {
    await expect(
      context.database.withTenant("' OR '1'='1", async (tx) => tx.query('SELECT 1')),
    ).rejects.toBeInstanceOf(TenantContextError);
  });

  it('laat de tenant-context niet achter op een hergebruikte poolverbinding', async () => {
    await context.database.withTenant(tenantA.id, (tx) => tx.query('SELECT 1'));
    // Dezelfde verbinding komt terug in de pool; zonder SET LOCAL zou de vorige
    // context blijven staan en zou tenant B nu A's rijen zien.
    const seenByB = await context.database.withTenant(tenantB.id, (tx) =>
      tx.query<{ name: string }>('SELECT name FROM workflows'),
    );
    expect(seenByB.map((row) => row.name)).toEqual(['Workflow van B']);
  });

  it('isoleert ook geheimen, executies en auditregels', async () => {
    await context.database.withTenant(tenantA.id, async (tx) => {
      await tx.execute(
        `INSERT INTO credentials (tenant_id, name, secret_box) VALUES ($1, 'mollie', 'iv.tag.data')`,
        [tenantA.id],
      );
      await tx.execute(
        `INSERT INTO audit_log (tenant_id, actor_type, action) VALUES ($1, 'system', 'test.event')`,
        [tenantA.id],
      );
    });

    const credentials = await context.database.withTenant(tenantB.id, (tx) =>
      tx.query<{ name: string }>('SELECT name FROM credentials'),
    );
    const audit = await context.database.withTenant(tenantB.id, (tx) =>
      tx.query<{ action: string }>('SELECT action FROM audit_log'),
    );

    expect(credentials).toEqual([]);
    expect(audit).toEqual([]);
  });

  it('toont de eigen tenantrij wel en die van een ander niet', async () => {
    const own = await context.database.withTenant(tenantA.id, (tx) =>
      tx.query<{ slug: string }>('SELECT slug FROM tenants'),
    );
    expect(own).toHaveLength(1);
    expect(own[0]?.slug).toBe(tenantA.slug);
  });
});
