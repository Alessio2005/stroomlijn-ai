#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `npm test`, met een uitslag die niet kan liegen.
 *
 * WAAROM DIT BESTAAT
 *
 * Op 2026-08-21 bleek dit, gemeten en niet vermoed:
 *
 *   $ npx vitest run --project server apps/server/test/rls.test.ts
 *   Test Files  1 failed (1)
 *         Tests  10 skipped (10)
 *   $ echo $?
 *   0
 *
 * Een testbestand dat tijdens het opzetten omvalt wordt geteld als "failed" in
 * de samenvatting, maar het proces eindigt met exitcode 0. Elke automatisering
 * die op die code afgaat -- de CI-stap `npm test`, een pre-commit hook, deze
 * repository -- ziet dan groen. Dezelfde run in het groot: 19 gevallen
 * bestanden, 26 rode tests, 248 stil overgeslagen, exitcode 0.
 *
 * Dat is niet te repareren in een reporter: vitest bepaalt zijn exitcode ná de
 * reporters. Het is wél te repareren door de exitcode ergens anders vandaan te
 * halen -- namelijk uit de meting zelf. Dat is wat dit script doet, en het is
 * bewust een apart en leesbaar bestand in plaats van een vlag ergens in de
 * configuratie: een poort die je niet ziet staan, is een poort die iemand
 * weghaalt.
 *
 * DE REGEL
 *
 * Groen is: geen enkele gefaalde test, geen enkele overgeslagen test, en een
 * meting die er is. Overslaan telt mee omdat stil overslaan in dit project de
 * gevaarlijkste uitkomst is -- de integratietests slaan zichzelf over zodra er
 * geen database antwoordt, en dan bewijst een groene suite niets over row level
 * security, wat precies het ding is waar zij voor bestaat.
 *
 * Argumenten worden doorgegeven, dus `npm test -- --project web` werkt gewoon.
 * (Gecontroleerd: 8 bestanden, 36 tests, exitcode 0.)
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const METING = join(ROOT, '.vitest-count.json');
/** Waar een gefilterde run zijn uitslag kwijt kan zonder de volledige te wissen. */
const DEELMETING = join(ROOT, '.vitest-count.partial.json');
const isWindows = process.platform === 'win32';

/**
 * Sinds CVE-2024-27980 weigert Node op Windows een `.cmd` te starten zonder
 * shell. Dezelfde afweging en dezelfde oplossing als in `scripts/dev.mjs`:
 * rechtstreeks de JS-ingang van vitest draaien met de huidige Node, dan is er
 * geen `.cmd` en geen shell nodig.
 */
const vitestCli = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');

function fout(regels) {
  process.stderr.write(`\n[31m✕ npm test faalt[0m\n`);
  for (const regel of regels) process.stderr.write(`  ${regel}\n`);
  process.stderr.write('\n');
}

/**
 * Draait dit de hele suite, of een selectie?
 *
 * Elk argument is een filter -- een bestandspad, `--project`, `-t`. Zonder
 * argumenten draait alles.
 */
const GEFILTERD = process.argv.slice(2).length > 0;

/**
 * Eerst de oude meting weg -- maar alleen bij een volledige run.
 *
 * Zonder dit leest de controle hieronder de uitslag van de vórige run zodra
 * vitest omvalt vóórdat zijn reporters draaien -- een crash bij het opstarten,
 * een OOM, een ctrl-C. Dan zou een groene meting van een uur geleden een run
 * redden die nooit iets getoetst heeft. Precies dezelfde fout als degene die
 * dit script bestrijdt, één laag hoger.
 *
 * **Bij een gefilterde run juist niet weggooien.** `npm run test:corpus` draait
 * drie bestanden en overschreef daarmee de volledige meting met `{ tests: 6,
 * full: false }`. In de poortvolgorde van fase 19 staat `test:corpus` vóór
 * `docs:check`, dus die kon daarna nooit meer een testaantal controleren -- de
 * bewaker uit fase 12 was blind gemaakt door een andere stap in dezelfde poort.
 * De reporter schrijft een deelmeting nu naar `.vitest-count.partial.json`; dit
 * script laat de volledige meting met rust.
 */
if (!GEFILTERD) rmSync(METING, { force: true });

const kind = spawn(process.execPath, [vitestCli, 'run', ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: 'inherit',
  windowsHide: isWindows,
});

kind.on('exit', (vitestCode, signaal) => {
  if (signaal !== null) {
    fout([`De testrunner is afgebroken met signaal ${signaal}. Er is geen uitslag.`]);
    process.exit(1);
  }

  // Bij een gefilterde run staat de uitslag in de deelmeting; de volledige
  // meting is met opzet niet aangeraakt.
  const bestand = GEFILTERD ? DEELMETING : METING;

  if (!existsSync(bestand)) {
    fout([
      `De testrunner heeft geen ${basename(bestand)} weggeschreven.`,
      'Dat betekent dat hij niet tot het einde is gekomen; de uitslag is onbekend.',
      `Exitcode van vitest zelf: ${vitestCode}.`,
    ]);
    process.exit(1);
  }

  let meting;
  try {
    meting = JSON.parse(readFileSync(bestand, 'utf8'));
  } catch (oorzaak) {
    fout([`${basename(bestand)} is onleesbaar:`, String(oorzaak)]);
    process.exit(1);
  }

  const { tests = 0, files = 0, passed = 0, failed = 0, skipped = 0 } = meting;
  const problemen = [];
  if (failed > 0) problemen.push(`${failed} test(s) gefaald`);
  if (skipped > 0) {
    problemen.push(
      `${skipped} test(s) overgeslagen — stil overslaan telt hier als falen. ` +
        'Draait er een database? Zie apps/server/test/global-postgres.ts.',
    );
  }
  if (tests === 0) problemen.push('geen enkele test verzameld');

  if (problemen.length > 0) {
    fout([
      ...problemen,
      '',
      `Gemeten: ${passed} geslaagd, ${failed} gefaald, ${skipped} overgeslagen (${tests} in ${files} bestanden).`,
      vitestCode === 0
        ? 'Let op: vitest zelf eindigde met exitcode 0. Dat is precies waarom dit script bestaat.'
        : `Exitcode van vitest zelf: ${vitestCode}.`,
    ]);
    process.exit(1);
  }

  // De eigen code van vitest telt nog steeds mee: hij vangt dingen die buiten
  // de tests omvallen en die de meting dus niet ziet.
  process.exit(vitestCode ?? 0);
});
