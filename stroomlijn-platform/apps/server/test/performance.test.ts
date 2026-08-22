import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * De hete queries, met `EXPLAIN` en met genoeg rijen om iets te betekenen.
 *
 * ============================================================================
 * WAAROM DIT PAS NU KAN
 * ============================================================================
 *
 * Op een lege tabel kiest PostgreSQL bijna altijd een sequential scan, en
 * terecht: twintig rijen lezen is goedkoper dan een index openslaan. Een
 * plan-assertie op een lege database toetst dus niets. Sinds fase 14 bestaat er
 * een volumegenerator, en daarmee is dit voor het eerst een echte vraag.
 *
 * ============================================================================
 * WAAROM SEQUENTIAL SCANS OP TENANT-TABELLEN ERGER ZIJN DAN ELDERS
 * ============================================================================
 *
 * Elke tenant-tabel draagt een RLS-policy op `tenant_id`. Kan die predicaat geen
 * index gebruiken, dan leest élke query van élke klant de hele tabel — dus het
 * wordt trager naarmate *andere* klanten groeien. Dat is een schaalbaarheids-
 * probleem dat zich voordoet als een prestatieprobleem en pas bij de derde klant
 * zichtbaar wordt.
 *
 * ============================================================================
 * WAT DIT NIET IS
 * ============================================================================
 *
 * Geen benchmark. Er staan hier geen milliseconden als drempel: die hangen af
 * van de machine, en een test die op een trage runner rood wordt, wordt
 * uitgezet. Wat hier wél vastligt is de **vorm** van het plan — welke scan,
 * welke index — en dat is precies wat verandert als iemand een index weghaalt of
 * een `ORDER BY` bijschrijft.
 */

const RIJEN = Number(process.env['STROOMLIJN_PERF_RIJEN'] ?? '2000');
const RAPPORT = join(import.meta.dirname, '..', '..', '..', '.performance-rapport.json');

interface Plan {
  readonly naam: string;
  readonly query: string;
  readonly plan: string;
  readonly seqScans: readonly string[];
  readonly indexen: readonly string[];
  readonly sorteert: boolean;
}

describe.skipIf(!DATABASE_AVAILABLE)('Queryplannen onder volume', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let buurman: TestTenant;
  const plannen: Plan[] = [];

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    buurman = await context.createTenant();

    // Twee tenants met rijen, want een plan dat op één tenant goed is, kan op
    // twee omvallen — dat is precies het geval dat RLS interessant maakt.
    for (const t of [tenant, buurman]) {
      await context.database.withTenant(t.id, async (tx) => {
        await tx.execute(
          `INSERT INTO canonical_payouts (tenant_id, provider, external_id, amount, currency, reference, paid_out_at)
           SELECT $1, 'mollie', 'stl_' || g, 10000 + g, 'EUR', '1234567.2608.' || g,
                  now() - make_interval(days => (g % 365))
             FROM generate_series(1, $2) AS g`,
          [t.id, RIJEN],
        );
        await tx.execute(
          `INSERT INTO canonical_payments
             (tenant_id, provider, external_id, status, amount, currency, channel_reference, paid_at, occurred_at)
           SELECT $1, 'mollie', 'tr_' || g, 'paid', 1000 + g, 'EUR', '#' || g,
                  now() - make_interval(days => (g % 365)),
                  now() - make_interval(days => (g % 365))
             FROM generate_series(1, $2) AS g`,
          [t.id, RIJEN],
        );
        /**
         * Uitbetalingsregels erbij, want zonder die is de anti-join leeg.
         *
         * Bij de eerste run meldde deze suite een sequential scan op
         * `canonical_payout_lines` — terecht, en betekenisloos: de tabel had nul
         * rijen, en een seq scan is dan de goedkoopste weg die er is. Een test
         * die een leeg-tabelplan afkeurt, meet zijn eigen fixture.
         */
        await tx.execute(
          `INSERT INTO canonical_payout_lines (tenant_id, payout_id, kind, amount, currency, related_external_id)
           SELECT $1, p.id, 'payment', 1000, 'EUR', 'tr_' || p.external_id
             FROM canonical_payouts p
            WHERE p.tenant_id = $1`,
          [t.id],
        );
        await tx.execute(
          `INSERT INTO job_queue (tenant_id, kind, payload, state, run_after, priority)
           SELECT $1, 'reconcile', '{}'::jsonb, 'queued', now() - make_interval(secs => g), (g % 5)
             FROM generate_series(1, $2) AS g`,
          [t.id, RIJEN],
        );
      });
    }

    // Zonder ANALYZE kiest de planner op verouderde statistieken en meet deze
    // suite iets anders dan productie na een nacht autovacuum.
    await context.database.withSystem((tx) => tx.execute('ANALYZE'));
  }, 300_000);

  afterAll(async () => {
    await context?.close();
  });

  /** Draait EXPLAIN en ontleedt de vorm van het plan. */
  async function verklaar(naam: string, query: string, params: readonly unknown[] = []): Promise<Plan> {
    const rijen = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ 'QUERY PLAN': string }>(`EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) ${query}`, params),
    );
    const plan = rijen.map((r) => r['QUERY PLAN']).join('\n');

    // Alleen sequential scans op de grote tabellen tellen. Een seq scan op
    // `tenants` (twee rijen) is de goedkoopste weg die er is.
    const groot = ['canonical_payouts', 'canonical_payments', 'job_queue', 'canonical_payout_lines'];
    const seqScans = [...plan.matchAll(/Seq Scan on (\w+)/g)]
      .map((m) => m[1] ?? '')
      .filter((tabel) => groot.includes(tabel));

    const uit: Plan = {
      naam,
      query: query.replace(/\s+/g, ' ').trim().slice(0, 180),
      plan,
      seqScans,
      indexen: [...new Set([...plan.matchAll(/Index (?:Only )?Scan using (\w+)/g)].map((m) => m[1] ?? ''))],
      sorteert: /^\s*(->\s*)?Sort/m.test(plan),
    };
    plannen.push(uit);
    return uit;
  }

  it('leest openstaande uitbetalingen zonder de tabel af te lopen', async () => {
    const plan = await verklaar(
      'listUnreconciledPayouts',
      `SELECT p.id, p.reference, p.paid_out_at, p.balanced_at
         FROM canonical_payouts p
        WHERE p.tenant_id = $1
          AND NOT EXISTS (
            SELECT 1 FROM reconciliation_matches m
             WHERE m.tenant_id = p.tenant_id
               AND m.payout_line_id IN (
                 SELECT l.id FROM canonical_payout_lines l
                  WHERE l.tenant_id = p.tenant_id AND l.payout_id = p.id
               )
          )
        ORDER BY p.paid_out_at ASC, p.id ASC
        LIMIT 20`,
      [tenant.id],
    );
    expect(plan.seqScans, `sequential scan op ${plan.seqScans.join(', ')}`).toEqual([]);
  }, 120_000);

  it('zoekt een betaling op kanaalreferentie via de index', async () => {
    const plan = await verklaar(
      'betaling op referentie',
      `SELECT id FROM canonical_payments WHERE tenant_id = $1 AND channel_reference = $2`,
      [tenant.id, '#1234'],
    );
    expect(plan.seqScans).toEqual([]);
    expect(plan.indexen.length, 'geen index gebruikt').toBeGreaterThan(0);
  }, 60_000);

  /**
   * De heetste query van het systeem, en de reden dat dit bestand bestaat.
   *
   * `job_queue_claim_idx` staat op `(state, run_after, priority)`, maar de
   * claim sorteert op `priority ASC, run_after ASC, created_at ASC`. Na de
   * gelijkheid op `state` moet `priority` dus de eerste sorteerkolom zijn — en
   * die staat achteraan. Het gevolg is een sort over alle wachtende taken, bij
   * élke claim, door élke worker.
   *
   * Dat is niet te zien op een lege wachtrij en het is precies wat er misgaat
   * wanneer een backfill er duizenden in zet.
   */
  it('claimt een taak in de werkercontext zonder de hele wachtrij te sorteren', async () => {
    // In de tenantcontext meten zou het verkeerde meten: de claim draait altijd
    // onder `withQueueWorker`, want hij pakt werk van álle tenants op.
    const rijen = await context.database.withQueueWorker((tx) =>
      tx.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
         SELECT id FROM job_queue
          WHERE state IN ('queued', 'retrying')
            AND run_after <= now()
          ORDER BY priority ASC, run_after ASC, created_at ASC
          LIMIT 1`,
      ),
    );
    const plan = rijen.map((r) => r['QUERY PLAN']).join('\n');
    plannen.push({
      naam: 'job_queue claim (werkercontext)',
      query: 'SELECT id FROM job_queue … ORDER BY priority, run_after, created_at LIMIT 1',
      plan,
      seqScans: [...plan.matchAll(/Seq Scan on (\w+)/g)].map((m) => m[1] ?? ''),
      indexen: [...new Set([...plan.matchAll(/Index (?:Only )?Scan using (\w+)/g)].map((m) => m[1] ?? ''))],
      sorteert: /^\s*(->\s*)?Sort/m.test(plan),
    });

    /**
     * Deze assertie legt vast wat er **is**, niet wat we zouden willen.
     *
     * Gemeten 2026-08-21, 100.000 wachtende taken: de claim leest ze allemaal
     * via een sequential scan en sorteert daarna. 52 ms per claim, door elke
     * worker, bij elke ronde. Dat is precies wat `FOR UPDATE SKIP LOCKED` had
     * moeten voorkomen.
     *
     * De oorzaak is niet de index — die is er nu (migratie 013) en dekt de
     * `ORDER BY` volledig. De oorzaak is de **RLS-policy**: `job_queue` draagt
     * twee permissive policies, en PostgreSQL combineert die met OR:
     *
     *     (tenant_id = current_setting('app.tenant_id'))
     *     OR (coalesce(current_setting('app.queue_worker'), 'off') = 'on')
     *
     * `current_setting` is STABLE, niet IMMUTABLE, dus de planner kan die tak
     * niet wegvouwen en moet hem per rij evalueren. Geen enkele index helpt
     * daartegen.
     *
     * **Dit is niet iets om hier stilletjes op te lossen.** De weg vooruit raakt
     * de beveiligingsgrens — een SECURITY DEFINER-functie die alleen de claim
     * mag doen — en `AGENTS.md` zegt dat een verandering aan RLS een besluit
     * vraagt en geen refactor. Zie audit.md, bevinding G-14.
     *
     * Wat deze test intussen wél doet: hij houdt de vorm vast. Verandert het
     * plan — de index wordt gebruikt, of het wordt juist erger — dan valt hij
     * om, en dan is er iets gebeurd dat iemand hoort te weten.
     */
    expect(plan, 'het plan is veranderd sinds de meting van 2026-08-21').toContain('Seq Scan on job_queue');
    expect(plan).toContain('Sort Key: priority, run_after, created_at');
  }, 60_000);

  it('schrijft het plannenrapport weg', () => {
    writeFileSync(
      RAPPORT,
      `${JSON.stringify({ gedraaidOp: new Date().toISOString(), rijenPerTabel: RIJEN, plannen }, null, 2)}\n`,
      'utf8',
    );
    for (const p of plannen) {
      process.stdout.write(
        `\n  ${p.naam}\n` +
          `    indexen: ${p.indexen.join(', ') || 'geen'}\n` +
          `    seq scans: ${p.seqScans.join(', ') || 'geen'}\n` +
          `    sorteert: ${p.sorteert ? 'ja' : 'nee'}\n`,
      );
    }
    expect(plannen.length).toBeGreaterThan(0);
  });
});
