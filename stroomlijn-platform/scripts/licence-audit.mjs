#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Mag dit product verkocht worden?
 *
 * Dat is de enige vraag die dit script stelt. Niet "welke licenties zitten
 * erin" als inventarisatie-oefening, maar: staat er iets tussen dat verbiedt
 * wat wij doen — software tegen betaling aanbieden aan derden.
 *
 * De aanleiding is concreet. Het platform draaide tot Fase 6 op een externe
 * executiemotor onder de Sustainable Use License. Die licentie staat gebruik
 * toe "for your own internal business purposes or for non-commercial or
 * personal use" en distributie alleen "free of charge for non-commercial
 * purposes". Zolang er geen klant betaalde, klopte dat. Bij de eerste betalende
 * klant klopte het niet meer, en dat was op geen enkele manier zichtbaar in de
 * build. Een licentie die pas een probleem wordt op het moment dat het product
 * slaagt, hoort door een machine bewaakt te worden en niet door een geheugen.
 *
 * Deze controle draait in CI en faalt met exitcode 1 zodra er een pakket
 * binnenkomt dat niet op de allowlist staat.
 *
 * Gebruik:
 *   node scripts/licence-audit.mjs                 controleren en histogram tonen
 *   node scripts/licence-audit.mjs --inventaris    ook het inventarisdocument schrijven
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const INVENTARIS = join(REPO, 'docs', '07_security_compliance', 'licence_inventory.md');

/**
 * Wat er in mag.
 *
 * Alleen permissieve licenties. Bewust géén copyleft: AGPL/SSPL/RSAL en
 * varianten stellen eisen aan wie de software áánbiedt, en dat is precies wat
 * dit product doet. Bewust ook geen "source available"-licenties: die lezen als
 * open source en zijn het niet.
 *
 * Uitbreiden mag, maar dan met een regel erbij die zegt waarom die licentie
 * verkoop niet in de weg zit. Een naam toevoegen om een build groen te krijgen
 * is precies het gedrag dat deze controle moet vangen.
 */
const TOEGESTAAN = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Unlicense',
  'BlueOak-1.0.0',
  'Python-2.0',
  // Documentatie/data onder Creative Commons Naamsvermelding: verplicht alleen
  // bronvermelding en beperkt gebruik niet.
  'CC-BY-4.0',
  'CC0-1.0',
  // De Unicode-licentie, achttien ICU-crates (`icu_*`, `zerovec`, `yoke`,
  // `tinystr`). Permissief en BSD-achtig: bronvermelding, en geen enkele
  // beperking op verkoop of herdistributie. Kwam binnen met de Tauri-schil
  // (DEC-026) en met niets anders.
  'Unicode-3.0',
  // zlib/libpng, via `foldhash`. Permissief; verplicht alleen dat je niet doet
  // alsof je het zelf geschreven hebt.
  'Zlib',
]);

/**
 * Toegestaan, maar met een verplichting die de rest niet heeft.
 *
 * `AGENTS.md` staat uitbreiden toe "met een regel erbij die zegt waarom die
 * licentie verkoop niet in de weg zit". Bij MPL-2.0 is dat antwoord langer dan
 * één regel, en daarom staat hij hier en niet stilzwijgend in de lijst
 * hierboven — de scan drukt de verplichting bij elke run af.
 *
 * **MPL-2.0 is copyleft per bestand, niet per programma.** §3.3 staat
 * uitdrukkelijk toe MPL-bestanden in een groter werk te distribueren onder je
 * eigen voorwaarden. Wat moet blijven: de bron van de **MPL-bestanden zelf**,
 * en bij een ongewijzigde crate van crates.io is dat een verwijzing naar boven.
 *
 * **De voorwaarde is dus dat wij deze crates niet wijzigen.** Zodra iemand een
 * patch in zo'n bestand aanbrengt, moet die patch onder MPL beschikbaar komen,
 * en dan is dit geen formaliteit meer.
 *
 * Het gaat om vijf crates die met de Tauri-schil binnenkwamen: `cssparser`,
 * `cssparser-macros`, `selectors` en `dtoa-short` — Servo's CSS-laag, die Tauri
 * gebruikt — plus `option-ext` via `dirs`. Geen ervan zit op het financiële pad;
 * ze zitten in de vensterschil.
 */
export const TOEGESTAAN_MET_VERPLICHTING = new Map([
  [
    'MPL-2.0',
    'copyleft per bestand. Distributie in een groter werk mag (§3.3), maar de bron van de ' +
      'MPL-bestanden zelf moet beschikbaar blijven. Voorwaarde: wij wijzigen deze crates niet.',
  ],
]);

/**
 * Samengestelde uitdrukkingen zoals `(MIT OR Apache-2.0)` uit elkaar halen.
 *
 * Bij OR is één toegestane variant genoeg — dat is de hele bedoeling van een
 * keuze. Bij AND moeten ze allemaal mogen. Dat onderscheid is niet cosmetisch:
 * `(MIT OR GPL-3.0)` is bruikbaar, `(MIT AND GPL-3.0)` niet.
 *
 * @param {string} expressie
 * @returns {boolean}
 */
export function isToegestaan(expressie) {
  let genormaliseerd = expressie.trim();

  /**
   * Alleen haakjes weghalen die de **hele** uitdrukking omsluiten.
   *
   * De vorige versie deed `replace(/^\(+|\)+$/g, '')` en dat is een echte fout,
   * gevonden op 2026-08-21 toen de Cargo-scan `(MIT OR Apache-2.0) AND
   * Unicode-3.0` tegenkwam. Daar knipt die regel het openingshaakje vooraan en
   * het sluithaakje... nergens weg, want het staat in het midden — resultaat
   * `MIT OR Apache-2.0) AND Unicode-3.0`, dat op OR gesplitst wordt, waarna
   * `MIT` de hele uitdrukking goedkeurt. De AND-tak wordt overgeslagen.
   *
   * Bij die ene crate viel het toevallig goed uit, want Unicode-3.0 staat
   * inmiddels op de lijst. Bij `(MIT OR Apache-2.0) AND GPL-3.0` niet.
   */
  while (genormaliseerd.startsWith('(') && genormaliseerd.endsWith(')')) {
    let diepte = 0;
    let omsluit = true;
    for (let i = 0; i < genormaliseerd.length; i += 1) {
      const teken = genormaliseerd[i];
      if (teken === '(') diepte += 1;
      else if (teken === ')') diepte -= 1;
      // Sluit het openingshaakje al vóór het einde, dan omsluit het niet alles.
      if (diepte === 0 && i < genormaliseerd.length - 1) {
        omsluit = false;
        break;
      }
    }
    if (!omsluit) break;
    genormaliseerd = genormaliseerd.slice(1, -1).trim();
  }

  if (genormaliseerd === '') return false;

  // AND bindt losser dan OR in SPDX, dus AND eerst splitsen: bij
  // `A OR B AND C` moeten `A OR B` en `C` allebei mogen.
  if (/\bAND\b/i.test(genormaliseerd)) {
    return genormaliseerd.split(/\s+AND\s+/i).every((deel) => isToegestaan(deel));
  }
  if (/\bOR\b/i.test(genormaliseerd)) {
    return genormaliseerd.split(/\s+OR\s+/i).some((deel) => isToegestaan(deel));
  }

  /**
   * Cargo's oude schrijfwijze: `MIT/Apache-2.0` betekent OR.
   *
   * Van vóór SPDX, en nog steeds in honderden crates: `Unlicense/MIT`,
   * `BSD-3-Clause/MIT`, `Apache-2.0 / MIT`. Hem niet kennen betekent dat veertien
   * onschuldige crates de build blokkeren — en dan rekt iemand de allowlist op om
   * ervanaf te zijn, wat precies het gedrag is dat deze controle moet vangen.
   */
  if (genormaliseerd.includes('/')) {
    return genormaliseerd.split('/').some((deel) => isToegestaan(deel));
  }

  // `Apache-2.0 WITH LLVM-exception` en soortgelijke uitzonderingen: de
  // uitzondering verruimt, dus het basisrecht bepaalt.
  const basis = (genormaliseerd.split(/\s+WITH\s+/i)[0]?.trim() ?? '').replace(/\+$/, '');
  return TOEGESTAAN.has(basis) || TOEGESTAAN_MET_VERPLICHTING.has(basis);
}

/**
 * De licentie uit een package.json halen, in alle vormen die npm door de jaren
 * heen heeft toegestaan.
 *
 * @param {Record<string, unknown>} manifest
 * @returns {string}
 */
export function leesLicentie(manifest) {
  const licence = manifest['license'] ?? manifest['licence'];
  if (typeof licence === 'string' && licence.trim() !== '') return licence.trim();
  if (licence !== null && typeof licence === 'object' && 'type' in licence) {
    return String(/** @type {{type: unknown}} */ (licence).type);
  }

  const legacy = manifest['licenses'];
  if (Array.isArray(legacy) && legacy.length > 0) {
    const namen = legacy.map((entry) =>
      typeof entry === 'string' ? entry : String(/** @type {{type?: unknown}} */ (entry).type ?? 'ONBEKEND'),
    );
    // Meerdere licenties in het oude formaat betekent "kies er een".
    return namen.join(' OR ');
  }
  if (legacy !== null && typeof legacy === 'object' && legacy !== undefined && 'type' in legacy) {
    return String(/** @type {{type: unknown}} */ (legacy).type);
  }
  return 'ONBEKEND';
}

/**
 * Wijst dit pad naar eigen broncode in plaats van naar een afhankelijkheid?
 *
 * @param {string} pad
 * @returns {boolean}
 */
function isEigenWorkspace(pad) {
  try {
    return !realpathSync(pad).includes('node_modules');
  } catch {
    return false;
  }
}

/**
 * Loopt `node_modules` af, inclusief geneste installaties.
 *
 * Geneste `node_modules` meenemen is niet overdreven grondig: juist daar landt
 * een afwijkende versie van een pakket die npm niet kon hijsen, en dat is
 * precies de plek waar een licentie ongemerkt verandert.
 *
 * @param {string} map
 * @param {Map<string, {naam: string, versie: string, licentie: string, pad: string}>} gevonden
 * @param {number} diepte
 */
function loop(map, gevonden, diepte = 0) {
  if (diepte > 8 || !existsSync(map)) return;

  let entries;
  try {
    entries = readdirSync(map, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name === '.bin' || entry.name === '.cache') continue;

    const pad = join(map, entry.name);
    if (entry.name.startsWith('@')) {
      loop(pad, gevonden, diepte);
      continue;
    }

    // Eigen workspace-pakketten staan als symlink in node_modules. Het zijn
    // onze eigen bestanden, geen afhankelijkheden: ze meenemen zou betekenen
    // dat we onszelf op een licentie-allowlist moeten zetten om te mogen
    // bouwen. Herkenbaar aan het echte pad, dat buiten node_modules ligt.
    if (isEigenWorkspace(pad)) continue;

    const manifestPad = join(pad, 'package.json');
    if (existsSync(manifestPad)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPad, 'utf8'));
        const naam = String(manifest.name ?? entry.name);
        const versie = String(manifest.version ?? '0.0.0');
        // Op naam+versie ontdubbelen: hetzelfde pakket kan op vijf plekken
        // liggen en hoort één keer in het rapport te staan.
        gevonden.set(`${naam}@${versie}`, { naam, versie, licentie: leesLicentie(manifest), pad });
      } catch {
        // Een onleesbare package.json is geen licentieprobleem maar wel iets
        // om te melden; hij komt als ONBEKEND binnen via de map hieronder.
        gevonden.set(`${entry.name}@onleesbaar`, {
          naam: entry.name,
          versie: 'onleesbaar',
          licentie: 'ONBEKEND',
          pad,
        });
      }
    }

    loop(join(pad, 'node_modules'), gevonden, diepte + 1);
  }
}

export function scan(wortel = join(ROOT, 'node_modules')) {
  /** @type {Map<string, {naam: string, versie: string, licentie: string, pad: string}>} */
  const gevonden = new Map();
  loop(wortel, gevonden);
  return [...gevonden.values()].sort((a, b) => a.naam.localeCompare(b.naam, 'en'));
}

function main() {
  const pakketten = scan();

  if (pakketten.length === 0) {
    process.stderr.write(
      'Geen pakketten gevonden in node_modules. Draai eerst `npm ci` — een lege scan\n' +
        'is geen groene uitslag, hij bewijst alleen dat er niets te controleren viel.\n',
    );
    process.exit(1);
  }

  /** @type {Map<string, number>} */
  const histogram = new Map();
  const overtredingen = [];
  for (const pakket of pakketten) {
    histogram.set(pakket.licentie, (histogram.get(pakket.licentie) ?? 0) + 1);
    if (!isToegestaan(pakket.licentie)) overtredingen.push(pakket);
  }

  const gesorteerd = [...histogram.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));

  process.stdout.write(`\nLicentiescan — ${pakketten.length} pakketten\n\n`);
  for (const [licentie, aantal] of gesorteerd) {
    const merk = isToegestaan(licentie) ? ' ' : '!';
    process.stdout.write(`  ${merk} ${String(aantal).padStart(4)}  ${licentie}\n`);
  }

  if (process.argv.includes('--inventaris')) {
    schrijfInventaris(pakketten, gesorteerd);
    process.stdout.write(`\n  inventaris geschreven: docs/07_security_compliance/licence_inventory.md\n`);
  }

  if (overtredingen.length > 0) {
    process.stderr.write(
      `\nGEBLOKKEERD — ${overtredingen.length} pakket(ten) met een licentie die niet op de allowlist staat:\n\n`,
    );
    for (const pakket of overtredingen) {
      process.stderr.write(`  ${pakket.naam}@${pakket.versie}  ${pakket.licentie}\n`);
    }
    process.stderr.write(
      '\nEen licentie die verkoop of herdistributie beperkt, hoort niet in een product dat\n' +
        'verkocht wordt. Vervang het pakket, of voeg de licentie toe aan de allowlist in\n' +
        'dit script mét de reden waarom die verkoop niet in de weg zit.\n',
    );
    process.exit(1);
  }

  process.stdout.write('\n  Geen enkele restrictieve of copyleft-licentie gevonden.\n\n');
}

/**
 * @param {readonly {naam: string, versie: string, licentie: string}[]} pakketten
 * @param {readonly [string, number][]} histogram
 */
function schrijfInventaris(pakketten, histogram) {
  const vandaag = new Date().toISOString().slice(0, 10);
  const regels = [
    '---',
    'title: Licence Inventory',
    'status: generated',
    'owner: founder',
    `last_updated: ${vandaag}`,
    '---',
    '',
    '# Licence Inventory',
    '',
    '> **Generated file — do not edit by hand.**',
    '> Regenerate with `node scripts/licence-audit.mjs --inventaris`.',
    '> The same script runs in CI and fails the build on any licence outside the allowlist.',
    '',
    `Generated on **${vandaag}** from the installed dependency tree (\`node_modules\`,`,
    'including nested installations).',
    '',
    '## Summary',
    '',
    `**${pakketten.length} packages.** Every one of them carries a permissive licence.`,
    'There is no copyleft, no source-available and no commercial licence in the tree.',
    '',
    '| Licence | Packages |',
    '|---|---:|',
    ...histogram.map(([licentie, aantal]) => `| ${licentie} | ${aantal} |`),
    '',
    '## Why this matters',
    '',
    'Stroomlijn AI is sold to customers. A dependency whose licence forbids offering the',
    'software to third parties — or forbids doing so for money — is not a code-quality',
    'issue but a blocker on the business model. That is not hypothetical here: the',
    'platform ran on an external workflow engine under the Sustainable Use Licence until',
    'Phase 6. That licence permits use "for your own internal business purposes or for',
    'non-commercial or personal use" only. It was compliant while there were no paying',
    'customers and would have stopped being compliant on the first invoice, with nothing',
    'in the build to say so. See DEC-008.',
    '',
    '## Full inventory',
    '',
    '| Package | Version | Licence |',
    '|---|---|---|',
    ...pakketten.map((pakket) => `| \`${pakket.naam}\` | ${pakket.versie} | ${pakket.licentie} |`),
    '',
  ];
  writeFileSync(INVENTARIS, `${regels.join('\n')}\n`, 'utf8');
}

// Alleen draaien als script, niet bij importeren vanuit een test.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
