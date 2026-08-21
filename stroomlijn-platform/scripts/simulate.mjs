#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * De gesimuleerde begeleide run, in mensentaal.
 *
 * ============================================================================
 * WAT DIT IS
 * ============================================================================
 *
 * `apps/server/test/simulation.test.ts` zegt groen of rood. Dat is genoeg voor
 * CI en te weinig voor een mens: het zegt niet wélke gevallen er langsgekomen
 * zijn, wat er per geval geboekt werd, en — het belangrijkste — wat er níet
 * bewezen is. Dit script drukt dat af.
 *
 * Dezelfde vorm als `validate-corpus.mjs`: de berekening staat op één plek (de
 * test), en dit rapport leest wat die test heeft weggeschreven. Zou het rapport
 * zelf gaan rekenen, dan kunnen test en rapport elkaar tegenspreken zonder dat
 * iemand het merkt — en dan is het rapport het onbetrouwbaarste document in de
 * repository, want het ziet er het meest overtuigend uit.
 *
 * ============================================================================
 * DE LAATSTE SECTIE IS DE BELANGRIJKSTE
 * ============================================================================
 *
 * "Wat dit niet bewijst" staat er niet uit bescheidenheid. Een simulatie die
 * alleen opsomt wat ze kan, laat de lezer aannemen dat de rest ook gedekt is.
 * Deze simulator praat met een server die naar dezelfde specificatie is gebouwd
 * als de code die hij toetst, dus hij kan die specificatie niet tegenspreken.
 * Wat hij bewijst is dat ónze kant klopt op de vorm die Mollie documenteert —
 * niet dat Mollie zich eraan houdt.
 *
 * Gebruik:
 *   npm run simulate      draait de simulatie én dit rapport
 *   node scripts/simulate.mjs --alleen-rapport
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAPPORT = join(ROOT, '.simulatie-rapport.json');

const euro = (centen) =>
  new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(centen / 100);

if (!existsSync(RAPPORT)) {
  process.stderr.write(
    '\nGeen simulatierapport gevonden.\n\n' +
      '  Draai eerst de simulatie:\n' +
      '    npm run simulate\n\n' +
      '  Zonder database slaat die zichzelf over, en dan is er niets te rapporteren.\n' +
      '  Dat is bewust geen groen: een overgeslagen simulatie bewijst niets.\n\n',
  );
  process.exit(1);
}

const rapport = JSON.parse(readFileSync(RAPPORT, 'utf8'));

process.stdout.write(`\nGesimuleerde begeleide run — ${rapport.scenarios.length} scenario's\n`);
process.stdout.write(`${rapport.verzoeken} HTTP-verzoeken over een echte socket, tegen een echte PostgreSQL met RLS\n\n`);

let afwijkingen = 0;
let kostenTotaal = 0;

for (const s of rapport.scenarios) {
  const juist = s.sluit === s.verwachtSluit;
  if (!juist) afwijkingen += 1;
  kostenTotaal += s.kostenCenten;

  const merk = juist ? 'OK' : 'x ';
  const sluitTekst = s.sluit ? 'sluit' : 'sluit NIET';
  process.stdout.write(`  ${merk} ${String(s.scenario).padStart(2)}. ${s.naam}\n`);
  process.stdout.write(
    `        ${euro(s.uitbetaald).padStart(11)} · ${String(s.regels).padStart(2)} regel(s)` +
      ` · ${s.kostenregels} kostenregel(s) ${euro(s.kostenCenten)} · ${sluitTekst}\n`,
  );
  if (!juist) {
    process.stdout.write(`        VERWACHT: ${s.verwachtSluit ? 'sluit' : 'sluit NIET'}\n`);
  }
  process.stdout.write(`        ${s.waarom}\n`);
  if (s.nietBewezen !== null) process.stdout.write(`        ! niet bewezen: ${s.nietBewezen}\n`);
  process.stdout.write('\n');
}

process.stdout.write(`  Kosten geboekt over alle scenario's: ${euro(kostenTotaal)}\n`);

/**
 * De kostenregels zijn geen bijzaak in dit rapport.
 *
 * Tot 2026-08-21 waren ze allemaal €0,00 geweest — Mollie levert de bedragen
 * binnen `periods` met vier decimalen, `parseMoney` weigerde die, en de adapter
 * sloeg de regel over. Dat totaal hierboven is het bedrag dat bij elke echte
 * afrekening zou zijn verdwenen.
 */
if (kostenTotaal === 0) {
  process.stdout.write(
    '\n  x GEEN ENKELE KOSTENREGEL GEBOEKT. Dat is het defect van 2026-08-21 terug:\n' +
      '    Mollie levert de bedragen binnen `periods` met vier decimalen, en als die\n' +
      '    door parseMoney geweigerd worden verdwijnt de hele kostenregel.\n' +
      '    Zie audit.md §fase 13, G-5c.\n',
  );
  afwijkingen += 1;
}

process.stdout.write('\n  Wat deze simulatie NIET bewijst:\n\n');
for (const punt of rapport.nietGedekt) {
  process.stdout.write(`  · ${punt.wat}\n    ${punt.waarom}\n\n`);
}

if (afwijkingen > 0) {
  process.stderr.write(`  ${afwijkingen} scenario('s) week(en) af van de verwachting.\n\n`);
  process.exit(1);
}

process.stdout.write(
  '  Alle scenario’s gedroegen zich zoals vastgelegd.\n\n' +
    '  Let op: dit is een simulatie. De server aan de andere kant is naar dezelfde\n' +
    '  specificatie gebouwd als de code die hij toetst, dus hij kan die specificatie\n' +
    '  niet tegenspreken. De eerste begeleide run met echte gegevens vervangt dit niet.\n' +
    '  Zie docs/04_testing/first_end_to_end_run.md.\n\n',
);
