import { retryDelayMs } from '@stroomlijn/finance';
import type { Database } from '../db/pool.js';
import {
  claimJob,
  completeJob,
  failJob,
  reclaimExpiredJobs,
  releaseWorkerLeases,
  type JobRow,
} from '../repositories/integration.js';

/**
 * De duurzame worker.
 *
 * Financiële uitvoering hoort niet in een request-handler. De reden is niet
 * netheid maar overleven: een HTTP-request eindigt wanneer de browser de
 * verbinding verbreekt, en een boeking die halverwege dat moment zit laat een
 * onbekende toestand achter bij de leverancier. Een job overleeft dat.
 *
 * Drie eigenschappen dragen de betrouwbaarheid.
 *
 * **1. Claimen gebeurt met `FOR UPDATE SKIP LOCKED`.** Meerdere workers kunnen
 * tegelijk draaien zonder elkaar te blokkeren en zonder dezelfde job te pakken.
 *
 * **2. Elke job heeft een lease.** Valt een worker om, dan verloopt zijn claim
 * en mag een ander de job overnemen. Dat betekent onvermijdelijk dat een job
 * twee keer kan draaien — en dáárom moet elke handler idempotent zijn. Dat is
 * geen aanbeveling maar een voorwaarde; de idempotentiesleutel in
 * `financial_executions` is wat het waarmaakt.
 *
 * **3. Een niet-herhaalbare fout wordt nooit herhaald.** Een ingetrokken token
 * of een geweigerde boeking gaat direct naar `failed`. Doorgaan met proberen
 * levert geen resultaat op en wél een geblokkeerd account.
 */

export type JobHandler = (job: JobRow, context: JobContext) => Promise<void>;

export interface JobContext {
  readonly db: Database;
  readonly traceId: string;
  readonly workerId: string;
}

/**
 * Een fout waarvan de handler weet dat opnieuw proberen zinloos is.
 *
 * Standaard is een fout wél herhaalbaar — dat is de veilige kant, want een
 * tijdelijke storing die als permanent wordt aangemerkt betekent stil verloren
 * werk. Alleen wie het zeker weet, zegt het expliciet.
 */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export interface WorkerOptions {
  readonly db: Database;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly workerId?: string;
  /**
   * Welke jobtypes deze worker oppakt. Leeg = alles.
   *
   * Bedoeld om het geldpad te scheiden van het bulkpad. Een backfill van een
   * jaar aan uitbetalingen is honderden `finance.sync`-jobs; draait daar één
   * worker op, dan staat een goedgekeurde boeking achter die hele rij te
   * wachten. Met twee pools — één voor `finance.execute`, één voor de rest —
   * kan ophalen nooit boeken ophouden.
   */
  readonly kinds?: readonly string[];
  /** Hoe lang een claim geldig is. Ruim boven de traagste verwachte job. */
  readonly leaseMs?: number;
  /** Wachttijd wanneer er geen werk is. */
  readonly idleDelayMs?: number;
  readonly onEvent?: (event: WorkerEvent) => void;
}

export interface WorkerEvent {
  readonly kind: 'claimed' | 'succeeded' | 'retrying' | 'failed' | 'dead_letter' | 'reclaimed' | 'error';
  readonly jobId?: string;
  readonly jobKind?: string;
  readonly tenantId?: string;
  readonly attempt?: number;
  readonly durationMs?: number;
  readonly detail?: string;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });

export class Worker {
  private readonly db: Database;
  private readonly handlers: Readonly<Record<string, JobHandler>>;
  private readonly workerId: string;
  private readonly kinds: readonly string[] | undefined;
  private readonly leaseMs: number;
  private readonly idleDelayMs: number;
  private readonly onEvent: (event: WorkerEvent) => void;

  private running = false;
  private loop: Promise<void> | null = null;

  constructor(options: WorkerOptions) {
    this.db = options.db;
    this.handlers = options.handlers;
    this.workerId = options.workerId ?? `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    this.kinds = options.kinds;
    this.leaseMs = options.leaseMs ?? 300_000;
    this.idleDelayMs = options.idleDelayMs ?? 1_000;
    this.onEvent = options.onEvent ?? (() => undefined);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  /** Draait de lus? De gezondheidscontrole vraagt dit; niets anders. */
  isRunning(): boolean {
    return this.running;
  }

  /**
   * Netjes stoppen: de lopende job afmaken, dan de eigen leases teruggeven.
   *
   * Dat tweede is het verschil tussen een herstart die niemand merkt en een
   * herstart waarbij het werk vijf minuten stilligt. `reclaimExpiredJobs` pakt
   * een achtergelaten job pas op nadat de lease verloopt; bij een geplande
   * afsluiting hoeven we daar niet op te wachten.
   */
  async stop(): Promise<void> {
    this.running = false;
    await this.loop?.catch(() => undefined);
    this.loop = null;

    try {
      const teruggegeven = await this.db.withQueueWorker((tx) => releaseWorkerLeases(tx, this.workerId));
      if (teruggegeven > 0) {
        this.onEvent({
          kind: 'reclaimed',
          detail: `${teruggegeven} job(s) teruggegeven bij het afsluiten.`,
        });
      }
    } catch (error) {
      // Afsluiten mag nooit klappen op het opruimen. Lukt dit niet, dan valt de
      // job alsnog terug via de lease -- trager, maar niet verloren.
      this.onEvent({
        kind: 'error',
        detail: `leases teruggeven mislukte: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        const worked = await this.tick();
        if (!worked) await sleep(this.idleDelayMs);
      } catch (error) {
        // De lus mag nooit stoppen op een fout. Een databaseverbinding die even
        // wegvalt is geen reden om de worker te beëindigen — dan staat er na een
        // korte storing niets meer klaar om werk op te pakken.
        this.onEvent({
          kind: 'error',
          detail: error instanceof Error ? error.message : String(error),
        });
        await sleep(Math.max(this.idleDelayMs, 2_000));
      }
    }
  }

  /** Eén ronde. Losstaand zodat tests hem deterministisch kunnen aanroepen. */
  async tick(): Promise<boolean> {
    const reclaimed = await this.db.withQueueWorker((tx) => reclaimExpiredJobs(tx));
    if (reclaimed > 0) {
      this.onEvent({ kind: 'reclaimed', detail: `${reclaimed} job(s) van een omgevallen worker teruggezet.` });
    }

    // Claimen loopt onder de wachtrijbevoegdheid en niet onder een tenant: een
    // worker weet vooraf niet welke tenant werk heeft. De tenant komt uit de
    // job, en álles daarna draait binnen `withTenant` — waar RLS het weer
    // overneemt. Zie `Database.withQueueWorker` en migratie 009 voor waarom dit
    // een eigen bevoegdheid is en niet `withSystem`.
    const job = await this.db.withQueueWorker((tx) => claimJob(tx, this.workerId, {
        leaseMs: this.leaseMs,
        ...(this.kinds === undefined ? {} : { kinds: this.kinds }),
      }));
    if (job === undefined) return false;

    this.onEvent({
      kind: 'claimed',
      jobId: job.id,
      jobKind: job.kind,
      tenantId: job.tenant_id,
      attempt: job.attempt,
    });

    const startedAt = Date.now();
    const handler = this.handlers[job.kind];

    if (handler === undefined) {
      // Een onbekend jobtype is een programmeerfout, geen storing. Opnieuw
      // proberen lost dat niet op en zou de wachtrij verstoppen.
      await this.db.withQueueWorker((tx) =>
        failJob(tx, job.id, {
          error: `Geen handler voor jobtype '${job.kind}'.`,
          retryable: false,
          runAfter: new Date(),
        }),
      );
      this.onEvent({ kind: 'failed', jobId: job.id, jobKind: job.kind, detail: 'onbekend jobtype' });
      return true;
    }

    try {
      await handler(job, {
        db: this.db,
        traceId: job.trace_id ?? job.id,
        workerId: this.workerId,
      });
      await this.db.withQueueWorker((tx) => completeJob(tx, job.id));
      this.onEvent({
        kind: 'succeeded',
        jobId: job.id,
        jobKind: job.kind,
        tenantId: job.tenant_id,
        attempt: job.attempt,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      const permanent = error instanceof PermanentJobError;
      const detail = error instanceof Error ? error.message : String(error);
      // Exponentiële backoff met jitter. De jitter is er omdat honderd tenants
      // die tegelijk een 429 krijgen anders ook tegelijk opnieuw proberen.
      const delay = retryDelayMs(Math.max(1, job.attempt));

      const state = await this.db.withQueueWorker((tx) =>
        failJob(tx, job.id, {
          error: detail,
          retryable: !permanent,
          runAfter: new Date(Date.now() + delay),
        }),
      );

      this.onEvent({
        kind: state === 'retrying' ? 'retrying' : state === 'dead_letter' ? 'dead_letter' : 'failed',
        jobId: job.id,
        jobKind: job.kind,
        tenantId: job.tenant_id,
        attempt: job.attempt,
        durationMs: Date.now() - startedAt,
        detail,
      });
    }

    return true;
  }
}
