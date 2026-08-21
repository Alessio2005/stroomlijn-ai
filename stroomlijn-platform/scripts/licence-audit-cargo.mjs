#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isToegestaan, TOEGESTAAN_MET_VERPLICHTING } from './licence-audit.mjs';

/**
 * Mag dit product verkocht worden — nu ook de Rust-kant.
 *
 * ============================================================================
 * WAAROM DIT ER APART BIJ KOMT
 * ============================================================================
 *
 * `licence-audit.mjs` loopt `node_modules` af. Dat was genoeg tot
 * [DEC-026](../../docs/00_meta/decisions.md#dec-026) een Tauri-schil toestond,
 * en die brengt een paar honderd crates mee die geen enkele npm-scan ziet.
 *
 * De regel eronder verandert niet en staat in `AGENTS.md`: **een licentie die
 * verkoop beperkt is een blokkade op het verdienmodel, geen reviewopmerking.**
 * Die regel stopt niet bij een taalgrens. Een repository die zijn JavaScript
 * nauwkeurig audit en zijn Rust helemaal niet, controleert het makkelijke deel.
 *
 * Dezelfde allowlist, geïmporteerd en niet gekopieerd: twee lijsten lopen uiteen
 * op de dag dat iemand er één uitbreidt.
 *
 * ============================================================================
 * WAAROM DIT HARD FAALT ALS CARGO ONTBREEKT
 * ============================================================================
 *
 * Omdat de crates dan niet gecontroleerd zijn, en "niet gecontroleerd" mag niet
 * op groen uitkomen. Dat is dezelfde redenering als bij de contractcontroles:
 * een controle die stilzwijgend degradeert naar "gevalideerd tegen niets" is
 * gevaarlijker dan geen controle, want hij stelt gerust.
 *
 * Wie bewust zonder Rust werkt — de meeste dagen, want de schil verandert
 * zelden — draait `--zonder-cargo`. Dat staat dan in de uitvoer, en dat is het
 * verschil tussen een overgeslagen controle en een verzwegen controle.
 *
 * Gebruik:
 *   node scripts/licence-audit-cargo.mjs
 *   node scripts/licence-audit-cargo.mjs --zonder-cargo
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = join(ROOT, 'apps', 'desktop', 'src-tauri', 'Cargo.toml');

/**
 * `cargo metadata` en niet `Cargo.lock` uitlezen.
 *
 * Het lockbestand kent namen en versies maar geen licenties; die staan in de
 * `Cargo.toml` van elke crate in de registrycache. Dat zelf uitzoeken betekent
 * een padconventie van de registry hardcoderen, en die verandert (de
 * sparse-index-overgang deed dat al een keer). `cargo metadata` levert het als
 * JSON, en cargo weet zelf waar zijn spullen staan.
 */
function metadata() {
  const uit = spawnSync(
    'cargo',
    ['metadata', '--format-version', '1', '--manifest-path', MANIFEST, '--filter-platform', process.platform === 'win32' ? 'x86_64-pc-windows-msvc' : 'x86_64-unknown-linux-gnu'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );

  if (uit.error !== undefined && uit.error !== null) return { fout: String(uit.error) };
  if (uit.status !== 0) return { fout: (uit.stderr || uit.stdout || '').trim().slice(0, 400) };
  try {
    return { data: JSON.parse(uit.stdout) };
  } catch (oorzaak) {
    return { fout: `cargo metadata leverde geen JSON: ${String(oorzaak)}` };
  }
}

function main() {
  if (!existsSync(MANIFEST)) {
    process.stdout.write('\nGeen Rust-project gevonden — niets te controleren aan de Cargo-kant.\n\n');
    return;
  }

  if (process.argv.includes('--zonder-cargo')) {
    process.stdout.write(
      '\nCargo-licenties OVERGESLAGEN (--zonder-cargo).\n' +
        '  De Rust-afhankelijkheden van de desktopschil zijn NIET gecontroleerd.\n' +
        '  Dit mag lokaal; in CI hoort deze vlag er niet te staan.\n\n',
    );
    return;
  }

  const { data, fout } = metadata();
  if (fout !== undefined) {
    process.stderr.write(
      `\nDe Cargo-licenties konden niet gecontroleerd worden.\n\n  ${fout}\n\n` +
        '  Dit is geen groene uitslag. De desktopschil sleept een paar honderd crates mee\n' +
        '  en die zijn nu ongecontroleerd. Installeer Rust (https://rustup.rs) of draai\n' +
        '  bewust met --zonder-cargo, zodat het in de uitvoer staat.\n\n',
    );
    process.exit(1);
  }

  /** @type {{naam: string, versie: string, licentie: string}[]} */
  const crates = [];
  for (const pakket of data.packages ?? []) {
    // Onze eigen crate hoeft niet op een allowlist te staan; hij ís het product.
    if (pakket.name === 'stroomlijn-desktop') continue;
    crates.push({
      naam: pakket.name,
      versie: pakket.version,
      // Een crate zonder `license` maar mét `license-file` is niet automatisch
      // fout, maar wel iets om naar te kijken. `onbekend` valt buiten de
      // allowlist en komt dus bovendrijven.
      licentie: (pakket.license ?? (pakket.license_file ? 'licentiebestand' : 'onbekend')).trim(),
    });
  }

  if (crates.length === 0) {
    process.stderr.write(
      '\nGeen crates gevonden. Dat kan niet kloppen voor een Tauri-project.\n' +
        'Een lege scan is geen groene uitslag.\n\n',
    );
    process.exit(1);
  }

  /** @type {Map<string, number>} */
  const histogram = new Map();
  const overtredingen = [];
  for (const crate of crates) {
    histogram.set(crate.licentie, (histogram.get(crate.licentie) ?? 0) + 1);
    if (!isToegestaan(crate.licentie)) overtredingen.push(crate);
  }

  const gesorteerd = [...histogram.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
  process.stdout.write(`\nCargo-licentiescan — ${crates.length} crates\n\n`);
  for (const [licentie, aantal] of gesorteerd) {
    process.stdout.write(`  ${isToegestaan(licentie) ? ' ' : '!'} ${String(aantal).padStart(4)}  ${licentie}\n`);
  }

  if (overtredingen.length > 0) {
    process.stderr.write(`\nGEBLOKKEERD — ${overtredingen.length} crate(s) buiten de allowlist:\n\n`);
    for (const crate of overtredingen) {
      process.stderr.write(`  ${crate.naam}@${crate.versie}  ${crate.licentie}\n`);
    }
    process.stderr.write(
      '\nDezelfde regel als aan de npm-kant: een licentie die verkoop of herdistributie\n' +
        'beperkt, hoort niet in een product dat verkocht wordt. Vervang de crate, of voeg\n' +
        'de licentie toe aan de allowlist in scripts/licence-audit.mjs mét de reden.\n\n',
    );
    process.exit(1);
  }

  /**
   * De verplichtingen, elke run opnieuw.
   *
   * MPL-2.0 mag, maar niet gratis: het is copyleft per bestand, en de
   * voorwaarde waaronder het mag — wij wijzigen die crates niet — is precies
   * het soort afspraak dat vergeten wordt zodra hij één keer in een document
   * staat en nergens meer verschijnt. Hij verschijnt dus in elk buildlog.
   */
  const metVerplichting = crates.filter((c) => TOEGESTAAN_MET_VERPLICHTING.has(c.licentie));
  if (metVerplichting.length > 0) {
    process.stdout.write('\n  Toegestaan, mét een verplichting:\n\n');
    /** @type {Map<string, string[]>} */
    const perLicentie = new Map();
    for (const crate of metVerplichting) {
      const lijst = perLicentie.get(crate.licentie) ?? [];
      lijst.push(`${crate.naam}@${crate.versie}`);
      perLicentie.set(crate.licentie, lijst);
    }
    for (const [licentie, namen] of perLicentie) {
      process.stdout.write(`  · ${licentie} — ${TOEGESTAAN_MET_VERPLICHTING.get(licentie) ?? ''}\n`);
      process.stdout.write(`    ${namen.join(', ')}\n`);
    }
  }

  process.stdout.write('\n  Geen enkele restrictieve of copyleft-licentie in de Rust-boom.\n\n');
}

main();
