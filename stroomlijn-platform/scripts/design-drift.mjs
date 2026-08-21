#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Wat site en dashboard delen, en wat ze bewust niet meer delen.
 *
 * De twee projecten delen geen code — dat staat in de beschrijving van beide
 * package.json's en het is een goede keuze: een marketingsite en een ingelogd
 * dashboard horen niet aan dezelfde build vast te zitten. De prijs is dat een
 * handvol waarden op twee plekken staat. Dit script vergelijkt die.
 *
 * ------------------------------------------------------------------
 * Fase 10 — de lijst is korter geworden, en dat is een keuze
 *
 * Tot fase 9 stonden hier twaalf waarden, waaronder de vlakken en de
 * tekstkleuren: het dashboard wás het donkere vlak van de site, tot op de hex.
 * Fase 10 haalt dat uit elkaar. Het dashboard is een werkbank met tabellen,
 * bedragen en beslissingen, en dat werk leest op licht; de site is een
 * verhaal, en dat leest op inkt.
 *
 * Wat dan nog wél gedeeld hoort te zijn, is precies wat je op beide plekken
 * hérkent zonder erover na te denken:
 *
 *   1. de twee lettertypen — dezelfde bestanden, byte voor byte;
 *   2. de bewegingscurve;
 *   3. het merk — `favicon.svg`, ook byte voor byte (fase 11).
 *
 * Punt 3 heeft dezelfde aanleiding als punt 1 en verdient dezelfde behandeling.
 * Het dashboard had tot 2026-08-20 helemaal geen icoon; de iconenset is sindsdien
 * afgeleid uit de favicon van de site (`scripts/build-icons.mjs`). Eén bedrijf,
 * één merk. Wie het merk op de site vernieuwt en dit bestand niet, heeft twee
 * merken — en dat merk je pas op iemands beginscherm.
 *
 * De rest staat als bewuste afwijking onderaan dit script en in
 * docs/03_product/design_system.md. Die worden hier niet afgedwongen — een
 * script dat ongelijkheid eist, staat een latere keuze in de weg — maar ze
 * worden wél opgesomd, zodat niemand kan volhouden dat hij het niet wist.
 *
 * Gebruik: node scripts/design-drift.mjs
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const SITE = join(REPO, 'stroomlijn-website', 'client', 'src', 'index.css');
const APP = join(ROOT, 'apps', 'web', 'src', 'tokens.css');
const SITE_FONTS = join(REPO, 'stroomlijn-website', 'client', 'public', 'fonts');
const APP_FONTS = join(ROOT, 'apps', 'web', 'public', 'fonts');

/** [token op de site, token in het dashboard, waarom het hetzelfde hoort te zijn] */
const GEDEELD = [['ease-out', 'ease-out', 'de bewegingscurve — beide projecten bewegen op dezelfde manier']];

/**
 * De lettertypen zijn de kern van wat overblijft.
 *
 * Ze staan bewust als kopie in beide projecten en niet in een gedeeld pakket.
 * Dat werkt alleen zolang het écht dezelfde bestanden zijn: een site op
 * Manrope 8.0 naast een dashboard op 7.2 valt onmiddellijk op, en niemand die
 * één van de twee vervangt zal eraan denken de ander bij te werken.
 */
const LETTERTYPEN = ['manrope-latin.woff2', 'dm-sans-latin.woff2'];

/**
 * Bestanden die op beide plekken identiek horen te zijn, buiten de fonts-map.
 *
 * `[pad op de site, pad in het dashboard, waarom]`. Nu alleen het merk. Groeit
 * deze lijst, dan is dat een signaal dat de twee projecten tóch code gaan delen
 * en dan is een pakket goedkoper dan een vergelijking.
 */
const GEDEELDE_BESTANDEN = [
  [
    join(REPO, 'stroomlijn-website', 'client', 'public', 'favicon.svg'),
    join(ROOT, 'apps', 'web', 'public', 'favicon.svg'),
    'favicon.svg — het merk. De iconenset van het dashboard wordt hieruit afgeleid; draai `node scripts/build-icons.mjs`',
  ],
];

/**
 * Wat sinds fase 10 uit elkaar loopt, met de reden erbij. Puur informatief:
 * dit wordt afgedrukt, niet afgedwongen.
 */
const BEWUST_ANDERS = [
  ['ink → surface-0', 'het canvas is papier geworden; een werkbank met tabellen leest op licht'],
  ['silver → text-1', 'donkere tekst op licht, gemeten op 16,8:1'],
  ['green-soft → accent', 'het dashboard heeft een interactiekleur nodig die de site niet kent'],
  ['radius 4px → 10/16px', 'een licht vlak zonder ronding leest als tabelcel, niet als kaart'],
  ['focus groen → focus blauw', 'de focusring volgt de interactiekleur van het dashboard'],
];

function tokens(pad) {
  const gevonden = new Map();
  for (const regel of readFileSync(pad, 'utf8').split('\n')) {
    const match = regel.match(/^\s*--([a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (match !== null) gevonden.set(match[1], match[2].trim());
  }
  return gevonden;
}

function hash(pad) {
  return createHash('sha256').update(readFileSync(pad)).digest('hex').slice(0, 16);
}

if (!existsSync(SITE)) {
  process.stdout.write(`Ontwerpdrift — ${SITE} ontbreekt; overgeslagen.\n`);
  process.exit(0);
}

const site = tokens(SITE);
const app = tokens(APP);
const fouten = [];

for (const [siteNaam, appNaam, reden] of GEDEELD) {
  const a = site.get(siteNaam);
  const b = app.get(appNaam);
  if (a === undefined) fouten.push(`--${siteNaam} bestaat niet meer op de site`);
  else if (b === undefined) fouten.push(`--${appNaam} bestaat niet meer in het dashboard`);
  else if (a !== b) fouten.push(`--${siteNaam} (${a}) ≠ --${appNaam} (${b}) — ${reden}`);
}

for (const bestand of LETTERTYPEN) {
  const a = join(SITE_FONTS, bestand);
  const b = join(APP_FONTS, bestand);
  if (!existsSync(a)) fouten.push(`${bestand} ontbreekt op de site`);
  else if (!existsSync(b)) fouten.push(`${bestand} ontbreekt in het dashboard`);
  else if (hash(a) !== hash(b)) {
    fouten.push(`${bestand} verschilt tussen site (${hash(a)}) en dashboard (${hash(b)}) — één van de twee is bijgewerkt`);
  }
}

for (const [siteP, appP, reden] of GEDEELDE_BESTANDEN) {
  if (!existsSync(siteP)) fouten.push(`${reden}: ontbreekt op de site`);
  else if (!existsSync(appP)) fouten.push(`${reden}: ontbreekt in het dashboard`);
  else if (hash(siteP) !== hash(appP)) {
    fouten.push(`${reden}: verschilt (site ${hash(siteP)}, dashboard ${hash(appP)})`);
  }
}

if (fouten.length > 0) {
  process.stdout.write(`Ontwerpdrift — ${fouten.length} afwijking(en) tussen site en dashboard\n\n`);
  for (const fout of fouten) process.stdout.write(`  ${fout}\n`);
  process.stdout.write(
    '\nIs dit met opzet? Pas dan de lijst in scripts/design-drift.mjs aan en leg in\n' +
      'docs/03_product/design_system.md uit waarom de twee uiteenlopen.\n',
  );
  process.exit(1);
}

process.stdout.write(
  `Ontwerpdrift — ${GEDEELD.length + LETTERTYPEN.length + GEDEELDE_BESTANDEN.length} gedeelde waarden, geen drift.\n` +
    `${BEWUST_ANDERS.length} waarden lopen sinds fase 10 bewust uiteen:\n`,
);
for (const [wat, reden] of BEWUST_ANDERS) process.stdout.write(`  · ${wat} — ${reden}\n`);
process.stdout.write('Zie docs/03_product/design_system.md §1.\n');
