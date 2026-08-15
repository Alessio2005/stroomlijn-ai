import {
  assertPayoutBalances,
  CanonicalModelError,
  evidence,
  matchPaymentToOpenItem,
  money,
  moneyEvidence,
  subtract,
  type MatchSettings,
  type OpenItem,
  type Payment,
  type Payout,
} from '@stroomlijn/finance';
import type { Database, Tx } from '../../db/pool.js';
import {
  findPayout,
  getReconciliationSettings,
  listOpenItems,
  listPaymentsForPayout,
  raiseExceptionRow,
  recordMatch,
  type ExceptionInput,
} from '../../repositories/finance.js';
import { recordAudit } from '../../repositories/integration.js';
import { generateProposals, type ProposalRunSummary, type ReconciliationOutcome } from './propose.js';

/**
 * `RunReconciliation` — de applicatieservice die een uitbetaling afwerkt.
 *
 * Wat deze service wél doet: gegevens ophalen, het domein bevragen en de uitkomst
 * vastleggen. Wat hij **niet** doet: beslissen wat een match is. Dat zit in
 * `matchPaymentToOpenItem`, in een pakket dat van niets afhangt en in
 * milliseconden te testen is zonder database. Die scheiding is de reden dat de
 * matchingregels te vertrouwen zijn.
 *
 * De volgorde hieronder is bewust:
 *
 *  1. **Sluit de uitbetaling?** Zo nee, dan stopt het hier. Matchen op gegevens
 *     die zichzelf tegenspreken levert uitzonderingen op die niets betekenen —
 *     de echte fout zit bovenstrooms, en die verstopt zich achter tien
 *     nep-uitzonderingen.
 *  2. **Match elke betaling tegen de openstaande posten.**
 *  3. **Leg vast wat er gevonden is**, of waarom niet.
 *
 * Er ontstaat hier geen enkele boeking. Een match is een vaststelling, geen
 * actie; wat ermee gebeurt beslist de beleidslaag en, in begeleide modus, een
 * mens.
 *
 * Sinds fase 5.1 is er een vierde stap: **voorstellen**. Nadat alle betalingen
 * langs de matching zijn geweest, zet `generateProposals` de uitkomsten om in
 * `FinancialAction`-voorstellen. Dat gebeurt bewust ná de hele lus en niet
 * erbinnen: de instellingen worden dan één keer opgelost, en het auditspoor
 * krijgt één regel voor de run in plaats van één per betaling.
 *
 * Ook die stap schrijft niets naar buiten. Een voorstel is een vraag aan een
 * mens, geen boeking — in begeleide modus (standaard aan) belandt hij als
 * goedkeuring in de wachtrij en gebeurt er verder niets tot iemand klikt.
 */

export interface ReconcileOptions {
  readonly tenantId: string;
  readonly payoutId: string;
  readonly traceId: string;
  readonly syncRunId?: string | null;
}

export interface ReconcileResult {
  readonly payoutId: string;
  readonly balanced: boolean;
  readonly paymentsConsidered: number;
  readonly matched: number;
  readonly exceptionsRaised: number;
  readonly exceptionCodes: readonly string[];
  /**
   * Wat de brug van uitzondering naar voorstel opleverde.
   *
   * `null` betekent dat er geen uitkomsten waren om voor te stellen — een
   * uitbetaling zonder betalingen, of een uitbetaling die niet sluit en waarbij
   * de run vóór het matchen stopt.
   */
  readonly proposals: ProposalRunSummary | null;
}

/** Zet de opgeslagen instellingen om naar wat het domein verwacht. */
function toMatchSettings(row: {
  amount_tolerance: string;
  tolerance_currency: string;
  time_window_hours: number;
  reference_pattern: string | null;
}): MatchSettings {
  let pattern: RegExp | null = null;
  if (row.reference_pattern !== null && row.reference_pattern !== '') {
    try {
      pattern = new RegExp(row.reference_pattern, 'u');
    } catch {
      // Een ongeldig patroon is een instelfout van de klant. Hem negeren is
      // veiliger dan de hele reconciliatie laten klappen: zonder patroon wordt
      // er alleen minder gevonden, en dat levert uitzonderingen op die iemand
      // ziet. Met een fout patroon zouden er valse koppelingen ontstaan.
      pattern = null;
    }
  }
  return {
    amountTolerance: money(Number(row.amount_tolerance), row.tolerance_currency),
    timeWindowHours: row.time_window_hours,
    referencePattern: pattern,
  };
}

/**
 * Bepaalt de ernst van een verschil.
 *
 * Bewust op absoluut bedrag en niet op een percentage: € 5 verschil op een
 * factuur van € 10 is procentueel dramatisch maar praktisch onbelangrijk, en
 * € 500 op € 50.000 is procentueel niets maar wel echt geld dat weg is.
 */
function severityForAmount(amount: number): ExceptionInput['severity'] {
  const absolute = Math.abs(amount);
  if (absolute >= 50_000) return 'critical';
  if (absolute >= 10_000) return 'high';
  if (absolute >= 1_000) return 'medium';
  return 'low';
}

export async function runReconciliation(db: Database, options: ReconcileOptions): Promise<ReconcileResult> {
  const { tenantId, payoutId, traceId } = options;

  return db.withTenant(tenantId, async (tx) => {
    const payout = await findPayout(tx, tenantId, payoutId);
    if (payout === undefined) {
      throw new Error(`Uitbetaling ${payoutId} bestaat niet voor deze tenant.`);
    }

    const settingsRow = await getReconciliationSettings(tx, tenantId);
    const settings = toMatchSettings(settingsRow);

    const codes: string[] = [];
    let exceptionsRaised = 0;

    // Geeft het id terug, ook wanneer de uitzondering al bestond. Dat id is wat
    // het voorstel aan de uitzondering knoopt; zonder die verwijzing staat de
    // goedkeuring los in de wachtrij en is bij het openen van de uitzondering
    // niet te zien dát er een voorstel voor is.
    const raise = async (input: ExceptionInput): Promise<string> => {
      const result = await raiseExceptionRow(tx, tenantId, input);
      if (result.created) {
        exceptionsRaised += 1;
        codes.push(input.code);
      }
      return result.id;
    };

    // 1. Sluit de uitbetaling?
    const balanced = await checkBalance(tx, tenantId, payout, options, raise);
    if (!balanced) {
      await recordAudit(tx, tenantId, {
        actorType: 'system',
        actorId: null,
        action: 'finance.reconcile.aborted_unbalanced',
        subject: `payout:${payoutId}`,
        metadata: { traceId, reference: payout.reference },
      });
      return {
        payoutId,
        balanced: false,
        paymentsConsidered: 0,
        matched: 0,
        exceptionsRaised,
        exceptionCodes: codes,
        proposals: null,
      };
    }

    // 2. Matchen.
    const payments = await listPaymentsForPayout(tx, tenantId, payoutId);
    const openItems = await listOpenItems(tx, tenantId);

    let matched = 0;
    const outcomes: ReconciliationOutcome[] = [];
    for (const payment of payments) {
      const outcome = await reconcileOnePayment(tx, tenantId, payment, openItems, settings, options, raise, payout);
      if (outcome.matched) matched += 1;
      if (outcome.proposable !== null) outcomes.push(outcome.proposable);
    }

    // 3. Voorstellen. Dit is de brug: zonder deze stap staat er een uitzondering
    //    in de wachtrij zonder knop, en dat is een klacht in plaats van een
    //    product.
    const proposals = await generateProposals(tx, {
      tenantId,
      payout,
      outcomes,
      settings: {
        bankJournalCode: settingsRow.exact_bank_journal_code,
        suspenseGLAccount: settingsRow.exact_suspense_gl_account,
      },
      traceId,
    });

    await recordAudit(tx, tenantId, {
      actorType: 'system',
      actorId: null,
      action: 'finance.reconcile.completed',
      subject: `payout:${payoutId}`,
      metadata: {
        traceId,
        reference: payout.reference,
        paymentsConsidered: payments.length,
        matched,
        exceptionsRaised,
        proposalsAwaitingApproval: proposals.awaitingApproval,
        proposalsQueued: proposals.queued,
        proposalsDuplicate: proposals.duplicateSuppressed,
        proposalsSkipped: proposals.skipped,
      },
    });

    return {
      payoutId,
      balanced: true,
      paymentsConsidered: payments.length,
      matched,
      exceptionsRaised,
      exceptionCodes: codes,
      proposals,
    };
  });
}

/**
 * Controleert of de regels optellen tot het uitbetaalde bedrag.
 *
 * Het domein gooit hier een `CanonicalModelError`, en dat is precies de
 * bedoeling: dit is een inleesfout en geen boekhoudkundige uitzondering. De
 * vertaling naar een uitzondering gebeurt hier, omdat een mens er wél iets over
 * moet horen — hij kan hem alleen niet zelf oplossen, en dat staat in de tekst.
 */
async function checkBalance(
  tx: Tx,
  tenantId: string,
  payout: Payout,
  options: ReconcileOptions,
  raise: (input: ExceptionInput) => Promise<string>,
): Promise<boolean> {
  try {
    assertPayoutBalances(payout);
    return true;
  } catch (error) {
    if (!(error instanceof CanonicalModelError)) throw error;

    const lineTotal = payout.lines.reduce((acc, line) => acc + line.amount.amount, 0);
    const difference = payout.amount.amount - lineTotal;

    await raise({
      code: 'PAYOUT_UNBALANCED',
      severity: 'critical',
      subjectType: 'payout',
      subjectId: payout.id,
      impact: money(difference, payout.amount.currency),
      evidence: [
        evidence('Uitbetaling', payout.reference),
        moneyEvidence('Uitbetaald bedrag', payout.amount),
        moneyEvidence('Som van de regels', money(lineTotal, payout.amount.currency)),
        moneyEvidence('Verschil', money(difference, payout.amount.currency)),
        evidence('Aantal regels', String(payout.lines.length)),
        evidence('Oorzaak', error.message),
        evidence(
          'Wat dit betekent',
          'Dit is een inleesfout, geen boekhoudkundige uitzondering. Er is bovenstrooms iets niet ' +
            'opgehaald — bijvoorbeeld een pagina crediteringen of een kostensoort die we nog niet kennen. ' +
            'Er valt hier niets te boeken tot dat klopt.',
        ),
      ],
      syncRunId: options.syncRunId ?? null,
      traceId: options.traceId,
    });
    return false;
  }
}

/**
 * Wat één betaling opleverde.
 *
 * `proposable` is niet-null wanneer er een boeking uit volgt. Bewust een aparte
 * vorm en geen boolean: "gematcht" en "hier valt iets te boeken" zijn twee
 * verschillende vragen. Een deelbetaling is wél gematcht maar levert géén
 * voorstel op — wat er met het restant gebeurt, is een besluit van de
 * ondernemer en niet iets om alvast klaar te zetten.
 */
interface PaymentOutcome {
  readonly matched: boolean;
  readonly proposable: ReconciliationOutcome | null;
}

/**
 * Matcht één betaling tegen de openstaande posten en legt de uitkomst vast.
 *
 * Geeft terug of er een match gelegd is, en of er iets voor te stellen valt. Bij
 * elke uitkomst zonder match ontstaat er een uitzondering met bewijs, want een
 * uitzondering die alleen zegt "kon niet matchen" verplaatst het werk in plaats
 * van het te verminderen.
 *
 * Welke uitkomsten een voorstel opleveren, en waarom juist die twee:
 *
 *  - **schone match** → `EXACT_MATCH`. Het geld is te plaatsen; het boeken
 *    ervan is routinewerk dat het systeem hoort over te nemen.
 *  - **geen kandidaat** → `PAYMENT_WITHOUT_OPEN_ITEM`. Het geld is níét te
 *    plaatsen, maar staat wel op de bank. Niets boeken betekent dat het
 *    bankafschrift niet aansluit; naar de tussenrekening boeken maakt het
 *    zichtbaar en oplosbaar.
 *
 * En welke bewust níét: meerduidig (kiezen zou raden zijn met echt geld),
 * deelbetaling en te veel betaald (het verschil moet ergens heen en dat is een
 * menselijk besluit), en valutaverschil (omrekenen vraagt een koers).
 */
async function reconcileOnePayment(
  tx: Tx,
  tenantId: string,
  payment: Payment,
  openItems: readonly OpenItem[],
  settings: MatchSettings,
  options: ReconcileOptions,
  raise: (input: ExceptionInput) => Promise<string>,
  payout: Payout,
): Promise<PaymentOutcome> {
  const result = matchPaymentToOpenItem(payment, openItems, settings);
  const settlementLineId =
    payout.lines.find(
      (line) => line.kind === 'payment' && line.relatedExternalId === payment.source.externalId,
    )?.id ?? null;

  // Meerdere even sterke kandidaten. Kiezen zou raden zijn met echt geld.
  if (result.ambiguousWith.length > 1) {
    await raise({
      code: 'MULTIPLE_CANDIDATES',
      severity: 'high',
      subjectType: 'payment',
      subjectId: payment.id,
      impact: payment.amount,
      evidence: [
        moneyEvidence('Betaald bedrag', payment.amount),
        evidence('Omschrijving', payment.description ?? '(leeg)'),
        evidence('Kanaalreferentie', payment.channelReference ?? '(leeg)'),
        evidence('Aantal kandidaten', String(result.ambiguousWith.length)),
        evidence('Kandidaten', result.ambiguousWith.map((item) => item.reference).join(', ')),
        evidence(
          'Waarom er niet gekozen is',
          'Deze posten passen even goed. Automatisch kiezen zou raden zijn, en een verkeerde ' +
            'koppeling is stiller en schadelijker dan geen koppeling.',
        ),
      ],
      syncRunId: options.syncRunId ?? null,
      traceId: options.traceId,
    });
    // Bewust geen voorstel: bij twee even goede kandidaten zou elk voorstel een
    // muntworp met echt geld zijn.
    return { matched: false, proposable: null };
  }

  // Geen enkele kandidaat.
  if (result.candidate === null) {
    const sameAmountDifferentCurrency = openItems.some(
      (item) =>
        item.outstanding.currency !== payment.amount.currency &&
        item.outstanding.amount === payment.amount.amount,
    );

    const exceptionId = await raise({
      code: sameAmountDifferentCurrency ? 'CURRENCY_MISMATCH' : 'PAYMENT_WITHOUT_OPEN_ITEM',
      severity: severityForAmount(payment.amount.amount),
      subjectType: 'payment',
      subjectId: payment.id,
      impact: payment.amount,
      evidence: [
        moneyEvidence('Betaald bedrag', payment.amount),
        evidence('Betaald op', (payment.paidAt ?? payment.createdAt).toISOString().slice(0, 10)),
        evidence('Omschrijving', payment.description ?? '(leeg)'),
        evidence('Kanaalreferentie', payment.channelReference ?? '(leeg)'),
        evidence('Openstaande posten bekeken', String(openItems.length)),
        sameAmountDifferentCurrency
          ? evidence(
              'Waarschijnlijke oorzaak',
              'Er staat een post open met exact dit bedrag maar in een andere valuta. Omrekenen vraagt ' +
                'een koers, en die verzinnen we niet.',
            )
          : evidence(
              'Waarschijnlijke oorzaak',
              'Geen enkele openstaande post komt overeen op referentie of bedrag. Mogelijk is de factuur ' +
                'nog niet aangemaakt, of draagt de betaling geen herkenbaar kenmerk.',
            ),
      ],
      syncRunId: options.syncRunId ?? null,
      traceId: options.traceId,
    });

    // Bij een valutaverschil valt er niets voor te stellen: omrekenen vraagt een
    // koers, en welke koers op welk moment geldt is een boekhoudkundig besluit
    // dat vastgelegd moet worden. Bij een onbekende ontvangst wél — het geld
    // staat op de bank en moet ergens heen, ook al weten we nog niet waarheen.
    return {
      matched: false,
      proposable: sameAmountDifferentCurrency
        ? null
        : {
            trigger: 'PAYMENT_WITHOUT_OPEN_ITEM',
            payment,
            openItem: null,
            match: result,
            exceptionId,
            settlementLineId,
          },
    };
  }

  const candidate = result.candidate;
  const difference = subtract(candidate.outstanding, payment.amount);

  // Er is een match, maar het bedrag wijkt af. De match wordt wél vastgelegd —
  // hij is juist het bewijs waaruit blijkt hoe groot het verschil is.
  if (difference.amount !== 0 && result.tier !== 'exact') {
    await recordMatch(tx, tenantId, {
      paymentId: payment.id,
      orderId: null,
      openItemId: candidate.id,
      payoutLineId: null,
      tier: result.tier === 'none' ? 'low' : result.tier,
      rules: [...result.rules],
      explanations: result.explanations,
      difference,
      matchedBy: null,
    });

    const partial = difference.amount > 0;
    await raise({
      code: partial ? 'PARTIAL_PAYMENT' : 'OVERPAYMENT',
      severity: severityForAmount(difference.amount),
      subjectType: 'payment',
      subjectId: payment.id,
      impact: difference,
      evidence: [
        evidence('Gekoppeld aan', candidate.reference),
        moneyEvidence('Openstaand', candidate.outstanding),
        moneyEvidence('Betaald', payment.amount),
        moneyEvidence('Verschil', difference),
        evidence('Gematcht op', result.rules.join(', ')),
        ...result.explanations.map((item) => evidence(item.rule, item.detail)),
        evidence(
          'Wat dit betekent',
          partial
            ? 'Er is minder betaald dan er openstaat. De post blijft deels open; wat er met het restant ' +
                'gebeurt is een besluit van de ondernemer.'
            : 'Er is meer betaald dan er openstond. Het verschil moet ergens heen — terugbetalen of ' +
                'als vooruitbetaling laten staan.',
        ),
      ],
      syncRunId: options.syncRunId ?? null,
      traceId: options.traceId,
    });
    // Wel gematcht, geen voorstel. Wat er met het verschil gebeurt — restant
    // laten staan, afboeken, terugbetalen — is een besluit van de ondernemer, en
    // een voorstel klaarzetten zou suggereren dat er één juist antwoord is.
    return { matched: true, proposable: null };
  }

  // Schone match.
  await recordMatch(tx, tenantId, {
    paymentId: payment.id,
    orderId: null,
    openItemId: candidate.id,
    payoutLineId: null,
    tier: result.tier === 'none' ? 'low' : result.tier,
    rules: [...result.rules],
    explanations: result.explanations,
    difference,
    matchedBy: null,
  });

  return {
    matched: true,
    proposable: {
      trigger: 'EXACT_MATCH',
      payment,
      openItem: candidate,
      match: result,
      // Een schone match is geen uitzondering. Er hoort dus ook geen
      // uitzonderingsrij bij — het voorstel staat op zichzelf in de wachtrij.
      exceptionId: null,
      settlementLineId,
    },
  };
}
