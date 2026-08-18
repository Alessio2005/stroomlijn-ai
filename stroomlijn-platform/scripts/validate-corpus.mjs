#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Het corpus, in mensentaal.
 *
 * De tests in `packages/finance/test/corpus.test.ts` zeggen groen of rood. Dat
 * is genoeg voor een build en te weinig voor een founder die moet beslissen of
 * hij dit aan een klant durft aan te bieden. Die wil één scherm zien met: wat is
 * er verwerkt, wat is er afgeletterd, wat ging naar een mens, en — de enige
 * regel die er echt toe doet — **hoeveel geld kan het systeem niet verklaren.**
 *
 * Dat laatste getal hoort exact EUR 0,00 te zijn. Niet ongeveer nul, niet binnen
 * een cent. Geld dat de engine niet kan plaatsen is het gevaarlijkste defect dat
 * dit product kan hebben: een verkeerde match valt vroeg of laat op, een
 * verdwenen bedrag niet.
 *
 * Gebruik:
 *   node scripts/validate-corpus.mjs
 *   npm run test:corpus     (draait de tests én dit rapport)
 *
 * Exitcode 1 zodra er iets onverklaard is. Dan is de build rood en hoort dat zo.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Geld in Nederlandse notatie.
 *
 * Bewust met integer-rekenwerk: dit rapport gaat over het niet-verdwijnen van
 * centen, dus het zou merkwaardig zijn om er een float voor te gebruiken.
 */
function euro(minorUnits) {
  const negatief = minorUnits < 0;
  const absoluut = Math.abs(minorUnits);
  const heel = Math.floor(absoluut / 100);
  const centen = String(absoluut % 100).padStart(2, '0');
  const metPunten = String(heel).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negatief ? '-' : ''}€${metPunten},${centen}`;
}

function pad(text, breedte) {
  return String(text).padEnd(breedte, ' ');
}

function padStart(text, breedte) {
  return String(text).padStart(breedte, ' ');
}

/**
 * Het corpus draaien.
 *
 * In een apart proces met tsx als loader, omdat de generator en de uitvoerlogica in
 * TypeScript staan en bij de tests horen. Dit script is de presentatielaag en
 * hoort geen tweede implementatie van de berekening te bevatten -- dan zou het
 * kunnen afwijken van wat de tests toetsen, en dan bewijst het niets.
 */
function draaiCorpus() {
  const entry = join(ROOT, 'packages', 'finance', 'test', 'corpus', 'emit.ts');
  // Node zelf aanroepen met tsx als loader, niet via `npx`. Dat scheelt een
  // shell-laag die op Windows een `.cmd` moet uitpakken en daar stil op faalt.
  const resultaat = spawnSync(process.execPath, ['--import', 'tsx', entry], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });

  if (resultaat.status !== 0) {
    process.stderr.write(`Het corpus kon niet gedraaid worden:
${resultaat.stderr ?? ''}
`);
    process.exit(1);
  }

  const merk = (resultaat.stdout ?? '').lastIndexOf('---JSON---');
  if (merk === -1) {
    process.stderr.write(`Onverwachte uitvoer van het corpus:
${resultaat.stdout}
`);
    process.exit(1);
  }
  return JSON.parse(resultaat.stdout.slice(merk + '---JSON---'.length));
}

function main() {
  const uitkomsten = draaiCorpus();

  const totaal = { settlement: 0, bruto: 0, kosten: 0, gematcht: 0, ongematcht: 0 };
  const perScenario = new Map();
  const afwijkingen = [];

  for (const uitkomst of uitkomsten) {
    totaal.settlement += uitkomst.totals.settlement;
    totaal.bruto += uitkomst.totals.grossPayments;
    totaal.kosten += uitkomst.totals.fees;
    totaal.gematcht += uitkomst.totals.matched;
    totaal.ongematcht += uitkomst.totals.unmatched;

    const regel = perScenario.get(uitkomst.scenario) ?? {
      gevallen: 0,
      betalingen: 0,
      gematcht: 0,
      naarMens: 0,
      bedrag: 0,
    };
    regel.gevallen += 1;
    regel.betalingen += uitkomst.betalingen;
    regel.bedrag += uitkomst.totals.grossPayments;
    for (const resultaat of uitkomst.results) {
      // Alleen `exact` is klaar; al het andere gaat naar een mens. Zie de
      // toelichting in packages/finance/test/corpus/run.ts.
      if (resultaat.tier === 'exact') regel.gematcht += 1;
      else regel.naarMens += 1;
    }
    perScenario.set(uitkomst.scenario, regel);

    // De invariant, per geval. Faalt hij hier, dan is de seed genoeg om het
    // geval na te bouwen -- dat is de hele reden dat de generator deterministisch is.
    const verschil =
      uitkomst.totals.matched + uitkomst.totals.unmatched + uitkomst.totals.fees - uitkomst.totals.settlement;
    if (verschil !== 0) {
      afwijkingen.push({ seed: uitkomst.seed, scenario: uitkomst.scenario, verschil });
    }
  }

  const gematchteBetalingen = [...perScenario.values()].reduce((som, regel) => som + regel.gematcht, 0);
  const naarMens = [...perScenario.values()].reduce((som, regel) => som + regel.naarMens, 0);

  process.stdout.write(`\nValidatiecorpus — ${uitkomsten.length} uitbetalingen verwerkt\n\n`);

  process.stdout.write(
    `  ${pad('scenario', 26)}${padStart('gevallen', 9)}${padStart('betalingen', 12)}` +
      `${padStart('afgeletterd', 13)}${padStart('naar mens', 11)}${padStart('bedrag', 16)}\n`,
  );
  process.stdout.write(`  ${'-'.repeat(85)}\n`);
  for (const [scenario, regel] of [...perScenario.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'))) {
    process.stdout.write(
      `  ${pad(scenario, 26)}${padStart(regel.gevallen, 9)}${padStart(regel.betalingen, 12)}` +
        `${padStart(regel.gematcht, 13)}${padStart(regel.naarMens, 11)}${padStart(euro(regel.bedrag), 16)}\n`,
    );
  }

  process.stdout.write(`\n  ✓ ${uitkomsten.length} uitbetalingen verwerkt\n`);
  process.stdout.write(`  ✓ ${gematchteBetalingen} betalingen afgeletterd\n`);
  process.stdout.write(
    `  ✓ ${naarMens} betalingen naar de goedkeuringswachtrij (correct: die vragen om een mens)\n`,
  );

  const onverklaard = totaal.gematcht + totaal.ongematcht + totaal.kosten - totaal.settlement;

  process.stdout.write(
    `\n  Totaal in ${euro(totaal.settlement)}  ·  afgeletterd ${euro(totaal.gematcht)}` +
      `  ·  open ${euro(totaal.ongematcht)}  ·  kosten ${euro(totaal.kosten)}` +
      `  ·  onverklaard ${euro(onverklaard)}\n\n`,
  );

  if (afwijkingen.length > 0 || onverklaard !== 0) {
    process.stderr.write(`  ✗ ER IS GELD DAT HET SYSTEEM NIET KAN VERKLAREN.\n\n`);
    for (const afwijking of afwijkingen.slice(0, 20)) {
      process.stderr.write(
        `      ${pad(afwijking.scenario, 26)} seed ${afwijking.seed}  verschil ${euro(afwijking.verschil)}\n`,
      );
    }
    process.stderr.write(
      `\n  Elk geval is uit zijn seed na te bouwen:\n\n` +
        `      buildCase('<scenario>', <seed>)\n\n` +
        `  Dit is geen afrondingsverschil om weg te configureren. Het is het\n` +
        `  gevaarlijkste defect dat dit product kan hebben.\n\n`,
    );
    process.exit(1);
  }

  process.stdout.write(`  ✓ onverklaard is exact ${euro(0)} — elke cent is toegewezen\n\n`);
  process.stdout.write(
    `  Let op: dit bewijst dat de matchingregels kloppen op invoer met de\n` +
      `  gedocumenteerde vorm van Mollie. Het bewijst niet dat Mollie's echte\n` +
      `  uitvoer daaraan voldoet, en het vervangt de eerste begeleide run met\n` +
      `  echte gegevens niet. Zie docs/04_testing/first_end_to_end_run.md.\n\n`,
  );
}

main();
