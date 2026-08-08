import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Database } from '../db/pool.js';
import { loadEnvFile } from '../env.js';
import { findUncoveredBoxColumns, generateMasterKey, parseMasterKey, rotateMasterKey } from './rotate.js';

loadEnvFile();

/**
 * Sleutelrotatie vanaf de opdrachtregel.
 *
 *   npm run key:check                       controleer dat de huidige sleutel alles opent
 *   npm run key:generate -- --out nieuw.key maak een nieuwe sleutel
 *   npm run key:rotate -- --new-key-file nieuw.key
 *
 * De volgorde die je wilt aanhouden:
 *
 *   1. `key:check` — bewijst dat de huidige sleutel klopt en dat er niets is
 *      wat hij niet kan openen.
 *   2. Maak een back-up. Loopt de rotatie stuk ná de commit door iets
 *      onvoorziens, dan is dat je enige weg terug.
 *   3. `key:generate` en berg de oude sleutel op — nog niet weggooien.
 *   4. `key:rotate`. Alles gebeurt in één transactie, met een controle vóór de
 *      commit; er is geen tussentoestand.
 *   5. Zet de nieuwe sleutel in `apps/server/.env` en herstart het Control Plane.
 *   6. Draai `key:check` opnieuw. Pas als die groen is, mag de oude sleutel weg.
 */

function out(message: string): void {
  process.stdout.write(`${message}\n`);
}

function fail(message: string): never {
  process.stderr.write(`✕ ${message}\n`);
  process.exit(1);
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') fail(`Omgevingsvariabele ${name} ontbreekt`);
  return value;
}

function openDatabase(): Database {
  return new Database({
    databaseUrl: requireEnv('STROOMLIJN_DATABASE_URL'),
    // Rotatie raakt élke tenant en draait dus als eigenaar; de applicatierol
    // zou door RLS niets te zien krijgen. De applicatie-URL is hier alleen
    // nodig omdat de constructor hem vraagt.
    appDatabaseUrl: process.env['STROOMLIJN_APP_DATABASE_URL'] ?? requireEnv('STROOMLIJN_DATABASE_URL'),
    poolSize: 4,
  });
}

async function check(): Promise<void> {
  const key = parseMasterKey(requireEnv('STROOMLIJN_MASTER_KEY'), 'STROOMLIJN_MASTER_KEY');
  const database = openDatabase();
  try {
    const report = await database.withSystem((tx) =>
      // Droogloop met dezelfde sleutel aan beide kanten: dat ontsleutelt alles
      // zonder iets te schrijven. `skipUnreadable` staat hier áán omdat een
      // controle de vólledige lijst problemen moet opleveren, niet alleen de
      // eerste — met één rij per keer repareren is geen diagnose.
      rotateMasterKey(tx, { currentKey: key, nextKey: key, dryRun: true, skipUnreadable: true }),
    );

    for (const entry of report.counts) {
      const suffix = entry.skipped === 0 ? '' : `   (${entry.skipped} onleesbaar)`;
      out(`  ${entry.rotated.toString().padStart(5)}  ${entry.label}${suffix}`);
    }

    if (report.unreadable.length === 0) {
      out(`✓ alle ${report.total} geheim(en) zijn met de huidige master key te openen`);
      return;
    }

    out('');
    out(`✕ ${report.unreadable.length} geheim(en) zijn NIET te openen met de huidige master key:`);
    for (const box of report.unreadable) {
      out(`    ${box.table}.${box.id}  (tenant ${box.tenantId})`);
    }
    out('');
    out('Dat betekent één van twee dingen:');
    out('  • STROOMLIJN_MASTER_KEY is niet de sleutel waarmee deze zijn versleuteld — stop, en zoek de juiste;');
    out('  • of het zijn wezen uit een eerdere sleutel. Die zijn onherstelbaar: laat de klant het');
    out('    betreffende geheim opnieuw instellen en maak de kolom daarna leeg.');
    out('');
    out('Zolang ze er staan, blokkeren ze elke rotatie tenzij je die met --skip-unreadable draait.');
    process.exit(1);
  } catch (error) {
    fail((error as Error).message);
  } finally {
    await database.close();
  }
}

async function generate(): Promise<void> {
  const key = generateMasterKey();
  const target = argument('out');
  if (target === undefined) {
    out('');
    out('Nieuwe master key (zet hem in een wachtwoordmanager, niet in je shell-historie):');
    out('');
    out(`  ${key}`);
    out('');
    out('Beter: draai dit opnieuw met --out <bestand>, dan komt hij niet in beeld.');
    return;
  }
  const path = resolve(target);
  writeFileSync(path, `${key}\n`, { mode: 0o600 });
  out(`✓ nieuwe master key geschreven naar ${path}`);
  out('  Berg hem op en verwijder het bestand zodra hij veilig staat.');
}

async function rotate(): Promise<void> {
  const currentKey = parseMasterKey(requireEnv('STROOMLIJN_MASTER_KEY'), 'STROOMLIJN_MASTER_KEY');

  const fromFile = argument('new-key-file');
  const inline = argument('new-key') ?? process.env['STROOMLIJN_NEW_MASTER_KEY'];
  let nextRaw: string;
  if (fromFile !== undefined) {
    const { readFileSync } = await import('node:fs');
    nextRaw = readFileSync(resolve(fromFile), 'utf8');
  } else if (inline !== undefined) {
    nextRaw = inline;
  } else {
    fail('Geef --new-key-file <bestand>, --new-key <hex> of STROOMLIJN_NEW_MASTER_KEY');
  }

  const nextKey = parseMasterKey(nextRaw, 'De nieuwe master key');
  if (nextKey.equals(currentKey)) fail('De nieuwe sleutel is gelijk aan de huidige; dan valt er niets te roteren');

  const dryRun = process.argv.includes('--dry-run');
  const skipUnreadable = process.argv.includes('--skip-unreadable');
  const database = openDatabase();

  try {
    const report = await database.withSystem((tx) =>
      rotateMasterKey(tx, { currentKey, nextKey, dryRun, skipUnreadable }),
    );

    for (const entry of report.counts) {
      const suffix = entry.skipped === 0 ? '' : `   (${entry.skipped} overgeslagen)`;
      out(`  ${entry.rotated.toString().padStart(5)}  ${entry.label}${suffix}`);
    }

    if (report.unreadable.length > 0) {
      out('');
      out(`! ${report.unreadable.length} geheim(en) overgeslagen — die blijven onbruikbaar:`);
      for (const box of report.unreadable) out(`    ${box.table}.${box.id}  (tenant ${box.tenantId})`);
      out('  Laat de betreffende klanten dit geheim opnieuw instellen.');
    }

    if (report.dryRun) {
      out(`• droogloop: ${report.total} geheim(en) zouden hersleuteld worden. Er is niets gewijzigd.`);
      return;
    }

    out(`✓ ${report.total} geheim(en) hersleuteld en ${report.verified} geverifieerd met de nieuwe sleutel`);
    out('');
    out('Nu nog doen:');
    out('  1. zet de nieuwe sleutel in apps/server/.env als STROOMLIJN_MASTER_KEY');
    out('  2. herstart het Control Plane');
    out('  3. draai `npm run key:check` — pas als die groen is, mag de oude sleutel weg');
  } catch (error) {
    fail((error as Error).message);
  } finally {
    await database.close();
  }
}

async function coverage(): Promise<void> {
  const database = openDatabase();
  try {
    const uncovered = await database.withSystem((tx) => findUncoveredBoxColumns(tx));
    if (uncovered.length === 0) {
      out('✓ elke kolom met versleutelde geheimen staat in BOX_SOURCES');
    } else {
      fail(`Niet gedekt door de rotatie: ${uncovered.join(', ')}`);
    }
  } finally {
    await database.close();
  }
}

const command = process.argv[2];
switch (command) {
  case 'check':
    await check();
    break;
  case 'generate':
    await generate();
    break;
  case 'rotate':
    await rotate();
    break;
  case 'coverage':
    await coverage();
    break;
  default:
    fail('Onbekend commando. Gebruik: check | generate | rotate | coverage');
}
