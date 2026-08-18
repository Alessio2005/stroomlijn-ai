import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Schrijft het werkelijke testaantal weg, zodat documentatie het niet hoeft te
 * onthouden.
 *
 * Het aantal tests heeft in de documentatie al vier keer verkeerd gestaan
 * (235, 436, 452, 711). Elke keer omdat iemand het overtypte en niemand het
 * later nakeek. `scripts/docs-check.mjs` leest dit bestand en faalt op elk
 * document dat een ander getal noemt -- gemeten in plaats van geloofd.
 *
 * Bewust geen onderdeel van de suite zelf: een reporter draait ná afloop en kan
 * niets kapotmaken aan de uitslag.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export default class CountReporter {
  onFinished(files = []) {
    let tests = 0;
    const bestanden = new Set();
    const projecten = new Set();
    const tel = (taken) => {
      for (const taak of taken ?? []) {
        if (taak.type === 'test' || taak.type === 'custom') tests += 1;
        else tel(taak.tasks);
      }
    };
    for (const bestand of files) {
      bestanden.add(bestand.filepath ?? bestand.name);
      projecten.add(bestand.projectName ?? '');
      tel(bestand.tasks);
    }
    writeFileSync(
      join(ROOT, '.vitest-count.json'),
      `${JSON.stringify(
        {
          tests,
          files: bestanden.size,
          /**
           * Kwam dit uit een volledige run of uit een gefilterde?
           *
           * Zonder dit onderscheid schrijft `vitest run <een bestand>` een
           * deelaantal weg, en meldt `docs-check` daarna dat elk document over
           * zijn testaantal liegt. Een controle die afgaat op de laatste
           * toevallige testrun is erger dan geen controle: hij heeft soms
           * gelijk. Beide projecten aanwezig betekent: niets gefilterd.
           */
          full: projecten.size >= 2,
          measuredAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  }
}
