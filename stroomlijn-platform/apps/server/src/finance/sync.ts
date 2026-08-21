import type { Database, Tx } from '../db/pool.js';
import {
  EMPTY_COUNTERS,
  advanceCursor,
  finishSyncRun,
  heartbeatSyncRun,
  readCursor,
  recordAudit,
  recordSyncFailure,
  startSyncRun,
  type SyncCounters,
  type SyncTrigger,
} from '../repositories/integration.js';
import { upsertOpenItem, upsertOrder, upsertPayment, upsertPayout, upsertRefund } from '../repositories/finance.js';
import type { CanonicalBatch, FinancialConnector, RejectedRecord } from './ports.js';

/**
 * De synchronisatiemotor.
 *
 * Eén regel bepaalt de vorm van dit bestand:
 *
 *   **de cursor gaat vooruit in dezelfde transactie als de records waar hij over
 *   gaat, en als laatste.**
 *
 * Daardoor bestaat er geen toestand waarin de cursor voortgang claimt die de
 * data niet ondersteunt. Een crash verliest hooguit één pagina, en die wordt
 * gewoon opnieuw opgehaald — veilig, want ingestie is idempotent op
 * (tenant, provider, extern id).
 *
 * De faalwijze die dit voorkomt is de dure: cursor eerst vooruit en dan
 * crashen betekent dat die records **nooit** binnenkomen en dat niets dat ooit
 * opmerkt. Dubbel werk vangt een unieke index op; een gat vangt niemand op.
 *
 * Wat hier bewust *niet* gebeurt: reconciliëren. Een sync haalt op en legt vast.
 * Wat er daarna mee gebeurt is een aparte job, zodat een trage of mislukte
 * reconciliatie nooit de ingestie tegenhoudt.
 */

export interface SyncOptions {
  readonly tenantId: string;
  readonly system: string;
  readonly resource: string;
  readonly trigger: SyncTrigger;
  readonly traceId: string;
  readonly connectionId?: string | null;
  /**
   * Hoeveel pagina's deze aanroep maximaal ophaalt.
   *
   * Begrensd zodat één sync nooit het hele API-budget van een klant opeet en
   * zijn andere koppelingen laat falen. Is er daarna nog werk, dan meldt het
   * resultaat dat en plant de aanroeper een vervolg.
   */
  readonly maxPages?: number;
  /** Opnieuw beginnen in plaats van hervatten. Alleen expliciet, nooit vanzelf. */
  readonly restart?: boolean;
}

export interface SyncResult {
  readonly runId: string;
  readonly state: 'succeeded' | 'failed' | 'partial';
  readonly counters: SyncCounters;
  readonly cursorAfter: string | null;
  /** Is er nog werk? Dan hoort de aanroeper een vervolg in te plannen. */
  readonly hasMore: boolean;
  readonly rejected: readonly RejectedRecord[];
  readonly error: string | null;
}

/** Hoeveel opeenvolgende mislukkingen voordat we stoppen met proberen. */
const FAILURE_THRESHOLD = 5;

/**
 * Schrijft één batch weg en telt wat er gebeurde.
 *
 * De volgorde is niet willekeurig: uitbetalingen vóór betalingen, zodat de
 * regels van een uitbetaling al bestaan wanneer een betaling ernaar verwijst.
 * Openstaande posten staan er los van en mogen overal.
 */
async function persistBatch(
  tx: Tx,
  tenantId: string,
  batch: CanonicalBatch,
): Promise<{ ingested: number; duplicate: number }> {
  let ingested = 0;
  let duplicate = 0;

  const count = (result: { inserted: boolean }): void => {
    if (result.inserted) ingested += 1;
    else duplicate += 1;
  };

  // Orders eerst: een betaling of creditering die naar een order verwijst,
  // hoort die order al te kunnen vinden binnen dezelfde transactie.
  for (const order of batch.orders) count(await upsertOrder(tx, tenantId, order));
  for (const payout of batch.payouts) count(await upsertPayout(tx, tenantId, payout));
  for (const payment of batch.payments) count(await upsertPayment(tx, tenantId, payment));
  for (const refund of batch.refunds) count(await upsertRefund(tx, tenantId, refund));
  for (const item of batch.openItems) count(await upsertOpenItem(tx, tenantId, item));

  return { ingested, duplicate };
}

/**
 * Draait één sync.
 *
 * De lus haalt pagina voor pagina op en commit per pagina. Dat is bewust geen
 * één grote transactie: bij een backfill van een jaar zou dat een transactie van
 * minuten opleveren die bij de eerste hapering alles weggooit. Per pagina
 * committen betekent dat voortgang blijft staan.
 */
export async function runSync(
  db: Database,
  connector: FinancialConnector,
  options: SyncOptions,
): Promise<SyncResult> {
  const { tenantId, system, resource, traceId } = options;
  const maxPages = Math.max(1, options.maxPages ?? 10);

  // 1. Waar waren we gebleven?
  const startCursor = await db.withTenant(tenantId, async (tx) => {
    if (options.restart === true) return null;
    const cursor = await readCursor(tx, tenantId, system, resource);
    return cursor?.cursor ?? null;
  });

  // 2. De run vastleggen vóór het eerste verzoek, zodat een crash tijdens de
  //    eerste pagina een spoor achterlaat in plaats van stilte.
  const runId = await db.withTenant(tenantId, (tx) =>
    startSyncRun(tx, tenantId, {
      system,
      resource,
      trigger: options.trigger,
      cursorBefore: startCursor,
      connectionId: options.connectionId ?? null,
      traceId,
    }),
  );

  let counters: SyncCounters = EMPTY_COUNTERS;
  let cursor = startCursor;
  const rejected: RejectedRecord[] = [];

  try {
    for (let page = 0; page < maxPages; page += 1) {
      // Ophalen gebeurt búiten de transactie. Een netwerkaanroep binnen een
      // openstaande transactie houdt een verbinding en locks vast zolang de
      // leverancier erover doet, en dat is bij een trage API tientallen
      // seconden.
      const result = await connector.sync(resource, { cursor, maxPages: 1 });

      // Vastleggen en de cursor verzetten in één transactie. Dit is de kern.
      const persisted = await db.withTenant(tenantId, async (tx) => {
        const written = await persistBatch(tx, tenantId, result.batch);

        const next: SyncCounters = {
          pagesFetched: counters.pagesFetched + result.pagesFetched,
          recordsSeen: counters.recordsSeen + result.recordsSeen,
          recordsIngested: counters.recordsIngested + written.ingested,
          recordsDuplicate: counters.recordsDuplicate + written.duplicate,
          recordsRejected: counters.recordsRejected + result.rejected.length,
        };

        await heartbeatSyncRun(tx, tenantId, runId, next);

        // Als laatste. Pas nu is de voortgang echt.
        await advanceCursor(tx, tenantId, system, resource, {
          cursor: result.nextCursor,
          completeThrough: result.completeThrough,
          runId,
        });

        return next;
      });

      counters = persisted;
      rejected.push(...result.rejected);
      cursor = result.nextCursor;

      if (cursor === null) break;
    }

    const hasMore = cursor !== null;
    // `partial` en niet `succeeded` zolang er werk overblijft: het verschil
    // bepaalt of er een vervolg ingepland moet worden, en dat wil je niet uit
    // een cursorwaarde hoeven afleiden.
    const state = hasMore ? 'partial' : 'succeeded';

    await db.withTenant(tenantId, async (tx) => {
      await finishSyncRun(tx, tenantId, runId, { state, cursorAfter: cursor, counters });
      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.sync.completed',
        subject: `sync:${runId}`,
        metadata: { system, resource, state, traceId, ...counters },
      });
    });

    return { runId, state, counters, cursorAfter: cursor, hasMore, rejected, error: null };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);

    const failures = await db.withTenant(tenantId, async (tx) => {
      // De staat is `partial` en niet `failed` wanneer er al pagina's binnen
      // zijn: die records staan er echt, en dat wegzetten als "mislukt" is
      // misleidend bij het onderzoeken.
      const state = counters.pagesFetched > 0 ? 'partial' : 'failed';
      await finishSyncRun(tx, tenantId, runId, {
        state,
        cursorAfter: cursor,
        counters,
        errorKind: error instanceof Error ? error.name : 'unknown',
        errorDetail: detail,
      });
      const count = await recordSyncFailure(tx, tenantId, system, resource, runId);
      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.sync.failed',
        subject: `sync:${runId}`,
        metadata: { system, resource, traceId, error: detail.slice(0, 500), consecutiveFailures: count },
      });
      return count;
    });

    return {
      runId,
      state: counters.pagesFetched > 0 ? 'partial' : 'failed',
      counters,
      cursorAfter: cursor,
      // Blijven proberen heeft geen zin meer zodra het er te veel zijn: met een
      // ingetrokken token levert doorgaan alleen een geblokkeerd account op.
      hasMore: failures < FAILURE_THRESHOLD,
      rejected,
      error: detail,
    };
  }
}

/**
 * Zet vastgelopen syncs terug.
 *
 * Een run die zegt te lopen maar zijn hartslag heeft laten vallen is een dood
 * proces. Zonder dit blijft hij voor eeuwig `running` en pakt niemand hem op:
 * de scheduler niet (er loopt er al een) en een mens niet (hij ziet er bezig
 * uit). De cursor blijft staan waar hij stond, dus hervatten is veilig.
 */
export async function reapStaleSyncs(
  db: Database,
  tenantId: string,
  staleAfterMs = 10 * 60_000,
): Promise<number> {
  return db.withTenant(tenantId, async (tx) => {
    const stale = await tx.query<{ id: string; system: string; resource: string }>(
      `SELECT id, system, resource FROM sync_runs
        WHERE tenant_id = $1 AND state = 'running'
          AND heartbeat_at < now() - make_interval(secs => $2)`,
      [tenantId, Math.max(1, Math.round(staleAfterMs / 1000))],
    );

    for (const run of stale) {
      await finishSyncRun(tx, tenantId, run.id, {
        state: 'partial',
        cursorAfter: null,
        counters: EMPTY_COUNTERS,
        errorKind: 'stale',
        errorDetail:
          'De sync liet zijn hartslag vallen; het proces is waarschijnlijk omgevallen. ' +
          'De cursor staat nog op het laatst bevestigde punt, dus hervatten is veilig.',
      });
    }
    return stale.length;
  });
}
