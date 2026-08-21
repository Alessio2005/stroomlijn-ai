import { createHash } from 'node:crypto';

/**
 * Een generator voor Mollie-uitbetalingen die niet bestaan maar wel echt zijn.
 *
 * WAAROM DIT BESTAAT
 *
 * Mollie's eigen documentatie zegt het onomwonden (SRC-034):
 *
 *   "Please note that all API endpoints which are related to business
 *    operations, do not support test mode."
 *
 * De Settlements API is zo'n endpoint. Er is dus **geen enkele manier** om de
 * reconciliatie-eenheid van dit product in een sandbox te doorlopen — niet
 * gedeeltelijk, niet met minder detail, niet met een truc. Wachten op echte
 * uitbetalingen zou betekenen dat de matchingregels pas op echt geld getoetst
 * worden.
 *
 * De uitweg is niet "dan maar geen validatie", maar: bouw invoer die
 * aantoonbaar de gedocumenteerde vorm heeft, en toets daar de hele keten op.
 * Wat dit corpus níét bewijst staat onderaan dit bestand, en het is belangrijk
 * genoeg om er niet omheen te lezen.
 *
 * DE VORM IS DIE VAN MOLLIE, NIET DIE VAN ONS
 *
 * Dat is de hele waarde. Mollie geeft bedragen als **string met decimalen**:
 *
 *   { "currency": "EUR", "value": "39.75" }
 *
 * Niet als minor units. AGENTS.md-regel 4 (gehele minor units) gaat over ons
 * canonieke model, en de omzetting gebeurt op de grens in
 * `apps/server/src/finance/adapters/mollie.ts`. Een corpus dat op de draad al
 * minor units zou gebruiken, test een schema dat Mollie niet heeft — en slaat
 * precies de string-naar-geheel-getal-conversie over waar een afrondingsfout
 * ontstaat. Zie SRC-035.
 *
 * DETERMINISME
 *
 * Elke case komt uit een seed. Geen `Math.random()`, geen `Date.now()`, geen
 * `randomUUID()`. Een falend geval is daarmee reproduceerbaar uit zijn seed
 * alleen — dat is het verschil tussen "de suite was rood op dinsdag" en "geval
 * 4471 klopt niet, hier is hij".
 */

/* -------------------------------------------------------------------------- */
/*  Determinisme                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Een kleine, snelle PRNG met een expliciete toestand.
 *
 * mulberry32: 32-bits toestand, uniforme verdeling, en — het punt hier — exact
 * dezelfde reeks op elke machine en elke Node-versie. `Math.random()` geeft die
 * garantie niet en is daarom in een corpus onbruikbaar.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministische toevalsbron met de trekkingen die dit corpus nodig heeft. */
export class Rng {
  private readonly next: () => number;

  constructor(readonly seed: number) {
    this.next = mulberry32(seed);
  }

  /** Geheel getal in [min, max]. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  pick<T>(values: readonly T[]): T {
    if (values.length === 0) throw new Error('pick() op een lege lijst');
    return values[this.int(0, values.length - 1)] as T;
  }

  bool(kans = 0.5): boolean {
    return this.next() < kans;
  }
}

/* -------------------------------------------------------------------------- */
/*  Bedragen op Mollie's manier                                                */
/* -------------------------------------------------------------------------- */

export interface MollieAmount {
  readonly currency: string;
  readonly value: string;
}

/**
 * Minor units naar Mollie's stringvorm.
 *
 * Bewust met integer-rekenwerk en een string-samenstelling in plaats van
 * `(cents / 100).toFixed(2)`. Die laatste is voor kleine bedragen goed genoeg
 * en gaat verderop stuk: `(2.675).toFixed(2)` is `"2.67"`, niet `"2.68"`. In
 * een generator die de *verwachte* uitkomst produceert, is zo'n fout dodelijk —
 * dan meet de test de fout van de generator mee en noemt het een geslaagde run.
 */
export function toMollieAmount(minorUnits: number, currency = 'EUR', exponent = 2): MollieAmount {
  const negatief = minorUnits < 0;
  const absoluut = Math.abs(minorUnits);
  const deler = 10 ** exponent;
  const heel = Math.floor(absoluut / deler);
  const rest = absoluut % deler;
  const decimalen = exponent === 0 ? '' : `.${String(rest).padStart(exponent, '0')}`;
  return { currency, value: `${negatief ? '-' : ''}${heel}${decimalen}` };
}

/** Mollie's stringbedrag terug naar minor units, zonder ooit een float aan te raken. */
export function fromMollieAmount(amount: MollieAmount, exponent = 2): number {
  const negatief = amount.value.trimStart().startsWith('-');
  const schoon = amount.value.replace('-', '').trim();
  const [heel = '0', decimalen = ''] = schoon.split('.');
  const gevuld = decimalen.padEnd(exponent, '0').slice(0, exponent);
  const totaal = Number(heel) * 10 ** exponent + (exponent === 0 ? 0 : Number(gevuld));
  return negatief ? -totaal : totaal;
}

/* -------------------------------------------------------------------------- */
/*  De scenario's                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Wat elk geval moet aantonen.
 *
 * De verwachting staat naast het geval en niet in de test. Een corpus waarin de
 * verwachting pas in de assertie ontstaat, bewijst dat de code doet wat de code
 * doet.
 */
export type ScenarioId =
  | 'EXACT_MATCH'
  | 'PAYMENT_WITHOUT_OPEN_ITEM'
  | 'MULTIPLE_CANDIDATES'
  | 'PARTIAL_PAYMENT'
  | 'OVERPAYMENT'
  | 'CURRENCY_MISMATCH'
  | 'SETTLEMENT_FEES'
  | 'ROUNDING_TRAP'
  | 'CENT_DIFFERENCE';

export interface ScenarioExpectation {
  readonly scenario: ScenarioId;
  /** Verwachte uitzonderingscode, of `null` wanneer het geval schoon matcht. */
  readonly exceptionCode: string | null;
  /**
   * Mag hier een voorstel uit komen?
   *
   * `false` betekent: kiezen is een menselijke beslissing. Bij twee even goede
   * facturen is automatisch kiezen een muntworp met echt geld; bij een
   * deelbetaling of een valutaverschil ontbreekt een gegeven dat het systeem
   * niet mág verzinnen.
   */
  readonly proposalExpected: boolean;
  readonly waarom: string;
}

export const SCENARIOS: Readonly<Record<ScenarioId, ScenarioExpectation>> = {
  EXACT_MATCH: {
    scenario: 'EXACT_MATCH',
    exceptionCode: null,
    proposalExpected: true,
    waarom: 'Eén betaling, één openstaande post, gelijk bedrag en een kloppende referentie.',
  },
  PAYMENT_WITHOUT_OPEN_ITEM: {
    scenario: 'PAYMENT_WITHOUT_OPEN_ITEM',
    exceptionCode: 'PAYMENT_WITHOUT_OPEN_ITEM',
    proposalExpected: true,
    waarom:
      'Er is geld binnen waar geen post bij hoort. Op de tussenrekening boeken is een ' +
      'volwaardig voorstel: het geld staat op de bank en hoort in de boekhouding te staan.',
  },
  MULTIPLE_CANDIDATES: {
    scenario: 'MULTIPLE_CANDIDATES',
    exceptionCode: 'MULTIPLE_CANDIDATES',
    proposalExpected: false,
    waarom: 'Twee facturen passen even goed. Kiezen is een muntworp met echt geld.',
  },
  PARTIAL_PAYMENT: {
    scenario: 'PARTIAL_PAYMENT',
    exceptionCode: 'PARTIAL_PAYMENT',
    proposalExpected: false,
    waarom: 'Minder betaald dan openstaat. Of de rest nog komt of wordt afgeboekt, beslist de eigenaar.',
  },
  OVERPAYMENT: {
    scenario: 'OVERPAYMENT',
    exceptionCode: 'OVERPAYMENT',
    proposalExpected: false,
    waarom: 'Meer binnen dan openstond. Het meerdere is een schuld aan de klant, geen omzet.',
  },
  CURRENCY_MISMATCH: {
    scenario: 'CURRENCY_MISMATCH',
    exceptionCode: 'PAYMENT_WITHOUT_OPEN_ITEM',
    proposalExpected: true,
    waarom:
      'Een betaling in USD tegen een factuur in EUR. De matching filtert op valuta, dus de ' +
      'post is voor deze betaling onzichtbaar en het resultaat is "geen openstaande post". ' +
      'Omrekenen vraagt een koersbesluit dat het systeem niet mag nemen.',
  },
  SETTLEMENT_FEES: {
    scenario: 'SETTLEMENT_FEES',
    exceptionCode: null,
    proposalExpected: true,
    waarom:
      'Kosten horen apart geboekt, nooit verrekend in de match. Een betaling van EUR 100 ' +
      'tegen een factuur van EUR 100 blijft een exacte match, ook als Mollie er ' +
      'transactiekosten op inhoudt.',
  },
  CENT_DIFFERENCE: {
    scenario: 'CENT_DIFFERENCE',
    exceptionCode: 'AMOUNT_MISMATCH',
    proposalExpected: false,
    waarom:
      'De betaling is exact een cent lager dan de factuur -- de klassieke uitkomst van btw ' +
      'afronden per regel in plaats van over het totaal. Dit is het gevoeligste geval dat ' +
      'bestaat: een tolerantie van een cent laat honderden van deze gevallen stilzwijgend ' +
      'afletteren, en dan verdwijnt er per factuur een cent uit de boekhouding zonder dat ' +
      'iemand het ziet. Het corpus had dit geval eerst niet, en toen bleef een ingevoerde ' +
      'tolerantie van een cent onopgemerkt in de golden files.',
  },
  ROUNDING_TRAP: {
    scenario: 'ROUNDING_TRAP',
    exceptionCode: 'PAYMENT_WITHOUT_OPEN_ITEM',
    proposalExpected: true,
    waarom:
      'Drie betalingen van EUR 33,33 tegen een factuur van EUR 100,00. 33,33 x 3 = 99,99. ' +
      'Dit mag nooit stilzwijgend matchen: die ene cent is het verschil tussen een ' +
      'sluitende boekhouding en een verschil dat niemand meer terugvindt.',
  },
};

/* -------------------------------------------------------------------------- */
/*  De vorm van een geval                                                      */
/* -------------------------------------------------------------------------- */

export interface CorpusPayment {
  readonly id: string;
  readonly amount: MollieAmount;
  readonly settlementAmount: MollieAmount;
  readonly description: string;
  readonly method: string;
  readonly createdAt: string;
  readonly paidAt: string;
  /** De referentie die het verkoopkanaal meegaf; `null` is de moeilijke stand. */
  readonly channelReference: string | null;
}

export interface CorpusOpenItem {
  readonly reference: string;
  readonly amount: MollieAmount;
  readonly outstanding: MollieAmount;
  readonly issuedAt: string;
  readonly customerReference: string | null;
}

/** Een geval: één uitbetaling, de betalingen erin, en de boekhouding ernaast. */
export interface CorpusCase {
  readonly seed: number;
  readonly scenario: ScenarioId;
  readonly expectation: ScenarioExpectation;
  /** De settlement precies zoals Mollie hem over de draad zou sturen. */
  readonly settlement: Record<string, unknown>;
  readonly payments: readonly CorpusPayment[];
  readonly openItems: readonly CorpusOpenItem[];
  /** Kosten in minor units, negatief. Deze horen nooit in een match verrekend te worden. */
  readonly feeMinorUnits: number;
}

const METHODEN = ['ideal', 'creditcard', 'bancontact', 'paypal', 'banktransfer'] as const;

/** Twee cijfers, zodat een datum in een tekst leesbaar blijft. */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Stabiele numerieke sleutel per scenario, zodat seeds niet schuiven op naamvolgorde. */
function hashScenario(scenario: ScenarioId): number {
  return Number.parseInt(createHash('sha256').update(scenario).digest('hex').slice(0, 6), 16);
}

/**
 * De settlement zoals Mollie hem levert, inclusief de `periods`-boom.
 *
 * `periods` is een **object gesleuteld op jaar en dan maand**, geen lijst
 * (SRC-035). Dat is precies het soort detail dat een met de hand geschreven
 * fixture verkeerd doet, en dan zou de parser getoetst worden op een vorm die
 * nooit binnenkomt.
 *
 * ============================================================================
 * VIER DECIMALEN BINNEN `periods`
 * ============================================================================
 *
 * En dit is het tweede zulke detail, gevonden op 2026-08-21 en tot die dag
 * fout. **Mollie levert de bedragen binnen `periods` met vier decimalen**
 * (`"86.1000"`, `"0.3500"`, `"2.5410"`), terwijl het uitbetaalde bedrag bovenaan
 * er twee heeft. Logisch ook: zes transacties à €0,35 met 21 % btw is €0,4410.
 * Zijn eigen OpenAPI-specificatie laat het zien op elke settlement-voorbeeld.
 *
 * Dit corpus genereerde ze met twee. Gevolg: de ingestie gaf een vierdecimaal
 * bedrag aan `parseMoney`, die weigerde, en de adapter sloeg de kostenregel
 * over — bij élke echte afrekening, en het corpus kon dat niet zien omdat het
 * de fout zelf niet produceerde. Een fixture die uit dezelfde lezing komt als de
 * code kan die lezing niet tegenspreken.
 *
 * Sindsdien draagt alles binnen `periods` vier decimalen, en het bedrag bovenaan
 * twee. Dat verschil is de hele reden dat dit corpus bestaat.
 */
function buildSettlement(input: {
  seed: number;
  jaar: number;
  maand: number;
  dag: number;
  uitbetaald: number;
  brutoBetaald: number;
  kosten: number;
  aantal: number;
}): Record<string, unknown> {
  const maandSleutel = pad(input.maand);
  const jaarSleutel = String(input.jaar);

  /**
   * Binnen `periods` schrijft Mollie vier decimalen. `toMollieAmount` rekent in
   * minor units, dus de waarde wordt eerst maal honderd genomen en dan met
   * exponent 4 geformatteerd: 254 cent wordt `"2.5400"`, niet `"254.0000"`.
   */
  const periodeBedrag = (centen: number): MollieAmount => toMollieAmount(centen * 100, 'EUR', 4);

  const periode: Record<string, unknown> = {
    revenue: [
      {
        description: 'iDEAL',
        method: 'ideal',
        count: input.aantal,
        amountNet: periodeBedrag(input.brutoBetaald),
        amountVat: null,
        amountGross: periodeBedrag(input.brutoBetaald),
      },
    ],
    costs:
      input.kosten === 0
        ? []
        : [
            {
              description: 'iDEAL',
              method: 'ideal',
              count: input.aantal,
              rate: { fixed: periodeBedrag(Math.abs(input.kosten)), percentage: '0' },
              amountNet: periodeBedrag(Math.abs(input.kosten)),
              amountVat: periodeBedrag(0),
              amountGross: periodeBedrag(Math.abs(input.kosten)),
            },
          ],
    invoiceId: null,
    invoiceReference: null,
  };

  return {
    resource: 'settlement',
    id: `stl_${input.seed.toString(36)}`,
    // Mollie's eigen vorm: <klantnummer>.<jjmm>.<volgnummer>.
    reference: `1234567.${String(input.jaar).slice(2)}${maandSleutel}.${pad((input.seed % 20) + 1)}`,
    createdAt: `${input.jaar}-${maandSleutel}-${pad(input.dag)}T00:00:00+00:00`,
    settledAt: `${input.jaar}-${maandSleutel}-${pad(input.dag)}T12:00:00+00:00`,
    status: 'paidout',
    amount: toMollieAmount(input.uitbetaald),
    balanceId: 'bal_corpus',
    invoiceId: null,
    periods: { [jaarSleutel]: { [maandSleutel]: periode } },
  };
}

/**
 * Bouwt één geval uit een seed.
 *
 * Dezelfde seed geeft byte-voor-byte hetzelfde geval, op elke machine. Dat is
 * geen nettigheid maar de voorwaarde waaronder een golden file betekenis heeft.
 */
export function buildCase(scenario: ScenarioId, seed: number): CorpusCase {
  const rng = new Rng(seed);
  const jaar = 2026;
  const maand = rng.int(1, 12);
  const dag = rng.int(1, 28);
  const datum = `${jaar}-${pad(maand)}-${pad(dag)}`;
  const nummer = 400 + (seed % 600);
  const factuur = `${jaar}-${String(nummer).padStart(4, '0')}`;

  // Bedragen blijven in minor units zolang ze in dit bestand rondgaan; pas op de
  // draad worden het strings. Dat is dezelfde volgorde als in productie.
  const basis = rng.int(995, 249_500);
  const betalingen: CorpusPayment[] = [];
  const posten: CorpusOpenItem[] = [];
  let kosten = 0;

  const betaling = (
    id: string,
    minorUnits: number,
    opties: { currency?: string; reference?: string | null; settlement?: number } = {},
  ): CorpusPayment => ({
    id,
    amount: toMollieAmount(minorUnits, opties.currency ?? 'EUR'),
    settlementAmount: toMollieAmount(opties.settlement ?? minorUnits, 'EUR'),
    description:
      opties.reference === null ? 'Bestelling webshop' : `Betaling factuur ${opties.reference ?? factuur}`,
    method: rng.pick(METHODEN),
    createdAt: `${datum}T09:00:00+00:00`,
    paidAt: `${datum}T09:02:00+00:00`,
    channelReference: opties.reference === undefined ? factuur : opties.reference,
  });

  const post = (referentie: string, minorUnits: number, currency = 'EUR'): CorpusOpenItem => ({
    reference: referentie,
    amount: toMollieAmount(minorUnits, currency),
    outstanding: toMollieAmount(minorUnits, currency),
    issuedAt: `${datum}T08:00:00+00:00`,
    customerReference: null,
  });

  switch (scenario) {
    case 'EXACT_MATCH': {
      betalingen.push(betaling(`tr_${seed}a`, basis));
      posten.push(post(factuur, basis));
      break;
    }
    case 'PAYMENT_WITHOUT_OPEN_ITEM': {
      // Geen enkele post: het geld staat op de bank en nergens anders.
      betalingen.push(betaling(`tr_${seed}a`, basis, { reference: null }));
      break;
    }
    case 'MULTIPLE_CANDIDATES': {
      // Twee facturen, hetzelfde bedrag, dezelfde dag, en de betaling draagt
      // geen referentie die het onderscheid maakt. Dit is het geval waarin
      // automatisch kiezen fout is, ook als het vaak goed zou gokken.
      betalingen.push(betaling(`tr_${seed}a`, basis, { reference: null }));
      posten.push(post(`${jaar}-${String(nummer).padStart(4, '0')}`, basis));
      posten.push(post(`${jaar}-${String(nummer + 5).padStart(4, '0')}`, basis));
      break;
    }
    case 'PARTIAL_PAYMENT': {
      const deel = Math.floor(basis / 2);
      betalingen.push(betaling(`tr_${seed}a`, deel));
      posten.push(post(factuur, basis));
      break;
    }
    case 'OVERPAYMENT': {
      betalingen.push(betaling(`tr_${seed}a`, basis + rng.int(100, 5_000)));
      posten.push(post(factuur, basis));
      break;
    }
    case 'CURRENCY_MISMATCH': {
      betalingen.push(betaling(`tr_${seed}a`, basis, { currency: 'USD', settlement: basis }));
      posten.push(post(factuur, basis, 'EUR'));
      break;
    }
    case 'SETTLEMENT_FEES': {
      // Een vast bedrag per transactie, zoals een iDEAL-tarief. Het exacte
      // tarief doet er niet toe; wat ertoe doet is dat het de match niet raakt.
      kosten = -29;
      betalingen.push(betaling(`tr_${seed}a`, basis));
      posten.push(post(factuur, basis));
      break;
    }
    case 'CENT_DIFFERENCE': {
      // Precies een cent te weinig. Geen willekeurig verschil: dit is wat er
      // uitkomt wanneer btw per orderregel wordt afgerond en het verkoopkanaal
      // over het totaal afrondt.
      betalingen.push(betaling(`tr_${seed}a`, basis - 1));
      posten.push(post(factuur, basis));
      break;
    }
    case 'ROUNDING_TRAP': {
      // Het klassieke geval: 33,33 x 3 = 99,99 tegen een factuur van 100,00.
      // Hardgecodeerd, want de valstrik zít in deze getallen.
      betalingen.push(betaling(`tr_${seed}a`, 3_333, { reference: null }));
      betalingen.push(betaling(`tr_${seed}b`, 3_333, { reference: null }));
      betalingen.push(betaling(`tr_${seed}c`, 3_333, { reference: null }));
      posten.push(post(factuur, 10_000));
      break;
    }
  }

  const brutoBetaald = betalingen.reduce(
    (totaal, entry) => totaal + fromMollieAmount(entry.settlementAmount),
    0,
  );
  const uitbetaald = brutoBetaald + kosten;

  return Object.freeze({
    seed,
    scenario,
    expectation: SCENARIOS[scenario],
    settlement: buildSettlement({
      seed,
      jaar,
      maand,
      dag,
      uitbetaald,
      brutoBetaald,
      kosten,
      aantal: betalingen.length,
    }),
    payments: Object.freeze(betalingen),
    openItems: Object.freeze(posten),
    feeMinorUnits: kosten,
  });
}

/* -------------------------------------------------------------------------- */
/*  Het corpus                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Het volledige corpus, gebouwd uit één hoofdseed.
 *
 * Elk scenario komt meerdere keren voor met verschillende bedragen en data, zodat
 * een regel die toevallig op één bedrag klopt door de mand valt. De verdeling is
 * niet gelijk: `EXACT_MATCH` en `PAYMENT_WITHOUT_OPEN_ITEM` zijn in de praktijk
 * verreweg het talrijkst, en een corpus dat elke uitzondering even vaak laat
 * voorkomen meet iets anders dan een echte maand.
 */
export const CORPUS_VERDELING: Readonly<Record<ScenarioId, number>> = {
  EXACT_MATCH: 18,
  PAYMENT_WITHOUT_OPEN_ITEM: 8,
  MULTIPLE_CANDIDATES: 5,
  PARTIAL_PAYMENT: 5,
  OVERPAYMENT: 4,
  CURRENCY_MISMATCH: 3,
  SETTLEMENT_FEES: 3,
  ROUNDING_TRAP: 1,
  // Bewust meerdere: een verschil van een cent moet op verschillende bedragen
  // dezelfde uitkomst geven, anders is de regel bedragafhankelijk.
  CENT_DIFFERENCE: 4,
};

export function buildCorpus(hoofdSeed = 20260818): readonly CorpusCase[] {
  const gevallen: CorpusCase[] = [];
  let teller = 0;
  for (const [scenario, aantal] of Object.entries(CORPUS_VERDELING) as [ScenarioId, number][]) {
    for (let index = 0; index < aantal; index += 1) {
      teller += 1;
      // De seed hangt af van het scenario én de volgorde, zodat een geval zijn
      // seed houdt wanneer er elders eentje bij komt.
      const seed = (hoofdSeed + teller * 7919 + hashScenario(scenario)) >>> 0;
      gevallen.push(buildCase(scenario, seed));
    }
  }
  return Object.freeze(gevallen);
}

/**
 * WAT DIT CORPUS NIET BEWIJST
 *
 * Het bewijst dat de matchingregels doen wat ze zeggen, op invoer met de
 * gedocumenteerde vorm van Mollie, inclusief de gevallen die een mens nodig
 * hebben. Dat is precies wat handgeschreven fixtures door dezelfde persoon als
 * de engine niet bewijzen.
 *
 * Het bewijst **niet**:
 *
 *  - dat Mollie's echte uitvoer overeenkomt met zijn eigen documentatie;
 *  - dat een echte administratie in Exact Online reageert zoals verwacht;
 *  - dat de omzetting van bank naar boekhouding klopt bij echte periodegrenzen;
 *  - dat er geen veld bestaat dat Mollie wél stuurt en de documentatie niet noemt.
 *
 * Alle vier vragen om één begeleide run met echte gegevens. Die heeft niet
 * plaatsgevonden. Zie docs/04_testing/first_end_to_end_run.md.
 */
