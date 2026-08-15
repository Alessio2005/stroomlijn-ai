import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';
import { DatabaseConnectorFactory, ConnectorSetupError } from '../src/finance/connectorFactory.js';
import { SyncScheduler } from '../src/finance/scheduler.js';
import { Worker, PermanentJobError } from '../src/finance/worker.js';
import { enqueueJob } from '../src/repositories/integration.js';
import { vaultAad } from '../src/security/vault.js';
import { upsertCredential } from '../src/repositories/secrets.js';

/**
 * De runtimelaag: fabriek, scheduler en worker, tegen een echte PostgreSQL.
 *
 * Dit is de laag die in fase 4 ontbrak. Hij is precies daarom het gevaarlijkst:
 * hij zit tussen "getest pakket" en "draaiend systeem", en fouten hier zijn
 * stil. De belangrijkste eigenschap die hier bewezen wordt is dat de worker
 * daadwerkelijk werk kán oppakken — dat kon hij namelijk niet, en niets in de
 * fixture-tests liet dat zien.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Runtime', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    other = await context.createTenant();
  });

  afterAll(async () => {
    await context.close();
  });

  const factory = (): DatabaseConnectorFactory =>
    new DatabaseConnectorFactory({
      database: context.database,
      vault: context.services.vault,
      oauth: context.services.oauth,
      fetch: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    });

  /* ---------------------------------------------------------------------- */
  /*  ConnectorFactory                                                       */
  /* ---------------------------------------------------------------------- */

  describe('ConnectorFactory', () => {
    it('meldt netjes dat Mollie nog niet gekoppeld is', async () => {
      await expect(factory().mollie(tenant.id)).rejects.toMatchObject({
        name: 'ConnectorSetupError',
        reason: 'notConnected',
      });
    });

    it('bouwt de Mollie-adapter zodra er een sleutel staat', async () => {
      await context.database.withTenant(tenant.id, (tx) =>
        upsertCredential(tx, {
          tenantId: tenant.id,
          name: 'mollie_api_key',
          kind: 'api_key',
          secretBox: context.services.vault.encrypt(
            'live_abcdefghijklmnopqrstuvwxyz123456',
            vaultAad(tenant.id, 'credential', 'mollie_api_key'),
          ),
          description: 'test',
        }),
      );

      const adapter = await factory().mollie(tenant.id);
      expect(adapter.system).toBe('mollie');
    });

    it('opent de sleutel van een andere tenant niet', async () => {
      // De tenant en het doel zijn meegetekend in AES-256-GCM. Een doos die uit
      // de rij van een andere tenant komt, opent hier dus niet — ook niet als
      // iemand hem erin zou weten te schuiven.
      const box = context.services.vault.encrypt('geheim', vaultAad(tenant.id, 'credential', 'mollie_api_key'));
      expect(() =>
        context.services.vault.decrypt(box, vaultAad(other.id, 'credential', 'mollie_api_key')),
      ).toThrow();
    });

    it('weigert Exact zonder koppeling', async () => {
      await expect(factory().exact(tenant.id)).rejects.toMatchObject({ reason: 'notConnected' });
    });

    it('noemt precies welke instellingen ontbreken', async () => {
      // Dit is wat het onboardingscherm toont. Een fout die alleen "niet
      // geconfigureerd" zegt, verplaatst het werk naar de klant.
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(
          `INSERT INTO oauth_connections
             (tenant_id, provider, label, external_account_id, scopes, access_token_box, token_type, status)
           VALUES ($1, 'exactonline', 'default', '1234', '{}', 'box', 'Bearer', 'connected')`,
          [tenant.id],
        ),
      );

      try {
        await factory().exact(tenant.id);
        expect.unreachable('had moeten falen op ontbrekende configuratie');
      } catch (error) {
        expect(error).toBeInstanceOf(ConnectorSetupError);
        const setup = error as ConnectorSetupError;
        expect(setup.reason).toBe('missingConfiguration');
        expect(setup.missing).toContain('exactDivision');
        expect(setup.missing).toContain('exactBankJournalCode');
        expect(setup.missing).toContain('exactSuspenseGlAccount');
        // Opnieuw proberen lost niets op; hier moet een mens iets invullen.
        expect(setup.retryable).toBe(false);
      }
    });

    it('bouwt de Exact-adapter zodra alles ingevuld is', async () => {
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(
          `INSERT INTO reconciliation_settings
             (tenant_id, exact_division, exact_bank_journal_code, exact_suspense_gl_account)
           VALUES ($1, 1234, '90', '1000')
           ON CONFLICT (tenant_id) DO UPDATE
             SET exact_division = 1234, exact_bank_journal_code = '90', exact_suspense_gl_account = '1000'`,
          [tenant.id],
        ),
      );

      const adapter = await factory().exact(tenant.id);
      expect(adapter.system).toBe('exactonline');
    });

    it('meldt een ingetrokken koppeling als needsReconnect', async () => {
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(`UPDATE oauth_connections SET status = 'revoked' WHERE tenant_id = $1`, [tenant.id]),
      );

      await expect(factory().exact(tenant.id)).rejects.toMatchObject({ reason: 'needsReconnect' });

      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(`UPDATE oauth_connections SET status = 'connected' WHERE tenant_id = $1`, [tenant.id]),
      );
    });

    it('weigert half ingevulde Exact-configuratie in de database', async () => {
      // De CHECK-constraint bewaakt dit, niet de applicatie: half ingevulde
      // configuratie is de toestand waarin een boeking op de verkeerde rekening
      // belandt.
      await expect(
        context.database.withTenant(other.id, (tx) =>
          tx.execute(
            `INSERT INTO reconciliation_settings (tenant_id, exact_division, exact_bank_journal_code)
             VALUES ($1, 99, '90')`,
            [other.id],
          ),
        ),
      ).rejects.toThrow();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Scheduler                                                              */
  /* ---------------------------------------------------------------------- */

  describe('Scheduler', () => {
    const scheduler = (): SyncScheduler => new SyncScheduler({ database: context.database });

    it('plant niets in voor een tenant die synchronisatie uit heeft staan', async () => {
      const round = await scheduler().runOnce();
      expect(round.skipped).toBe(false);
      expect(round.enqueued).toBe(0);
    });

    it('plant werk in zodra synchronisatie aan staat', async () => {
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(`UPDATE reconciliation_settings SET sync_enabled = true WHERE tenant_id = $1`, [tenant.id]),
      );

      const round = await scheduler().runOnce();
      expect(round.enqueued).toBeGreaterThan(0);

      const jobs = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ kind: string }>(`SELECT kind FROM job_queue WHERE kind = 'finance.sync'`),
      );
      expect(jobs.length).toBeGreaterThan(0);
    });

    it('plant dezelfde sync niet twee keer in', async () => {
      // De dedupe-index in job_queue houdt dit tegen; de tweede ronde hoort dus
      // niets nieuws op te leveren.
      const second = await scheduler().runOnce();
      expect(second.enqueued).toBe(0);
    });

    it('slaat de ronde over wanneer een andere instantie de grendel heeft', async () => {
      // Deterministisch in plaats van op tijd gokken: we houden de grendel zelf
      // vast en kijken of de scheduler dan netjes overslaat. Twee rondes
      // tegelijk starten zou een race zijn die meestal, maar niet altijd,
      // botst — en een test die soms slaagt is geen test.
      const held = await context.database.withQueueWorker(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [4_182_337_002]);
        // Binnen deze transactie ligt de grendel bij ons; de scheduler hoort
        // hem niet te krijgen.
        return scheduler().runOnce();
      });

      expect(held.skipped).toBe(true);
      expect(held.enqueued).toBe(0);
    });

    it('zet de teller terug wanneer iemand een probleem heeft opgelost', async () => {
      await context.database.withQueueWorker((tx) =>
        tx.execute(`UPDATE sync_schedule SET consecutive_errors = 9 WHERE tenant_id = $1`, [tenant.id]),
      );
      await scheduler().resume(tenant.id);

      const rows = await context.database.withQueueWorker((tx) =>
        tx.query<{ consecutive_errors: number }>(
          `SELECT consecutive_errors FROM sync_schedule WHERE tenant_id = $1`,
          [tenant.id],
        ),
      );
      expect(rows.every((row) => row.consecutive_errors === 0)).toBe(true);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Worker                                                                 */
  /* ---------------------------------------------------------------------- */

  describe('Worker', () => {
    it('pakt werk op en rondt het af', async () => {
      // De regressietest voor de fout uit migratie 009. Vóór die migratie gaf
      // `claimJob` altijd niets terug, omdat FORCE ROW LEVEL SECURITY de
      // systeempool nul rijen liet zien. De worker stond stil zonder één
      // foutmelding.
      let ran = 0;
      const worker = new Worker({
        db: context.database,
        // Alleen dit type: de scheduler-tests hierboven lieten echte
        // finance.sync-jobs achter, en zonder filter pakt de worker die eerst.
        kinds: ['test.ok'],
        handlers: {
          'test.ok': async () => {
            ran += 1;
          },
        },
      });

      await context.database.withTenant(tenant.id, (tx) =>
        enqueueJob(tx, tenant.id, { kind: 'test.ok', payload: {}, dedupeKey: 'worker-ok' }),
      );

      const worked = await worker.tick();
      expect(worked, 'de worker hoort werk te vinden').toBe(true);
      expect(ran).toBe(1);
    });

    it('draait de handler binnen de tenant van de job', async () => {
      let seen: string | null = null;
      const worker = new Worker({
        db: context.database,
        kinds: ['test.tenant'],
        handlers: {
          'test.tenant': async (job) => {
            seen = job.tenant_id;
          },
        },
      });

      await context.database.withTenant(other.id, (tx) =>
        enqueueJob(tx, other.id, { kind: 'test.tenant', payload: {}, dedupeKey: 'worker-tenant' }),
      );

      await worker.tick();
      expect(seen).toBe(other.id);
    });

    it('probeert een permanente fout niet opnieuw', async () => {
      const worker = new Worker({
        db: context.database,
        kinds: ['test.perm'],
        handlers: {
          'test.perm': async () => {
            throw new PermanentJobError('token ingetrokken');
          },
        },
      });

      const job = await context.database.withTenant(tenant.id, (tx) =>
        enqueueJob(tx, tenant.id, { kind: 'test.perm', payload: {}, dedupeKey: 'worker-perm' }),
      );

      await worker.tick();

      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ state: string }>('SELECT state FROM job_queue WHERE id = $1', [job.id]),
      );
      expect(row?.state).toBe('failed');
    });

    it('laat een gewone fout wél opnieuw proberen', async () => {
      const worker = new Worker({
        db: context.database,
        kinds: ['test.flaky'],
        handlers: {
          'test.flaky': async () => {
            throw new Error('even geen verbinding');
          },
        },
      });

      const job = await context.database.withTenant(tenant.id, (tx) =>
        enqueueJob(tx, tenant.id, { kind: 'test.flaky', payload: {}, dedupeKey: 'worker-flaky' }),
      );

      await worker.tick();

      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ state: string }>('SELECT state FROM job_queue WHERE id = $1', [job.id]),
      );
      // Standaard is herhaalbaar: een tijdelijke storing die als permanent wordt
      // aangemerkt betekent stil verloren werk.
      expect(row?.state).toBe('retrying');
    });

    it('markeert een onbekend jobtype als definitief mislukt', async () => {
      const worker = new Worker({ db: context.database, kinds: ['test.unknown'], handlers: {} });
      const job = await context.database.withTenant(tenant.id, (tx) =>
        enqueueJob(tx, tenant.id, { kind: 'test.unknown', payload: {}, dedupeKey: 'worker-unknown' }),
      );

      await worker.tick();

      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ state: string }>('SELECT state FROM job_queue WHERE id = $1', [job.id]),
      );
      expect(row?.state).toBe('failed');
    });
  });
});
