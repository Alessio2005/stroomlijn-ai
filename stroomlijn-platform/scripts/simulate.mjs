#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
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
 *   npm run simulate                     draait de simulatie én dit rapport
 *   npm run simulate -- --volume 20000   idem, plus de volumemeting op pakketformaat
 *   node scripts/simulate.mjs --alleen-rapport   alleen het rapport van de vorige run
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAPPORT = join(ROOT, '.simulatie-rapport.json');

/**
 * De vlaggen, en waarom ze hier gecontroleerd worden.
 *
 * ============================================================================
 * `--volume` DEED NIETS, EN DAT ZAG NIEMAND
 * ============================================================================
 *
 * Tot 2026-08-22 was `npm run simulate` een ketting in `package.json`: eerst de
 * test, dan dit script als rapporteur. Argumenten kwamen daardoor bij de
 * **rapporteur** terecht, en die negeerde ze. `npm run simulate -- --volume
 * 20000` draaide dus exact dezelfde 500 orders als `npm run simulate`, eindigde
 * met 0, en drukte een rapport af dat er overtuigend uitzag. Het stond als
 * aparte poortstap in het masterprompt en als bewijs in het changelog — voor een
 * meting op pakketformaat die nooit gedraaid heeft.
 *
 * Dezelfde fout als de testtelling van fase 12, één laag hoger: een commando dat
 * lijkt te meten en het niet doet, is erger dan een commando dat ontbreekt,
 * want het geeft een antwoord.
 *
 * Vandaar dat dit script nu de hele run aanstuurt in plaats van er alleen over
 * te rapporteren, en dat een onbekende vlag een **fout** is en geen stilte.
 */
const VLAGGEN = new Set(['--alleen-rapport', '--volume']);
const argumenten = process.argv.slice(2);
let volume;

for (let i = 0; i < argumenten.length; i += 1) {
  const vlag = argumenten[i];
  const ingebouwd = vlag.startsWith('--volume=') ? vlag.slice('--volume='.length) : undefined;
  const naam = ingebouwd === undefined ? vlag : '--volume';

  if (!VLAGGEN.has(naam)) {
    process.stderr.write(
      `\nOnbekende vlag: ${vlag}\n\n` +
        `  Bekend zijn: ${[...VLAGGEN].join(', ')}\n\n` +
        '  Dit is met opzet een fout en geen waarschuwing. Een genegeerde vlag laat\n' +
        '  een commando slagen dat niet gedaan heeft wat erin staat.\n\n',
    );
    process.exit(2);
  }

  if (naam === '--volume') {
    const waarde = ingebouwd ?? argumenten[i + 1];
    if (ingebouwd === undefined) i += 1;
    volume = Number(waarde);
    if (!Number.isInteger(volume) || volume < 1) {
      process.stderr.write(`\n--volume verwacht een positief geheel getal, kreeg "${waarde ?? '(niets)'}"\n\n`);
      process.exit(2);
    }
  }
}

/**
 * De simulatie draaien, tenzij er alleen gerapporteerd hoeft te worden.
 *
 * `--volume` neemt `simulation-volume.test.ts` erbij en zet de omgevingsvariabele
 * die die test leest. Standaard draait die op 500 orders zodat de suite snel
 * blijft; het echte pakketformaat is 20.000 en duurt minuten.
 */
if (!argumenten.includes('--alleen-rapport')) {
  const bestanden = ['apps/server/test/simulation.test.ts'];
  if (volume !== undefined) bestanden.push('apps/server/test/simulation-volume.test.ts');

  const uitkomst = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts', 'run-tests.mjs'), '--project', 'server', ...bestanden],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env:
        volume === undefined
          ? process.env
          : { ...process.env, STROOMLIJN_SIMULATIE_VOLUME: String(volume) },
    },
  );

  if (uitkomst.status !== 0) {
    process.stderr.write('\nDe simulatie zelf is niet groen; er valt niets te rapporteren.\n\n');
    process.exit(uitkomst.status ?? 1);
  }
}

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
