import type { ExceptionCode, Evidence } from './exceptions.js';
import { formatMoneyHuman, type Money } from './money.js';

/**
 * Wat is er aan de hand, waarom, wat moet je doen, en wat gebeurt er als je
 * niets doet.
 *
 * WAAROM DIT EEN EIGEN MODULE IS
 *
 * De uitzonderingentaxonomie in `exceptions.ts` draagt een `title` en een
 * `explanation`. Die zijn goed en ze zijn niet genoeg. Ze zijn per definitie
 * algemeen — ze horen bij de *code*, niet bij het voorval — en een boekhouder
 * die "Meerdere even goede kandidaten" leest, weet nog steeds niet welke twee
 * facturen, van welke klant, voor hoeveel, en wat hij nu moet klikken.
 *
 * Dit bestand maakt van een uitzondering een zin met bedragen en datums erin.
 * Vier velden, en alle vier verplicht:
 *
 *   probleem  wat er mis is, in één zin
 *   oorzaak   waaróm, met de concrete bedragen en datums
 *   actie     het ene dat de gebruiker nu moet doen
 *   gevolg    wat er gebeurt als hij niets doet
 *
 * Dat laatste veld is het veld dat er meestal niet is, en het is degene die de
 * wachtrij bruikbaar maakt. Zonder "gevolg" is elke regel even dringend, en dan
 * is prioriteren onmogelijk en blijft de hele lijst staan.
 *
 * VERBODEN IN DEZE TEKSTEN
 *
 * Geen codes (`MULTIPLE_CANDIDATES`), geen UUID's, geen stack traces, geen
 * "Er is iets misgegaan". Een uitzondering die niet kan zeggen wat je moet doen,
 * is een gat in de engine en niet iets om in de UI te verbloemen.
 */

export interface ExceptionNarrative {
  /** Wat er mis is, in één zin die een boekhouder begrijpt. */
  readonly probleem: string;
  /** Waarom het gebeurde, met de concrete bedragen en datums erbij. */
  readonly oorzaak: string;
  /** Het ene dat de gebruiker nu moet doen. */
  readonly actie: string;
  /** Wat er gebeurt als hij niets doet. Nooit impliciet laten. */
  readonly gevolg: string;
}

export interface NarrativeInput {
  readonly code: ExceptionCode;
  readonly impact: Money | null;
  readonly evidence: readonly Evidence[];
  readonly detectedAt: Date;
}

/* -------------------------------------------------------------------------- */
/*  Hulpjes: bedragen en datums zoals een Nederlander ze leest                 */
/* -------------------------------------------------------------------------- */

const MAANDEN = [
  'januari',
  'februari',
  'maart',
  'april',
  'mei',
  'juni',
  'juli',
  'augustus',
  'september',
  'oktober',
  'november',
  'december',
] as const;

/** "3 augustus" — geen jaartal wanneer het dit jaar is; dat leest niemand. */
export function datumInWoorden(datum: Date, nu: Date = new Date()): string {
  const dag = datum.getDate();
  const maand = MAANDEN[datum.getMonth()] ?? '';
  return datum.getFullYear() === nu.getFullYear()
    ? `${dag} ${maand}`
    : `${dag} ${maand} ${datum.getFullYear()}`;
}

function bedrag(waarde: Money | null): string {
  return waarde === null ? 'een onbekend bedrag' : formatMoneyHuman(waarde);
}

/** Een bewijsstuk op label opzoeken; `null` wanneer het er niet is. */
function bewijs(input: NarrativeInput, label: string): string | null {
  return input.evidence.find((entry) => entry.label.toLowerCase() === label.toLowerCase())?.value ?? null;
}

/**
 * Alle bewijsstukken waarvan het label ergens op wijst, als opsomming.
 *
 * Gebruikt voor de gevallen waarin er meerdere kandidaten zijn: dan wil de
 * gebruiker ze allemaal zien, niet "meerdere".
 */
function bewijsLijst(input: NarrativeInput, prefix: string): readonly string[] {
  return input.evidence
    .filter((entry) => entry.label.toLowerCase().startsWith(prefix.toLowerCase()))
    .map((entry) => entry.value);
}

/** "A en B", "A, B en C" — een opsomming die als Nederlands leest. */
function opsomming(waarden: readonly string[]): string {
  if (waarden.length === 0) return '';
  if (waarden.length === 1) return waarden[0] as string;
  return `${waarden.slice(0, -1).join(', ')} en ${waarden.at(-1) as string}`;
}

/* -------------------------------------------------------------------------- */
/*  De verhalen                                                                */
/* -------------------------------------------------------------------------- */

type Verteller = (input: NarrativeInput) => ExceptionNarrative;

const VERTELLERS: Readonly<Record<ExceptionCode, Verteller>> = {
  PAYMENT_WITHOUT_ORDER: (input) => ({
    probleem: `Er is ${bedrag(input.impact)} binnengekomen dat bij geen enkele bestelling hoort.`,
    oorzaak: `De betaling van ${datumInWoorden(input.detectedAt)} draagt geen bestelnummer${
      bewijs(input, 'Omschrijving') === null ? '' : ` — de omschrijving is "${bewijs(input, 'Omschrijving')}"`
    }. Dat gebeurt wanneer een klant zelf de omschrijving aanpast, of wanneer de bestelling uit een kanaal komt dat nog niet gekoppeld is.`,
    actie: 'Zoek de bestelling op en koppel de betaling eraan.',
    gevolg: `Zolang dit openstaat, staat ${bedrag(input.impact)} wél op de bank en niet in de boekhouding. Uw omzet loopt met dat bedrag achter.`,
  }),

  ORDER_WITHOUT_PAYMENT: (input) => ({
    probleem: `Er is een bestelling van ${bedrag(input.impact)} waarvoor geen betaling binnenkwam.`,
    oorzaak: `De bestelling is geplaatst, maar er staat geen betaling tegenover. Bij achteraf betalen is dat normaal; bij een directe betaalmethode betekent het meestal dat de betaling is afgebroken.`,
    actie: 'Kijk of de klant nog moet betalen, of boek de bestelling af als geannuleerd.',
    gevolg: `Blijft dit staan, dan telt ${bedrag(input.impact)} mee als omzet die u nooit ontvangt, en staat er een debiteur open die er niet is.`,
  }),

  PAYOUT_LINE_WITHOUT_SOURCE: (input) => ({
    probleem: `Op de uitbetaling staat een regel van ${bedrag(input.impact)} waarvan de herkomst onbekend is.`,
    oorzaak: `De uitbetaling bevat een regel die naar geen enkele betaling, creditering of kostenpost verwijst die wij kennen.`,
    actie: 'Zoek de regel op in het overzicht van uw betaaldienst en boek hem handmatig.',
    gevolg: `Uw bankafschrift sluit niet aan op uw boekhouding, met precies dit bedrag als verschil. Dat verschil wordt bij de volgende uitbetaling niet kleiner.`,
  }),

  PAYMENT_WITHOUT_OPEN_ITEM: (input) => ({
    probleem: `Er is ${bedrag(input.impact)} betaald, maar er staat geen factuur open waar dat op past.`,
    oorzaak: `De betaling van ${datumInWoorden(input.detectedAt)} is herkend, maar in uw boekhouding staat geen openstaande post met dit bedrag${
      bewijs(input, 'Referentie') === null ? '' : ` of met kenmerk ${bewijs(input, 'Referentie')}`
    }. Meestal is de factuur nog niet aangemaakt, of is hij al handmatig afgeboekt.`,
    actie: 'Boek de betaling op de tussenrekening, of koppel hem aan de juiste factuur zodra die er is.',
    gevolg: `Het geld staat op de bank en nergens in de boekhouding. Bij de btw-aangifte telt deze omzet niet mee.`,
  }),

  AMOUNT_MISMATCH: (input) => ({
    probleem: `Betaling en factuur horen bij elkaar, maar verschillen ${bedrag(input.impact)}.`,
    oorzaak: `${bewijs(input, 'Openstaand') === null ? 'De factuur' : `De factuur staat op ${bewijs(input, 'Openstaand')}`} en er is ${
      bewijs(input, 'Betaald') ?? 'een ander bedrag'
    } betaald. Een verschil van een paar cent komt vrijwel altijd door btw-afronding per regel; een groter verschil is een korting, een kostenpost of een fout.`,
    actie: 'Kies of het verschil wordt afgeboekt of op een aparte grootboekrekening komt.',
    gevolg: `Automatisch afletteren zou het verschil laten verdwijnen. Zolang u niets kiest, blijft de factuur voor ${bedrag(input.impact)} openstaan.`,
  }),

  PAYOUT_UNBALANCED: (input) => ({
    probleem: `De regels van deze uitbetaling tellen niet op tot het uitbetaalde bedrag; er zit ${bedrag(input.impact)} verschil in.`,
    oorzaak: `Dit is vrijwel altijd onvolledig ingelezen data en geen boekhoudkundig probleem — bijvoorbeeld een pagina die niet is opgehaald doordat de verbinding wegviel.`,
    actie: 'Haal deze uitbetaling opnieuw op.',
    gevolg: `Tot die tijd wordt er niets van deze uitbetaling geboekt. Alle betalingen erin blijven wachten.`,
  }),

  PARTIAL_PAYMENT: (input) => ({
    probleem: `Er is minder betaald dan er openstaat; er ontbreekt ${bedrag(input.impact)}.`,
    oorzaak: `${bewijs(input, 'Gekoppeld aan') === null ? 'De factuur' : `Factuur ${bewijs(input, 'Gekoppeld aan')}`} staat op ${
      bewijs(input, 'Openstaand') ?? 'een hoger bedrag'
    } en er is ${bewijs(input, 'Betaald') ?? 'minder'} ontvangen. Dat is een deelbetaling, een korting die niet is verwerkt, of bankkosten die de klant heeft ingehouden.`,
    actie: 'Kies of u wacht op de rest of het verschil afboekt.',
    gevolg: `De factuur blijft voor ${bedrag(input.impact)} openstaan. Wordt hij automatisch afgeletterd, dan verdwijnt dat restant zonder dat iemand het ziet.`,
  }),

  OVERPAYMENT: (input) => ({
    probleem: `Er is ${bedrag(input.impact)} méér betaald dan er openstond.`,
    oorzaak: `${bewijs(input, 'Gekoppeld aan') === null ? 'De factuur' : `Factuur ${bewijs(input, 'Gekoppeld aan')}`} stond op ${
      bewijs(input, 'Openstaand') ?? 'een lager bedrag'
    } en er kwam ${bewijs(input, 'Betaald') ?? 'meer'} binnen. Meestal betaalt een klant twee facturen in één keer, of betaalt hij een creditnota mee terug.`,
    actie: 'Kies of het meerdere op een andere factuur wordt geboekt of teruggestort.',
    gevolg: `Het meerdere is een schuld aan uw klant en geen omzet. Als omzet boeken betekent te veel btw afdragen over ${bedrag(input.impact)}.`,
  }),

  MULTIPLE_CANDIDATES: (input) => {
    const kandidaten = bewijsLijst(input, 'Kandidaat');
    return {
      probleem: `Een betaling van ${bedrag(input.impact)} past op ${
        kandidaten.length > 0 ? `${kandidaten.length} openstaande facturen` : 'meerdere openstaande facturen'
      }.`,
      oorzaak:
        kandidaten.length > 0
          ? `${opsomming(kandidaten)} passen alle even goed: hetzelfde bedrag, dezelfde klant, rond dezelfde datum. Er is niets in de betaling dat het onderscheid maakt.`
          : `Meerdere facturen passen even goed op deze betaling — meestal twee bestellingen van dezelfde klant voor hetzelfde bedrag. Er is niets in de betaling dat het onderscheid maakt.`,
      actie: 'Kies welke factuur is betaald.',
      gevolg: `Zolang u niets kiest, blijven alle kandidaten openstaan en staat uw debiteurenoverzicht ${bedrag(
        input.impact,
      )} te hoog. Automatisch kiezen zou een muntworp zijn met echt geld.`,
    };
  },

  DUPLICATE_PAYMENT_SUSPECTED: (input) => ({
    probleem: `Er lijken twee keer dezelfde betaling van ${bedrag(input.impact)} binnengekomen te zijn.`,
    oorzaak: `Twee betalingen met hetzelfde bedrag, dezelfde klant en vrijwel dezelfde tijd. Dat is óf een klant die twee keer op betalen drukte, óf twee echte bestellingen die toevallig gelijk zijn.`,
    actie: 'Controleer of het om twee bestellingen gaat of om één dubbele betaling.',
    gevolg: `Beide boeken levert ${bedrag(input.impact)} omzet op die er niet is; ze samenvoegen laat echte omzet verdwijnen. Geen van beide is te herstellen zonder handwerk.`,
  }),

  CURRENCY_MISMATCH: (input) => ({
    probleem: `Betaling en factuur staan in verschillende valuta.`,
    oorzaak: `Er is ${bewijs(input, 'Betaald') ?? 'een bedrag'} ontvangen tegen een factuur van ${
      bewijs(input, 'Openstaand') ?? 'een bedrag in een andere munt'
    }. Omrekenen vraagt een wisselkoers, en welke koers op welke datum geldt is een boekhoudkundige keuze.`,
    actie: 'Boek deze betaling handmatig met de koers die u hanteert.',
    gevolg: `Wij rekenen niet zelf om: een geschatte koers zou een verschil opleveren dat later niet meer te verklaren is. Tot die tijd blijft de factuur openstaan.`,
  }),

  VAT_RATE_UNEXPECTED: (input) => ({
    probleem: `Het btw-bedrag past niet bij een Nederlands tarief.`,
    oorzaak: `Het berekende btw-bedrag komt niet uit op 21%, 9% of 0%${
      bewijs(input, 'Btw') === null ? '' : ` (gevonden: ${bewijs(input, 'Btw')})`
    }. Meestal is dat afronding per orderregel; soms staat een productgroep op het verkeerde tarief.`,
    actie: 'Controleer het btw-tarief van de producten op deze bestelling.',
    gevolg: `Bij afronding kost het niets. Staat een productgroep verkeerd, dan draagt u structureel te veel of te weinig btw af, en dat komt bij een controle naar boven met rente.`,
  }),

  VAT_COUNTRY_UNEXPECTED: (input) => ({
    probleem: `De btw wordt geboekt op een ander land dan waar de bestelling heen gaat.`,
    oorzaak: `${bewijs(input, 'Land') === null ? 'Het afleverland' : `Het afleverland is ${bewijs(input, 'Land')}`} en dat wijkt af van het land waarop de btw staat. Boven de OSS-drempel hoort dit op een aparte rekening.`,
    actie: 'Controleer of deze bestelling onder de OSS-regeling valt.',
    gevolg: `Verkeerd geboekte buitenlandse btw komt terug bij de OSS-aangifte, per kwartaal, en moet dan met terugwerkende kracht gecorrigeerd worden.`,
  }),

  CROSS_PERIOD_SETTLEMENT: (input) => ({
    probleem: `Deze uitbetaling bevat transacties uit twee boekperiodes.`,
    oorzaak: `De uitbetaling loopt over een maandgrens heen${
      bewijs(input, 'Periode') === null ? '' : ` (${bewijs(input, 'Periode')})`
    }. Dat is normaal bij een betaaldienst en het is geen fout.`,
    actie: 'Ga akkoord met de splitsing per periode, of boek de uitbetaling in één maand.',
    gevolg: `In één periode boeken maakt de omzet van beide maanden onjuist — de ene te hoog, de andere te laag, met ${bedrag(
      input.impact,
    )} verschil.`,
  }),

  PAYMENT_BEFORE_ORDER: (input) => ({
    probleem: `De betaling dateert van vóór de bestelling.`,
    oorzaak: `Bijna altijd een tijdzoneverschil tussen twee systemen. Bij een verschil van meer dan een dag klopt de koppeling waarschijnlijk niet.`,
    actie: 'Ga akkoord als het verschil klein is; kijk anders of de juiste bestelling is gekoppeld.',
    gevolg: `Als het verschil klein is: niets. Is de koppeling fout, dan wordt ${bedrag(
      input.impact,
    )} op de verkeerde bestelling afgeboekt.`,
  }),

  REFUND_WITHOUT_PAYMENT: (input) => ({
    probleem: `Er is ${bedrag(input.impact)} terugbetaald op een betaling die wij niet kennen.`,
    oorzaak: `De oorspronkelijke betaling stamt waarschijnlijk van vóór de koppeling, of is nooit ingelezen.`,
    actie: 'Haal de historie opnieuw op, of boek de creditering handmatig.',
    gevolg: `Er gaat geld uit dat nergens tegenover staat. Uw bankafschrift sluit met ${bedrag(
      input.impact,
    )} verschil niet aan.`,
  }),

  REFUND_EXCEEDS_PAYMENT: (input) => ({
    probleem: `Er is méér terugbetaald dan er ooit is ontvangen; ${bedrag(input.impact)} te veel.`,
    oorzaak: `Dit is óf een dubbele creditering, óf een ontvangen betaling die niet is ingelezen. Beide komen voor en ze vragen om een andere oplossing.`,
    actie: 'Controleer bij uw betaaldienst hoeveel er in totaal is ontvangen en terugbetaald.',
    gevolg: `Dit kost echt geld: ${bedrag(input.impact)} is uw rekening uitgegaan zonder dekking. Automatisch wegboeken zou dat onzichtbaar maken.`,
  }),

  CHARGEBACK_RECEIVED: (input) => ({
    probleem: `Een klant heeft een betaling van ${bedrag(input.impact)} teruggedraaid.`,
    oorzaak: `De bank of creditcardmaatschappij heeft het bedrag teruggeboekt${
      bewijs(input, 'Reden') === null ? '' : ` met als reden: ${bewijs(input, 'Reden')}`
    }. De kosten van de terugboeking komen daar meestal bovenop.`,
    actie: 'Ga akkoord met het terugdraaien van de omzet en het apart boeken van de kosten.',
    gevolg: `Zonder deze correctie staat er ${bedrag(
      input.impact,
    )} omzet in uw boeken die u niet heeft ontvangen, en draagt u er btw over af.`,
  }),

  SOURCE_DATA_INVALID: (input) => ({
    probleem: `De gegevens die uw betaaldienst leverde zijn niet bruikbaar.`,
    oorzaak: `Wat er binnenkwam voldoet niet aan de vorm die wij verwachten${
      bewijs(input, 'Veld') === null ? '' : ` — het gaat om ${bewijs(input, 'Veld')}`
    }. Dat gebeurt bij een gewijzigde koppeling of een onvolledig antwoord.`,
    actie: 'Haal deze gegevens opnieuw op.',
    gevolg: `Er wordt niets geboekt uit deze gegevens. Er wordt bewust niets geraden: dat zou een boeking opleveren die op niets is gebaseerd.`,
  }),

  LEDGER_WRITE_REJECTED: (input) => ({
    probleem: `Uw boekhoudpakket heeft de boeking geweigerd.`,
    oorzaak: `${bewijs(input, 'Reden') ?? 'Het pakket gaf een foutmelding terug'}. Meestal is de periode gesloten of ontbreekt de grootboekrekening.`,
    actie: 'Los de oorzaak op in uw boekhoudpakket en probeer opnieuw.',
    gevolg: `Er is niets geboekt — niet gedeeltelijk, niet dubbel. ${bedrag(
      input.impact,
    )} staat nog steeds open.`,
  }),

  RATE_LIMIT_EXHAUSTED: () => ({
    probleem: `De daglimiet van uw boekhoudpakket is bereikt.`,
    oorzaak: `Exact Online staat 60 aanroepen per minuut en 5.000 per dag per administratie toe. Bij een eerste inleeslag of een drukke dag is dat op.`,
    actie: 'Niets. Dit gaat morgen vanzelf verder.',
    gevolg: `De resterende boekingen worden morgen gedaan. Er gaat niets verloren en er wordt niets dubbel geboekt.`,
  }),
};

/**
 * Het verhaal bij één uitzondering.
 *
 * Gooit bij een onbekende code in plaats van een vage tekst terug te geven. Een
 * uitzonderingscode zonder verhaal is een gat in het product: de gebruiker zou
 * dan een probleem zien zonder te weten wat hij eraan kan doen, en dat is
 * precies wat deze module moet uitsluiten. De aanroeper vangt hem op en toont
 * de algemene uitleg uit `exceptions.ts` — zichtbaar minder goed, en daarom
 * iets dat opgelost wordt in plaats van gedoogd.
 */
export function explainException(input: NarrativeInput): ExceptionNarrative {
  const verteller = VERTELLERS[input.code];
  if (verteller === undefined) {
    throw new Error(`Geen uitleg voor uitzonderingscode '${String(input.code)}'.`);
  }
  return Object.freeze(verteller(input));
}

/** Heeft elke code een verhaal? Gebruikt door de test die dat afdwingt. */
export function narratedCodes(): readonly ExceptionCode[] {
  return Object.keys(VERTELLERS) as ExceptionCode[];
}
