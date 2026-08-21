import { describe, expect, it } from 'vitest';
import {
  parseMoneyRounded,
  MoneyError,
  absolute,
  add,
  allocate,
  allocateByWeights,
  applyRate,
  compare,
  equals,
  formatMoney,
  formatMoneyHuman,
  fromColumns,
  isNegative,
  isSupportedCurrency,
  money,
  multiply,
  negate,
  parseMoney,
  subtract,
  sum,
  withinTolerance,
  zero,
} from '../src/money.js';

/**
 * Gouden tests voor geld.
 *
 * De opzet is bewust vijandig: elke test hieronder is een fout die in een
 * financieel systeem daadwerkelijk voorkomt, niet een demonstratie dat
 * optellen werkt.
 */

describe('Money — constructie', () => {
  it('weigert een bedrag met decimalen', () => {
    expect(() => money(19.95, 'EUR')).toThrow(MoneyError);
    expect(() => money(19.95, 'EUR')).toThrow(/geheel aantal minor units/);
  });

  it('weigert NaN en Infinity in plaats van ze door te laten', () => {
    expect(() => money(Number.NaN, 'EUR')).toThrow(MoneyError);
    expect(() => money(Number.POSITIVE_INFINITY, 'EUR')).toThrow(MoneyError);
  });

  it('weigert een bedrag buiten het veilige integerbereik', () => {
    expect(() => money(Number.MAX_SAFE_INTEGER + 2, 'EUR')).toThrow(MoneyError);
  });

  it('weigert een onbekende valuta in plaats van twee decimalen te gokken', () => {
    expect(() => money(100, 'XYZ')).toThrow(/Onbekende valuta/);
  });

  it('weigert iets dat geen ISO-4217-code is', () => {
    expect(() => money(100, 'eur')).toThrow(MoneyError);
    expect(() => money(100, 'EURO')).toThrow(MoneyError);
  });

  it('staat een negatief bedrag toe, want een creditering is echt negatief', () => {
    expect(money(-1995, 'EUR').amount).toBe(-1995);
  });

  it('levert een bevroren object, zodat een bedrag niet stiekem muteert', () => {
    const value = money(1995, 'EUR');
    expect(Object.isFrozen(value)).toBe(true);
  });
});

describe('Money — inlezen en teruggeven', () => {
  it('leest een decimale string zonder door een float te gaan', () => {
    expect(parseMoney('19.95', 'EUR').amount).toBe(1995);
    expect(parseMoney('0.01', 'EUR').amount).toBe(1);
    expect(parseMoney('-4.00', 'EUR').amount).toBe(-400);
    expect(parseMoney('1000', 'EUR').amount).toBe(100000);
  });

  it('respecteert het aantal decimalen van de munt', () => {
    expect(parseMoney('1000', 'JPY').amount).toBe(1000);
    expect(parseMoney('1.500', 'KWD').amount).toBe(1500);
  });

  it('weigert meer decimalen dan de munt kent, in plaats van af te kappen', () => {
    expect(() => parseMoney('19.955', 'EUR')).toThrow(/decimalen/);
    expect(() => parseMoney('10.5', 'JPY')).toThrow(/decimalen/);
  });

  it('weigert een number als invoer, want dan is de precisie al weg', () => {
    // @ts-expect-error — bewust een verkeerd type: de runtime moet het ook weigeren.
    expect(() => parseMoney(19.95, 'EUR')).toThrow(/verliest precisie/);
  });

  it('weigert rommel in plaats van 0 terug te geven', () => {
    for (const bad of ['', 'abc', '1,95', '1.9.5', '€19.95', ' ']) {
      expect(() => parseMoney(bad, 'EUR')).toThrow(MoneyError);
    }
  });

  it('is verliesvrij op het rondreisje parse → format', () => {
    for (const original of ['0.00', '0.01', '19.95', '1234567.89', '-4.20']) {
      expect(formatMoney(parseMoney(original, 'EUR'))).toBe(original);
    }
  });

  it('formatteert bedragen onder één eenheid met een leidende nul', () => {
    expect(formatMoney(money(5, 'EUR'))).toBe('0.05');
    expect(formatMoney(money(-5, 'EUR'))).toBe('-0.05');
    expect(formatMoney(money(1000, 'JPY'))).toBe('1000');
  });

  it('geeft een leesbare vorm voor de UI', () => {
    expect(formatMoneyHuman(money(1995, 'EUR')).replace(/ /g, ' ')).toContain('19,95');
  });
});

describe('Money — rekenen', () => {
  it('telt op zonder de klassieke floatfout', () => {
    // 0.1 + 0.2 !== 0.3 in floats. In minor units is dit gewoon 10 + 20 = 30.
    expect(add(parseMoney('0.10', 'EUR'), parseMoney('0.20', 'EUR')).amount).toBe(30);
    expect(formatMoney(add(parseMoney('0.10', 'EUR'), parseMoney('0.20', 'EUR')))).toBe('0.30');
  });

  it('weigert twee verschillende munten op te tellen', () => {
    expect(() => add(money(1000, 'EUR'), money(1000, 'JPY'))).toThrow(/Kan EUR en JPY niet optellen/);
  });

  it('weigert verschillende munten te vergelijken', () => {
    expect(() => compare(money(1, 'EUR'), money(1, 'USD'))).toThrow(MoneyError);
  });

  it('telt een lijst op en eist een valuta bij een lege lijst', () => {
    expect(sum([money(100, 'EUR'), money(250, 'EUR'), money(-50, 'EUR')]).amount).toBe(300);
    expect(sum([], 'EUR').amount).toBe(0);
    expect(() => sum([])).toThrow(/lege lijst/);
  });

  it('vermenigvuldigt alleen met gehele getallen', () => {
    expect(multiply(money(1995, 'EUR'), 3).amount).toBe(5985);
    expect(() => multiply(money(1995, 'EUR'), 0.21)).toThrow(/applyRate/);
  });

  it('draait het teken om en neemt de absolute waarde', () => {
    expect(negate(money(1995, 'EUR')).amount).toBe(-1995);
    expect(absolute(money(-1995, 'EUR')).amount).toBe(1995);
    expect(isNegative(money(-1, 'EUR'))).toBe(true);
  });

  it('behandelt nul als een gewoon bedrag', () => {
    expect(equals(subtract(money(1995, 'EUR'), money(1995, 'EUR')), zero('EUR'))).toBe(true);
  });
});

describe('Money — btw en tarieven', () => {
  it('rekent 21% btw met een expliciete afrondingsregel', () => {
    // €19,95 excl. → €4,1895 btw. Half-up geeft €4,19.
    expect(applyRate(parseMoney('19.95', 'EUR'), 21, 100, 'half-up').amount).toBe(419);
    expect(applyRate(parseMoney('19.95', 'EUR'), 21, 100, 'floor').amount).toBe(418);
  });

  it('rondt een exacte halve cent af volgens de gekozen regel', () => {
    // €0,50 × 21% = 10,5 cent. Precies de halve cent.
    const base = parseMoney('0.50', 'EUR');
    expect(applyRate(base, 21, 100, 'half-up').amount).toBe(11);
    expect(applyRate(base, 21, 100, 'half-even').amount).toBe(10);
    expect(applyRate(base, 21, 100, 'floor').amount).toBe(10);
    expect(applyRate(base, 21, 100, 'ceil').amount).toBe(11);
  });

  it('rondt symmetrisch bij negatieve bedragen — een creditnota mag geen cent verzinnen', () => {
    const credit = parseMoney('-0.50', 'EUR');
    expect(applyRate(credit, 21, 100, 'half-up').amount).toBe(-11);
  });

  it('rekent het 9%-tarief', () => {
    expect(applyRate(parseMoney('100.00', 'EUR'), 9, 100, 'half-up').amount).toBe(900);
  });

  it('weigert een percentage als float', () => {
    expect(() => applyRate(money(100, 'EUR'), 0.21, 1, 'half-up')).toThrow(/gehele teller/);
  });

  it('weigert deling door nul', () => {
    expect(() => applyRate(money(100, 'EUR'), 21, 0, 'half-up')).toThrow(MoneyError);
  });
});

describe('Money — verdelen zonder centen te verliezen', () => {
  it('verdeelt €10,00 over 3 delen en verliest geen cent', () => {
    const parts = allocate(parseMoney('10.00', 'EUR'), 3);
    expect(parts.map((p) => p.amount)).toEqual([334, 333, 333]);
    expect(sum(parts).amount).toBe(1000);
  });

  it('telt bij elke combinatie exact op tot het origineel', () => {
    for (let amount = 0; amount <= 200; amount += 7) {
      for (let parts = 1; parts <= 13; parts += 1) {
        expect(sum(allocate(money(amount, 'EUR'), parts)).amount).toBe(amount);
      }
    }
  });

  it('verdeelt ook een negatief bedrag zonder een cent te verliezen', () => {
    const parts = allocate(money(-1000, 'EUR'), 3);
    expect(parts.map((p) => p.amount)).toEqual([-334, -333, -333]);
    expect(sum(parts).amount).toBe(-1000);
  });

  it('weigert een ongeldig aantal delen', () => {
    expect(() => allocate(money(100, 'EUR'), 0)).toThrow(MoneyError);
    expect(() => allocate(money(100, 'EUR'), 2.5)).toThrow(MoneyError);
  });

  it('verdeelt naar rato van gewichten en houdt de som exact', () => {
    // Transactiekosten van €0,29 over drie orderregels van 10/20/70.
    const parts = allocateByWeights(parseMoney('0.29', 'EUR'), [10, 20, 70]);
    expect(sum(parts).amount).toBe(29);
    expect(parts.map((p) => p.amount)).toEqual([3, 6, 20]);
  });

  it('valt terug op gelijke verdeling wanneer alle gewichten nul zijn', () => {
    const parts = allocateByWeights(money(100, 'EUR'), [0, 0, 0]);
    expect(sum(parts).amount).toBe(100);
  });

  it('houdt de som exact bij lastige gewichten', () => {
    for (const weights of [[1, 1, 1], [1, 2, 3, 4], [99, 1], [7, 7, 7, 7, 7, 7, 7]]) {
      for (const amount of [1, 5, 100, 999, 10_000, -333]) {
        expect(sum(allocateByWeights(money(amount, 'EUR'), weights)).amount).toBe(amount);
      }
    }
  });
});

describe('Money — tolerantie bij matching', () => {
  it('accepteert één cent verschil binnen een tolerantie van één cent', () => {
    expect(withinTolerance(money(1995, 'EUR'), money(1996, 'EUR'), money(1, 'EUR'))).toBe(true);
    expect(withinTolerance(money(1995, 'EUR'), money(1997, 'EUR'), money(1, 'EUR'))).toBe(false);
  });

  it('werkt in beide richtingen', () => {
    expect(withinTolerance(money(1996, 'EUR'), money(1995, 'EUR'), money(1, 'EUR'))).toBe(true);
  });

  it('is bij tolerantie nul gewoon gelijkheid', () => {
    expect(withinTolerance(money(1995, 'EUR'), money(1995, 'EUR'), zero('EUR'))).toBe(true);
    expect(withinTolerance(money(1995, 'EUR'), money(1996, 'EUR'), zero('EUR'))).toBe(false);
  });

  it('weigert een negatieve tolerantie', () => {
    expect(() => withinTolerance(money(1, 'EUR'), money(1, 'EUR'), money(-1, 'EUR'))).toThrow(MoneyError);
  });
});

describe('Money — database', () => {
  it('leest een bigint terug die pg als string levert', () => {
    expect(fromColumns('1995', 'EUR').amount).toBe(1995);
    expect(fromColumns(1995, 'EUR').amount).toBe(1995);
  });

  it('weigert een string die geen geheel getal is', () => {
    expect(() => fromColumns('19.95', 'EUR')).toThrow(MoneyError);
  });

  it('kent de munten die we ondersteunen', () => {
    expect(isSupportedCurrency('EUR')).toBe(true);
    expect(isSupportedCurrency('XYZ')).toBe(false);
  });
});

describe('Money — bewust afronden (parseMoneyRounded)', () => {
  /**
   * Deze suite bestaat om een productiefout die op 2026-08-21 gevonden werd.
   *
   * Mollie levert de transactiekosten binnen `settlement.periods` met **vier**
   * decimalen. `parseMoney` weigert die — terecht — en de Mollie-adapter ving
   * die weigering op en sloeg de kostenregel over. Bij een echte afrekening
   * zou dus élke transactiekostenregel wegvallen en elke uitbetaling stukgaan
   * op de balanscontrole. Het corpus zag het niet, omdat het zijn bedragen met
   * twee decimalen genereert.
   *
   * `parseMoney` zei zelf al wat de oplossing was: rond bovenstrooms expliciet
   * af. Deze functie is die afronding, en dit is wat ze belooft.
   */

  it('laat een bedrag dat al past ongemoeid, en meldt dat er niets afging', () => {
    const r = parseMoneyRounded('19.95', 'EUR');
    expect(r.value).toEqual(money(1995, 'EUR'));
    expect(r.rounded).toBe(false);
    expect(r.remainder).toBe('0');
  });

  it('ziet trailing nullen niet aan voor precisieverlies', () => {
    // Mollie schrijft €0,35 als "0.3500". Er gaat niets af, dus `rounded` hoort
    // false te zijn — anders staat er straks "[afgerond van 0.3500]" bij elke
    // regel waar niets aan afgerond is.
    const r = parseMoneyRounded('0.3500', 'EUR');
    expect(r.value).toEqual(money(35, 'EUR'));
    expect(r.rounded).toBe(false);
  });

  it('rondt naar beneden en meldt de rest', () => {
    const r = parseMoneyRounded('2.5410', 'EUR');
    expect(r.value).toEqual(money(254, 'EUR'));
    expect(r.rounded).toBe(true);
    expect(r.remainder).toBe('0.0010');
    expect(r.original).toBe('2.5410');
  });

  it('rondt precies de helft weg van nul, beide kanten op', () => {
    // Half weg van nul en niet bankiersafronding: dat is wat elke factuurregel
    // en elke boekhouder doet, en afwijken van de leverancier is hier duurder
    // dan de statistische bias die je ermee vermijdt.
    expect(parseMoneyRounded('2.5450', 'EUR').value).toEqual(money(255, 'EUR'));
    expect(parseMoneyRounded('-2.5450', 'EUR').value).toEqual(money(-255, 'EUR'));
  });

  it('draagt over naar het hele getal', () => {
    // 0.9950 → 1.00. Een naïeve stringimplementatie maakt hier 0.100 van.
    const r = parseMoneyRounded('0.9950', 'EUR');
    expect(r.value).toEqual(money(100, 'EUR'));
  });

  it('rondt naar nul zonder de valuta kwijt te raken', () => {
    const r = parseMoneyRounded('-0.0049', 'EUR');
    expect(r.value).toEqual(money(0, 'EUR'));
    expect(r.rounded).toBe(true);
    expect(r.remainder).toBe('-0.0049');
  });

  it('kent valuta zonder decimalen', () => {
    // JPY heeft exponent 0. Vier decimalen zijn daar dus vier te veel, en
    // 1.2345 wordt 1 — niet 12345.
    const r = parseMoneyRounded('1.2345', 'JPY');
    expect(r.value).toEqual(money(1, 'JPY'));
    expect(r.rounded).toBe(true);
  });

  it('raakt nooit een float aan', () => {
    // 0.1 + 0.2 is in JavaScript 0.30000000000000004. Een bedrag met genoeg
    // cijfers om een double te breken hoort hier exact door te komen.
    const r = parseMoneyRounded('9007199254.7405', 'EUR');
    expect(r.value.amount).toBe(900719925474);
  });

  it('weigert een onleesbaar bedrag in plaats van er nul van te maken', () => {
    expect(() => parseMoneyRounded('twee euro', 'EUR')).toThrow(MoneyError);
    expect(() => parseMoneyRounded('1,50', 'EUR')).toThrow(MoneyError);
  });

  it('weigert een number, net als parseMoney', () => {
    expect(() => parseMoneyRounded(2.541 as unknown as string, 'EUR')).toThrow(MoneyError);
  });
});
