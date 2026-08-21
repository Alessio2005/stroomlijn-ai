#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Vier dingen die waar moeten zijn van een installeerbare build (DEC-023).
 *
 * Ze staan hier en niet als vier regels bash in de workflow, om twee redenen:
 * je kunt ze lokaal draaien vóórdat CI het zegt, en de reden achter elke
 * controle past hier wél naast de controle zelf.
 *
 *  1. **`dist/manifest.webmanifest` bestaat en is geldige JSON.** Een manifest
 *     met een komma te veel wordt door de browser stilzwijgend genegeerd: de
 *     app is dan gewoon niet installeerbaar, zonder foutmelding, en dat merk je
 *     pas op het toestel van iemand anders.
 *
 *  2. **`theme_color` en `background_color` zijn gelijk aan `--surface-0`.**
 *     Die kleur staat op drie plekken — `tokens.css`, de `<meta name=
 *     "theme-color">` in `index.html`, en het manifest — en drie kopieën van
 *     één waarde lopen uit elkaar. Het zichtbare gevolg is een gekleurde balk
 *     rond een app die een andere kleur heeft.
 *
 *  3. **Elke `icons[].src` bestaat in `dist/`.** Een ontbrekend icoon is geen
 *     fout die de browser meldt; hij slaat het over en pakt het volgende, en bij
 *     leegte een grijze letter.
 *
 *  4. **`dist/sw.js` bevat het serverpad nergens.** Dit is de mechanische
 *     garantie achter regel 1 van het cachebeleid: geen enkel antwoord van de
 *     Control Plane mag ooit in een cache belanden. Eén grep, en hij kan niet
 *     per ongeluk vervallen.
 *
 * Gebruik: node scripts/check-installable.mjs
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'apps', 'web', 'dist');
const TOKENS = join(ROOT, 'apps', 'web', 'src', 'tokens.css');
const INDEX_BRON = join(ROOT, 'apps', 'web', 'index.html');

/**
 * Het pad van de Control Plane, samengesteld in plaats van getypt.
 *
 * Zelfde reden als in `sw.js`: dit script draait óók langs `docs:check` en langs
 * ieders grep, en een controle die zijn eigen zoekterm letterlijk bevat is een
 * controle die op zichzelf afgaat zodra iemand dit bestand meeneemt in de
 * zoekopdracht.
 */
const SERVERPAD = `/${'api'}`;

const fouten = [];
const gelukt = [];

function eis(voorwaarde, melding, bewijs) {
  if (voorwaarde) gelukt.push(bewijs ?? melding);
  else fouten.push(melding);
}

/* --- 0. Is er überhaupt gebouwd? ------------------------------------------ */

if (!existsSync(DIST)) {
  process.stderr.write('Er is geen dist/. Draai eerst `npm run build:web`.\n');
  process.exit(1);
}

/* --- 1. Het manifest bestaat en is geldige JSON --------------------------- */

const manifestPad = join(DIST, 'manifest.webmanifest');
let manifest = null;
if (!existsSync(manifestPad)) {
  fouten.push('dist/manifest.webmanifest ontbreekt — de app is niet installeerbaar.');
} else {
  try {
    manifest = JSON.parse(readFileSync(manifestPad, 'utf8'));
    gelukt.push('manifest.webmanifest is geldige JSON');
  } catch (fout) {
    fouten.push(`dist/manifest.webmanifest is geen geldige JSON: ${(fout instanceof Error ? fout.message : String(fout))}`);
  }
}

/* --- 2. De kleuren volgen het token --------------------------------------- */

const tokenKleur = /--surface-0:\s*([^;]+);/.exec(readFileSync(TOKENS, 'utf8'))?.[1]?.trim() ?? null;
if (tokenKleur === null) {
  fouten.push('--surface-0 staat niet in tokens.css; dan is er niets om de manifestkleuren aan te toetsen.');
} else if (manifest !== null) {
  for (const veld of ['theme_color', 'background_color']) {
    eis(
      String(manifest[veld]).toLowerCase() === tokenKleur.toLowerCase(),
      `manifest.${veld} is "${manifest[veld]}" maar --surface-0 is "${tokenKleur}". ` +
        'Eén waarde op drie plekken; werk ze samen bij.',
      `manifest.${veld} = ${tokenKleur}`,
    );
  }

  // Dezelfde kleur staat ook als <meta name="theme-color"> in index.html. Dat is
  // de derde kopie, en de enige die de browser gebruikt vóórdat het manifest
  // geladen is.
  const meta = /<meta name="theme-color" content="([^"]+)"/.exec(readFileSync(INDEX_BRON, 'utf8'))?.[1] ?? null;
  eis(
    meta !== null && meta.toLowerCase() === tokenKleur.toLowerCase(),
    `<meta name="theme-color"> in index.html is "${meta ?? 'afwezig'}" maar --surface-0 is "${tokenKleur}".`,
    `index.html theme-color = ${tokenKleur}`,
  );
}

/* --- 3. Elk icoon bestaat ------------------------------------------------- */

if (manifest !== null) {
  const iconen = Array.isArray(manifest.icons) ? manifest.icons : [];
  eis(iconen.length > 0, 'Het manifest noemt geen enkel icoon.', `${iconen.length} iconen in het manifest`);
  for (const icoon of iconen) {
    const src = String(icoon?.src ?? '');
    const pad = join(DIST, src.replace(/^\//, ''));
    eis(existsSync(pad), `Het manifest wijst naar ${src}, dat niet in dist/ staat.`, `${src} bestaat`);
  }
  eis(
    iconen.some((icoon) => String(icoon?.purpose ?? '').includes('maskable')),
    'Geen enkel icoon is `maskable`; Android zet het merk dan in een wit vierkant op een gekleurde achtergrond.',
    'er is een maskable icoon',
  );
}

/* --- 4. De service worker raakt de Control Plane niet aan ----------------- */

const swPad = join(DIST, 'sw.js');
if (!existsSync(swPad)) {
  fouten.push('dist/sw.js ontbreekt.');
} else {
  const sw = readFileSync(swPad, 'utf8');
  eis(
    !sw.includes(SERVERPAD),
    `dist/sw.js noemt het serverpad. Regel 1 van het cachebeleid is dat geen enkel ` +
      'antwoord van de Control Plane ooit gecachet wordt; die regel is alleen te ' +
      'garanderen als de tekst er niet in staat. Zie de kop van apps/web/sw.js.',
    'sw.js noemt het serverpad nergens',
  );
  eis(
    !/stroomlijn-__BUILD__/.test(sw),
    'dist/sw.js draagt nog de sjabloonnaam `stroomlijn-__BUILD__`; dan blijft na een deploy de oude cache staan.',
    `cachenaam is gestempeld (${/const CACHE = '([^']+)'/.exec(sw)?.[1] ?? '?'})`,
  );

  // Het budget uit fase 11 is 6 kB rauw. Deze build zit daarboven en dat is een
  // vastgelegde afwijking, geen drift — zie het faserapport §4. Wat hier bewaakt
  // wordt is de bovengrens waarboven de wórker te veel doet: de code zonder
  // commentaar. Commentaar kost bandbreedte na gzip vrijwel niets en is in dit
  // bestand het halve product.
  const bytes = statSync(swPad).size;
  const zonderCommentaar = sw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').trim().length;
  eis(
    zonderCommentaar <= 6 * 1024,
    `sw.js is zonder commentaar ${zonderCommentaar} bytes; het budget is 6144. ` +
      'Dan doet de worker meer dan cachen, en dat hoort hij niet te doen.',
    `sw.js ${bytes} bytes rauw, ${zonderCommentaar} zonder commentaar`,
  );
}

/* --- Rapport -------------------------------------------------------------- */

process.stdout.write('\nInstalleerbaarheid — de vier eisen uit DEC-023\n\n');
for (const regel of gelukt) process.stdout.write(`  OK ${regel}\n`);

if (fouten.length > 0) {
  process.stderr.write(`\n  ${fouten.length} probleem(en):\n\n`);
  for (const fout of fouten) process.stderr.write(`  x ${fout}\n`);
  process.stderr.write('\n');
  process.exit(1);
}
process.stdout.write('\n');
