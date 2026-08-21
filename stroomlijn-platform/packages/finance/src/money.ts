/**
 * Geld.
 *
 * Eén type, één regel: **een bedrag is een geheel aantal minor units plus een
 * ISO-4217-code.** €19,95 is `{ amount: 1995, currency: 'EUR' }`. Nooit 19.95.
 *
 * Waarom dit een eigen type is en geen `number`:
 *
 *  - `0.1 + 0.2 === 0.30000000000000004`. Bij een enkele order merkt niemand
 *    dat; bij het optellen van een uitbetaling van 800 orders wel, en dan is
 *    het verschil van één cent precies het soort ding waar een boekhouder een
 *    middag aan kwijt is.
 *  - Een kaal getal weet niet in welke munt het staat. `1000 + 1000` is een
 *    geldig JavaScript-antwoord op "duizend euro plus duizend yen", en dat is
 *    het gevaarlijkste soort fout: hij is stil.
 *  - Het aantal decimalen verschilt per munt. EUR heeft er twee, JPY nul, en
 *    dinar-landen drie. Een hardgecodeerde `/ 100` is dus al fout zodra er één
 *    niet-euro-order langskomt.
 *
 * Alles hieronder gooit liever een fout dan dat het een plausibel getal
 * teruggeeft. Bij geld is een uitzondering goedkoper dan een gok.
 */

/** Muntcodes die we daadwerkelijk kunnen verwerken, met hun aantal decimalen. */
const CURRENCY_EXPONENT: Readonly<Record<string, number>> = {
  EUR: 2,
  GBP: 2,
  USD: 2,
  CHF: 2,
  PLN: 2,
  SEK: 2,
  NOK: 2,
  DKK: 2,
  CZK: 2,
  HUF: 2,
  RON: 2,
  BGN: 2,
  // Nul decimalen. Staan hier omdat een marktplaats ze wél kan opleveren en
  // een stille `/ 100` er een factor honderd naast zit.
  JPY: 0,
  KRW: 0,
  ISK: 0,
  // Drie decimalen.
  BHD: 3,
  KWD: 3,
  TND: 3,
  OMR: 3,
};

export type CurrencyCode = string;

export interface Money {
  /** Geheel aantal minor units. Negatief is toegestaan: een creditering is echt negatief. */
  readonly amount: number;
  readonly currency: CurrencyCode;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/** Aantal decimalen van een munt, of een fout wanneer we de munt niet kennen. */
export function exponentOf(currency: CurrencyCode): number {
  const exponent = CURRENCY_EXPONENT[currency];
  if (exponent === undefined) {
    throw new MoneyError(
      `Onbekende valuta '${currency}'. Voeg hem toe aan CURRENCY_EXPONENT met het juiste aantal decimalen ` +
        `voordat je er mee rekent — raden levert een bedrag op dat een factor 10 of 100 verkeerd is.`,
    );
  }
  return exponent;
}

export function isSupportedCurrency(currency: string): boolean {
  return Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENT, currency);
}

/**
 * Maakt een bedrag. Weigert alles wat geen geheel getal is.
 *
 * Dat `1234.5` hier een fout geeft is opzet en geen strengheid om de
 * strengheid: een halve minor unit bestaat niet, dus als er ergens een breuk
 * ontstaat is er bovenstrooms al iets misgegaan. Dat wil je op de plek van de
 * oorzaak weten, niet drie optellingen verderop.
 */
export function money(amount: number, currency: CurrencyCode): Money {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new MoneyError(`Bedrag moet een eindig getal zijn, kreeg ${String(amount)}.`);
  }
  if (!Number.isInteger(amount)) {
    throw new MoneyError(
      `Bedrag moet een geheel aantal minor units zijn, kreeg ${amount}. ` +
        `Bedoelde je ${Math.round(amount)}? Rond dan expliciet af, zodat zichtbaar is wie dat besloot.`,
    );
  }
  if (!Number.isSafeInteger(amount)) {
    throw new MoneyError(`Bedrag ${amount} valt buiten het veilige integerbereik van JavaScript.`);
  }
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw new MoneyError(`Valuta moet drie hoofdletters zijn (ISO-4217), kreeg '${String(currency)}'.`);
  }
  exponentOf(currency);
  return Object.freeze({ amount, currency });
}

export function zero(currency: CurrencyCode): Money {
  return money(0, currency);
}

/**
 * Leest een decimale string in, zonder ooit door een float te gaan.
 *
 * `'19.95'` → 1995. Bewust een string en geen number als invoer: zodra je
 * `parseMoney(19.95)` toestaat, is de precisie al weg vóórdat deze functie
 * begint. Externe API's leveren bedragen bijna altijd als string (Mollie doet
 * dat expliciet om deze reden), dus dit is ook de natuurlijke vorm.
 */
export function parseMoney(value: string, currency: CurrencyCode): Money {
  if (typeof value !== 'string') {
    throw new MoneyError(`parseMoney verwacht een string, kreeg ${typeof value}. Een float verliest precisie.`);
  }
  const trimmed = value.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (match === null) {
    throw new MoneyError(`'${value}' is geen geldig bedrag. Verwacht bijvoorbeeld '19.95' of '-4.00'.`);
  }
  const exponent = exponentOf(currency);
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2] ?? '0';
  const fraction = match[3] ?? '';

  if (fraction.length > exponent) {
    // Afkappen zou stilzwijgend geld laten verdwijnen. Wie écht wil afronden,
    // doet dat expliciet en zichtbaar.
    throw new MoneyError(
      `'${value}' heeft ${fraction.length} decimalen terwijl ${currency} er ${exponent} kent. ` +
        `Rond bovenstrooms expliciet af — hier afkappen zou geld laten verdwijnen zonder spoor.`,
    );
  }

  const padded = fraction.padEnd(exponent, '0');
  const minorUnits = Number(`${whole}${padded}`);
  if (!Number.isSafeInteger(minorUnits)) {
    throw new MoneyError(`'${value}' valt buiten het veilige integerbereik.`);
  }
  return money(sign * minorUnits, currency);
}

/**
 * Het resultaat van een bewuste afronding: het bedrag, én wat eraf ging.
 *
 * De rest wordt meegegeven en niet weggegooid. Dat is het hele verschil met
 * afkappen: wie afrondt hoort te kunnen vertellen hoeveel, en waarheen.
 */
export interface RoundedMoney {
  readonly value: Money;
  /** `true` zodra er werkelijk iets is weggerond. */
  readonly rounded: boolean;
  /** Het bedrag zoals het binnenkwam, letterlijk. Voor het audittspoor. */
  readonly original: string;
  /**
   * Wat er is weggerond, als decimale string met het teken van het origineel.
   * `'0'` wanneer er niets af hoefde.
   */
  readonly remainder: string;
}

/**
 * Leest een bedrag met méér decimalen dan de valuta kent, en rondt bewust af.
 *
 * ============================================================================
 * WAAROM DIT BESTAAT
 * ============================================================================
 *
 * `parseMoney` weigert vier decimalen, en zegt er zelf bij wat je dan moet doen:
 * *"Rond bovenstrooms expliciet af."* Tot 2026-08-21 bestond die bovenstroomse
 * afronding nergens — en dat was geen theoretisch gat.
 *
 * **Mollie levert de transactiekosten binnen `settlement.periods` met vier
 * decimalen** (`"2.5410"`, `"0.3500"`, `"86.1000"`), terwijl het uitbetaalde
 * bedrag bovenaan er twee heeft. `extractCostLines` in de Mollie-adapter gaf die
 * vierdecimale waarden rechtstreeks aan `parseMoney`, ving de `MoneyError` op en
 * **sloeg de kostenregel over**. Bij een echte afrekening zou dus elke
 * transactiekostenregel wegvallen — niet een cent, maar het hele bedrag — en zou
 * elke uitbetaling stukvallen op de balanscontrole.
 *
 * Niemand merkte het, omdat het corpus zijn bedragen met twee decimalen
 * genereert. Fixtures die uit dezelfde lezing komen als de code, kunnen die
 * lezing niet tegenspreken; Mollie's eigen specificatie kan dat wel.
 *
 * ============================================================================
 * HOE ER AFGEROND WORDT
 * ============================================================================
 *
 * **Half weg van nul**, de gebruikelijke handelsafronding: `2.5410` → `2.54`,
 * `2.5450` → `2.55`, `-2.5450` → `-2.55`. Niet bankiersafronding — die is
 * statistisch netter maar wijkt af van wat elke boekhouder en elke
 * factuurregel doet, en een verschil met de leverancier is hier duurder dan een
 * halve cent bias.
 *
 * Alles gaat via `BigInt`, dus er komt nergens een float aan te pas. `0.9950`
 * naar twee decimalen is `1.00`, mét overdracht naar het hele getal — precies
 * het geval dat een naïeve string-implementatie fout doet.
 *
 * @throws MoneyError bij een onleesbaar bedrag of een onbekende valuta.
 */
export function parseMoneyRounded(value: string, currency: CurrencyCode): RoundedMoney {
  if (typeof value !== 'string') {
    throw new MoneyError(`parseMoneyRounded verwacht een string, kreeg ${typeof value}. Een float verliest precisie.`);
  }
  const trimmed = value.trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (match === null) {
    throw new MoneyError(`'${value}' is geen geldig bedrag. Verwacht bijvoorbeeld '19.95' of '-4.00'.`);
  }

  const exponent = exponentOf(currency);
  const negatief = match[1] === '-';
  const heel = match[2] ?? '0';
  const deel = match[3] ?? '';

  if (deel.length <= exponent) {
    return { value: parseMoney(trimmed, currency), rounded: false, original: value, remainder: '0' };
  }

  // Alles als één geheel getal op de schaal van de invoer, dan delen met rest.
  const schaalVerschil = deel.length - exponent;
  const alles = BigInt(`${heel}${deel}`);
  const deler = 10n ** BigInt(schaalVerschil);
  const heleEenheden = alles / deler;
  const rest = alles % deler;

  // Half weg van nul: de rest telt als "omhoog" zodra hij de helft haalt.
  const helft = deler / 2n;
  const omhoog = deler % 2n === 0n ? rest >= helft : rest > helft;
  const afgerond = omhoog ? heleEenheden + 1n : heleEenheden;

  const minorUnits = Number(afgerond);
  if (!Number.isSafeInteger(minorUnits)) {
    throw new MoneyError(`'${value}' valt buiten het veilige integerbereik.`);
  }

  // Wat eraf ging, als decimale string op de schaal van de invoer. Bij naar
  // boven afronden is dat negatief: er is iets bijgekomen.
  const verschil = alles - afgerond * deler;
  const absoluut = (verschil < 0n ? -verschil : verschil).toString().padStart(deel.length + 1, '0');
  const restHeel = absoluut.slice(0, absoluut.length - deel.length);
  const restDeel = absoluut.slice(absoluut.length - deel.length);
  const restTeken = (verschil < 0n) !== negatief ? '-' : '';
  const remainder = verschil === 0n ? '0' : `${restTeken}${restHeel}.${restDeel}`;

  // `-0` is geen bedrag. `-0.0049` rondt naar nul, en `negatief ? -0 : 0` maakt
  // daar `-0` van — dat is niet gelijk aan `0` onder `Object.is`, komt als
  // `-0` uit `JSON.stringify` en breekt elke vergelijking die erop rekent dat
  // nul één waarde heeft. Dit is precies zo'n geval waarin een test die naar
  // een randgeval kijkt zich meteen terugbetaalt.
  const eenheden = minorUnits === 0 ? 0 : negatief ? -minorUnits : minorUnits;

  return {
    value: money(eenheden, currency),
    rounded: verschil !== 0n,
    original: value,
    remainder,
  };
}

/** Schrijft terug naar een decimale string. Het rondreisje `parse → format` is verliesvrij. */
export function formatMoney(value: Money): string {
  const exponent = exponentOf(value.currency);
  const negative = value.amount < 0;
  const digits = Math.abs(value.amount).toString().padStart(exponent + 1, '0');
  if (exponent === 0) return `${negative ? '-' : ''}${digits}`;
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Voor logs en de UI: `€ 19,95`. Nooit gebruiken om mee te rekenen. */
export function formatMoneyHuman(value: Money, locale = 'nl-NL'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: value.currency,
    minimumFractionDigits: exponentOf(value.currency),
  }).format(value.amount / 10 ** exponentOf(value.currency));
}

function assertSameCurrency(a: Money, b: Money, operation: string): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(
      `Kan ${a.currency} en ${b.currency} niet ${operation}. ` +
        `Reken eerst om met een expliciete koers en leg die koers vast — een impliciete omrekening ` +
        `is niet reproduceerbaar en dus niet controleerbaar.`,
    );
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b, 'optellen');
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b, 'aftrekken');
  return money(a.amount - b.amount, a.currency);
}

export function negate(value: Money): Money {
  return money(-value.amount, value.currency);
}

export function absolute(value: Money): Money {
  return money(Math.abs(value.amount), value.currency);
}

/** Optellen van een lijst. Een lege lijst kan geen munt raden, dus die moet je meegeven. */
export function sum(values: readonly Money[], currency?: CurrencyCode): Money {
  if (values.length === 0) {
    if (currency === undefined) {
      throw new MoneyError('sum() van een lege lijst heeft een expliciete valuta nodig.');
    }
    return zero(currency);
  }
  const first = values[0] as Money;
  const target = currency ?? first.currency;
  return values.reduce((total, value) => add(total, value), zero(target));
}

/**
 * Vermenigvuldigt met een geheel getal. Bewust géén `multiply(money, 0.21)`
 * voor btw: dat vraagt om een afrondingsbesluit, en dat besluit hoort zichtbaar
 * te zijn. Zie `applyRate`.
 */
export function multiply(value: Money, factor: number): Money {
  if (!Number.isInteger(factor)) {
    throw new MoneyError(
      `multiply() verwacht een geheel getal, kreeg ${factor}. ` +
        `Gebruik applyRate() wanneer je met een percentage rekent — die dwingt je een afrondingsregel te kiezen.`,
    );
  }
  return money(value.amount * factor, value.currency);
}

export type RoundingMode =
  /** Halve centen omhoog, weg van nul. De Nederlandse btw-conventie. */
  | 'half-up'
  /** Halve centen naar het dichtstbijzijnde even getal. Bankers' rounding. */
  | 'half-even'
  | 'floor'
  | 'ceil';

function roundWith(value: number, mode: RoundingMode): number {
  switch (mode) {
    case 'floor':
      return Math.floor(value);
    case 'ceil':
      return Math.ceil(value);
    case 'half-up':
      return value < 0 ? -Math.round(-value) : Math.round(value);
    case 'half-even': {
      const floor = Math.floor(value);
      const diff = value - floor;
      if (diff > 0.5) return floor + 1;
      if (diff < 0.5) return floor;
      return floor % 2 === 0 ? floor : floor + 1;
    }
  }
}

/**
 * Past een tarief toe — btw, een fee-percentage, een korting.
 *
 * Het tarief komt binnen als teller/noemer en niet als `0.21`, omdat 0.21 in
 * binair drijvende komma niet bestaat. 21/100 wel. De afrondingsregel is
 * verplicht: er is geen neutrale keuze, en de default zou een verstopte
 * beslissing zijn die pas bij de eerste geschillenbrief zichtbaar wordt.
 */
export function applyRate(
  value: Money,
  numerator: number,
  denominator: number,
  mode: RoundingMode,
): Money {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new MoneyError('applyRate() verwacht gehele teller en noemer, bijvoorbeeld (21, 100) voor 21%.');
  }
  if (denominator === 0) throw new MoneyError('applyRate() met noemer 0.');
  return money(roundWith((value.amount * numerator) / denominator, mode), value.currency);
}

/**
 * Verdeelt een bedrag over n delen **zonder centen te verliezen**.
 *
 * Het klassieke probleem: €10,00 over 3 regels is 3×€3,33 = €9,99. Die ene cent
 * moet ergens heen, en "ergens" moet een regel zijn en geen afrondingsverschil
 * dat later niemand kan verklaren. Hier gaat het restant naar de eerste delen,
 * wat de conventie is die zowel Mollie als Exact aanhouden.
 *
 * De uitkomst telt gegarandeerd exact op tot de invoer. Dat is de hele reden
 * dat deze functie bestaat.
 */
export function allocate(value: Money, parts: number): readonly Money[] {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new MoneyError(`allocate() verwacht een positief geheel aantal delen, kreeg ${parts}.`);
  }
  const base = Math.trunc(value.amount / parts);
  const remainder = value.amount - base * parts;
  const step = remainder >= 0 ? 1 : -1;
  const count = Math.abs(remainder);
  return Object.freeze(
    Array.from({ length: parts }, (_, index) => money(base + (index < count ? step : 0), value.currency)),
  );
}

/**
 * Verdeelt naar rato van gewichten — bijvoorbeeld transactiekosten over de
 * orderregels waar ze bij horen. Ook hier telt de uitkomst exact op tot de
 * invoer; het restant gaat naar de grootste gewichten, zodat de afwijking
 * relatief zo klein mogelijk is.
 */
export function allocateByWeights(value: Money, weights: readonly number[]): readonly Money[] {
  if (weights.length === 0) throw new MoneyError('allocateByWeights() zonder gewichten.');
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) {
    throw new MoneyError('Gewichten moeten eindige, niet-negatieve getallen zijn.');
  }
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0) return allocate(value, weights.length);

  const raw = weights.map((w) => (value.amount * w) / total);
  const floored = raw.map((r) => Math.trunc(r));
  let remainder = value.amount - floored.reduce((a, b) => a + b, 0);

  const order = raw
    .map((r, index) => ({ index, fraction: Math.abs(r - Math.trunc(r)) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  const step = remainder >= 0 ? 1 : -1;
  const result = [...floored];
  for (const { index } of order) {
    if (remainder === 0) break;
    result[index] = (result[index] as number) + step;
    remainder -= step;
  }
  return Object.freeze(result.map((amount) => money(amount, value.currency)));
}

export function isZero(value: Money): boolean {
  return value.amount === 0;
}

export function isNegative(value: Money): boolean {
  return value.amount < 0;
}

export function isPositive(value: Money): boolean {
  return value.amount > 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

/** -1, 0 of 1. Gooit bij verschillende munten — die zijn niet te ordenen. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b, 'vergelijken');
  if (a.amount < b.amount) return -1;
  if (a.amount > b.amount) return 1;
  return 0;
}

/**
 * Ligt `a` binnen `tolerance` van `b`?
 *
 * Dit is het enige plekje waar "ongeveer gelijk" bestaat, en het is expliciet:
 * de tolerantie is zelf een bedrag, geen percentage en geen epsilon. Matching
 * gebruikt dit voor het verschil tussen een uitbetaling en de som van de
 * transacties — één cent verschil door een afronding bij de PSP mag geen
 * uitzondering opleveren, tien cent wel.
 */
export function withinTolerance(a: Money, b: Money, tolerance: Money): boolean {
  assertSameCurrency(a, b, 'vergelijken');
  assertSameCurrency(a, tolerance, 'vergelijken');
  if (tolerance.amount < 0) throw new MoneyError('Een tolerantie kan niet negatief zijn.');
  return Math.abs(a.amount - b.amount) <= tolerance.amount;
}

/** Serialisatie naar de database: `(amount, currency)` als twee kolommen. */
export function toColumns(value: Money): { amount: number; currency: string } {
  return { amount: value.amount, currency: value.currency };
}

export function fromColumns(amount: number | string, currency: string): Money {
  // `pg` levert bigint als string terug. Dat is precies de reden dat we hier
  // een string accepteren en niet stilzwijgend een float maken.
  const numeric = typeof amount === 'string' ? Number(amount) : amount;
  return money(numeric, currency);
}
