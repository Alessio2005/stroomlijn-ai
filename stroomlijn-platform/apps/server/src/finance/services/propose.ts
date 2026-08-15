import {
  ProposalError,
  buildProposal,
  type LedgerSystem,
  type MatchResult,
  type OpenItem,
  type Payment,
  type Payout,
  type Proposal,
  type ProposalTrigger,
  type TenantBookingSettings,
} from '@stroomlijn/finance';
import type { Tx } from '../../db/pool.js';
import { recordAudit } from '../../repositories/integration.js';
import { proposeActionInTx, type ProposeOutcome } from './execute.js';

/**
 * De brug van reconciliatie-uitkomst naar goedkeuringsvoorstel.
 *
 * Dit is het stuk dat tot nu toe ontbrak, en het ontbreken ervan was zichtbaar
 * op precies één plek: het uitzonderingenscherm toonde wél het probleem, maar
 * geen knop om het op te lossen. `presentException` gaf `proposedAction: null`
 * terug omdat er geen goedkeuring aan de uitzondering hing, en die hing er niet
 * omdat niemand hem maakte.
 *
 * Wat deze service wél doet: uit een reconciliatie-uitkomst een `FinancialAction`
 * afleiden en die de bestaande keten in duwen. Wat hij **niet** doet: bepalen
 * hóé die boeking eruitziet. Dat zit in `buildProposal` in `packages/finance`, in
 * een pakket dat van niets afhangt en zonder database te testen is. Die scheiding
 * is de reden dat je de boekingsregels kunt vertrouwen: ze zijn in milliseconden
 * te controleren en er komt geen SQL, HTTP of klok aan te pas.
 *
 * Drie eigenschappen die hier gelden en waarom.
 *
 * **1. Alles binnen de transactie van de aanroeper.** De brug krijgt een `Tx` en
 * opent er zelf geen. `runReconciliation` heeft zijn `withTenant` al open, en
 * "uitzondering vastgelegd" en "voorstel vastgelegd" horen hetzelfde feit te
 * zijn. Anders levert een crash ertussenin een uitzondering op zonder voorstel —
 * in de wachtrij niet te onderscheiden van een probleem waar niets aan te doen is.
 *
 * **2. Ontbrekende configuratie is een toestand, geen fout.** Zonder bankdagboek
 * en tegenrekening valt er niets voor te stellen. Dat is geen storing die de
 * reconciliatie mag laten klappen: de uitzonderingen zijn dan nog steeds
 * vastgelegd en zichtbaar. Het komt terug als een geteld, benoemd overgeslagen
 * voorstel met de reden erbij.
 *
 * **3. Twee keer draaien levert één voorstel op.** Niet doordat deze service dat
 * controleert, maar doordat de sleutel deterministisch is en
 * `financial_executions` een unieke index heeft op (tenant, idempotency_key).
 * Een controle in de applicatie zou verliezen van twee gelijktijdige runs.
 */

/* -------------------------------------------------------------------------- */
/*  Wat erin gaat                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Eén uitkomst van de matching, klaar om voorgesteld te worden.
 *
 * `exceptionId` is `null` bij EXACT_MATCH: een schone match is geen uitzondering.
 * Hij levert wél een voorstel op, want het geld moet nog steeds geboekt worden —
 * dat is precies het geval waarin het systeem werk uit handen neemt in plaats van
 * een probleem meldt.
 */
export interface ReconciliationOutcome {
  readonly trigger: ProposalTrigger;
  readonly payment: Payment;
  readonly openItem: OpenItem | null;
  readonly match: MatchResult<OpenItem> | null;
  readonly exceptionId: string | null;
  readonly settlementLineId: string | null;
}

export interface ProposalServiceOptions {
  readonly tenantId: string;
  readonly payout: Payout;
  readonly outcomes: readonly ReconciliationOutcome[];
  readonly settings: BookingSettingsInput;
  readonly traceId: string;
  readonly now?: Date;
}

/**
 * De boekingsinstellingen zoals ze uit de database komen: mogelijk leeg.
 *
 * Bewust `string | null` en niet `string`. De database staat toe dat een tenant
 * nog niets heeft ingesteld — dat is een geldige toestand voor een nieuwe klant —
 * en dat moet in het typesysteem zichtbaar zijn in plaats van in een lege string
 * verstopt.
 */
export interface BookingSettingsInput {
  readonly ledger?: LedgerSystem;
  readonly bankJournalCode: string | null;
  readonly suspenseGLAccount: string | null;
}

/* -------------------------------------------------------------------------- */
/*  Wat eruit komt                                                             */
/* -------------------------------------------------------------------------- */

export type ProposalResultKind =
  /** Voorgesteld, wacht op een mens. In begeleide modus is dit het normale geval. */
  | 'awaiting_approval'
  /** Beleid liet het automatisch door; staat in de wachtrij voor de worker. */
  | 'queued'
  /** Bestond al. Geen fout — dit is idempotentie die zijn werk doet. */
  | 'duplicate_suppressed'
  /** Beleid wees het af. Er komt geen knop; de reden staat erbij. */
  | 'rejected_by_policy'
  /** Er valt niets voor te stellen. De reden staat erbij en is uit te leggen. */
  | 'skipped';

export interface ProposalResult {
  readonly kind: ProposalResultKind;
  readonly trigger: ProposalTrigger;
  readonly paymentId: string;
  readonly exceptionId: string | null;
  readonly executionId: string | null;
  readonly approvalId: string | null;
  readonly idempotencyKey: string | null;
  readonly detail: string;
}

export interface ProposalRunSummary {
  readonly proposed: number;
  readonly awaitingApproval: number;
  readonly queued: number;
  readonly duplicateSuppressed: number;
  readonly rejectedByPolicy: number;
  readonly skipped: number;
  readonly results: readonly ProposalResult[];
}

const EMPTY_SUMMARY: ProposalRunSummary = Object.freeze({
  proposed: 0,
  awaitingApproval: 0,
  queued: 0,
  duplicateSuppressed: 0,
  rejectedByPolicy: 0,
  skipped: 0,
  results: Object.freeze([]),
});

/* -------------------------------------------------------------------------- */
/*  Instellingen                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Zet de databaserij om naar wat het domein verlangt, of zegt waarom dat niet kan.
 *
 * Er wordt hier niets geraden. Het dagboek en de tegenrekening volgen uit het
 * rekeningschema van de klant; een standaardwaarde zou een boeking opleveren op
 * een rekening die wij verzonnen hebben, en dat is erger dan niet boeken.
 */
export function resolveBookingSettings(
  input: BookingSettingsInput,
): { readonly ok: true; readonly settings: TenantBookingSettings } | { readonly ok: false; readonly reason: string } {
  const journal = input.bankJournalCode?.trim() ?? '';
  const suspense = input.suspenseGLAccount?.trim() ?? '';

  if (journal === '' || suspense === '') {
    const missing = [journal === '' ? 'bankdagboek' : null, suspense === '' ? 'tegenrekening' : null]
      .filter((entry): entry is string => entry !== null)
      .join(' en ');
    return {
      ok: false,
      reason:
        `Er is nog geen ${missing} ingesteld voor deze administratie. Zolang dat zo is, wordt er geen ` +
        `boeking voorgesteld: die twee waarden volgen uit het rekeningschema van de klant en er is geen ` +
        `zinnige standaard. De uitzonderingen blijven zichtbaar in de wachtrij.`,
    };
  }

  return {
    ok: true,
    settings: { ledger: input.ledger ?? 'exactonline', bankJournalCode: journal, suspenseGLAccount: suspense },
  };
}

/* -------------------------------------------------------------------------- */
/*  De service                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Zet reconciliatie-uitkomsten om in voorstellen.
 *
 * Roept per uitkomst `buildProposal` (domein) en daarna `proposeActionInTx`
 * (beleid → idempotentie → goedkeuring of wachtrij). Er wordt hier **niets**
 * naar buiten geschreven: het ergste wat een afgebroken run oplevert is een
 * gereserveerde uitvoering zonder vervolg, en die is zichtbaar en herstelbaar.
 */
export async function generateProposals(tx: Tx, options: ProposalServiceOptions): Promise<ProposalRunSummary> {
  const { tenantId, payout, outcomes, traceId } = options;
  if (outcomes.length === 0) return EMPTY_SUMMARY;

  const resolved = resolveBookingSettings(options.settings);

  if (!resolved.ok) {
    // Eén auditregel voor de hele run en niet één per uitkomst: de oorzaak is
    // dezelfde en twintig identieke regels maken het spoor onleesbaar.
    await recordAudit(tx, tenantId, {
      actorType: 'system',
      actorId: null,
      action: 'finance.proposal.skipped_not_configured',
      subject: `payout:${payout.id}`,
      metadata: { traceId, reason: resolved.reason, outcomes: outcomes.length },
    });

    const results = outcomes.map<ProposalResult>((outcome) => ({
      kind: 'skipped',
      trigger: outcome.trigger,
      paymentId: outcome.payment.id,
      exceptionId: outcome.exceptionId,
      executionId: null,
      approvalId: null,
      idempotencyKey: null,
      detail: resolved.reason,
    }));
    return { ...EMPTY_SUMMARY, skipped: results.length, results: Object.freeze(results) };
  }

  const results: ProposalResult[] = [];

  for (const outcome of outcomes) {
    let proposal: Proposal;
    try {
      proposal = buildProposal({
        tenantId,
        trigger: outcome.trigger,
        payment: outcome.payment,
        payout,
        openItem: outcome.openItem,
        match: outcome.match,
        exceptionId: outcome.exceptionId,
        settlementLineId: outcome.settlementLineId,
        settings: resolved.settings,
        ...(options.now === undefined ? {} : { now: options.now }),
      });
    } catch (error) {
      // Een voorstel dat niet te maken valt, mag de andere voorstellen niet
      // tegenhouden — precies dezelfde redenering als bij een geweigerd
      // bronrecord tijdens ingestie. Het mag alleen niet stilletjes verdwijnen.
      if (!(error instanceof ProposalError)) throw error;

      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.proposal.skipped',
        subject: `payment:${outcome.payment.id}`,
        metadata: { traceId, code: error.code, reason: error.message, trigger: outcome.trigger },
      });

      results.push({
        kind: 'skipped',
        trigger: outcome.trigger,
        paymentId: outcome.payment.id,
        exceptionId: outcome.exceptionId,
        executionId: null,
        approvalId: null,
        idempotencyKey: null,
        detail: error.message,
      });
      continue;
    }

    const outgoing: ProposeOutcome = await proposeActionInTx(tx, {
      tenantId,
      action: proposal.action,
      exceptionId: proposal.exceptionId,
      traceId,
      expectedOutstanding: proposal.expectedOutstanding,
      idempotencyKey: proposal.idempotencyKey,
      stateSnapshot: proposal.snapshot,
    });

    results.push(toResult(outcome, proposal, outgoing));
  }

  const summary: ProposalRunSummary = {
    proposed: results.filter((r) => r.kind === 'awaiting_approval' || r.kind === 'queued').length,
    awaitingApproval: results.filter((r) => r.kind === 'awaiting_approval').length,
    queued: results.filter((r) => r.kind === 'queued').length,
    duplicateSuppressed: results.filter((r) => r.kind === 'duplicate_suppressed').length,
    rejectedByPolicy: results.filter((r) => r.kind === 'rejected_by_policy').length,
    skipped: results.filter((r) => r.kind === 'skipped').length,
    results: Object.freeze(results),
  };

  await recordAudit(tx, tenantId, {
    actorType: 'system',
    actorId: null,
    action: 'finance.proposal.generated',
    subject: `payout:${payout.id}`,
    metadata: {
      traceId,
      reference: payout.reference,
      awaitingApproval: summary.awaitingApproval,
      queued: summary.queued,
      duplicateSuppressed: summary.duplicateSuppressed,
      rejectedByPolicy: summary.rejectedByPolicy,
      skipped: summary.skipped,
    },
  });

  return Object.freeze(summary);
}

function toResult(outcome: ReconciliationOutcome, proposal: Proposal, result: ProposeOutcome): ProposalResult {
  const base = {
    trigger: outcome.trigger,
    paymentId: outcome.payment.id,
    exceptionId: outcome.exceptionId,
    idempotencyKey: proposal.idempotencyKey,
  } as const;

  switch (result.kind) {
    case 'awaiting_approval':
      return {
        ...base,
        kind: 'awaiting_approval',
        executionId: result.executionId,
        approvalId: result.approvalId,
        detail: proposal.action.summary,
      };
    case 'queued':
      return {
        ...base,
        kind: 'queued',
        executionId: result.executionId,
        approvalId: null,
        detail: `In de wachtrij gezet (job ${result.jobId}).`,
      };
    case 'rejected_by_policy':
      return {
        ...base,
        kind: 'rejected_by_policy',
        executionId: result.executionId,
        approvalId: null,
        detail: result.reason,
      };
    case 'duplicate':
      return {
        ...base,
        kind: 'duplicate_suppressed',
        executionId: result.executionId,
        approvalId: null,
        detail:
          `Er bestaat al een voorstel met deze sleutel (status ${result.status}); er is geen tweede ` +
          `aangemaakt.`,
      };
  }
}
