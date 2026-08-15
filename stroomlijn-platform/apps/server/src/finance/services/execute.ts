import {
  PolicyEngine,
  idempotencyKeyFor,
  money,
  type FinancialAction,
  type Money,
  type PolicyContext,
} from '@stroomlijn/finance';
import type { Database, Tx } from '../../db/pool.js';
import { getReconciliationSettings, findException, linkExceptionToApproval } from '../../repositories/finance.js';
import {
  completeExecution,
  createFinancialApproval,
  enqueueJob,
  findExecutionByKey,
  findFinancialApproval,
  recordAudit,
  recordVerification,
  reserveExecution,
  type ExecutionRow,
} from '../../repositories/integration.js';
import type { ReadBackResult, WritingConnector } from '../ports.js';

/**
 * Bewaakte uitvoering — de keten van voorstel tot spoor.
 *
 * De volgorde is niet onderhandelbaar en er is geen pad dat een stap overslaat,
 * ook niet voor "veilige" acties:
 *
 *   beleid → goedkeuring → **hervalidatie** → idempotentie → wachtrij →
 *   worker → connector → verificatie → audit
 *
 * De stap die het vaakst vergeten wordt en het meeste kwaad doet is de
 * hervalidatie, en die zit hier bewust **ná** de goedkeuring. Het gat tussen
 * voorstellen en uitvoeren is in de praktijk uren tot dagen — de goedkeurder is
 * een boekhouder die 's avonds zijn wachtrij doorloopt — en in die tijd wordt er
 * in het boekhoudpakket gewoon doorgewerkt. Goedkeuren wat gisteren klopte is
 * precies de fout die deze laag moet uitsluiten.
 *
 * Dit bestand splitst de keten in twee helften, met de wachtrij ertussen:
 *
 *  - `proposeAction` — beleid, idempotentie, en óf een goedkeuring óf een job.
 *    Draait in de request-handler. Schrijft **nooit** naar buiten.
 *  - `executeApprovedAction` — hervalidatie, schrijven, verifiëren, audit.
 *    Draait uitsluitend in de worker.
 */

/* -------------------------------------------------------------------------- */
/*  Beleidscontext                                                             */
/* -------------------------------------------------------------------------- */

export async function policyContextFor(tx: Tx, tenantId: string): Promise<PolicyContext> {
  const row = await getReconciliationSettings(tx, tenantId);
  return {
    autoApproveLimit: money(Number(row.auto_approve_limit), row.tolerance_currency),
    autoApproveTiers: row.auto_approve_tiers,
    supervisedMode: row.supervised_mode,
  };
}

/* -------------------------------------------------------------------------- */
/*  Voorstellen                                                                */
/* -------------------------------------------------------------------------- */

export interface ProposeOptions {
  readonly tenantId: string;
  readonly action: FinancialAction;
  readonly exceptionId: string | null;
  readonly traceId: string;
  /** Wat we nu denken dat er openstaat. De hervalidatie toetst hierop. */
  readonly expectedOutstanding: Money | null;
  /**
   * De idempotentiesleutel, wanneer de aanroeper hem zelf bepaalt.
   *
   * Standaard is dat `idempotencyKeyFor(action)`, en voor een actie die uit een
   * mensklik voortkomt is dat precies goed. De uitzondering-naar-voorstelbrug
   * heeft een andere sleutel nodig — zie `proposalIdempotencyKey` — omdat een
   * betaling zonder openstaande post geen doelresource heeft en twee zulke
   * betalingen van hetzelfde bedrag anders op één sleutel zouden botsen.
   *
   * Wie deze meegeeft, geeft hem óók mee aan de goedkeuring en aan de job; dat
   * gebeurt hieronder automatisch, zodat er geen pad bestaat waarin voorstel en
   * uitvoering op verschillende sleutels lopen.
   */
  readonly idempotencyKey?: string;
  /**
   * De toestand zoals wij hem zagen toen dit voorstel ontstond.
   *
   * Gaat mee in de goedkeuring en in de job. `expectedOutstanding` is wat de
   * hervalidatie hard toetst; dit is de context eromheen — status van de
   * betaling, de uitbetalingsregel, het matchniveau. Die is nodig zodra de
   * hervalidatie faalt: dan is de vraag "wat was er anders", en die is niet te
   * beantwoorden met alleen een bedrag.
   */
  readonly stateSnapshot?: unknown;
}

export type ProposeOutcome =
  | { readonly kind: 'awaiting_approval'; readonly executionId: string; readonly approvalId: string }
  | { readonly kind: 'queued'; readonly executionId: string; readonly jobId: string }
  | { readonly kind: 'rejected_by_policy'; readonly executionId: string; readonly reason: string }
  | { readonly kind: 'duplicate'; readonly executionId: string; readonly status: string };

/**
 * Zet een voorgestelde actie in de keten.
 *
 * Er wordt hier niets naar buiten geschreven. Dat is de hele reden dat deze
 * functie in een request-handler mag staan: het ergste wat een afgebroken
 * request oplevert is een gereserveerde uitvoering zonder vervolg, en dat is
 * zichtbaar en herstelbaar.
 */
export async function proposeAction(db: Database, options: ProposeOptions): Promise<ProposeOutcome> {
  return db.withTenant(options.tenantId, (tx) => proposeActionInTx(tx, options));
}

/**
 * Dezelfde stap, maar binnen een transactie die de aanroeper al open heeft.
 *
 * Dit bestaat voor de brug in `propose.ts`: die draait midden in
 * `runReconciliation`, dat zijn eigen `withTenant` al heeft geopend. Zou de brug
 * `proposeAction` aanroepen, dan pakte hij een tweede poolverbinding met een
 * tweede transactie — en dan is "uitzondering vastgelegd" en "voorstel
 * vastgelegd" niet meer hetzelfde feit. Bij een crash ertussenin blijft er een
 * uitzondering staan zonder voorstel, wat er in de wachtrij uitziet als een
 * probleem waar niets aan te doen valt.
 *
 * Eén transactie, één feit. Dat is ook waarom er hier geen `Database` in gaat:
 * wie de transactiegrens trekt, is de applicatieservice.
 */
export async function proposeActionInTx(tx: Tx, options: ProposeOptions): Promise<ProposeOutcome> {
  const { tenantId, action, traceId } = options;
  const key = options.idempotencyKey ?? idempotencyKeyFor(action);

  {
    // 1. Al eens gedaan? Dan is er niets te doen, en dat is een succes en geen fout.
    const previous = await findExecutionByKey(tx, tenantId, key);
    if (previous !== undefined && previous.status === 'succeeded') {
      return { kind: 'duplicate' as const, executionId: previous.id, status: previous.status };
    }
    if (previous !== undefined && ['awaiting_approval', 'pending', 'retrying'].includes(previous.status)) {
      return { kind: 'duplicate' as const, executionId: previous.id, status: previous.status };
    }

    // 2. Beleid.
    const context = await policyContextFor(tx, tenantId);
    const decision = new PolicyEngine(context).decide(action);

    const reserved = await reserveExecution(tx, tenantId, {
      idempotencyKey: key,
      actionKind: action.kind,
      targetSystem: action.target.system,
      targetResource: action.target.resource,
      amount: action.amount.amount,
      currency: action.amount.currency,
      summary: action.summary,
      status: decision.outcome === 'deny' ? 'rejected_by_policy' : 'pending',
      policyRuleId: decision.ruleId,
      policyReason: decision.reason,
      approvalId: null,
      exceptionId: options.exceptionId,
      jobId: null,
      traceId,
      expectedOutstanding: options.expectedOutstanding?.amount ?? null,
    });

    if (decision.outcome === 'deny') {
      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.action.denied',
        subject: `execution:${reserved.id}`,
        metadata: { traceId, rule: decision.ruleId, reason: decision.reason, summary: action.summary },
      });
      return { kind: 'rejected_by_policy' as const, executionId: reserved.id, reason: decision.reason };
    }

    // 3. Menselijke goedkeuring, wanneer het beleid daarom vraagt.
    if (decision.outcome === 'require_approval') {
      const approvalId = await createFinancialApproval(tx, tenantId, {
        title: action.summary,
        // De motivering ís de goedkeuringstekst. Zonder waarom klikt iemand na
        // de derde keer op accorderen zonder te kijken.
        description: decision.reason,
        payload: {
          action,
          expectedOutstanding: options.expectedOutstanding,
          idempotencyKey: key,
          traceId,
          stateSnapshot: options.stateSnapshot ?? null,
        },
        exceptionId: options.exceptionId,
        expiresAt: null,
      });

      await tx.execute(
        `UPDATE financial_executions SET status = 'awaiting_approval', approval_id = $3
          WHERE tenant_id = $1 AND idempotency_key = $2`,
        [tenantId, key, approvalId],
      );
      if (options.exceptionId !== null) {
        await linkExceptionToApproval(tx, tenantId, options.exceptionId, approvalId);
      }

      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.action.awaiting_approval',
        subject: `execution:${reserved.id}`,
        metadata: { traceId, approvalId, rule: decision.ruleId, summary: action.summary },
      });
      return { kind: 'awaiting_approval' as const, executionId: reserved.id, approvalId };
    }

    // 4. Automatisch toegestaan: rechtstreeks de wachtrij in. Ook dit gaat níét
    //    langs een directe connector-aanroep — de worker is het enige pad naar
    //    buiten.
    const job = await enqueueJob(tx, tenantId, {
      kind: 'finance.execute',
      payload: { idempotencyKey: key, action, expectedOutstanding: options.expectedOutstanding },
      dedupeKey: `execute:${key}`,
      traceId,
    });
    await tx.execute(
      `UPDATE financial_executions SET status = 'pending', job_id = $3
        WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, key, job.id],
    );

    await recordAudit(tx, tenantId, {
      actorType: 'system',
      actorId: null,
      action: 'finance.action.queued',
      subject: `execution:${reserved.id}`,
      metadata: { traceId, jobId: job.id, rule: decision.ruleId, summary: action.summary },
    });
    return { kind: 'queued' as const, executionId: reserved.id, jobId: job.id };
  }
}

/* -------------------------------------------------------------------------- */
/*  Hervalidatie                                                               */
/* -------------------------------------------------------------------------- */

export interface RevalidationOutcome {
  readonly stillValid: boolean;
  readonly code: 'OK' | 'STATE_CHANGED_REQUIRES_REVIEW' | 'SUBJECT_GONE' | 'CONNECTION_UNAVAILABLE';
  readonly reason: string;
}

/**
 * Controleert vlak vóór uitvoering of de aanname nog klopt.
 *
 * Drie manieren waarop dit faalt, elk met een eigen code omdat de vervolgactie
 * verschilt:
 *
 *  - het bedrag veranderde → opnieuw laten beoordelen;
 *  - de post bestaat niet meer → er valt niets te boeken;
 *  - de koppeling is weg → niets is bekend, dus niets doen.
 *
 * Dat laatste is belangrijk: een mislukte hervalidatie is **niet** hetzelfde als
 * een geslaagde. Wie bij twijfel doorboekt heeft geen hervalidatie maar een
 * formaliteit.
 */
export async function revalidate(
  connector: WritingConnector,
  action: FinancialAction,
  expected: Money | null,
  readOutstanding: (resource: string) => Promise<Money | null>,
): Promise<RevalidationOutcome> {
  if (expected === null) {
    return { stillValid: true, code: 'OK', reason: 'Deze actie heeft geen externe voorwaarde.' };
  }

  let current: Money | null;
  try {
    current = await readOutstanding(action.target.resource);
  } catch (error) {
    return {
      stillValid: false,
      code: 'CONNECTION_UNAVAILABLE',
      reason:
        `De huidige stand kon niet gelezen worden: ${error instanceof Error ? error.message : String(error)}. ` +
        `Zonder bevestiging wordt er niet geboekt.`,
    };
  }

  if (current === null) {
    return {
      stillValid: false,
      code: 'SUBJECT_GONE',
      reason:
        'De openstaande post bestaat niet meer. Hij is waarschijnlijk handmatig afgeletterd of verwijderd ' +
        'nadat dit voorstel werd gemaakt.',
    };
  }

  if (current.amount !== expected.amount || current.currency !== expected.currency) {
    return {
      stillValid: false,
      code: 'STATE_CHANGED_REQUIRES_REVIEW',
      reason:
        `Het openstaande bedrag is veranderd van ${expected.amount} naar ${current.amount} ` +
        `${current.currency} sinds dit voorstel werd gemaakt. Er is inmiddels iets anders geboekt.`,
    };
  }

  return { stillValid: true, code: 'OK', reason: 'Het openstaande bedrag is ongewijzigd.' };
}

/* -------------------------------------------------------------------------- */
/*  Uitvoeren                                                                  */
/* -------------------------------------------------------------------------- */

export interface ExecuteOptions {
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly action: FinancialAction;
  readonly expectedOutstanding: Money | null;
  readonly traceId: string;
  readonly connector: WritingConnector;
  readonly readOutstanding: (resource: string) => Promise<Money | null>;
}

export interface ExecuteResult {
  readonly status: string;
  readonly detail: string;
  readonly externalId: string | null;
}

/**
 * Voert een goedgekeurde actie uit. **Alleen aan te roepen vanuit de worker.**
 *
 * Let op de volgorde aan het eind: eerst het spoor, dan pas terugmelden. Andersom
 * betekent dat een crash tussen die twee momenten een uitgevoerde actie zonder
 * spoor oplevert, en dat is precies het scenario waarin niemand meer kan
 * vaststellen wat er met het geld gebeurd is.
 */
export async function executeApprovedAction(db: Database, options: ExecuteOptions): Promise<ExecuteResult> {
  const { tenantId, idempotencyKey, action, traceId, connector } = options;

  // 1. Nog een keer idempotentie. De job kan opnieuw draaien doordat een worker
  //    omviel, en dan is dit de enige verdediging tegen een dubbele boeking.
  const existing = await db.withTenant(tenantId, (tx) => findExecutionByKey(tx, tenantId, idempotencyKey));
  if (existing !== undefined && existing.status === 'succeeded') {
    return {
      status: 'duplicate_suppressed',
      detail: 'Deze actie is eerder geslaagd; er is niets opnieuw geschreven.',
      externalId: existing.external_id,
    };
  }

  // Een eerdere poging eindigde in het ongewisse. Nooit blind opnieuw proberen —
  // eerst kijken wat er aan de andere kant staat.
  if (existing !== undefined && existing.status === 'indeterminate') {
    return resolveIndeterminate(db, options, existing);
  }

  // 2. Hervalideren.
  const validation = await revalidate(connector, action, options.expectedOutstanding, options.readOutstanding);
  if (!validation.stillValid) {
    await db.withTenant(tenantId, async (tx) => {
      await completeExecution(tx, tenantId, idempotencyKey, {
        status: 'revalidation_failed',
        detail: `${validation.code}: ${validation.reason}`,
        externalId: null,
      });
      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.execution.revalidation_failed',
        subject: `execution:${existing?.id ?? idempotencyKey}`,
        metadata: { traceId, code: validation.code, reason: validation.reason },
      });
    });
    return { status: 'revalidation_failed', detail: validation.reason, externalId: null };
  }

  // 3. Schrijven.
  const attempt = await connector.execute(action, idempotencyKey);

  const status = attempt.ok
    ? 'succeeded'
    : !attempt.certain
      ? 'indeterminate'
      : attempt.retryable
        ? 'retrying'
        : 'failed';

  await db.withTenant(tenantId, async (tx) => {
    await completeExecution(tx, tenantId, idempotencyKey, {
      status,
      detail: attempt.detail,
      externalId: attempt.externalId,
    });
    await recordAudit(tx, tenantId, {
      actorType: 'system',
      actorId: null,
      action: `finance.execution.${status}`,
      subject: `execution:${existing?.id ?? idempotencyKey}`,
      metadata: {
        traceId,
        summary: action.summary,
        amount: action.amount.amount,
        currency: action.amount.currency,
        target: `${action.target.system}/${action.target.resource}`,
        externalId: attempt.externalId,
        detail: attempt.detail.slice(0, 500),
      },
    });
  });

  // 4. Verifiëren. Ook bij succes: de leverancier zeggen dat het gelukt is en
  //    het daadwerkelijk teruglezen zijn twee verschillende feiten.
  if (status === 'succeeded' || status === 'indeterminate') {
    await verifyExecution(db, {
      tenantId,
      idempotencyKey,
      action,
      connector,
      traceId,
      attempt: existing?.attempt ?? 1,
    });
  }

  return { status, detail: attempt.detail, externalId: attempt.externalId };
}

/* -------------------------------------------------------------------------- */
/*  Verificatie                                                                */
/* -------------------------------------------------------------------------- */

export interface VerifyOptions {
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly action: FinancialAction;
  readonly connector: WritingConnector;
  readonly traceId: string;
  readonly attempt: number;
}

/** Leest terug wat er werkelijk staat en legt dat vast. */
export async function verifyExecution(db: Database, options: VerifyOptions): Promise<ReadBackResult> {
  const { tenantId, idempotencyKey, action, connector, traceId } = options;
  const result = await connector.readBack(action, idempotencyKey);

  await db.withTenant(tenantId, async (tx) => {
    const execution = await findExecutionByKey(tx, tenantId, idempotencyKey);
    if (execution === undefined) return;

    await recordVerification(tx, tenantId, {
      executionId: execution.id,
      attempt: options.attempt,
      outcome: result.outcome,
      externalId: result.externalId,
      observedAmount: result.observedAmount?.amount ?? null,
      observedCurrency: result.observedAmount?.currency ?? null,
      detail: result.detail,
    });

    await recordAudit(tx, tenantId, {
      actorType: 'system',
      actorId: null,
      action: `finance.execution.verified.${result.outcome}`,
      subject: `execution:${execution.id}`,
      metadata: { traceId, detail: result.detail.slice(0, 500), externalId: result.externalId },
    });
  });

  return result;
}

/**
 * Lost een uitvoering op waarvan we niet weten of hij is aangekomen.
 *
 * Dit is de enige toegestane reactie op `indeterminate`. Alle vier de uitkomsten
 * hebben een ander vervolg, en dat is precies waarom er vier zijn:
 *
 *  - `confirmed`  → het is gelukt, alsnog als geslaagd vastleggen;
 *  - `absent`     → er staat niets, dus opnieuw proberen mag;
 *  - `divergent`  → er staat iets ánders; nooit automatisch corrigeren;
 *  - `inconclusive` → nog steeds niets bekend; laten staan voor een mens.
 */
async function resolveIndeterminate(
  db: Database,
  options: ExecuteOptions,
  execution: ExecutionRow,
): Promise<ExecuteResult> {
  const { tenantId, idempotencyKey, action, connector, traceId } = options;

  const result = await verifyExecution(db, {
    tenantId,
    idempotencyKey,
    action,
    connector,
    traceId,
    attempt: execution.attempt + 1,
  });

  if (result.outcome === 'confirmed') {
    await db.withTenant(tenantId, (tx) =>
      completeExecution(tx, tenantId, idempotencyKey, {
        status: 'succeeded',
        detail: `Na teruglezen bevestigd: ${result.detail}`,
        externalId: result.externalId,
      }),
    );
    return { status: 'succeeded', detail: result.detail, externalId: result.externalId };
  }

  if (result.outcome === 'absent') {
    // Nu pas is opnieuw proberen veilig: we hebben aangetoond dat er niets staat.
    const attempt = await connector.execute(action, idempotencyKey);
    const status = attempt.ok ? 'succeeded' : attempt.certain ? 'failed' : 'indeterminate';
    await db.withTenant(tenantId, (tx) =>
      completeExecution(tx, tenantId, idempotencyKey, {
        status,
        detail: `Teruglezen toonde geen boeking; opnieuw uitgevoerd. ${attempt.detail}`,
        externalId: attempt.externalId,
      }),
    );
    return { status, detail: attempt.detail, externalId: attempt.externalId };
  }

  await db.withTenant(tenantId, (tx) =>
    completeExecution(tx, tenantId, idempotencyKey, {
      status: 'indeterminate',
      detail: `Teruglezen gaf geen uitsluitsel (${result.outcome}): ${result.detail}`,
      externalId: result.externalId,
    }),
  );
  return { status: 'indeterminate', detail: result.detail, externalId: result.externalId };
}

/* -------------------------------------------------------------------------- */
/*  Goedkeuren                                                                 */
/* -------------------------------------------------------------------------- */

export interface ApproveResult {
  readonly ok: boolean;
  readonly code: 'QUEUED' | 'ALREADY_DECIDED' | 'NOT_FOUND' | 'MALFORMED';
  readonly jobId: string | null;
  readonly detail: string;
}

/**
 * Verwerkt een goedkeuring: legt het besluit vast en zet de uitvoering in de
 * wachtrij.
 *
 * Er wordt hier **niets** naar buiten geschreven. De request-handler eindigt bij
 * "in de wachtrij gezet", en de worker doet de rest. Dat is wat het verschil
 * maakt tussen een goedkeuring die een boeking veroorzaakt en een goedkeuring
 * die een boeking *aanvraagt* — en alleen de tweede overleeft een browser die
 * midden in het verzoek wegklikt.
 */
export async function approveAction(
  db: Database,
  tenantId: string,
  approvalId: string,
  userId: string,
  note: string | null,
  traceId: string,
): Promise<ApproveResult> {
  return db.withTenant(tenantId, async (tx) => {
    const approval = await findFinancialApproval(tx, tenantId, approvalId);
    if (approval === undefined) {
      return { ok: false, code: 'NOT_FOUND' as const, jobId: null, detail: 'Deze goedkeuring bestaat niet.' };
    }
    if (approval.status !== 'pending') {
      return {
        ok: false,
        code: 'ALREADY_DECIDED' as const,
        jobId: null,
        detail: `Er is al over beslist (${approval.status}).`,
      };
    }

    const payload = approval.payload as {
      action?: FinancialAction;
      expectedOutstanding?: Money | null;
      idempotencyKey?: string;
    };
    if (payload.action === undefined || payload.idempotencyKey === undefined) {
      return {
        ok: false,
        code: 'MALFORMED' as const,
        jobId: null,
        detail: 'De goedkeuring bevat geen bruikbare actie.',
      };
    }

    // De voorwaarde `status = 'pending'` zit in de UPDATE zelf. Twee
    // goedkeurders die tegelijk klikken leveren daarmee één beslissing op.
    const decided = await tx.execute(
      `UPDATE approvals SET status = 'approved', decided_at = now(), decided_by = $3, decision_note = $4
        WHERE tenant_id = $1 AND id = $2 AND kind = 'financial' AND status = 'pending'`,
      [tenantId, approvalId, userId, note],
    );
    if (decided !== 1) {
      return {
        ok: false,
        code: 'ALREADY_DECIDED' as const,
        jobId: null,
        detail: 'Iemand anders was net eerder.',
      };
    }

    const job = await enqueueJob(tx, tenantId, {
      kind: 'finance.execute',
      payload: {
        idempotencyKey: payload.idempotencyKey,
        action: payload.action,
        expectedOutstanding: payload.expectedOutstanding ?? null,
      },
      dedupeKey: `execute:${payload.idempotencyKey}`,
      traceId,
    });

    await tx.execute(
      `UPDATE financial_executions SET status = 'pending', job_id = $3, actor_id = $4
        WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, payload.idempotencyKey, job.id, userId],
    );

    await recordAudit(tx, tenantId, {
      actorType: 'user',
      actorId: userId,
      action: 'finance.approval.approved',
      subject: `approval:${approvalId}`,
      metadata: {
        traceId,
        jobId: job.id,
        summary: payload.action.summary,
        amount: payload.action.amount.amount,
        currency: payload.action.amount.currency,
        note,
      },
    });

    return {
      ok: true,
      code: 'QUEUED' as const,
      jobId: job.id,
      detail: 'Goedgekeurd en in de wachtrij gezet. De uitvoering wordt nog hervalideerd vóór het boeken.',
    };
  });
}

export async function rejectAction(
  db: Database,
  tenantId: string,
  approvalId: string,
  userId: string,
  note: string | null,
  traceId: string,
): Promise<ApproveResult> {
  return db.withTenant(tenantId, async (tx) => {
    const approval = await findFinancialApproval(tx, tenantId, approvalId);
    if (approval === undefined) {
      return { ok: false, code: 'NOT_FOUND' as const, jobId: null, detail: 'Deze goedkeuring bestaat niet.' };
    }

    const decided = await tx.execute(
      `UPDATE approvals SET status = 'rejected', decided_at = now(), decided_by = $3, decision_note = $4
        WHERE tenant_id = $1 AND id = $2 AND kind = 'financial' AND status = 'pending'`,
      [tenantId, approvalId, userId, note],
    );
    if (decided !== 1) {
      return { ok: false, code: 'ALREADY_DECIDED' as const, jobId: null, detail: 'Er is al over beslist.' };
    }

    const payload = approval.payload as { idempotencyKey?: string };
    if (payload.idempotencyKey !== undefined) {
      await completeExecution(tx, tenantId, payload.idempotencyKey, {
        status: 'rejected_by_human',
        detail: note ?? 'Afgewezen door een gebruiker.',
        externalId: null,
      });
    }
    if (approval.exception_id !== null) {
      const exception = await findException(tx, tenantId, approval.exception_id);
      if (exception !== undefined) {
        await tx.execute(
          `UPDATE financial_exceptions SET status = 'open', resolution = $3 WHERE tenant_id = $1 AND id = $2`,
          [tenantId, approval.exception_id, `Voorstel afgewezen: ${note ?? 'geen toelichting'}`],
        );
      }
    }

    await recordAudit(tx, tenantId, {
      actorType: 'user',
      actorId: userId,
      action: 'finance.approval.rejected',
      subject: `approval:${approvalId}`,
      metadata: { traceId, note },
    });

    return { ok: true, code: 'QUEUED' as const, jobId: null, detail: 'Afgewezen. Er wordt niets geboekt.' };
  });
}
