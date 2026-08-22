import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * De vlaggen van `npm run simulate`, en waarom daar een test omheen staat.
 *
 * ============================================================================
 * `--volume 20000` DEED NIETS, EN DAT STOND IN TWEE DOCUMENTEN ALS BEWIJS
 * ============================================================================
 *
 * `npm run simulate` was een ketting in `package.json`: eerst de test, dan
 * `simulate.mjs` als rapporteur. Argumenten kwamen daardoor bij de **rapporteur**
 * terecht, en die keek er niet naar. `npm run simulate -- --volume 20000` draaide
 * dus exact dezelfde 500 orders als `npm run simulate`, eindigde met exitcode 0,
 * en drukte een rapport af dat er overtuigend uitzag.
 *
 * Dat commando stond als aparte poortstap in het masterprompt van fase 12–19 en
 * als bewijsregel in het changelog van fase 17 — voor een meting op
 * pakketformaat die op die manier nooit gedraaid heeft. (Het getal zélf klopte:
 * het was met `STROOMLIJN_SIMULATIE_VOLUME=20000` gemeten. Alleen het commando
 * dat ernaar verwees, was leeg.)
 *
 * Dit is dezelfde fout als de testtelling van fase 12, één laag hoger: een
 * commando dat lijkt te meten en het niet doet, is erger dan een commando dat
 * ontbreekt — want het geeft een antwoord.
 *
 * Vandaar deze tests. Ze draaien het script als proces, want dat is de enige
 * vorm waarin een vlag bestaat.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'simulate.mjs');

function draai(...vlaggen: string[]): { code: number; uitvoer: string } {
  const uitkomst = spawnSync(process.execPath, [SCRIPT, ...vlaggen], {
    cwd: ROOT,
    encoding: 'utf8',
    // Ruim genoeg voor een script dat op een vlagfout binnen milliseconden
    // afhaakt, en kort genoeg dat een test die per ongeluk de hele simulatie
    // start niet minuten blijft hangen.
    timeout: 20_000,
  });
  return { code: uitkomst.status ?? -1, uitvoer: `${uitkomst.stdout ?? ''}${uitkomst.stderr ?? ''}` };
}

describe('simulate.mjs — de vlaggen', () => {
  it('weigert een vlag die het niet kent', () => {
    const { code, uitvoer } = draai('--onzin', '--alleen-rapport');
    expect(code).toBe(2);
    expect(uitvoer).toContain('Onbekende vlag');
  });

  it('weigert een typefout in een vlag die het wél kent', () => {
    // `--volumes` is precies het soort bijna-goed dat er ongemerkt doorheen
    // glipt en waarvan de gebruiker denkt dat hij gemeten heeft.
    const { code } = draai('--volumes', '20000', '--alleen-rapport');
    expect(code).toBe(2);
  });

  it('weigert --volume zonder getal', () => {
    const { code, uitvoer } = draai('--volume', '--alleen-rapport');
    expect(code).toBe(2);
    expect(uitvoer).toContain('positief geheel getal');
  });

  it('weigert --volume met iets dat geen getal is', () => {
    expect(draai('--volume', 'veel', '--alleen-rapport').code).toBe(2);
    expect(draai('--volume=0', '--alleen-rapport').code).toBe(2);
    expect(draai('--volume=-5', '--alleen-rapport').code).toBe(2);
    expect(draai('--volume=1.5', '--alleen-rapport').code).toBe(2);
  });

  it('accepteert de vlaggen die het wél kent', () => {
    // `--alleen-rapport` draait de simulatie niet; hij leest het rapport van de
    // vorige run. Ontbreekt dat rapport, dan is 1 het juiste antwoord — en niet
    // 2, want dat is de code voor een verkeerd commando. Het onderscheid is het
    // punt: dit commando is goed, alleen de toestand niet.
    const { code } = draai('--volume=20000', '--alleen-rapport');
    expect([0, 1]).toContain(code);
  });
});
