#!/usr/bin/env node
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync, appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { createEnvelope } from './lib/envelope.mjs';

/**
 * WAL-archivering voor point-in-time recovery.
 *
 * PostgreSQL roept dit aan via `archive_command`, één keer per WAL-segment:
 *
 *   archive_command = 'node C:/.../infra/backup/archive-wal.mjs "%p" "%f"'
 *
 * Twee regels van PostgreSQL die hier hard in zitten, en waar je niet omheen kunt:
 *
 *  1. **Exitcode 0 betekent "veilig gearchiveerd".** Zegt dit script ten
 *     onrechte 0, dan hergebruikt PostgreSQL het segment en is het gat in de
 *     historie permanent. Alles wat misgaat eindigt daarom in een exitcode 1;
 *     PostgreSQL probeert het dan later opnieuw.
 *  2. **Een bestaand doelbestand mag nooit overschreven worden.** Bij een
 *     herstart kan hetzelfde segment opnieuw aangeboden worden. Is het er al en
 *     is het compleet, dan is dat succes; is het er al maar anders van omvang,
 *     dan is er iets grondig mis en moet dit falen in plaats van gokken.
 *
 * De segmenten gaan door dezelfde envelope als de volledige back-ups — zelfde
 * publieke sleutel, zelfde formaat. De archiefmachine kan ze dus evenmin lezen.
 */

const [, , sourcePath, segmentName] = process.argv;

function fail(message) {
  // Naar stderr: PostgreSQL neemt dit op in zijn eigen log, en dat is de plek
  // waar een beheerder kijkt als de archivering achterloopt.
  process.stderr.write(`archive-wal: ${message}\n`);
  process.exit(1);
}

if (sourcePath === undefined || segmentName === undefined) {
  fail('gebruik: archive-wal.mjs <%p> <%f>');
}
if (!/^[A-F0-9]{24}(\.[A-Za-z0-9._-]+)?$/.test(segmentName) && !/^[A-Za-z0-9._-]+$/.test(segmentName)) {
  fail(`onverwachte segmentnaam "${segmentName}"`);
}

const publicKeyPath = process.env['STROOMLIJN_BACKUP_PUBLIC_KEY'];
const archiveDir = process.env['STROOMLIJN_WAL_ARCHIVE_DIR'];
if (publicKeyPath === undefined || publicKeyPath.trim() === '') fail('STROOMLIJN_BACKUP_PUBLIC_KEY ontbreekt');
if (archiveDir === undefined || archiveDir.trim() === '') fail('STROOMLIJN_WAL_ARCHIVE_DIR ontbreekt');
if (!existsSync(sourcePath)) fail(`WAL-segment bestaat niet: ${sourcePath}`);

const targetDir = resolve(archiveDir);
const targetPath = join(targetDir, `${segmentName}.gz.enc`);
const tempPath = `${targetPath}.partial.${process.pid}`;

if (existsSync(targetPath)) {
  // Al gearchiveerd. Dat is normaal na een herstart; melden en slagen.
  process.exit(0);
}

try {
  mkdirSync(targetDir, { recursive: true });
} catch (error) {
  fail(`kan archiefmap niet maken: ${error.message}`);
}

const { cipher, prefix } = createEnvelope({
  publicKeyPem: readFileSync(resolve(publicKeyPath), 'utf8'),
  database: 'wal',
  extra: { segment: segmentName, kind: 'wal' },
});

const output = createWriteStream(tempPath);
output.write(prefix);

try {
  await pipeline(createReadStream(sourcePath), createGzip({ level: 1 }), cipher, output);
  // Compressieniveau 1: WAL-segmenten zijn 16 MB en komen onder belasting elke
  // paar seconden voorbij. Archiveren moet de database nooit ophouden.
  appendFileSync(tempPath, cipher.getAuthTag());

  if (existsSync(targetPath)) {
    // Iemand anders was ons voor tussen de controle en nu.
    unlinkSync(tempPath);
    process.exit(0);
  }
  renameSync(tempPath, targetPath);
} catch (error) {
  try {
    if (existsSync(tempPath)) unlinkSync(tempPath);
  } catch {
    /* opruimen mocht niet lukken; de fout hieronder is belangrijker */
  }
  fail(`archiveren van ${segmentName} mislukte: ${error.message}`);
}

if (statSync(targetPath).size === 0) fail(`${segmentName} is leeg weggeschreven`);
process.exit(0);
