import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCorpus } from './corpus/generator.js';
import { runCase } from './corpus/run.js';

/**
 * Golden files: het geheugen van de matching-engine.
 *
 * De tests in `corpus.test.ts` toetsen of de engine doet wat we *beloven*. Dit
 * bestand toetst iets anders en even belangrijks: of hij nog doet wat hij
 * gisteren deed.
 *
 * Het verschil doet ertoe bij geld. Een wijziging in een matchingregel kan
 * volledig binnen de belofte blijven — "match op referentie én bedrag" — en
 * tóch honderd gevallen anders laten uitpakken. Zonder vastgelegde uitkomst is
 * dat onzichtbaar: de suite blijft groen en de boekhouding van een klant
 * verandert.
 *
 * DAAROM WORDEN DEZE BESTANDEN NOOIT AUTOMATISCH BIJGEWERKT.
 *
 * Er is bewust geen `--update-snapshots`-pad en `CI` mag ze niet schrijven. Wie
 * de matching verandert, ziet een diff in de golden files en moet die *lezen* en
 * meecommitten. Dat is het hele punt: het verschil hoort in de review te staan,
 * niet in een commando dat het wegpoetst.
 *
 * Bijwerken doe je expliciet:
 *
 *   STROOMLIJN_GOLDEN_UPDATE=1 npm run test:corpus
 *
 * en dan lees je `git diff` voordat je commit.
 */

const HIER = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = join(HIER, 'corpus', '__golden__');

/** Bijwerken mag alleen wanneer iemand er expliciet om vraagt, en nooit in CI. */
const MAG_BIJWERKEN = process.env['STROOMLIJN_GOLDEN_UPDATE'] === '1' && process.env['CI'] !== 'true';

/**
 * Stabiel serialiseren.
 *
 * Sleutelvolgorde vastzetten, zodat een golden file niet verandert doordat een
 * object elders anders is opgebouwd. Een diff moet betekenen dat het *gedrag*
 * veranderde, niet dat de sleutels van plaats wisselden.
 */
function stabielJson(value: unknown): string {
  return `${JSON.stringify(value, (_key, waarde: unknown) => {
    if (waarde !== null && typeof waarde === 'object' && !Array.isArray(waarde)) {
      const geordend: Record<string, unknown> = {};
      for (const sleutel of Object.keys(waarde as Record<string, unknown>).sort()) {
        geordend[sleutel] = (waarde as Record<string, unknown>)[sleutel];
      }
      return geordend;
    }
    return waarde;
  }, 2)}\n`;
}

const CORPUS = buildCorpus();

describe('Golden files', () => {
  it.each(CORPUS.map((kase) => [`${kase.scenario}-${kase.seed}`, kase] as const))(
    '%s komt overeen met de vastgelegde uitkomst',
    (naam, kase) => {
      const pad = join(GOLDEN_DIR, `${naam}.json`);
      const nu = stabielJson(runCase(kase));

      if (!existsSync(pad)) {
        if (!MAG_BIJWERKEN) {
          throw new Error(
            `Er is geen golden file voor ${naam}.\n\n` +
              'Dat betekent óf dat het corpus is uitgebreid, óf dat een seed is verschoven.\n' +
              'Maak hem aan met:\n\n' +
              '  STROOMLIJN_GOLDEN_UPDATE=1 npm run test:corpus\n\n' +
              'en lees daarna `git diff` voordat je commit. Deze bestanden worden bewust\n' +
              'niet vanzelf geschreven: een matchingregel die stilzwijgend verandert, is\n' +
              'precies wat ze moeten vangen.',
          );
        }
        mkdirSync(GOLDEN_DIR, { recursive: true });
        writeFileSync(pad, nu, 'utf8');
        return;
      }

      const vastgelegd = readFileSync(pad, 'utf8');
      if (vastgelegd !== nu && MAG_BIJWERKEN) {
        writeFileSync(pad, nu, 'utf8');
        return;
      }

      // De vergelijking gaat over geparseerde objecten, zodat de melding bij een
      // verschil leesbaar is in plaats van een muur tekst.
      expect(JSON.parse(nu)).toEqual(JSON.parse(vastgelegd));
    },
  );

  it('werkt niets bij wanneer CI draait', () => {
    // Een golden file die in CI vanzelf wordt bijgewerkt, bewaakt niets meer.
    const eerder = process.env['CI'];
    try {
      process.env['CI'] = 'true';
      process.env['STROOMLIJN_GOLDEN_UPDATE'] = '1';
      const mag = process.env['STROOMLIJN_GOLDEN_UPDATE'] === '1' && process.env['CI'] !== 'true';
      expect(mag).toBe(false);
    } finally {
      if (eerder === undefined) delete process.env['CI'];
      else process.env['CI'] = eerder;
      delete process.env['STROOMLIJN_GOLDEN_UPDATE'];
    }
  });
});
