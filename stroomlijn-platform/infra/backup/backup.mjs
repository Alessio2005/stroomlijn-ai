#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, closeSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createEnvelope, readHeader } from './lib/envelope.mjs';

/**
 * Volledige, versleutelde back-up van de Control Plane-database.
 *
 *   node infra/backup/backup.mjs
 *
 * Wat er gebeurt: `pg_dump` → gzip → AES-256-GCM → bestand. De datasleutel is
 * per back-up nieuw en wordt verpakt met de publieke RSA-sleutel, dus deze
 * machine kan lezen noch terugzetten wat hij zojuist heeft weggeschreven. Zie
 * `lib/envelope.mjs` voor waarom dat het uitgangspunt is.
 *
 * Omgevingsvariabelen:
 *
 *   STROOMLIJN_DATABASE_URL         de database (eigenaarsrol)
 *   STROOMLIJN_BACKUP_PUBLIC_KEY    pad naar backup-public.pem
 *   STROOMLIJN_BACKUP_DIR           doelmap (standaard ./backups)
 *   STROOMLIJN_BACKUP_RETAIN_DAYS   opruimen na hoeveel dagen (standaard 30)
 *   STROOMLIJN_PG_DUMP              pad naar pg_dump als hij niet in PATH staat
 *
 * Exitcode 0 = geslaagd en geverifieerd. Alles daarboven is een reden om te
 * alarmeren; een back-uptaak die stilletjes faalt is erger dan geen back-uptaak,
 * want dan denk je dat je gedekt bent.
 */

const started = Date.now();

function fail(message) {
  process.stderr.write(`✕ ${message}\n`);
  process.exit(1);
}

function info(message) {
  process.stdout.write(`${message}\n`);
}

function env(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    if (fallback === undefined) fail(`Omgevingsvariabele ${name} ontbreekt`);
    return fallback;
  }
  return value.trim();
}

function humanBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

const databaseUrl = env('STROOMLIJN_DATABASE_URL');
const publicKeyPath = resolve(env('STROOMLIJN_BACKUP_PUBLIC_KEY'));
const backupDir = resolve(env('STROOMLIJN_BACKUP_DIR', join(process.cwd(), 'backups')));
const retainDays = Number(env('STROOMLIJN_BACKUP_RETAIN_DAYS', '30'));
const pgDump = env('STROOMLIJN_PG_DUMP', 'pg_dump');

if (!existsSync(publicKeyPath)) fail(`Publieke sleutel niet gevonden: ${publicKeyPath}`);
if (!Number.isFinite(retainDays) || retainDays < 1) fail('STROOMLIJN_BACKUP_RETAIN_DAYS moet minstens 1 zijn');

const publicKeyPem = readFileSync(publicKeyPath, 'utf8');
const databaseName = (() => {
  try {
    return new URL(databaseUrl).pathname.replace(/^\//, '') || 'stroomlijn';
  } catch {
    return 'stroomlijn';
  }
})();

mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const finalPath = join(backupDir, `${databaseName}-${stamp}.sql.gz.enc`);
const tempPath = `${finalPath}.partial`;

info(`Back-up van ${databaseName} → ${basename(finalPath)}`);

/* -------------------------------------------------------------------------- */
/*  Dumpen, comprimeren, versleutelen                                          */
/* -------------------------------------------------------------------------- */

const { cipher, prefix, header } = createEnvelope({
  publicKeyPem,
  database: databaseName,
  extra: { tool: 'pg_dump', format: 'plain' },
});

/**
 * `--no-owner` en `--no-privileges`: bij het terugzetten bestaan de rollen
 * `stroomlijn` en `stroomlijn_cp` mogelijk nog niet, en dan strandt de restore
 * op het toekennen van rechten. Die zet `db:prepare` naderhand toch opnieuw.
 */
const dump = spawn(
  pgDump,
  ['--dbname', databaseUrl, '--format=plain', '--no-owner', '--no-privileges', '--quote-all-identifiers'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

let dumpStderr = '';
dump.stderr.on('data', (chunk) => {
  dumpStderr += chunk.toString('utf8');
});

const dumpExit = new Promise((resolveExit) => {
  dump.on('error', (error) => resolveExit({ code: -1, error }));
  dump.on('close', (code) => resolveExit({ code, error: null }));
});

const output = createWriteStream(tempPath);
output.write(prefix);

try {
  await pipeline(dump.stdout, createGzip({ level: 6 }), cipher, output);
} catch (error) {
  try {
    unlinkSync(tempPath);
  } catch {
    // Al weg; niets aan de hand.
  }
  fail(`Het schrijven van de back-up mislukte: ${error.message}`);
}

const exit = await dumpExit;
if (exit.error !== null) {
  try {
    unlinkSync(tempPath);
  } catch {
    /* niets */
  }
  fail(`pg_dump kon niet gestart worden (${pgDump}): ${exit.error.message}`);
}
if (exit.code !== 0) {
  try {
    unlinkSync(tempPath);
  } catch {
    /* niets */
  }
  fail(`pg_dump eindigde met code ${exit.code}:\n${dumpStderr.trim()}`);
}

// De authenticatietag kent GCM pas na de laatste byte; hij gaat als staart mee.
appendFileSync(tempPath, cipher.getAuthTag());
renameSync(tempPath, finalPath);

/* -------------------------------------------------------------------------- */
/*  Verifiëren                                                                 */
/* -------------------------------------------------------------------------- */
//  Alleen de kop, want ontsleutelen kan hier per definitie niet — de private
//  sleutel hoort niet op deze machine te staan. Wat dit wél aantoont: het
//  bestand is compleet, de kop is leesbaar en de verpakte sleutel zit erin.
//  Of de inhoud klopt, bewijst pas een echte hersteloefening; zie README.md.

const size = statSync(finalPath).size;
const handle = openSync(finalPath, 'r');
const peek = Buffer.alloc(Math.min(4096, size));
readSync(handle, peek, 0, peek.length, 0);
closeSync(handle);

try {
  const { header: written, dataOffset } = readHeader(peek);
  if (written.keyFingerprint !== header.keyFingerprint) throw new Error('vingerafdruk komt niet overeen');
  if (size <= dataOffset + 16) throw new Error('er staat geen versleutelde inhoud in');
} catch (error) {
  fail(`De geschreven back-up is niet leesbaar: ${error.message}`);
}

const checksum = await new Promise((resolveHash, rejectHash) => {
  const hash = createHash('sha256');
  const stream = createReadStream(finalPath);
  stream.on('data', (chunk) => hash.update(chunk));
  stream.on('end', () => resolveHash(hash.digest('hex')));
  stream.on('error', rejectHash);
});

writeFileSync(
  `${finalPath}.json`,
  `${JSON.stringify(
    {
      file: basename(finalPath),
      database: databaseName,
      createdAt: header.createdAt,
      keyFingerprint: header.keyFingerprint,
      bytes: size,
      sha256: checksum,
      durationMs: Date.now() - started,
    },
    null,
    2,
  )}\n`,
);

info(`✓ ${humanBytes(size)} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
info(`  sha256 ${checksum}`);
info(`  sleutel ${header.keyFingerprint}`);

/* -------------------------------------------------------------------------- */
/*  Opruimen                                                                   */
/* -------------------------------------------------------------------------- */

const cutoff = Date.now() - retainDays * 86_400_000;
let removed = 0;
for (const name of readdirSync(backupDir)) {
  if (!name.startsWith(`${databaseName}-`) || !name.includes('.sql.gz.enc')) continue;
  const path = join(backupDir, name);
  if (statSync(path).mtimeMs >= cutoff) continue;
  // Nooit de nieuwste weggooien, ook niet als de klok verspringt of de
  // bewaartermijn per ongeluk op 1 dag staat.
  if (path === finalPath || path === `${finalPath}.json`) continue;
  unlinkSync(path);
  removed += 1;
}
if (removed > 0) info(`  ${removed} bestand(en) ouder dan ${retainDays} dagen opgeruimd`);
