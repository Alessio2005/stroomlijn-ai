import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../src/db/pool.js';
import { migrationsDirectory } from '../src/db/migrate.js';
import { DATABASE_AVAILABLE, testConfig } from './setup.js';

/**
 * Wat migratie 011 moet garanderen, getoetst tegen een échte PostgreSQL.
 *
 * Dit bestand bestaat om één concrete reden. Migratie 011 is eerst geschreven
 * met een zoekpatroon op `%engine%IN%` om de naamloze waardecontrole uit 002 op
 * te sporen. Dat patroon matcht nooit: PostgreSQL bewaart geen brontekst en
 * geeft `IN ('n8n','stroomlijn')` terug als `= ANY (ARRAY[...])`. De migratie
 * liep schoon door, meldde zichzelf als toegepast, en had niets veranderd —
 * `engine = 'n8n'` bleef gewoon toegestaan.
 *
 * Er was geen fout te zien. Alleen een test die de *uitkomst* toetst in plaats
 * van de uitvoering vindt dat soort stilte, en daarom staat hij hier.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

const LEGE_GRAAF = '{"version":1,"nodes":[],"edges":[]}';

suite('Migratie 011 — één motor', () => {
  let database: Database;
  let tenantId: string;
  let migratieSql: string;

  beforeAll(async () => {
    const config = testConfig();
    database = new Database({
      databaseUrl: config.databaseUrl,
      appDatabaseUrl: config.appDatabaseUrl,
      poolSize: 3,
    });
    migratieSql = readFileSync(join(migrationsDirectory(), '011_engine_stroomlijn_only.sql'), 'utf8');

    tenantId = randomUUID();
    await database.withSystem((tx) =>
      tx.execute('INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)', [
        tenantId,
        `migratie-${tenantId.slice(0, 8)}`,
        'Migratietest',
      ]),
    );
  });

  afterAll(async () => {
    await database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenantId]));
    await database.close();
  });

  /** Een workflow invoeren, buiten de applicatielaag om. De database is hier het onderwerp. */
  function insertWorkflow(fields: {
    naam: string;
    engine?: string;
    graph?: string | null;
    engineWorkflowId?: string | null;
  }): Promise<number> {
    return database.withSystem((tx) =>
      tx.execute(
        `INSERT INTO workflows (tenant_id, engine_workflow_id, name, engine, graph)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          tenantId,
          fields.engineWorkflowId ?? null,
          fields.naam,
          fields.engine ?? 'stroomlijn',
          fields.graph === undefined ? LEGE_GRAAF : fields.graph,
        ],
      ),
    );
  }

  function checkConstraints(): Promise<readonly { conname: string; def: string }[]> {
    return database.withSystem((tx) =>
      tx.query<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = 'workflows'::regclass AND contype = 'c' ORDER BY conname`,
      ),
    );
  }

  it('weigert een workflow op de oude motor', async () => {
    await expect(
      insertWorkflow({ naam: 'Oude motor', engine: 'n8n', engineWorkflowId: 'wf-legacy-1' }),
    ).rejects.toThrow(/workflows_engine_check/);
  });

  it('weigert elke andere motornaam ook', async () => {
    await expect(insertWorkflow({ naam: 'Vreemde motor', engine: 'zapier' })).rejects.toThrow(
      /workflows_engine_check/,
    );
  });

  it('weigert een workflow zonder graaf', async () => {
    await expect(insertWorkflow({ naam: 'Zonder graaf', graph: null })).rejects.toThrow(
      /workflows_engine_reference_present/,
    );
  });

  it('neemt een workflow mét graaf gewoon aan', async () => {
    await expect(insertWorkflow({ naam: 'Met graaf' })).resolves.toBe(1);
  });

  it('gebruikt de eigen motor als standaard', async () => {
    await database.withSystem((tx) =>
      tx.execute('INSERT INTO workflows (tenant_id, name, graph) VALUES ($1, $2, $3::jsonb)', [
        tenantId,
        'Zonder expliciete motor',
        LEGE_GRAAF,
      ]),
    );
    const rows = await database.withSystem((tx) =>
      tx.query<{ engine: string }>('SELECT engine FROM workflows WHERE tenant_id = $1 AND name = $2', [
        tenantId,
        'Zonder expliciete motor',
      ]),
    );
    expect(rows[0]?.engine).toBe('stroomlijn');
  });

  it('laat geen enkele controle achter die n8n noemt', async () => {
    const rows = await database.withSystem((tx) =>
      tx.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'workflows'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) LIKE '%n8n%'`,
      ),
    );
    expect(rows.map((row) => row.conname)).toEqual([]);
  });

  it('is idempotent — nog een keer draaien verandert niets', async () => {
    const voor = await checkConstraints();
    // Buiten de runner om opnieuw uitvoeren: die slaat hem over op naam, en
    // juist het SQL-gedrag is hier de vraag.
    await database.withSystem((tx) => tx.execute(migratieSql));
    expect(await checkConstraints()).toEqual(voor);
  });

  it('draait op een lege tabel zonder te klagen', async () => {
    // De backfill mag niet afhangen van de aanwezigheid van rijen; een verse
    // installatie is precies de plek waar niemand een fout verwacht.
    await database.withSystem(async (tx) => {
      await tx.execute('CREATE TEMP TABLE bewaar AS SELECT * FROM workflows');
      await tx.execute('DELETE FROM workflows');
      await tx.execute(migratieSql);
      const aantal = await tx.query<{ n: string }>('SELECT count(*)::text AS n FROM workflows');
      expect(aantal[0]?.n).toBe('0');
      // Terugdraaien binnen dezelfde transactie zou schoner zijn, maar
      // `withSystem` commit; vandaar handmatig terugzetten.
      await tx.execute('INSERT INTO workflows SELECT * FROM bewaar');
    });
  });

  /**
   * De valkuil waar deze migratie om geschreven is.
   *
   * Een legacy-rij staat op `n8n`, heeft een `engine_workflow_id` en heeft
   * meestal géén `graph`. Wie zo'n rij omzet terwijl de referentiecontrole nog
   * actief is, krijgt een migratie die faalt op precies de klanten die
   * historie hebben. Deze test zet het schema terug in de stand van vóór 011,
   * plant zo'n rij, en laat 011 er overheen lopen.
   */
  it('zet een legacy-rij zonder graaf om zonder hem weg te gooien', async () => {
    const legacyNaam = `legacy-${randomUUID().slice(0, 8)}`;

    await database.withSystem(async (tx) => {
      // Schema terug naar de stand van 002.
      await tx.execute('ALTER TABLE workflows DROP CONSTRAINT workflows_engine_check');
      await tx.execute('ALTER TABLE workflows DROP CONSTRAINT workflows_engine_reference_present');
      await tx.execute("ALTER TABLE workflows ADD CONSTRAINT workflows_engine_check CHECK (engine IN ('n8n','stroomlijn'))");
      await tx.execute(
        `ALTER TABLE workflows ADD CONSTRAINT workflows_engine_reference_present CHECK (
           (engine = 'n8n' AND engine_workflow_id IS NOT NULL)
           OR (engine = 'stroomlijn' AND graph IS NOT NULL))`,
      );
      await tx.execute("ALTER TABLE workflows ALTER COLUMN engine SET DEFAULT 'n8n'");

      await tx.execute(
        `INSERT INTO workflows (tenant_id, engine_workflow_id, name, engine, graph, active, archived)
         VALUES ($1, $2, $3, 'n8n', NULL, true, false)`,
        [tenantId, `wf-${legacyNaam}`, legacyNaam],
      );

      await tx.execute(migratieSql);
    });

    const rows = await database.withSystem((tx) =>
      tx.query<{
        engine: string;
        graph: unknown;
        active: boolean;
        archived: boolean;
        engine_workflow_id: string | null;
      }>(
        'SELECT engine, graph, active, archived, engine_workflow_id FROM workflows WHERE tenant_id = $1 AND name = $2',
        [tenantId, legacyNaam],
      ),
    );

    const rij = rows[0];
    expect(rij).toBeDefined();
    // Niet stilletjes verdwenen, maar wel aantoonbaar niet-draaiend.
    expect(rij?.engine).toBe('stroomlijn');
    expect(rij?.graph).toEqual({ version: 1, nodes: [], edges: [] });
    expect(rij?.active).toBe(false);
    expect(rij?.archived).toBe(true);
    // Het spoor naar wat er ooit draaide blijft bestaan.
    expect(rij?.engine_workflow_id).toBe(`wf-${legacyNaam}`);
  });

  it('houdt het audit-spoor van de oude motor als kolom overeind', async () => {
    // `engine_workflow_id` mag pas na een deprecatieperiode weg: het is het
    // enige dat na 011 nog vertelt wat waar draaide.
    const rows = await database.withSystem((tx) =>
      tx.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'workflows' AND column_name = 'engine_workflow_id'`,
      ),
    );
    expect(rows).toHaveLength(1);
  });
});
