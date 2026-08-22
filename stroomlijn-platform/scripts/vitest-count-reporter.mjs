import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Schrijft de werkelijke uitslag weg, zodat documentatie hem niet hoeft te
 * onthouden.
 *
 * Het aantal tests heeft in de documentatie al vier keer verkeerd gestaan
 * (235, 436, 452, 711). Elke keer omdat iemand het overtypte en niemand het
 * later nakeek. `scripts/docs-check.mjs` leest dit bestand en faalt op elk
 * document dat een ander getal noemt -- gemeten in plaats van geloofd.
 *
 * **Waarom hier sinds 2026-08-21 meer in staat dan een aantal.** De vorige
 * versie telde verzamelde taken en zette `full: true` zodra beide projecten
 * meededen. Dat is niet hetzelfde als geslaagd. Draaide de suite met een
 * onbereikbare database, dan waren er 26 rood en 248 stil overgeslagen -- en
 * schreef dit bestand alsnog `{ tests: 1063, full: true }`. `docs-check`
 * valideerde daar vervolgens elk document tegen en meldde dat de documentatie
 * klopte. De bewaker die moest voorkomen dat het testaantal liegt, certificeerde
 * de leugen. Sindsdien staat de uitslag erin en niet alleen de omvang.
 *
 * `tests` blijft het **verzamelde** aantal -- dat is wat de documentatie
 * bedoelt met "de suite telt N tests" -- en `passed`, `failed` en `skipped`
 * zeggen wat ermee gebeurd is. `green` is de vraag die een lezer eigenlijk
 * stelt: mag ik dit getal geloven?
 *
 * Bewust geen onderdeel van de suite zelf: een reporter draait ná afloop en kan
 * niets kapotmaken aan de uitslag.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export default class CountReporter {
  onFinished(files = []) {
    let tests = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    const bestanden = new Set();
    const projecten = new Set();

    /**
     * Eén taak wegen.
     *
     * Vitest kent twee plekken waar "overgeslagen" kan staan: `mode` (de test
     * is met `.skip` geschreven of door een filter buitengesloten) en
     * `result.state` (hij is tijdens de run overgeslagen). Een taak zonder
     * `result` is nooit gedraaid -- dat gebeurt wanneer een bestand al bij het
     * verzamelen omvalt, en dat is precies het geval dat hier gemist werd.
     * Beide tellen als overgeslagen; alleen een expliciete `pass` telt als
     * geslaagd.
     */
    const tel = (taken) => {
      for (const taak of taken ?? []) {
        if (taak.type !== 'test' && taak.type !== 'custom') {
          tel(taak.tasks);
          continue;
        }
        tests += 1;
        const staat = taak.result?.state;
        if (staat === 'pass') passed += 1;
        else if (staat === 'fail') failed += 1;
        else skipped += 1;
      }
    };

    for (const bestand of files) {
      bestanden.add(bestand.filepath ?? bestand.name);
      projecten.add(bestand.projectName ?? '');
      // Een bestand dat bij het verzamelen omvalt heeft geen taken, maar wel
      // een fout. Zonder deze regel verdwijnt zo'n bestand uit elke telling.
      if (bestand.result?.state === 'fail' && (bestand.tasks ?? []).length === 0) failed += 1;
      tel(bestand.tasks);
    }

    /**
     * Kwam dit uit een volledige run of uit een gefilterde?
     *
     * Zonder dit onderscheid schrijft `vitest run <een bestand>` een
     * deelaantal weg, en meldt `docs-check` daarna dat elk document over
     * zijn testaantal liegt. Een controle die afgaat op de laatste
     * toevallige testrun is erger dan geen controle: hij heeft soms
     * gelijk. Beide projecten aanwezig betekent: niets gefilterd.
     */
    const full = projecten.size >= 2;

    /**
     * Een deelmeting gaat naar een ander bestand.
     *
     * `.vitest-count.json` is wat `docs-check` gelooft. Een gefilterde run
     * hoort dat niet te overschrijven: `npm run test:corpus` deed dat wel, en
     * omdat die stap in de poort vóór `docs:check` staat, kon die daarna nooit
     * nog een testaantal controleren. De bewaker was dan niet stuk maar blind,
     * en dat is hetzelfde probleem in een net iets ander jasje.
     */
    writeFileSync(
      join(ROOT, full ? '.vitest-count.json' : '.vitest-count.partial.json'),
      `${JSON.stringify(
        {
          tests,
          files: bestanden.size,
          passed,
          failed,
          skipped,
          full,
          /**
           * De enige vlag waar `docs-check` op mag vertrouwen. Alles moet waar
           * zijn: volledige run, niets rood, niets stil overgeslagen.
           */
          green: full && failed === 0 && skipped === 0,
          measuredAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  }
}
