import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';
import {
  advanceCursor,
  claimJob,
  completeJob,
  enqueueJob,
  failJob,
  finishSyncRun,
  readCursor,
  reclaimExpiredJobs,
  recordConnectorEvent,
  recordSyncFailure,
  reserveExecution,
  startSyncRun,
} from '../src/repositories/integration.js';

/**
 * De integratielaag tegen een echte PostgreSQL.
 *
 * Wat hier bewezen wordt bestaat alléén in een echte database en zou door een
 * nagebootste variant precies worden weggenomen:
 *
 *  - `FOR UPDATE SKIP LOCKED` dat twee workers dezelfde job niet laat pakken;
 *  - unieke indexen die een dubbele boeking tegenhouden ondanks gelijktijdigheid;
 *  - row level security op de nieuwe tabellen;
 *  - een cursor die na een mislukking niet vooruit is gegaan.
 *
 * Zonder `STROOMLIJN_DATABASE_URL` slaan deze tests zichzelf over. Dat is geen
 * groen vinkje: zie het Fase 4-eindrapport, waar dit als BLOCKED staat.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Integratielaag', () => {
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

  /* ---------------------------------------------------------------------- */
  /*  Wachtrij                                                               */
  /* ---------------------------------------------------------------------- */

  describe('Wachtrij', () => {
    it('ontdubbelt gelijktijdig ingeplande jobs tot één', async () => {
      // Twee webhooks die tegelijk binnenkomen zien allebei "nog niets in de
      // wachtrij". Alleen een unieke index houdt dat dicht.
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          context.database.withTenant(tenantA.id, (tx) =>
            enqueueJob(tx, tenantA.id, {
              kind: 'finance.sync',
              payload: { system: 'mollie' },
              dedupeKey: 'race-test',
            }),
          ),
        ),
      );

      const ids = new Set(results.map((r) => r.id));
      expect(ids.size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
    });

    it('geeft dezelfde job niet aan twee workers', async () => {
      await context.database.withTenant(tenantA.id, (tx) =>
        enqueueJob(tx, tenantA.id, { kind: 'solo', payload: {}, dedupeKey: 'solo-1' }),
      );

      const [first, second] = await Promise.all([
        context.database.withQueueWorker((tx) => claimJob(tx, 'worker-a', { kinds: ['solo'] })),
        context.database.withQueueWorker((tx) => claimJob(tx, 'worker-b', { kinds: ['solo'] })),
      ]);

      const claimed = [first, second].filter((job) => job !== undefined);
      expect(claimed).toHaveLength(1);
      if (claimed[0] !== undefined) await context.database.withQueueWorker((tx) => completeJob(tx, claimed[0]!.id));
    });

    it('geeft een job van een omgevallen worker weer vrij', async () => {
      const job = await context.database.withTenant(tenantA.id, (tx) =>
        enqueueJob(tx, tenantA.id, { kind: 'crashy', payload: {}, dedupeKey: 'crash-1' }),
      );

      // Claimen en dan de lease laten verlopen — dat is precies wat er gebeurt
      // wanneer een proces omvalt terwijl het werk vasthoudt.
      await context.database.withQueueWorker((tx) => claimJob(tx, 'doomed', { kinds: ['crashy'], leaseMs: 5_000 }));
      await context.database.withQueueWorker((tx) =>
        tx.execute(`UPDATE job_queue SET locked_until = now() - interval '1 minute' WHERE id = $1`, [job.id]),
      );

      const reclaimed = await context.database.withQueueWorker((tx) => reclaimExpiredJobs(tx));
      expect(reclaimed).toBeGreaterThanOrEqual(1);

      const next = await context.database.withQueueWorker((tx) => claimJob(tx, 'survivor', { kinds: ['crashy'] }));
      expect(next?.id).toBe(job.id);
      // De poging is opgehoogd: de tweede worker weet dat dit een herhaling is.
      expect(next?.attempt).toBeGreaterThanOrEqual(2);
    });

    it('stuurt een niet-herhaalbare fout direct naar failed', async () => {
      const job = await context.database.withTenant(tenantA.id, (tx) =>
        enqueueJob(tx, tenantA.id, { kind: 'perm', payload: {}, dedupeKey: 'perm-1' }),
      );
      await context.database.withQueueWorker((tx) => claimJob(tx, 'w', { kinds: ['perm'] }));

      const state = await context.database.withQueueWorker((tx) =>
        failJob(tx, job.id, { error: 'token ingetrokken', retryable: false, runAfter: new Date() }),
      );
      expect(state).toBe('failed');
    });

    it('zet een job in dead_letter zodra de pogingen op zijn', async () => {
      const job = await context.database.withTenant(tenantA.id, (tx) =>
        enqueueJob(tx, tenantA.id, { kind: 'dl', payload: {}, dedupeKey: 'dl-1', maxAttempts: 2 }),
      );

      for (let i = 0; i < 2; i += 1) {
        await context.database.withQueueWorker((tx) => claimJob(tx, 'w', { kinds: ['dl'] }));
        await context.database.withQueueWorker((tx) =>
          failJob(tx, job.id, { error: 'blijft misgaan', retryable: true, runAfter: new Date() }),
        );
      }

      const row = await context.database.withTenant(tenantA.id, (tx) =>
        tx.queryOne<{ state: string }>('SELECT state FROM job_queue WHERE id = $1', [job.id]),
      );
      // Blijft staan om onderzocht te worden; verdwijnt niet.
      expect(row?.state).toBe('dead_letter');
    });

    it('is voor de systeempool onzichtbaar zonder de wachtrijbevoegdheid', async () => {
      // Dit is de regressietest voor de fout die migratie 009 repareert.
      //
      // `job_queue` heeft FORCE ROW LEVEL SECURITY, en FORCE bindt óók de
      // eigenaar van de tabel aan de policies. De systeempool draait zonder
      // tenant-context, dus `app_current_tenant()` is NULL en de tenant-policy
      // geeft nul rijen. Resultaat: `claimJob` kon **nooit** iets claimen — niet
      // zelden, nooit. De worker stond stil zonder één foutmelding.
      //
      // Fixtures konden dit per definitie niet vangen: het gedrag bestaat alleen
      // in PostgreSQL.
      await context.database.withTenant(tenantA.id, (tx) =>
        enqueueJob(tx, tenantA.id, { kind: 'rls-probe', payload: {}, dedupeKey: 'rls-probe-1' }),
      );

      const invisible = await context.database.withSystem((tx) =>
        tx.query<{ id: string }>(`SELECT id FROM job_queue WHERE kind = 'rls-probe'`),
      );
      expect(invisible, 'de systeempool hoort de wachtrij niet te zien').toHaveLength(0);

      const visible = await context.database.withQueueWorker((tx) =>
        tx.query<{ id: string }>(`SELECT id FROM job_queue WHERE kind = 'rls-probe'`),
      );
      expect(visible, 'met de wachtrijbevoegdheid hoort hij er wél te zijn').toHaveLength(1);

      // En claimen werkt alleen langs die bevoegdheid.
      const claimed = await context.database.withQueueWorker((tx) =>
        claimJob(tx, 'probe-worker', { kinds: ['rls-probe'] }),
      );
      expect(claimed).toBeDefined();
      if (claimed !== undefined) await context.database.withQueueWorker((tx) => completeJob(tx, claimed.id));
    });

    it('houdt de wachtrij van twee tenants gescheiden', async () => {
      await context.database.withTenant(tenantB.id, (tx) =>
        enqueueJob(tx, tenantB.id, { kind: 'iso', payload: {}, dedupeKey: 'iso-b' }),
      );

      const seenByA = await context.database.withTenant(tenantA.id, (tx) =>
        tx.query<{ id: string }>(`SELECT id FROM job_queue WHERE kind = 'iso'`),
      );
      expect(seenByA).toHaveLength(0);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Sync en cursors                                                        */
  /* ---------------------------------------------------------------------- */

  describe('Sync', () => {
    it('laat de cursor staan wanneer de sync mislukt', async () => {
      // De belangrijkste eigenschap van de sync-engine. Een mislukte sync mag
      // nooit voortgang claimen, anders ontstaat er een gat in financiële data
      // dat niemand opmerkt.
      await context.database.withTenant(tenantA.id, (tx) =>
        advanceCursor(tx, tenantA.id, 'mollie', 'settlements', {
          cursor: 'stl_pagina2',
          completeThrough: new Date('2026-04-01'),
          runId: null,
        }),
      );

      const runId = await context.database.withTenant(tenantA.id, (tx) =>
        startSyncRun(tx, tenantA.id, {
          system: 'mollie',
          resource: 'settlements',
          trigger: 'schedule',
          cursorBefore: 'stl_pagina2',
          connectionId: null,
          traceId: 'trace-1',
        }),
      );

      await context.database.withTenant(tenantA.id, async (tx) => {
        await finishSyncRun(tx, tenantA.id, runId, {
          state: 'failed',
          cursorAfter: null,
          counters: { pagesFetched: 0, recordsSeen: 0, recordsIngested: 0, recordsDuplicate: 0, recordsRejected: 0 },
          errorKind: 'ConnectorError',
          errorDetail: 'HTTP 503',
        });
        await recordSyncFailure(tx, tenantA.id, 'mollie', 'settlements', runId);
      });

      const cursor = await context.database.withTenant(tenantA.id, (tx) =>
        readCursor(tx, tenantA.id, 'mollie', 'settlements'),
      );
      expect(cursor?.cursor).toBe('stl_pagina2');
      expect(cursor?.consecutive_failures).toBe(1);
    });

    it('zet de mislukkingsteller terug bij succes', async () => {
      await context.database.withTenant(tenantA.id, (tx) =>
        advanceCursor(tx, tenantA.id, 'mollie', 'settlements', {
          cursor: 'stl_pagina3',
          completeThrough: new Date('2026-04-02'),
          runId: null,
        }),
      );
      const cursor = await context.database.withTenant(tenantA.id, (tx) =>
        readCursor(tx, tenantA.id, 'mollie', 'settlements'),
      );
      expect(cursor?.cursor).toBe('stl_pagina3');
      expect(cursor?.consecutive_failures).toBe(0);
    });

    it('weigert een afgeronde sync zonder eindtijd', async () => {
      // De CHECK-constraint moet dit tegenhouden, niet de applicatie.
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO sync_runs (tenant_id, system, resource, state, finished_at)
             VALUES ($1, 'mollie', 'settlements', 'succeeded', NULL)`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrow();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Webhooks                                                               */
  /* ---------------------------------------------------------------------- */

  describe('Connector-gebeurtenissen', () => {
    const event = {
      system: 'mollie',
      externalEventId: 'tr_dubbel',
      eventType: 'payment.paid',
      resourceKind: 'payment',
      resourceId: 'tr_dubbel',
      signatureStatus: 'valid' as const,
      bodySha256: 'a'.repeat(64),
      payload: { id: 'tr_dubbel' },
    };

    it('maakt van drie identieke webhooks één rij', async () => {
      // Leveranciers sturen dezelfde webhook meerdere keren; dat is hun manier
      // om levering te garanderen, geen storing.
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          context.database.withTenant(tenantA.id, (tx) => recordConnectorEvent(tx, tenantA.id, event)),
        ),
      );
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
    });

    it('behandelt dezelfde resource met andere inhoud als nieuw nieuws', async () => {
      const changed = { ...event, bodySha256: 'b'.repeat(64) };
      const result = await context.database.withTenant(tenantA.id, (tx) =>
        recordConnectorEvent(tx, tenantA.id, changed),
      );
      expect(result.created).toBe(true);
    });

    it('legt een ongeldige handtekening vast in plaats van hem weg te gooien', async () => {
      // Een gespooft verzoek is een beveiligingssignaal. Weggooien betekent dat
      // een aanvalspoging geen spoor achterlaat.
      const spoofed = { ...event, externalEventId: 'tr_spoof', signatureStatus: 'invalid' as const };
      const result = await context.database.withTenant(tenantA.id, (tx) =>
        recordConnectorEvent(tx, tenantA.id, spoofed),
      );
      expect(result.created).toBe(true);

      const row = await context.database.withTenant(tenantA.id, (tx) =>
        tx.queryOne<{ signature_status: string; state: string }>(
          `SELECT signature_status, state FROM connector_events WHERE id = $1`,
          [result.id],
        ),
      );
      expect(row?.signature_status).toBe('invalid');
      expect(row?.state).toBe('received');
    });

    it('houdt gebeurtenissen van twee tenants gescheiden', async () => {
      await context.database.withTenant(tenantB.id, (tx) => recordConnectorEvent(tx, tenantB.id, event));
      const seenByA = await context.database.withTenant(tenantA.id, (tx) =>
        tx.query<{ id: string }>(`SELECT id FROM connector_events WHERE external_event_id = 'tr_dubbel'`),
      );
      // Alleen de eigen twee (verschillende body-hashes), niet die van B.
      expect(seenByA).toHaveLength(2);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Idempotentie van uitvoeringen                                          */
  /* ---------------------------------------------------------------------- */

  describe('Uitvoeringen', () => {
    const base = {
      idempotencyKey: 'key-abc',
      actionKind: 'book_bank_transaction',
      targetSystem: 'exactonline',
      targetResource: '20260042',
      amount: 12_100,
      currency: 'EUR',
      summary: 'Boeking',
      status: 'pending',
      policyRuleId: 'POL-005-supervised-mode',
      policyReason: 'begeleide modus',
      approvalId: null,
      exceptionId: null,
      jobId: null,
      traceId: 'trace-x',
      expectedOutstanding: 12_100,
    };

    it('laat dezelfde sleutel maar één keer reserveren, ook gelijktijdig', async () => {
      // Dit is wat een dubbele boeking daadwerkelijk tegenhoudt — niet een
      // controle in de applicatie, want die verliest van gelijktijdigheid.
      const results = await Promise.all(
        [1, 2, 3, 4].map(() =>
          context.database.withTenant(tenantA.id, (tx) => reserveExecution(tx, tenantA.id, base)),
        ),
      );
      expect(new Set(results.map((r) => r.id)).size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
    });

    it('staat dezelfde sleutel bij een andere tenant wél toe', async () => {
      // De sleutel is uniek per tenant, niet globaal. Anders zou tenant B geen
      // boeking kunnen doen omdat tenant A toevallig hetzelfde bedrag boekte.
      const result = await context.database.withTenant(tenantB.id, (tx) => reserveExecution(tx, tenantB.id, base));
      expect(result.created).toBe(true);
    });

    it('weigert een status die niet in de lijst staat', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO financial_executions
               (tenant_id, idempotency_key, action_kind, target_system, target_resource,
                amount, currency, summary, status, policy_rule_id, policy_reason)
             VALUES ($1, 'key-bad', 'book_bank_transaction', 'exactonline', 'x',
                     100, 'EUR', 's', 'unknown', 'r', 'r')`,
            [tenantA.id],
          ),
        ),
      ).rejects.toThrow();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  RLS op de nieuwe tabellen                                              */
  /* ---------------------------------------------------------------------- */

  describe('Row level security', () => {
    it('staat op FORCE voor elke nieuwe tabel', async () => {
      // FORCE is de belangrijke: zonder dat omzeilt de eigenaar van de tabel
      // elke policy, en dan lijkt alles te werken terwijl de isolatie weg is.
      const rows = await context.database.withSystem((tx) =>
        tx.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
          `SELECT relname, relrowsecurity, relforcerowsecurity
             FROM pg_class
            WHERE relname IN ('sync_runs', 'sync_cursors', 'job_queue',
                              'connector_events', 'execution_verifications')
              AND relkind = 'r'`,
        ),
      );

      expect(rows).toHaveLength(5);
      for (const row of rows) {
        expect(row.relrowsecurity, `${row.relname} heeft RLS uit`).toBe(true);
        expect(row.relforcerowsecurity, `${row.relname} heeft FORCE uit`).toBe(true);
      }
    });

    it('weigert schrijven naar een andere tenant', async () => {
      await expect(
        context.database.withTenant(tenantA.id, (tx) =>
          tx.execute(
            `INSERT INTO job_queue (tenant_id, kind, payload) VALUES ($1, 'sneaky', '{}'::jsonb)`,
            [tenantB.id],
          ),
        ),
      ).rejects.toThrow();
    });
  });
});
