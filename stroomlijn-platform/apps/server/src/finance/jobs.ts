import type { FinancialAction, Money } from '@stroomlijn/finance';
import type { Database } from '../db/pool.js';
import { enqueueJob, markConnectorEvent, recordAudit } from '../repositories/integration.js';
import { listUnreconciledPayouts } from '../repositories/finance.js';
import { runSync } from './sync.js';
import { runReconciliation } from './services/reconcile.js';
import { executeApprovedAction } from './services/execute.js';
import { PermanentJobError, type JobHandler } from './worker.js';
import type { FinancialConnector, WritingConnector } from './ports.js';

/**
 * De jobtypes waaruit de keten bestaat.
 *
 * Elke job is klein en heeft één verantwoordelijkheid, en elke job plant zijn
 * eigen vervolg. Dat is bewust geen grote "doe alles"-job:
 *
 *  - een trage reconciliatie mag de ingestie niet ophouden;
 *  - een mislukte boeking mag de sync niet ongedaan maken;
 *  - opnieuw proberen moet het *deel* herhalen dat faalde, niet alles.
 *
 * Alle vier zijn idempotent, want de worker kan een job opnieuw draaien nadat
 * een collega omviel. Waar die idempotentie precies vandaan komt staat per
 * handler beschreven — het is nergens vanzelfsprekend.
 */

export interface ConnectorFactory {
  /** Levert de leesconnector voor dit systeem, of `undefined` als er geen koppeling is. */
  reader(tenantId: string, system: string): Promise<FinancialConnector | undefined>;
  /** Levert de schrijfconnector voor het boekhoudpakket. */
  writer(tenantId: string, system: string): Promise<WritingConnector | undefined>;
  /** Leest het openstaande bedrag, voor hervalidatie vlak vóór het boeken. */
  readOutstanding(tenantId: string, system: string, resource: string): Promise<Money | null>;
}

export interface JobDeps {
  readonly db: Database;
  readonly connectors: ConnectorFactory;
}

/* -------------------------------------------------------------------------- */
/*  finance.sync                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Haalt een hap gegevens op.
 *
 * Idempotent doordat ingestie op (tenant, provider, extern id) botst: dezelfde
 * pagina twee keer verwerken levert duplicaten op in de teller en geen tweede
 * record in de database.
 *
 * Plant zichzelf opnieuw in wanneer er nog werk is. Dat is de reden dat een
 * backfill van een jaar niet één job van een uur is maar honderd van een paar
 * seconden: een lange job die op 95% omvalt begint weer bij nul.
 */
export function syncHandler(deps: JobDeps): JobHandler {
  return async (job, context) => {
    const payload = job.payload as { system?: string; resource?: string; trigger?: string; restart?: boolean };
    const system = payload.system;
    const resource = payload.resource;

    if (system === undefined || resource === undefined) {
      throw new PermanentJobError('finance.sync zonder system of resource; deze job kan nooit slagen.');
    }

    const connector = await deps.connectors.reader(job.tenant_id, system);
    if (connector === undefined) {
      throw new PermanentJobError(
        `Er is geen actieve koppeling met ${system} voor deze tenant. Opnieuw proberen helpt niet ` +
          `zolang de klant niet opnieuw koppelt.`,
      );
    }

    const health = await connector.health();
    if (!health.ok) {
      // Een koppeling die opnieuw geautoriseerd moet worden is permanent kapot
      // vanuit ons gezichtspunt. Blijven proberen levert alleen een geblokkeerd
      // account op.
      if (health.needsReconnect) throw new PermanentJobError(health.detail);
      throw new Error(health.detail);
    }

    const result = await runSync(deps.db, connector, {
      tenantId: job.tenant_id,
      system,
      resource,
      trigger: (payload.trigger as 'manual' | 'schedule' | 'webhook' | 'backfill') ?? 'schedule',
      traceId: context.traceId,
      restart: payload.restart === true,
    });

    if (result.error !== null && result.counters.pagesFetched === 0) {
      throw new Error(result.error);
    }

    await deps.db.withTenant(job.tenant_id, async (tx) => {
      // Nog werk? Dan een vervolg. De dedupe-sleutel bevat de cursor, zodat twee
      // vervolgen op hetzelfde punt één job worden maar een volgend punt gewoon
      // een nieuwe krijgt.
      if (result.hasMore) {
        await enqueueJob(tx, job.tenant_id, {
          kind: 'finance.sync',
          payload: { system, resource, trigger: 'schedule' },
          dedupeKey: `sync:${system}:${resource}:${result.cursorAfter ?? 'start'}`,
          traceId: context.traceId,
        });
      }

      // Nieuwe uitbetalingen willen gereconcilieerd worden. Als aparte job,
      // zodat een trage reconciliatie de volgende sync niet ophoudt.
      if (system === 'mollie' && result.counters.recordsIngested > 0) {
        const payouts = await listUnreconciledPayouts(tx, job.tenant_id, 20);
        for (const payout of payouts) {
          await enqueueJob(tx, job.tenant_id, {
            kind: 'finance.reconcile',
            payload: { payoutId: payout.id },
            dedupeKey: `reconcile:${payout.id}`,
            traceId: context.traceId,
          });
        }
      }
    });
  };
}

/* -------------------------------------------------------------------------- */
/*  finance.reconcile                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Reconcilieert één uitbetaling.
 *
 * Idempotent op twee manieren: een uitzondering met dezelfde (code, onderwerp)
 * die al openstaat wordt niet opnieuw aangemaakt, en een nieuwe match zet de
 * vorige op `superseded_at` in plaats van er een tweede naast te zetten.
 *
 * Er ontstaat hier geen boeking. Wat er met een uitzondering gebeurt, beslist de
 * beleidslaag en — in begeleide modus — een mens.
 */
export function reconcileHandler(deps: JobDeps): JobHandler {
  return async (job, context) => {
    const payload = job.payload as { payoutId?: string };
    if (payload.payoutId === undefined) {
      throw new PermanentJobError('finance.reconcile zonder payoutId.');
    }

    const result = await runReconciliation(deps.db, {
      tenantId: job.tenant_id,
      payoutId: payload.payoutId,
      traceId: context.traceId,
    });

    await deps.db.withTenant(job.tenant_id, (tx) =>
      recordAudit(tx, job.tenant_id, {
        actorType: 'system',
        actorId: null,
        action: 'finance.job.reconciled',
        subject: `payout:${payload.payoutId}`,
        metadata: {
          traceId: context.traceId,
          balanced: result.balanced,
          matched: result.matched,
          exceptionsRaised: result.exceptionsRaised,
          codes: result.exceptionCodes,
        },
      }),
    );
  };
}

/* -------------------------------------------------------------------------- */
/*  finance.execute                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Voert een goedgekeurde actie uit. **Dit is het enige pad dat naar buiten
 * schrijft.**
 *
 * Idempotent doordat `financial_executions` een unieke index op
 * (tenant, idempotency_key) heeft en de handler eerst kijkt of die sleutel al
 * geslaagd is. Draait deze job twee keer, dan schrijft de tweede niets.
 *
 * De hervalidatie zit in `executeApprovedAction` en gebeurt hier — ná de
 * goedkeuring, vlak vóór het boeken. Dat is het hele punt: het gat tussen
 * goedkeuren en boeken is waar de wereld verschuift.
 */
export function executeHandler(deps: JobDeps): JobHandler {
  return async (job, context) => {
    const payload = job.payload as {
      idempotencyKey?: string;
      action?: FinancialAction;
      expectedOutstanding?: Money | null;
    };

    if (payload.idempotencyKey === undefined || payload.action === undefined) {
      throw new PermanentJobError('finance.execute zonder actie of sleutel.');
    }

    const action = payload.action;
    const connector = await deps.connectors.writer(job.tenant_id, action.target.system);
    if (connector === undefined) {
      throw new PermanentJobError(
        `Er is geen schrijfkoppeling met ${action.target.system}. Zonder koppeling valt er niets te boeken.`,
      );
    }

    const result = await executeApprovedAction(deps.db, {
      tenantId: job.tenant_id,
      idempotencyKey: payload.idempotencyKey,
      action,
      expectedOutstanding: payload.expectedOutstanding ?? null,
      traceId: context.traceId,
      connector,
      readOutstanding: (resource) => deps.connectors.readOutstanding(job.tenant_id, action.target.system, resource),
    });

    // `indeterminate` is géén jobfout. De job deed precies wat hij moest doen:
    // hij stelde vast dat we het niet weten. Hem laten falen zou een retry
    // uitlokken, en dat is precies wat hier nooit mag gebeuren.
    if (result.status === 'retrying') {
      throw new Error(`Uitvoering mislukte maar mag opnieuw: ${result.detail}`);
    }
    if (result.status === 'failed') {
      throw new PermanentJobError(`Uitvoering definitief mislukt: ${result.detail}`);
    }
  };
}

/* -------------------------------------------------------------------------- */
/*  finance.verify                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Lost uitvoeringen op waarvan we niet weten of ze zijn aangekomen.
 *
 * Draait als losse job zodat een operator hem kan aanzetten zonder een boeking
 * te forceren. `executeApprovedAction` herkent de `indeterminate`-status en
 * gaat dan het terugleespad in — nooit blind opnieuw proberen.
 */
export function verifyHandler(deps: JobDeps): JobHandler {
  return async (job, context) => {
    const payload = job.payload as {
      idempotencyKey?: string;
      action?: FinancialAction;
    };
    if (payload.idempotencyKey === undefined || payload.action === undefined) {
      throw new PermanentJobError('finance.verify zonder actie of sleutel.');
    }

    const action = payload.action;
    const connector = await deps.connectors.writer(job.tenant_id, action.target.system);
    if (connector === undefined) {
      throw new PermanentJobError(`Geen koppeling met ${action.target.system} om mee terug te lezen.`);
    }

    await executeApprovedAction(deps.db, {
      tenantId: job.tenant_id,
      idempotencyKey: payload.idempotencyKey,
      action,
      expectedOutstanding: null,
      traceId: context.traceId,
      connector,
      readOutstanding: (resource) => deps.connectors.readOutstanding(job.tenant_id, action.target.system, resource),
    });
  };
}

/* -------------------------------------------------------------------------- */
/*  finance.webhook                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Verwerkt een binnengekomen gebeurtenis.
 *
 * Het echte werk is bewust hier en niet in de webhook-handler: reconciliatie
 * binnen een webhook-request is een time-out die de leverancier als mislukking
 * leest en opnieuw stuurt — waarna het nog trager wordt.
 *
 * Wat een Mollie-webhook oplevert is alleen een resource-id, geen inhoud. De
 * enige veilige reactie is een sync inplannen en de gegevens zélf ophalen: een
 * webhookbody is onvertrouwde invoer en mag nooit rechtstreeks een financieel
 * record worden.
 */
export function webhookHandler(deps: JobDeps): JobHandler {
  return async (job, context) => {
    const payload = job.payload as { eventId?: string; system?: string; resourceKind?: string };
    const { eventId, system } = payload;
    if (eventId === undefined || system === undefined) {
      throw new PermanentJobError('finance.webhook zonder eventId of system.');
    }

    await deps.db.withTenant(job.tenant_id, async (tx) => {
      const resource = system === 'mollie' ? 'settlements' : 'open_items';
      await enqueueJob(tx, job.tenant_id, {
        kind: 'finance.sync',
        payload: { system, resource, trigger: 'webhook' },
        dedupeKey: `sync:${system}:${resource}:webhook`,
        traceId: context.traceId,
      });
      await markConnectorEvent(tx, job.tenant_id, eventId, 'processed', 'Sync ingepland.', job.id);
    });
  };
}

/* -------------------------------------------------------------------------- */
/*  Register                                                                   */
/* -------------------------------------------------------------------------- */

export function financeHandlers(deps: JobDeps): Readonly<Record<string, JobHandler>> {
  return Object.freeze({
    'finance.sync': syncHandler(deps),
    'finance.reconcile': reconcileHandler(deps),
    'finance.execute': executeHandler(deps),
    'finance.verify': verifyHandler(deps),
    'finance.webhook': webhookHandler(deps),
  });
}
