#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * De desktopschil bewaart niets, en dit controleert dat.
 *
 * ============================================================================
 * WAAROM DIT EEN SCRIPT IS EN GEEN TEST
 * ============================================================================
 *
 * Omdat de bewering structureel is en niet gedragsmatig. "De schil slaat geen
 * inloggegevens op" is niet te bewijzen door hem te laten draaien en te kijken
 * of hij het niet doet — afwezigheid van gedrag toon je niet aan met een
 * steekproef. Wat je wél kunt aantonen: **er is geen API waarmee het zou
 * kunnen.**
 *
 * Tauri v2 staat standaard niets toe. Elke mogelijkheid komt uit een plugin in
 * `Cargo.toml` plus een recht in `capabilities/`. Zit er geen opslagplugin in en
 * staat er geen opslagrecht in, dan is er geen pad naar schijf, en dat is een
 * controleerbare uitspraak in plaats van een geruststelling.
 *
 * ============================================================================
 * WAAROM DIT ERTOE DOET
 * ============================================================================
 *
 * De refresh-token verhuisde uit `localStorage` naar een `HttpOnly`-cookie
 * (bevinding G-3). Die verhuizing is niets waard als de schil om het dashboard
 * heen alsnog een eigen kopie op schijf zet — dan hebben we de sleutel van de
 * ene onbeschermde plek naar de andere verplaatst. Het cookie hoort te leven
 * waar de webview hem beheert, en verder nergens.
 *
 * DEC-023 en DEC-026 zeggen hetzelfde over financiële gegevens: niets op het
 * toestel. Dit script bewaakt beide regels met dezelfde controle.
 */

const hier = dirname(fileURLToPath(import.meta.url));
const schil = join(hier, '..', 'apps', 'desktop');

/** Plugins en crates die een weg naar schijf of naar een sleutelbos openen. */
const VERBODEN_CRATES = [
  'tauri-plugin-store',
  'tauri-plugin-fs',
  'tauri-plugin-persisted-scope',
  'tauri-plugin-stronghold',
  'tauri-plugin-sql',
  'tauri-plugin-cache',
  'keyring',
  'directories',
  'rusqlite',
];

/** Rechten die opslag mogelijk maken, hoe onschuldig de naam ook klinkt. */
const VERBODEN_RECHTEN = ['fs:', 'store:', 'stronghold:', 'sql:', 'persisted-scope'];

const fouten = [];
const gemeten = [];

function lees(pad) {
  try {
    return readFileSync(join(schil, pad), 'utf8');
  } catch {
    fouten.push(`${pad} ontbreekt`);
    return '';
  }
}

/* ------------------------------ 1. Cargo.toml ------------------------------ */

const cargo = lees('src-tauri/Cargo.toml');
for (const crate of VERBODEN_CRATES) {
  // Aan het begin van een regel: een crate-naam in een commentaarregel of in
  // een langere naam is geen afhankelijkheid.
  const patroon = new RegExp(`^\\s*${crate.replaceAll('-', '[-_]')}\\s*=`, 'm');
  if (patroon.test(cargo)) fouten.push(`Cargo.toml bevat ${crate}: dat opent een weg naar schijf`);
}

const deps = /\[dependencies\]([\s\S]*?)(?:\n\[|$)/.exec(cargo)?.[1] ?? '';
const namen = [...deps.matchAll(/^\s*([a-z0-9_-]+)\s*=/gm)].map((m) => m[1]);
gemeten.push(`afhankelijkheden: ${namen.length === 0 ? '(geen)' : namen.join(', ')}`);

/*
 * `tauri` mag geen features aan hebben staan die opslag of een inspecteur
 * meebrengen. De schil draait bewust op de kale crate.
 */
const tauriRegel = /^\s*tauri\s*=\s*(.+)$/m.exec(cargo)?.[1] ?? '';
for (const feature of ['devtools', 'protocol-asset']) {
  if (tauriRegel.includes(feature)) fouten.push(`tauri heeft feature "${feature}" aan; dat hoort niet in een releasebuild`);
}

/* ----------------------------- 2. capabilities ----------------------------- */

const capaciteiten = lees('src-tauri/capabilities/default.json');
let rechten = [];
try {
  rechten = (JSON.parse(capaciteiten).permissions ?? []).map(String);
} catch {
  fouten.push('capabilities/default.json is geen geldige JSON');
}
for (const recht of rechten) {
  if (VERBODEN_RECHTEN.some((verboden) => recht.startsWith(verboden))) {
    fouten.push(`capabilities/default.json geeft "${recht}"; dat is een recht om te bewaren`);
  }
}
gemeten.push(`rechten: ${rechten.length === 0 ? '(geen)' : rechten.join(', ')}`);

/* ------------------------------ 3. tauri.conf ------------------------------ */

const conf = lees('src-tauri/tauri.conf.json');
let configuratie = {};
try {
  configuratie = JSON.parse(conf);
} catch {
  fouten.push('tauri.conf.json is geen geldige JSON');
}
if (configuratie.app?.withGlobalTauri === true) {
  fouten.push('withGlobalTauri staat aan: dan kan elke pagina de Tauri-API aanroepen');
}
if (configuratie.app?.security?.assetProtocol?.enable === true) {
  fouten.push('assetProtocol staat aan: dan kan de webview bestanden van schijf laden');
}
if (configuratie.bundle?.createUpdaterArtifacts === true && rechten.every((r) => !r.startsWith('updater:'))) {
  fouten.push('createUpdaterArtifacts staat aan zonder updater-recht: dat levert artefacten op die niets doen');
}

/* -------------------------------- 4. main.rs ------------------------------- */

const bron = lees('src-tauri/src/main.rs');
/*
 * Woorden die er niet in horen. Niet omdat het woord gevaarlijk is, maar omdat
 * de schil geen enkele reden heeft om ze te noemen: hij weet niets van sessies,
 * tokens of opslag, en zodra hij dat wel doet is het ontwerp veranderd zonder
 * dat iemand dit bestand heeft gelezen.
 */
const VERDACHTE_WOORDEN = ['localStorage', 'refresh_token', 'refreshToken', 'set_cookie', 'access_token', 'keyring'];
for (const woord of VERDACHTE_WOORDEN) {
  // Alleen buiten commentaar: de toelichting bovenaan main.rs mag uitleggen
  // waarom de schil geen sessie bewaart, en dat is juist goed.
  const codeRegels = bron
    .split('\n')
    .filter((regel) => !/^\s*(\/\/|\/\*|\*)/.test(regel))
    .join('\n');
  if (codeRegels.includes(woord)) fouten.push(`main.rs noemt "${woord}" in code; de schil hoort van sessies niets te weten`);
}

/* --------------------------------- Uitslag --------------------------------- */

process.stdout.write('\nDesktopschil — bewaart hij iets?\n\n');
for (const regel of gemeten) process.stdout.write(`  · ${regel}\n`);

if (fouten.length > 0) {
  process.stdout.write(`\n  ${fouten.length} probleem(en):\n\n`);
  for (const fout of fouten) process.stdout.write(`  x ${fout}\n`);
  process.stdout.write('\n');
  process.exit(1);
}

process.stdout.write(
  '\n  Geen opslagplugin, geen opslagrecht, geen sessiecode. De refresh-token\n' +
    '  leeft in het HttpOnly-cookie van de webview en nergens anders.\n\n',
);
