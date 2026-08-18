import { describe, expect, it } from 'vitest';
import { money, parseMoney, subtract, sum } from '../src/index.js';
import {
  buildCase,
  buildCorpus,
  fromMollieAmount,
  toMollieAmount,
  CORPUS_VERDELING,
  SCENARIOS,
  type CorpusCase,
  type ScenarioId,
} from './corpus/generator.js';
import { runCase } from './corpus/run.js';

/**
 * Het validatiecorpus.
 *
 * Tot nu toe werd de matching getoetst tegen fixtures die door dezelfde persoon
 * geschreven zijn als de engine. Dat bewijst interne consistentie, geen
 * juistheid: als de auteur een regel verkeerd begreep, staat die
 * misvatting in de test én in de code, en zijn ze het roerend eens.
 *
 * Dit bestand doet iets anders. Het genereert invoer met de **gedocumenteerde
 * vorm van Mollie** (SRC-035) — inclusief de stringbedragen en de op jaar en
 * maand gesleutelde `periods`-boom — en toetst per scenario een uitkomst die
 * vooraf en apart is vastgelegd, in `SCENARIOS`.
 *
 * De reden dat dit nodig is, staat in SRC-034: Mollie's Settlements API kent
 * geen testmodus. Er is geen sandbox waarin dit product zijn eigen kern kan
 * doorlopen. Dit corpus is wat er in de plaats komt, en het is niet hetzelfde.
 */

const CORPUS = buildCorpus();

/* -------------------------------------------------------------------------- */
/*  Determinisme                                                               */
/* -------------------------------------------------------------------------- */

describe('Het corpus is reproduceerbaar', () => {
  it('geeft bij dezelfde seed exact hetzelfde geval', () => {
    // Zonder deze eigenschap is een falend geval niet na te bouwen, en dan is
    // "geval 4471 is rood" een mededeling in plaats van een aanwijzing.
    const een = buildCase('EXACT_MATCH', 12345);
    const twee = buildCase('EXACT_MATCH', 12345);
    expect(JSON.stringify(een)).toBe(JSON.stringify(twee));
  });

  it('geeft bij een andere seed een ander geval', () => {
    const een = buildCase('EXACT_MATCH', 12345);
    const twee = buildCase('EXACT_MATCH', 12346);
    expect(JSON.stringify(een)).not.toBe(JSON.stringify(twee));
  });

  it('bouwt het hele corpus twee keer identiek op', () => {
    expect(JSON.stringify(buildCorpus())).toBe(JSON.stringify(buildCorpus()));
  });

  it('bevat elk scenario zo vaak als de verdeling zegt', () => {
    for (const [scenario, aantal] of Object.entries(CORPUS_VERDELING) as [ScenarioId, number][]) {
      expect(CORPUS.filter((kase) => kase.scenario === scenario)).toHaveLength(aantal);
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  De vorm is die van Mollie                                                  */
/* -------------------------------------------------------------------------- */

describe('De gegenereerde settlement heeft de gedocumenteerde vorm', () => {
  it('gebruikt stringbedragen en geen minor units', () => {
    // SRC-035. Zou dit een getal zijn, dan test het corpus een schema dat
    // Mollie niet heeft en blijft de echte conversie ongetoetst.
    for (const kase of CORPUS) {
      const bedrag = kase.settlement['amount'] as { currency: string; value: string };
      expect(typeof bedrag.value).toBe('string');
      expect(bedrag.value).toMatch(/^-?\d+\.\d{2}$/);
      expect(bedrag.currency).toBe('EUR');
    }
  });

  it('sleutelt periods op jaar en dan maand, niet als lijst', () => {
    const kase = CORPUS[0] as CorpusCase;
    const periods = kase.settlement['periods'] as Record<string, Record<string, unknown>>;
    expect(Array.isArray(periods)).toBe(false);
    const jaar = Object.keys(periods)[0] as string;
    expect(jaar).toMatch(/^\d{4}$/);
    const maand = Object.keys(periods[jaar] as Record<string, unknown>)[0] as string;
    expect(maand).toMatch(/^\d{2}$/);
  });

  it('draagt de velden die de documentatie noemt', () => {
    for (const kase of CORPUS) {
      expect(kase.settlement['resource']).toBe('settlement');
      expect(kase.settlement['id']).toMatch(/^stl_/);
      expect(kase.settlement['reference']).toMatch(/^\d+\.\d{4}\.\d{2}$/);
      expect(['open', 'pending', 'processing-at-bank', 'paidout', 'failed']).toContain(
        kase.settlement['status'],
      );
      expect(kase.settlement['balanceId']).toBeTypeOf('string');
    }
  });

  it('geeft kostenregels een rate met fixed en percentage', () => {
    const metKosten = CORPUS.filter((kase) => kase.feeMinorUnits !== 0);
    expect(metKosten.length).toBeGreaterThan(0);
    for (const kase of metKosten) {
      const periods = kase.settlement['periods'] as Record<string, Record<string, { costs: unknown[] }>>;
      const jaar = Object.keys(periods)[0] as string;
      const maand = Object.keys(periods[jaar] as object)[0] as string;
      const costs = (periods[jaar] as Record<string, { costs: Record<string, unknown>[] }>)[maand]
        ?.costs as Record<string, unknown>[];
      expect(costs.length).toBeGreaterThan(0);
      expect(costs[0]?.['rate']).toMatchObject({ percentage: expect.any(String) });
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  Bedragen: geen enkele float                                                */
/* -------------------------------------------------------------------------- */

describe('Bedragen blijven geheel', () => {
  it('zet minor units en stringvorm zonder verlies heen en terug', () => {
    // Voor élk bedrag tussen -100.000 en 100.000 in stappen die de randen raken.
    for (let cents = -100_000; cents <= 100_000; cents += 37) {
      expect(fromMollieAmount(toMollieAmount(cents))).toBe(cents);
    }
  });

  it('rondt niet fout op de gevallen waar toFixed dat wel doet', () => {
    // (2.675).toFixed(2) is "2.67". Met integer-rekenwerk bestaat dat probleem
    // niet, en deze test legt vast dat we het ook niet per ongeluk invoeren.
    expect(toMollieAmount(268).value).toBe('2.68');
    expect(toMollieAmount(267).value).toBe('2.67');
    expect(toMollieAmount(5).value).toBe('0.05');
    expect(toMollieAmount(0).value).toBe('0.00');
    expect(toMollieAmount(-5).value).toBe('-0.05');
    expect(toMollieAmount(100_000_000).value).toBe('1000000.00');
  });

  it('levert overal gehele minor units op na parseMoney', () => {
    for (const kase of CORPUS) {
      for (const betaling of kase.payments) {
        const bedrag = parseMoney(betaling.amount.value, betaling.amount.currency);
        expect(Number.isInteger(bedrag.amount)).toBe(true);
      }
      for (const post of kase.openItems) {
        expect(Number.isInteger(parseMoney(post.outstanding.value, post.outstanding.currency).amount)).toBe(
          true,
        );
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  De eigenschap die niet mag breken                                          */
/* -------------------------------------------------------------------------- */

describe('Er verdwijnt geen geld', () => {
  /**
   * De invariant waar het hele product op staat.
   *
   * Voor elk geval geldt: **gematcht + niet-gematcht + kosten = het uitbetaalde
   * bedrag**, exact, in gehele minor units. Er is geen tolerantie, geen
   * afronding en geen restpost. Geld dat de engine niet kan verklaren is het
   * gevaarlijkste defect dat dit product kan hebben — gevaarlijker dan een
   * verkeerde match, want een verkeerde match valt op.
   */
  it.each(CORPUS.map((kase) => [kase.scenario, kase.seed, kase] as const))(
    '%s (seed %i): matched + unmatched + fees = uitbetaald',
    (_scenario, _seed, kase) => {
      const uitkomst = runCase(kase);
      const { settlement, matched, unmatched, fees } = uitkomst.totals;
      expect(matched + unmatched + fees).toBe(settlement);
      expect(Number.isInteger(matched + unmatched + fees)).toBe(true);
    },
  );

  it('houdt de optelling over het hele corpus kloppend', () => {
    const totaal = CORPUS.map(runCase).reduce(
      (acc, uitkomst) => ({
        settlement: acc.settlement + uitkomst.totals.settlement,
        matched: acc.matched + uitkomst.totals.matched,
        unmatched: acc.unmatched + uitkomst.totals.unmatched,
        fees: acc.fees + uitkomst.totals.fees,
      }),
      { settlement: 0, matched: 0, unmatched: 0, fees: 0 },
    );
    // Onverklaard = 0. Niet "ongeveer 0", niet "binnen een cent".
    expect(totaal.matched + totaal.unmatched + totaal.fees - totaal.settlement).toBe(0);
  });

  it('rekent de totalen na met het Money-type in plaats van met kale getallen', () => {
    // Dezelfde optelling, maar langs `sum`/`subtract` uit het domein. Zou daar
    // een float insluipen, dan wijkt hij hier af van de integer-optelling.
    for (const kase of CORPUS) {
      const bedragen = kase.payments.map((entry) =>
        money(fromMollieAmount(entry.settlementAmount), 'EUR'),
      );
      const bruto = sum(bedragen, 'EUR');
      const uitbetaald = money(
        fromMollieAmount(kase.settlement['amount'] as { currency: string; value: string }),
        'EUR',
      );
      const verschil = subtract(bruto, uitbetaald);
      // Optellen tot nul in plaats van vergelijken met `-feeMinorUnits`.
      // `Object.is(+0, -0)` is `false`, dus een geval zonder kosten zou hier op
      // een tekenverschil struikelen dat in geld niet bestaat. Precies het soort
      // ruis dat een geldassertie onbetrouwbaar maakt.
      expect(verschil.amount + kase.feeMinorUnits).toBe(0);
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  Per scenario: doet de engine wat we beloven                                */
/* -------------------------------------------------------------------------- */

describe('De matching doet per scenario wat er beloofd is', () => {
  function gevallenVan(scenario: ScenarioId): readonly CorpusCase[] {
    return CORPUS.filter((kase) => kase.scenario === scenario);
  }

  it('koppelt een exacte betaling aan de juiste factuur', () => {
    for (const kase of gevallenVan('EXACT_MATCH')) {
      const uitkomst = runCase(kase);
      const resultaat = uitkomst.results[0];
      expect(resultaat?.tier, `seed ${kase.seed}`).toBe('exact');
      expect(resultaat?.matchedReference).toBe(kase.openItems[0]?.reference);
      expect(resultaat?.rules).toContain('AMOUNT_EQUAL');
      expect(resultaat?.rules).toContain('REF_EXACT');
    }
  });

  it('vindt niets wanneer er geen openstaande post is', () => {
    for (const kase of gevallenVan('PAYMENT_WITHOUT_OPEN_ITEM')) {
      const uitkomst = runCase(kase);
      expect(uitkomst.results[0]?.tier, `seed ${kase.seed}`).toBe('none');
      expect(uitkomst.results[0]?.matchedReference).toBeNull();
      // En het geld blijft zichtbaar als niet-afgeletterd in plaats van te
      // verdwijnen.
      expect(uitkomst.totals.unmatched).toBe(uitkomst.totals.grossPayments);
    }
  });

  it('weigert te kiezen tussen twee even goede facturen', () => {
    for (const kase of gevallenVan('MULTIPLE_CANDIDATES')) {
      const uitkomst = runCase(kase);
      const resultaat = uitkomst.results[0];
      // Geen match, en de kandidaten worden meegegeven zodat een mens kan kiezen.
      expect(resultaat?.tier, `seed ${kase.seed}`).toBe('none');
      expect(resultaat?.matchedReference).toBeNull();
      expect(resultaat?.ambiguousCount).toBe(2);
    }
  });

  it('letter een deelbetaling niet volledig af', () => {
    for (const kase of gevallenVan('PARTIAL_PAYMENT')) {
      const uitkomst = runCase(kase);
      const resultaat = uitkomst.results[0];
      // Er is wel een aanwijzing (de referentie klopt), maar geen exacte match:
      // het bedrag verschilt. Automatisch afboeken zou de post ten onrechte
      // sluiten en het restant onzichtbaar maken.
      expect(resultaat?.rules, `seed ${kase.seed}`).not.toContain('AMOUNT_EQUAL');
      expect(resultaat?.tier).not.toBe('exact');
    }
  });

  it('letter een te hoge betaling niet volledig af', () => {
    for (const kase of gevallenVan('OVERPAYMENT')) {
      const uitkomst = runCase(kase);
      expect(uitkomst.results[0]?.rules, `seed ${kase.seed}`).not.toContain('AMOUNT_EQUAL');
      expect(uitkomst.results[0]?.tier).not.toBe('exact');
    }
  });

  it('matcht nooit over een valutagrens heen', () => {
    for (const kase of gevallenVan('CURRENCY_MISMATCH')) {
      const uitkomst = runCase(kase);
      // De post staat in EUR, de betaling in USD. Omrekenen vraagt een koers, en
      // welke koers op welk moment geldt is een boekhoudkundig besluit.
      expect(uitkomst.results[0]?.tier, `seed ${kase.seed}`).toBe('none');
      expect(uitkomst.results[0]?.matchedReference).toBeNull();
    }
  });

  it('verrekent kosten nooit in de match', () => {
    for (const kase of gevallenVan('SETTLEMENT_FEES')) {
      const uitkomst = runCase(kase);
      // De betaling is 100, de factuur is 100, de kosten zijn 0,29 — en de match
      // is exact. Zou de engine de kosten verrekenen, dan was dit geen exacte
      // match meer en zou elke uitbetaling met kosten in de wachtrij belanden.
      expect(uitkomst.results[0]?.tier, `seed ${kase.seed}`).toBe('exact');
      expect(kase.feeMinorUnits).toBeLessThan(0);
      // De kosten zitten wél in het uitbetaalde bedrag; ze zijn niet weg.
      expect(uitkomst.totals.settlement).toBe(uitkomst.totals.grossPayments + kase.feeMinorUnits);
    }
  });

  it('letter een verschil van een cent nooit stilzwijgend af', () => {
    // Het gevoeligste geval dat er is. Een tolerantie van een cent zou hier
    // honderden gevallen laten doorlopen, en dan verdwijnt er per factuur een
    // cent zonder dat iemand het merkt.
    //
    // Dit scenario is toegevoegd nadat een opzettelijk ingevoerde tolerantie van
    // een cent geen enkele golden file deed veranderen: het corpus had geen
    // geval dat er gevoelig voor was. Dat is precies de blinde vlek die een
    // corpus hoort te dekken.
    for (const kase of gevallenVan('CENT_DIFFERENCE')) {
      const uitkomst = runCase(kase);
      const resultaat = uitkomst.results[0];
      expect(resultaat?.rules, `seed ${kase.seed}`).not.toContain('AMOUNT_EQUAL');
      expect(resultaat?.rules).not.toContain('AMOUNT_WITHIN_TOLERANCE');
      expect(resultaat?.tier).not.toBe('exact');
      // En er blijft precies een cent onverklaard staan, zichtbaar.
      const openstaand = fromMollieAmount(
        kase.openItems[0]?.outstanding as { currency: string; value: string },
      );
      expect(openstaand - uitkomst.totals.grossPayments).toBe(1);
    }
  });

  it('matcht 3 x 33,33 niet stilzwijgend op 100,00', () => {
    for (const kase of gevallenVan('ROUNDING_TRAP')) {
      const uitkomst = runCase(kase);
      // Drie betalingen van 33,33 zijn samen 99,99. Geen ervan is 100,00 en
      // samen zijn ze het ook niet. Elk van de drie hoort ongematcht te blijven.
      expect(uitkomst.results, `seed ${kase.seed}`).toHaveLength(3);
      for (const resultaat of uitkomst.results) {
        expect(resultaat.tier).toBe('none');
      }
      expect(uitkomst.totals.matched).toBe(0);
      expect(uitkomst.totals.unmatched).toBe(9_999);
      // En de factuur staat er nog steeds voor 100,00 open.
      expect(fromMollieAmount(kase.openItems[0]?.outstanding as { currency: string; value: string })).toBe(
        10_000,
      );
    }
  });
});

/* -------------------------------------------------------------------------- */
/*  De scenariotabel zelf                                                      */
/* -------------------------------------------------------------------------- */

describe('Elk scenario draagt zijn eigen verwachting', () => {
  it('legt voor elk scenario vast of er een voorstel mag komen', () => {
    for (const scenario of Object.keys(CORPUS_VERDELING) as ScenarioId[]) {
      const verwachting = SCENARIOS[scenario];
      expect(verwachting, scenario).toBeDefined();
      expect(typeof verwachting.proposalExpected).toBe('boolean');
      // Een verwachting zonder reden is een aanname met een vinkje ervoor.
      expect(verwachting.waarom.length).toBeGreaterThan(30);
    }
  });

  it('laat de gevallen waar kiezen een muntworp is geen voorstel opleveren', () => {
    // Dit is de productbelofte, niet alleen een implementatiedetail: het systeem
    // beslist niet over geld waar het de beslissing niet kan onderbouwen.
    expect(SCENARIOS.MULTIPLE_CANDIDATES.proposalExpected).toBe(false);
    expect(SCENARIOS.PARTIAL_PAYMENT.proposalExpected).toBe(false);
    expect(SCENARIOS.OVERPAYMENT.proposalExpected).toBe(false);
  });
});
