import type { Database, Tx } from '../db/pool.js';
import { enqueueJob } from '../repositories/integration.js';

/**
 * De synchronisatie-scheduler.
 *
 * Tot nu toe gebeurde er niets uit zichzelf: jobs bestonden, de worker bestond,
 * maar niemand zette werk klaar. Dit is wat het systeem laat ademen.
 *
 * Vier eigenschappen die het veilig maken om onbewaakt te laten draaien.
 *
 * **1. Een advisory lock.** Draaien er twee instanties, dan doet er één de
 * ronde. Zonder die grendel plant elke instantie dezelfde sync in — en hoewel de
 * dedupe-index in `job_queue` dat opvangt, is twee keer hetzelfde werk aanbieden
 * en één keer een unieke-sleutelfout krijgen geen gedrag dat je in de logs wilt
 * zien terugkomen als normaal.
 *
 * **2. De ronde plant in, hij synchroniseert niet.** Hij zet jobs in de
 * wachtrij en is daarna klaar. Een trage API kan de scheduler dus nooit ophouden,
 * en een omgevallen scheduler laat lopend werk ongemoeid.
 *
 * **3. Een harde grens op gelijktijdig werk per systeem.** Exact staat 60
 * aanroepen per minuut per administratie toe. Honderd tenants tegelijk inplannen
 * is technisch mogelijk en praktisch een storing bij de klant. Zie
 * `MAX_IN_FLIGHT_PER_SYSTEM`.
 *
 * **4. Terugkijken op mislukkingen.** Een tenant waar het misgaat wordt niet
 * eindeloos opnieuw geprobeerd; na een aantal fouten valt hij uit de ronde tot
 * iemand ernaar kijkt. Blijven hameren met een ingetrokken token levert alleen
 * een geblokkeerd account op.
 */

/** Zelfde getal op elke instantie; hiermee pakken ze dezelfde grendel. */
const ADVISORY_LOCK_KEY = 4_182_337_002;

/**
 * Hoeveel syncs er per systeem tegelijk in de wachtrij mogen staan.
 *
 * De binding is Exact: 60 aanroepen per minuut per administratie. Eén sync-hap
 * doet er in het slechtste geval vijf pagina's van, dus vier tegelijk laat ruim
 * genoeg over voor de schrijfacties, die belangrijker zijn dan het ophalen.
 *
 * Dit getal is een aanname, geen meting. Het staat hier expliciet zodat het
 * bijgesteld kan worden zodra er echte cijfers zijn.
 */
const MAX_IN_FLIGHT_PER_SYSTEM: Readonly<Record<string, number>> = {
  exactonline: 4,
  mollie: 8,
};

/** Na zoveel opeenvolgende fouten stopt de scheduler met deze combinatie. */
const ERROR_THRESHOLD = 5;

/** Welke bronnen er per systeem opgehaald worden. */
const RESOURCES: readonly { system: string; resource: string }[] = Object.freeze([
  { system: 'mollie', resource: 'settlements' },
  { system: 'exactonline', resource: 'open_items' },
]);

export interface SyncSchedulerOptions {
  readonly database: Database;
  readonly intervalMs?: number;
  readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: Record<string, unknown>) => void;
  /** Injecteerbaar zodat tests niet van de echte klok afhangen. */
  readonly now?: () => Date;
}

export interface SchedulerRound {
  readonly skipped: boolean;
  readonly enqueued: number;
  readonly throttled: number;
  readonly considered: number;
  readonly errors: readonly string[];
}

interface DueRow {
  tenant_id: string;
  system: string;
  resource: string;
  sync_interval_minutes: number;
}

export class SyncScheduler {
  private readonly database: Database;
  private readonly intervalMs: number;
  private readonly log: NonNullable<SyncSchedulerOptions['log']>;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(options: SyncSchedulerOptions) {
    this.database = options.database;
    // Elke minuut kijken of er iets moet. Het ínplannen is goedkoop; de
    // frequentie waarmee een tenant daadwerkelijk gesynchroniseerd wordt staat
    // in `sync_interval_minutes` per tenant.
    this.intervalMs = options.intervalMs ?? 60_000;
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.log('error', 'sync-scheduler ronde mislukte', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Staat de timer aan? De gezondheidscontrole vraagt dit; niets anders. */
  isRunning(): boolean {
    return this.timer !== undefined;
  }

  /**
   * Eén ronde. Losstaand zodat tests hem deterministisch kunnen aanroepen.
   *
   * De hele ronde draait onder de wachtrijbevoegdheid: welke tenants werk nodig
   * hebben is per definitie een tenant-overstijgende vraag. Zie migratie 009.
   */
  async runOnce(): Promise<SchedulerRound> {
    // Overlappende rondes voorkomen binnen dit proces; de advisory lock doet
    // hetzelfde tussen processen.
    if (this.running) {
      return { skipped: true, enqueued: 0, throttled: 0, considered: 0, errors: [] };
    }
    this.running = true;

    try {
      return await this.database.withQueueWorker(async (tx) => {
        const locked = await tx.queryOne<{ locked: boolean }>(
          'SELECT pg_try_advisory_xact_lock($1) AS locked',
          [ADVISORY_LOCK_KEY],
        );
        if (locked?.locked !== true) {
          return { skipped: true, enqueued: 0, throttled: 0, considered: 0, errors: [] };
        }

        return this.round(tx);
      });
    } finally {
      this.running = false;
    }
  }

  private async round(tx: Tx): Promise<SchedulerRound> {
    const errors: string[] = [];
    let enqueued = 0;
    let throttled = 0;

    // Hoeveel werk staat er per systeem al klaar of te draaien? Dit is de rem.
    const inFlight = await tx.query<{ system: string; count: string }>(
      `SELECT payload->>'system' AS system, count(*)::text AS count
         FROM job_queue
        WHERE kind = 'finance.sync' AND state IN ('queued', 'running', 'retrying')
        GROUP BY payload->>'system'`,
    );
    const load = new Map(inFlight.map((row) => [row.system, Number(row.count)]));

    const due = await this.findDue(tx);

    for (const row of due) {
      const limit = MAX_IN_FLIGHT_PER_SYSTEM[row.system] ?? 4;
      const current = load.get(row.system) ?? 0;

      if (current >= limit) {
        // Niet inplannen én `next_due_at` niet verzetten: deze tenant is de
        // volgende ronde gewoon weer aan de beurt. Anders zou een drukke
        // periode een tenant stilzwijgend overslaan.
        throttled += 1;
        continue;
      }

      try {
        const job = await enqueueJob(tx, row.tenant_id, {
          kind: 'finance.sync',
          payload: { system: row.system, resource: row.resource, trigger: 'schedule' },
          // Eén openstaande sync per (tenant, systeem, bron). Staat er al een,
          // dan is deze ronde een no-op — precies de bedoeling.
          dedupeKey: `sync:${row.system}:${row.resource}`,
          traceId: `sched-${this.now().toISOString()}`,
        });

        if (job.created) {
          enqueued += 1;
          load.set(row.system, current + 1);
        }

        await tx.execute(
          `UPDATE sync_schedule
              SET last_enqueued_at = now(),
                  next_due_at = now() + make_interval(mins => $4),
                  consecutive_errors = 0,
                  last_error = NULL
            WHERE tenant_id = $1 AND system = $2 AND resource = $3`,
          [row.tenant_id, row.system, row.resource, row.sync_interval_minutes],
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        errors.push(`${row.tenant_id}/${row.system}: ${detail}`);
        await tx.execute(
          `UPDATE sync_schedule
              SET consecutive_errors = consecutive_errors + 1,
                  last_error = $4,
                  next_due_at = now() + make_interval(mins => $5)
            WHERE tenant_id = $1 AND system = $2 AND resource = $3`,
          [row.tenant_id, row.system, row.resource, detail.slice(0, 2000), Math.max(5, row.sync_interval_minutes)],
        );
      }
    }

    if (enqueued > 0 || errors.length > 0) {
      this.log('info', 'sync-scheduler ronde', { enqueued, throttled, considered: due.length, errors: errors.length });
    }

    return { skipped: false, enqueued, throttled, considered: due.length, errors };
  }

  /**
   * Welke (tenant, systeem, bron)-combinaties zijn aan de beurt?
   *
   * De `LEFT JOIN` op `sync_schedule` is er zodat een tenant die net is
   * ingeschakeld meteen meedoet: er is dan nog geen planningsrij, en die telt
   * als "nu aan de beurt". De rij wordt vervolgens aangemaakt zodat de teller
   * ergens kan staan.
   */
  private async findDue(tx: Tx): Promise<readonly DueRow[]> {
    const rows: DueRow[] = [];

    for (const { system, resource } of RESOURCES) {
      const due = await tx.query<DueRow>(
        `SELECT s.tenant_id, $1::text AS system, $2::text AS resource, s.sync_interval_minutes
           FROM reconciliation_settings s
           LEFT JOIN sync_schedule q
             ON q.tenant_id = s.tenant_id AND q.system = $1 AND q.resource = $2
          WHERE s.sync_enabled = true
            AND (q.next_due_at IS NULL OR q.next_due_at <= now())
            AND coalesce(q.consecutive_errors, 0) < $3
          ORDER BY coalesce(q.last_enqueued_at, to_timestamp(0)) ASC, s.tenant_id ASC
          LIMIT 50`,
        [system, resource, ERROR_THRESHOLD],
      );

      for (const row of due) {
        // Zorgen dat er een planningsrij is om de teller in bij te houden.
        await tx.execute(
          `INSERT INTO sync_schedule (tenant_id, system, resource)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, system, resource) DO NOTHING`,
          [row.tenant_id, system, resource],
        );
        rows.push(row);
      }
    }

    return rows;
  }

  /**
   * Zet de teller terug nadat iemand een probleem heeft opgelost.
   *
   * Zonder deze knop blijft een tenant die één keer vijf fouten maakte voor
   * altijd buiten de ronde, ook nadat de koppeling hersteld is.
   */
  async resume(tenantId: string): Promise<number> {
    return this.database.withQueueWorker((tx) =>
      tx.execute(
        `UPDATE sync_schedule
            SET consecutive_errors = 0, last_error = NULL, next_due_at = now()
          WHERE tenant_id = $1`,
        [tenantId],
      ),
    );
  }
}
