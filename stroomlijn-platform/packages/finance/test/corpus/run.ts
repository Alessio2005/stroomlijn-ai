import {
  DEFAULT_MATCH_SETTINGS,
  matchPaymentToOpenItem,
  parseMoney,
  type OpenItem,
  type Payment,
} from '../../src/index.js';
import {
  fromMollieAmount,
  type CorpusCase,
  type CorpusOpenItem,
  type CorpusPayment,
  type ScenarioId,
} from './generator.js';

/**
 * Het corpus door de matching halen.
 *
 * Bewust een eigen module en geen testbestand. Twee dingen gebruiken deze
 * logica: de tests, en het rapport dat `scripts/validate-corpus.mjs` afdrukt.
 * Zou hij in een `.test.ts` staan, dan zou het rapport `vitest` moeten
 * importeren buiten een testrunner om -- en de voor de hand liggende uitweg,
 * de berekening in het script overschrijven, is de gevaarlijkste: dan meet het
 * rapport iets anders dan de tests toetsen en spreken ze elkaar tegen zonder
 * dat iemand het merkt.
 */

/* -------------------------------------------------------------------------- */
/*  Van corpusvorm naar canoniek model                                         */
/* -------------------------------------------------------------------------- */

/**
 * Zet een corpusbetaling om naar het canonieke model.
 *
 * Bewust via `parseMoney` en niet via de minor units die de generator ook kent:
 * dit is precies de conversie die in productie op de grens gebeurt, en de enige
 * plek waar een string met decimalen een geheel getal wordt. Die overslaan zou
 * de meest waardevolle regel van dit corpus wegnemen.
 */
function toPayment(entry: CorpusPayment, index: number): Payment {
  return {
    id: `pay-${index}`,
    tenantId: 'corpus',
    provider: 'mollie',
    source: { system: 'mollie', externalId: entry.id, retrievedAt: new Date(entry.createdAt) },
    status: 'paid',
    amount: parseMoney(entry.amount.value, entry.amount.currency),
    description: entry.description,
    channelReference: entry.channelReference,
    method: entry.method,
    paidAt: new Date(entry.paidAt),
    createdAt: new Date(entry.createdAt),
  };
}

function toOpenItem(entry: CorpusOpenItem, index: number): OpenItem {
  return {
    id: `item-${index}`,
    tenantId: 'corpus',
    ledger: 'exactonline',
    source: { system: 'exactonline', externalId: entry.reference, retrievedAt: new Date(entry.issuedAt) },
    kind: 'sales_invoice',
    reference: entry.reference,
    amount: parseMoney(entry.amount.value, entry.amount.currency),
    outstanding: parseMoney(entry.outstanding.value, entry.outstanding.currency),
    issuedAt: new Date(entry.issuedAt),
    dueAt: null,
    customerReference: entry.customerReference,
  };
}

/**
 * Draait één geval door de matching en vat de uitkomst samen.
 *
 * Dit gebruikt `matchPaymentToOpenItem` rechtstreeks: dat is het domein, het
 * hangt van niets af, en het is de plek waar de beslissing valt. De
 * applicatieservice eromheen (`runReconciliation`) haalt gegevens op en schrijft
 * uitkomsten weg; die is elders gedekt en heeft een database nodig.
 */
export interface CaseOutcome {
  readonly seed: number;
  readonly scenario: ScenarioId;
  /** Per betaling: wat de matching ervan maakte. */
  readonly results: readonly {
    readonly paymentId: string;
    readonly tier: string;
    readonly matchedReference: string | null;
    readonly rules: readonly string[];
    readonly ambiguousCount: number;
    readonly differenceMinorUnits: number | null;
  }[];
  /** Wat er in geld gebeurde, alles in minor units. */
  readonly totals: {
    readonly settlement: number;
    readonly grossPayments: number;
    readonly fees: number;
    readonly matched: number;
    readonly unmatched: number;
  };
}

export function runCase(kase: CorpusCase): CaseOutcome {
  const payments = kase.payments.map(toPayment);
  const openItems = kase.openItems.map(toOpenItem);

  const results = payments.map((payment) => {
    const match = matchPaymentToOpenItem(payment, openItems, DEFAULT_MATCH_SETTINGS);
    return {
      paymentId: payment.id,
      tier: match.tier,
      matchedReference: match.candidate?.reference ?? null,
      rules: [...match.rules].sort(),
      ambiguousCount: match.ambiguousWith.length,
      differenceMinorUnits: match.difference?.amount ?? null,
    };
  });

  /**
   * Wat telt als "afgeletterd".
   *
   * Alleen `exact`. Dat is niet strenger dan de engine, het is precies wat de
   * engine doet: `tierFromRules` geeft `exact` uitsluitend bij een harde
   * referentie **en** een gelijk bedrag, en `runReconciliation` gooit bij elke
   * andere tier met een verschil een `PARTIAL_PAYMENT` of `OVERPAYMENT` op.
   *
   * Dit stond hier eerst als `exact || high`, en dat was fout op een manier die
   * er goed uitzag: het rapport meldde deelbetalingen en te hoge betalingen als
   * afgeletterd terwijl de engine ze naar een mens stuurde. `high` betekent "we
   * hebben de tegenhanger gevonden", niet "dit is klaar" -- de match wordt
   * vastgelegd als *bewijs* waaruit blijkt hoe groot het verschil is. Een
   * rapport dat dat verschil wegpoetst, overdrijft de automatiseringsgraad
   * precies bij de gevallen waar geld op het spel staat.
   */
  const matched = payments.reduce((totaal, payment, index) => {
    return results[index]?.tier === 'exact' ? totaal + payment.amount.amount : totaal;
  }, 0);

  const gross = kase.payments.reduce((totaal, entry) => totaal + fromMollieAmount(entry.settlementAmount), 0);

  return {
    seed: kase.seed,
    scenario: kase.scenario,
    results,
    totals: {
      settlement: fromMollieAmount(kase.settlement['amount'] as { currency: string; value: string }),
      grossPayments: gross,
      fees: kase.feeMinorUnits,
      matched,
      unmatched: gross - matched,
    },
  };
}

