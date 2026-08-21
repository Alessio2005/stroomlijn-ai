import { euro, type SimAfrekening, type SimBetaling } from './mollie.js';

/**
 * Het scenariodek — de lelijke gevallen, als data.
 *
 * ============================================================================
 * WAAROM DEZE LIJST EN GEEN ANDERE
 * ============================================================================
 *
 * `AGENTS.md` §TESTING RULES noemt vier gevallen bij naam: deelrestituties,
 * afrekeningen over een periodegrens, terugboekingen en dubbele webhooks. Dat
 * zijn er vier omdat dat de vier zijn die iedereen vergeet — niet omdat het er
 * maar vier zijn. De rest hieronder komt uit het domein zelf: elke uitkomst die
 * `runReconciliation` kan opleveren hoort minstens één keer voor te komen, en
 * elke uitkomst die **geen** voorstel mag opleveren hoort dat te bewijzen.
 *
 * Dat laatste is het belangrijkste deel. Een voorstel dat er ten onrechte staat,
 * is een boeking die een mens goedkeurt zonder dat er iets te beslissen viel
 * ([DEC-018](../../../docs/00_meta/decisions.md)). Drie uitkomsten leveren
 * daarom bewust niets op: meerdere kandidaten (kiezen is een muntworp), een
 * deel- of overbetaling (wat er met het verschil gebeurt is een keuze van de
 * eigenaar), en een valutaverschil (omrekenen vraagt een koers, en welke koers
 * wanneer geldt is een boekhoudkundige beslissing).
 *
 * ============================================================================
 * ELK BEDRAG BINNEN `periods` HEEFT VIER DECIMALEN
 * ============================================================================
 *
 * Niet cosmetisch. Tot 2026-08-21 genereerde het corpus er twee, en daardoor is
 * jarenlang niet opgemerkt dat élke transactiekostenregel bij een echte
 * afrekening zou wegvallen. Zie audit.md §fase 13, G-5c. Een dek dat hier weer
 * twee decimalen zou gebruiken, reproduceert precies die blinde vlek.
 */

/** Eén iDEAL-transactie kost €0,35 plus 21 % btw. Mollie's eigen voorbeeldtarief. */
const VAST_TARIEF = 3500; // 1/10.000 euro
const BTW_PROMILLE = 210; // 21 %

/**
 * De kostenpost voor n transacties, in Mollie's vierdecimale vorm.
 *
 * Bewust exact uitgerekend en niet afgerond: zes transacties leveren €2,1000
 * netto, €0,4410 btw en €2,5410 bruto op — het bedrag uit Mollie's eigen
 * documentatie, en het bedrag waarop dit product ooit stukliep.
 */
function kosten(aantal: number): SimAfrekening['kosten'] {
  const netto = VAST_TARIEF * aantal;
  const btw = Math.round((netto * BTW_PROMILLE) / 1000);
  return [{ description: 'iDEAL', method: 'ideal', count: aantal, netto, btw, bruto: netto + btw }];
}

/** Het brutobedrag van een kostenpost, afgerond op centen — wat er van de uitbetaling af gaat. */
function kostenInCenten(aantal: number): number {
  const k = kosten(aantal)[0];
  return k === undefined ? 0 : Math.round(k.bruto / 100);
}

function betaling(nummer: number, centen: number, extra: Partial<SimBetaling> = {}): SimBetaling {
  return {
    id: `tr_sim${String(nummer).padStart(4, '0')}`,
    amount: euro(centen),
    description: `Bestelling #${1000 + nummer}`,
    method: 'ideal',
    createdAt: '2026-08-03T09:12:00+00:00',
    paidAt: '2026-08-03T09:13:11+00:00',
    metadata: { order_id: `#${1000 + nummer}` },
    ...extra,
  };
}

export interface Scenario {
  readonly nummer: number;
  readonly naam: string;
  /** Waarom dit geval in het dek zit. Verschijnt in het rapport. */
  readonly waarom: string;
  readonly afrekening: SimAfrekening;
  /** Sluit de uitbetaling? Bij `false` hoort `PAYOUT_UNBALANCED`, geen sluitpost. */
  readonly sluit: boolean;
  /**
   * Wat deze simulator **niet** kan bewijzen voor dit geval.
   * Leeg laten is een bewering; iets invullen is eerlijker en meestal waar.
   */
  readonly nietBewezen?: string;
}

/** Bouwt een afrekening waarvan het uitbetaalde bedrag per constructie klopt. */
function sluitend(input: {
  id: string;
  betalingen: readonly SimBetaling[];
  crediteringen?: SimAfrekening['crediteringen'];
  terugboekingen?: SimAfrekening['terugboekingen'];
  aantalTransacties?: number;
  status?: SimAfrekening['status'];
  jaar?: string;
  maand?: string;
}): SimAfrekening {
  const crediteringen = input.crediteringen ?? [];
  const terugboekingen = input.terugboekingen ?? [];
  const aantal = input.aantalTransacties ?? input.betalingen.length;

  const centenVan = (b: { readonly amount: { readonly value: string } }): number =>
    Math.round(Number.parseFloat(b.amount.value) * 100);

  const bruto = input.betalingen.reduce((som, b) => som + centenVan(b), 0);
  const credit = crediteringen.reduce((som, c) => som + centenVan(c), 0);
  const terug = terugboekingen.reduce((som, t) => som + centenVan(t), 0);
  const kostenCenten = kostenInCenten(aantal);

  return {
    id: input.id,
    reference: `1234567.2608.${input.id.slice(-2)}`,
    status: input.status ?? 'paidout',
    amount: euro(bruto - credit - terug - kostenCenten),
    createdAt: '2026-08-10T09:00:00+00:00',
    settledAt: '2026-08-10T12:00:00+00:00',
    jaar: input.jaar ?? '2026',
    maand: input.maand ?? '08',
    kosten: kosten(aantal),
    omzetBruto: bruto * 100,
    betalingen: input.betalingen,
    crediteringen,
    terugboekingen,
  };
}

export const SCENARIOS: readonly Scenario[] = [
  {
    nummer: 1,
    naam: 'schone afrekening',
    waarom: 'Het gelukkige pad moet aantoonbaar saai zijn. Zonder dit geval zegt een rood dek niets over de rest.',
    afrekening: sluitend({ id: 'stl_sim01', betalingen: [betaling(1, 12_100), betaling(2, 4_950), betaling(3, 8_075)] }),
    sluit: true,
  },
  {
    nummer: 2,
    naam: 'deelcreditering binnen dezelfde periode',
    waarom:
      'Netto tegen de omzet. De klassieke afwijking-van-één: crediteren met het volle bedrag in plaats van het gecrediteerde deel.',
    afrekening: sluitend({
      id: 'stl_sim02',
      betalingen: [betaling(4, 12_100), betaling(5, 9_000)],
      crediteringen: [
        {
          id: 're_sim01',
          paymentId: 'tr_sim0004',
          amount: euro(3_000),
          settlementAmount: euro(3_000),
          description: 'Deelretour: 1 van 4 artikelen',
          createdAt: '2026-08-05T14:20:00+00:00',
        },
      ],
    }),
    sluit: true,
  },
  {
    nummer: 3,
    naam: 'creditering van een betaling uit een eerdere afrekening',
    waarom:
      'Kruist een periodegrens. De betaling zit in een uitbetaling van vorige maand; de creditering staat hier zonder dat de betaling erbij zit.',
    afrekening: sluitend({
      id: 'stl_sim03',
      betalingen: [betaling(6, 20_000)],
      crediteringen: [
        {
          id: 're_sim02',
          paymentId: 'tr_sim0001',
          amount: euro(12_100),
          settlementAmount: euro(12_100),
          description: 'Retour op bestelling uit juli',
          createdAt: '2026-08-02T10:00:00+00:00',
        },
      ],
    }),
    sluit: true,
  },
  {
    nummer: 4,
    naam: 'terugboeking met kosten',
    waarom: 'Twee regels, één gebeurtenis. De terugboeking én het tarief dat Mollie ervoor rekent.',
    afrekening: sluitend({
      id: 'stl_sim04',
      betalingen: [betaling(7, 15_000), betaling(8, 7_500)],
      terugboekingen: [
        {
          id: 'chb_sim01',
          paymentId: 'tr_sim0007',
          amount: euro(15_000),
          settlementAmount: euro(15_000),
          reason: { code: 'AC01', description: 'Incorrect account number' },
          createdAt: '2026-08-07T11:00:00+00:00',
        },
      ],
    }),
    sluit: true,
  },
  {
    nummer: 5,
    naam: 'afrekening over een maandgrens',
    waarom:
      'De `periods`-boom is gesleuteld op jaar en dan maand. Een afrekening die eind juli begint en in augustus uitbetaalt, zit onder de maand van uitbetaling.',
    afrekening: sluitend({
      id: 'stl_sim05',
      betalingen: [betaling(9, 6_050), betaling(10, 6_050)],
      jaar: '2026',
      maand: '07',
    }),
    sluit: true,
  },
  {
    nummer: 6,
    naam: 'dezelfde betaling twee keer aangeboden',
    waarom:
      'Idempotentie. Mollie kan dezelfde betaling in twee pagina´s leveren bij een gelijktijdige mutatie; twee keer inlezen zou de uitbetaling laten verdubbelen.',
    afrekening: sluitend({
      id: 'stl_sim06',
      betalingen: [betaling(11, 5_000), betaling(11, 5_000), betaling(12, 3_000)],
      aantalTransacties: 2,
    }),
    /**
     * Sluit wél, en dat is de vondst.
     *
     * Gemeten op 2026-08-21: een betaling die twee keer in dezelfde afrekening
     * staat, levert **twee uitbetalingsregels** op met dezelfde
     * `related_external_id`, maar **één** canonieke betaling — de ingestie
     * ontdubbelt op betalingsniveau en niet op regelniveau. De uitbetaling
     * sluit dus, omdat Mollie's eigen bedrag de dubbele post ook meetelt.
     *
     * Is dat goed? Voor het inlezen wel: het bedrag dat Mollie uitbetaalde is
     * het bedrag dat op de bank stond, en dat mag de ingestie niet corrigeren.
     * Maar de dubbele regel blijft daarna staan en wordt in de reconciliatie
     * zichtbaar als een regel zonder tegenhanger. Dat is het gewenste gedrag —
     * zichtbaar in plaats van weggewerkt — en het staat hier vastgelegd zodat
     * niemand het later per ongeluk "oplost" met een sluitpost.
     */
    sluit: true,
    nietBewezen: 'De echte dubbele-webhookweg loopt via de webhookontvanger, niet via de settlements-API.',
  },
  {
    nummer: 7,
    naam: 'valutaverschil tussen bedrag en uitbetaald bedrag',
    waarom:
      '`amount` en `settlementAmount` lopen uiteen bij omrekening. Op `amount` boeken zou het koersverschil in de winst laten verdwijnen.',
    afrekening: sluitend({
      id: 'stl_sim07',
      betalingen: [
        betaling(13, 10_000, { amount: { currency: 'USD', value: '100.00' }, settlementAmount: euro(9_180) }),
      ],
    }),
    /**
     * Sluit bewust **niet**, en dat is het punt.
     *
     * De betaling staat in USD (`amount`) en werd in euro uitbetaald
     * (`settlementAmount`). De adapter neemt terecht `settlementAmount` — dat is
     * wat er werkelijk binnenkwam — waardoor de regels niet optellen tot een
     * uitbetalingsbedrag dat op `amount` gebaseerd is.
     *
     * Er komt géén sluitpost. De uitbetaling blijft ongebalanceerd en levert
     * `PAYOUT_UNBALANCED` op. Dat is de hele reden dat die invariant bestaat:
     * het gat dichtplakken zou een gemiste pagina crediteringen veranderen in
     * een stilzwijgende "correctie".
     */
    sluit: false,
    nietBewezen: 'Welke koers wanneer geldt is een boekhoudkundige beslissing en geen ingestiekwestie (DEC-018).',
  },
  {
    nummer: 8,
    naam: 'afrekening die nog openstaat',
    waarom:
      'Een `open` afrekening kan nog aangevuld worden. Hem nu vastleggen levert een uitbetaling op die morgen niet meer klopt.',
    afrekening: sluitend({ id: 'stl_sim08', betalingen: [betaling(14, 4_000)], status: 'open' }),
    sluit: true,
  },
  {
    nummer: 9,
    naam: 'afrekening zonder betalingen, alleen kosten',
    waarom:
      'Een maand zonder omzet levert een negatieve uitbetaling op: alleen de vaste kosten. Nul is hier een geldige uitkomst en geen fout.',
    afrekening: {
      id: 'stl_sim09',
      reference: '1234567.2608.09',
      status: 'paidout',
      amount: euro(-kostenInCenten(1)),
      createdAt: '2026-08-10T09:00:00+00:00',
      settledAt: '2026-08-10T12:00:00+00:00',
      jaar: '2026',
      maand: '08',
      kosten: kosten(1),
      omzetBruto: 0,
      betalingen: [],
      crediteringen: [],
      terugboekingen: [],
    },
    sluit: true,
  },
  {
    nummer: 10,
    naam: 'afronding: één cent over drie kostenregels',
    waarom:
      'Drie transacties leveren €1,2705 aan kosten op. Naar €1,27 afronden laat een halve cent achter, en die hoort zichtbaar te zijn in de omschrijving.',
    afrekening: sluitend({ id: 'stl_sim10', betalingen: [betaling(15, 3_000), betaling(16, 3_000), betaling(17, 3_000)] }),
    sluit: true,
  },
];

/**
 * De gevallen die dit dek **niet** dekt, en waarom niet.
 *
 * Deze lijst is geen bijlage maar het eerlijkste deel van het rapport. Een dek
 * dat alleen opsomt wat het kan, laat de lezer aannemen dat de rest ook gedekt
 * is — en dat is precies de indruk die dit project nergens wil wekken.
 */
export const NIET_GEDEKT: readonly { readonly wat: string; readonly waarom: string }[] = [
  {
    wat: 'De Shopify-kant van de keten',
    waarom:
      'De simulator dekt de betaalkant. De orderkant is gedekt door 46 contracttests plus scripts/contract-shopify.ts, dat de documenten tegen Shopify’s echte schema valideert.',
  },
  {
    wat: 'Het schrijfpad naar Exact Online',
    waarom:
      'Dat is het enige pad waar deze software werkelijk boekt, en het staat achter policy, goedkeuring en terugleescontrole. Het draait in apps/server/test/execution-safety.test.ts tegen echte databaseregels; een nagebootste Exact zou daar niets aan toevoegen dat een geïnjecteerde fetch niet al doet.',
  },
  {
    wat: 'CON-03 — welk veld een Shopify-order aan een Mollie-betaling koppelt',
    waarom:
      'OPEN en blokkerend. Geen simulator kan dit beantwoorden; alleen één echte winkel met één echte betaling kan dat. Founder-checklist item 4.',
  },
  {
    wat: 'Dat Mollie zich aan zijn eigen specificatie houdt',
    waarom:
      'Deze server is naar diezelfde specificatie gebouwd, dus hij kan haar niet tegenspreken. Dat gat sluit alleen de eerste begeleide echte run.',
  },
];

/* -------------------------------------------------------------------------- */
/*  Volume                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Een maand op Schaal-formaat, om HIGH-03 van rekenwerk naar meting te brengen.
 *
 * [audit.md](../../../docs/00_meta/audit.md) HIGH-03 staat sinds 2026-08-11
 * open met precies deze woorden: *"Nobody has run a real backfill, so the
 * 14-day arithmetic is still arithmetic."* Het Schaal-pakket belooft 20.000
 * orders per maand
 * ([pricing_strategy.md](../../../docs/02_strategy/pricing_strategy.md)), en
 * niemand heeft ooit gemeten wat dat aan de betaalkant kost.
 *
 * Dit genereert dat volume: één afrekening per werkdag, met de betalingen
 * verdeeld. Bewust niet één afrekening met 20.000 betalingen — Mollie betaalt
 * dagelijks uit, en één reuzenafrekening zou een vorm toetsen die niet bestaat
 * en tegelijk de pagineerlus over afrekeningen overslaan.
 *
 * **Wat dit meet:** wandkloktijd, aantal HTTP-verzoeken, en het aantal regels dat
 * in de database belandt. **Wat dit niet meet:** Exact Online's plafond van
 * 60/min en 5.000/dag. Dat is het schrijfpad, dat staat achter goedkeuring, en
 * een simulator die zichzelf goedkeuring geeft meet de verkeerde ketting.
 * HIGH-03 gaat daarmee van "onbekend" naar "de leeskant is gemeten, de
 * schrijfkant niet" — en dat is een eerlijker status dan hij nu heeft.
 */
export function volumeDek(orders: number): readonly SimAfrekening[] {
  const WERKDAGEN = 22;
  const perDag = Math.max(1, Math.ceil(orders / WERKDAGEN));
  const dekken: SimAfrekening[] = [];

  for (let dag = 1; dag <= WERKDAGEN; dag += 1) {
    const betalingen: SimBetaling[] = [];
    for (let i = 0; i < perDag; i += 1) {
      const nummer = dag * 100_000 + i;
      // Bedragen die uiteenlopen, want een dek met 20.000 identieke bedragen
      // maakt elke match ambigu en meet dan iets anders dan bedoeld.
      betalingen.push(betaling(nummer, 1_000 + ((nummer * 7) % 48_000)));
    }
    dekken.push(
      sluitend({
        id: `stl_vol${String(dag).padStart(2, '0')}`,
        betalingen,
        maand: '09',
      }),
    );
  }
  return dekken;
}
