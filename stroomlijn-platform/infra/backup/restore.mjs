#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { closeSync, createReadStream, createWriteStream, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { TAG_BYTES, openEnvelope, readHeader } from './lib/envelope.mjs';

/**
 * Zet een versleutelde back-up terug — of pakt hem alleen uit.
 *
 *   # uitpakken naar een bestand (veilig, wijzigt geen database)
 *   node infra/backup/restore.mjs --file <back-up> --key <private.pem> --to-file dump.sql
 *
 *   # daadwerkelijk terugzetten
 *   node infra/backup/restore.mjs --file <back-up> --key <private.pem> \
 *        --database postgresql://... --yes
 *
 * De private sleutel hoort niet op de productieserver te staan; dit script
 * draai je dus op de machine waar hij wél is, of je brengt hem tijdelijk naar
 * een herstelomgeving. Zonder `--yes` gebeurt er niets met een database — dat is
 * met opzet, want een restore overschrijft wat er staat.
 */

function fail(message) {
  process.stderr.write(`✕ ${message}\n`);
  process.exit(1);
}

function info(message) {
  process.stdout.write(`${message}\n`);
}

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1 || process.argv[index + 1] === undefined) return fallback;
  return process.argv[index + 1];
}

const filePath = argument('file');
const keyPath = argument('key', process.env['STROOMLIJN_BACKUP_PRIVATE_KEY']);
const passphrase = argument('passphrase', process.env['STROOMLIJN_BACKUP_KEY_PASSPHRASE'] ?? '');
const toFile = argument('to-file');
const databaseUrl = argument('database', process.env['STROOMLIJN_DATABASE_URL']);
const psql = argument('psql', process.env['STROOMLIJN_PSQL'] ?? 'psql');
const confirmed = process.argv.includes('--yes');

if (filePath === undefined) fail('Geef --file <pad naar de back-up>');
if (keyPath === undefined) fail('Geef --key <pad naar backup-private.pem>');
if (!existsSync(filePath)) fail(`Back-up niet gevonden: ${filePath}`);
if (!existsSync(keyPath)) fail(`Private sleutel niet gevonden: ${keyPath}`);
if (toFile === undefined && databaseUrl === undefined) {
  fail('Geef --to-file <bestand> om alleen uit te pakken, of --database <url> om terug te zetten');
}
if (toFile === undefined && !confirmed) {
  fail('Terugzetten overschrijft de doeldatabase. Bevestig met --yes.');
}

const size = statSync(resolve(filePath)).size;

/* --- Kop en authenticatietag lezen ---------------------------------------- */

const handle = openSync(resolve(filePath), 'r');
const peek = Buffer.alloc(Math.min(8192, size));
readSync(handle, peek, 0, peek.length, 0);

const authTag = Buffer.alloc(TAG_BYTES);
readSync(handle, authTag, 0, TAG_BYTES, size - TAG_BYTES);
closeSync(handle);

let parsed;
try {
  parsed = readHeader(peek);
} catch (error) {
  fail(error.message);
}
const { header, headerBytes, dataOffset } = parsed;

info(`Back-up van ${header.database}, gemaakt op ${header.createdAt}`);
info(`  sleutel ${header.keyFingerprint}, ${header.algorithm}, ${header.compression}`);

let decipher;
try {
  decipher = openEnvelope({
    header,
    headerBytes,
    privateKeyPem: readFileSync(resolve(keyPath), 'utf8'),
    passphrase,
    authTag,
  });
} catch (error) {
  // Dit is bijna altijd de verkeerde sleutel of een ontbrekende passphrase; de
  // ruwe OpenSSL-melding daarover is voor niemand leesbaar.
  fail(
    `De datasleutel kon niet worden geopend. Hoort deze private sleutel bij vingerafdruk ` +
      `${header.keyFingerprint}, en is de passphrase juist?\n  (${error.message})`,
  );
}

/* --- Uitpakken ------------------------------------------------------------ */

const source = createReadStream(resolve(filePath), { start: dataOffset, end: size - TAG_BYTES - 1 });

if (toFile !== undefined) {
  try {
    await pipeline(source, decipher, createGunzip(), createWriteStream(resolve(toFile)));
  } catch (error) {
    fail(`Uitpakken mislukte: ${error.message}`);
  }
  info(`✓ uitgepakt naar ${resolve(toFile)}`);
  info('  De authenticatietag klopte, dus de inhoud is ongewijzigd sinds het maken van de back-up.');
  process.exit(0);
}

/* --- Terugzetten ---------------------------------------------------------- */

info(`Terugzetten in ${new URL(databaseUrl).pathname.replace(/^\//, '')} …`);

// `ON_ERROR_STOP=1`: zonder dit ploegt psql door een mislukte instructie heen en
// eindig je met een half gevulde database die er heel uitziet.
const restore = spawn(psql, ['--dbname', databaseUrl, '--set', 'ON_ERROR_STOP=1', '--quiet'], {
  stdio: ['pipe', 'inherit', 'pipe'],
});

let stderr = '';
restore.stderr.on('data', (chunk) => {
  const text = chunk.toString('utf8');
  stderr += text;
  process.stderr.write(text);
});

const finished = new Promise((resolveExit) => {
  restore.on('error', (error) => resolveExit({ code: -1, error }));
  restore.on('close', (code) => resolveExit({ code, error: null }));
});

try {
  await pipeline(source, decipher, createGunzip(), restore.stdin);
} catch (error) {
  fail(`Het aanleveren van de dump mislukte: ${error.message}`);
}

const exit = await finished;
if (exit.error !== null) fail(`psql kon niet gestart worden (${psql}): ${exit.error.message}`);
if (exit.code !== 0) fail(`psql eindigde met code ${exit.code}\n${stderr.trim().slice(-2000)}`);

info('✓ teruggezet');
info('  Draai hierna `npm run db:prepare` om de rollen en rechten opnieuw te zetten.');
