import { describe, expect, it } from 'vitest';
import {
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
