import { describe, expect, it } from 'vitest';
import {
  allExceptionCodes,
  datumInWoorden,
  evidence,
  explainException,
  money,
  moneyEvidence,
  narratedCodes,
  type ExceptionCode,
} from '../src/index.js';

/**
 * Elke uitzondering moet vier dingen zeggen.
 *
 * Probleem, oorzaak, actie, gevolg. De eerste twee had het product al in
 * algemene vorm; de laatste twee zijn wat de wachtrij bruikbaar maakt. Zonder
 * "actie" is een uitzondering een mededeling; zonder "gevolg" is elke regel
 * even dringend en blijft de hele lijst staan.
 *
 * Deze tests zijn geen stijlcontrole. Ze leggen een productbelofte vast: een
 * gebruiker mag nooit een probleem zien zonder te weten wat hij eraan kan doen
 * en wat het kost om het te laten liggen.
 */

function invoer(code: ExceptionCode, overrides: Partial<Parameters<typeof explainException>[0]> = {}) {
  return {
    code,
    impact: money(14_900, 'EUR'),
    evidence: [],
    detectedAt: new Date('2026-08-03T10:00:00Z'),
    ...overrides,
  };
}

describe('Elke uitzonderingscode heeft een verhaal', () => {
  it('dekt de volledige taxonomie, zonder gaten', () => {
    // Een nieuwe code toevoegen zonder verhaal betekent een scherm waarop staat
    // dat er iets mis is en niet wat je eraan doet. Deze test maakt dat
    // onmogelijk in plaats van onwaarschijnlijk.
    expect([...narratedCodes()].sort()).toEqual([...allExceptionCodes()].sort());
  });

  it.each(allExceptionCodes().map((code) => [code] as const))('%s vult alle vier de velden', (code) => {
    const verhaal = explainException(invoer(code));
    for (const veld of ['probleem', 'oorzaak', 'actie', 'gevolg'] as const) {
      expect(verhaal[veld], `${code}.${veld}`).toBeTruthy();
      expect(verhaal[veld].length, `${code}.${veld} is te kort om iets te zeggen`).toBeGreaterThan(20);
    }
  });

  it.each(allExceptionCodes().map((code) => [code] as const))('%s gebruikt geen jargon', (code) => {
    const verhaal = explainException(invoer(code));
    const alles = Object.values(verhaal).join(' ');

    // Geen enkele interne code in de tekst. Een boekhouder die
    // "MULTIPLE_CANDIDATES" leest, leest een foutmelding uit iemand anders' werk.
    expect(alles, `${code} bevat een SCREAMING_SNAKE_CASE-code`).not.toMatch(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/);
    // Geen UUID's.
    expect(alles).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    // Geen stack traces of bestandspaden.
    expect(alles).not.toMatch(/\.ts:\d+|at Object\.|node_modules/);
    // En niet de lege huls waar dit hele bestand tegen bestaat.
    expect(alles.toLowerCase()).not.toContain('er is iets misgegaan');
    expect(alles.toLowerCase()).not.toContain('onbekende fout');
  });

  it.each(allExceptionCodes().map((code) => [code] as const))('%s zegt wat er gebeurt bij niets doen', (code) => {
    const verhaal = explainException(invoer(code));
    // `gevolg` mag geen herhaling van `probleem` zijn: dan draagt het niets bij
    // aan de vraag of dit vandaag of volgende week moet.
    expect(verhaal.gevolg).not.toBe(verhaal.probleem);
  });
});

describe('Het verhaal draagt de bedragen van dít voorval', () => {
  it('noemt het bedrag in Nederlandse notatie', () => {
    const verhaal = explainException(invoer('PAYMENT_WITHOUT_OPEN_ITEM', { impact: money(14_900, 'EUR') }));
    // Komma als decimaalteken, punt als duizendtal. Een boekhouder die "149.00"
    // leest, leest honderdnegenveertig duizend.
    expect(verhaal.probleem).toContain('149,00');
    expect(verhaal.probleem).not.toContain('14900');
  });

  it('weeft bewijsstukken in plaats van ze eronder te plakken', () => {
    const verhaal = explainException(
      invoer('PARTIAL_PAYMENT', {
        impact: money(2_500, 'EUR'),
        evidence: [
          evidence('Gekoppeld aan', '2026-0412'),
          moneyEvidence('Openstaand', money(14_900, 'EUR')),
          moneyEvidence('Betaald', money(12_400, 'EUR')),
        ],
      }),
    );

    expect(verhaal.oorzaak).toContain('2026-0412');
    expect(verhaal.oorzaak).toContain('149,00');
    expect(verhaal.oorzaak).toContain('124,00');
    expect(verhaal.gevolg).toContain('25,00');
  });

  it('noemt alle kandidaten bij naam wanneer er gekozen moet worden', () => {
    // "Meerdere facturen passen" laat de gebruiker zelf zoeken. Dat is precies
    // het werk dat dit product zou moeten wegnemen.
    const verhaal = explainException(
      invoer('MULTIPLE_CANDIDATES', {
        evidence: [evidence('Kandidaat 1', '2026-0412'), evidence('Kandidaat 2', '2026-0417')],
      }),
    );

    expect(verhaal.oorzaak).toContain('2026-0412');
    expect(verhaal.oorzaak).toContain('2026-0417');
    expect(verhaal.oorzaak).toContain('en');
    expect(verhaal.probleem).toContain('2 openstaande facturen');
  });

  it('blijft leesbaar wanneer er geen bewijs is', () => {
    // Bewijs kan ontbreken bij een oude rij of een handmatig aangemaakte
    // uitzondering. Dan hoort er een hele zin te staan, geen "undefined".
    const verhaal = explainException(invoer('MULTIPLE_CANDIDATES', { evidence: [] }));
    expect(verhaal.oorzaak).not.toContain('undefined');
    expect(verhaal.oorzaak).not.toContain('null');
    expect(verhaal.probleem).toContain('meerdere openstaande facturen');
  });

  it('blijft leesbaar zonder bedrag', () => {
    const verhaal = explainException(invoer('PAYMENT_WITHOUT_ORDER', { impact: null }));
    expect(verhaal.probleem).toContain('onbekend bedrag');
    expect(verhaal.probleem).not.toContain('null');
  });
});

describe('Datums in woorden', () => {
  it('laat het jaartal weg wanneer het dit jaar is', () => {
    expect(datumInWoorden(new Date('2026-08-03T10:00:00Z'), new Date('2026-12-01T00:00:00Z'))).toBe('3 augustus');
  });

  it('noemt het jaartal wanneer het een ander jaar is', () => {
    expect(datumInWoorden(new Date('2025-01-15T10:00:00Z'), new Date('2026-12-01T00:00:00Z'))).toBe(
      '15 januari 2025',
    );
  });
});

describe('Het voorbeeld uit de productbeschrijving', () => {
  it('leest zoals beloofd', () => {
    // Dit is het geval dat in de opdracht staat als maatstaf. Wijkt de uitkomst
    // hiervan af, dan is dat een productbeslissing en geen toeval.
    const verhaal = explainException({
      code: 'MULTIPLE_CANDIDATES',
      impact: money(14_900, 'EUR'),
      evidence: [evidence('Kandidaat 1', '2026-0412'), evidence('Kandidaat 2', '2026-0417')],
      detectedAt: new Date('2026-08-03T10:00:00Z'),
    });

    // Let op de harde spatie tussen het euroteken en het bedrag: dat is wat
    // `Intl` voor nl-NL produceert en het is correcte typografie. Een gewone
    // spatie hier zou de test laten falen op iets dat niemand ziet.
    expect(verhaal.probleem).toBe('Een betaling van € 149,00 past op 2 openstaande facturen.');
    expect(verhaal.actie).toBe('Kies welke factuur is betaald.');
    expect(verhaal.gevolg).toContain('debiteurenoverzicht');
    expect(verhaal.gevolg).toContain('149,00');
  });
});
