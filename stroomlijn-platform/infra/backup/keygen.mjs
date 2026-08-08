#!/usr/bin/env node
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fingerprint } from './lib/envelope.mjs';

/**
 * Maakt het sleutelpaar voor de back-ups.
 *
 *   node infra/backup/keygen.mjs --out D:\stroomlijn-keys [--passphrase <geheim>]
 *
 * Draai dit **één keer**, op een machine die niet de productieserver is. Daarna:
 *
 *  - `backup-public.pem` gaat naar de server. Die kan er alleen mee versleutelen.
 *  - `backup-private.pem` gaat naar een kluis, een YubiKey of een uitgeprinte
 *    envelop — en niet naar de server. Staat de private sleutel op dezelfde
 *    machine als de database, dan is de hele opzet alleen nog decoratie.
 *
 * Verlies van de private sleutel betekent: geen enkele back-up is nog te
 * herstellen. Bewaar hem op twee fysiek gescheiden plekken en test het
 * terugzetten minstens eens per kwartaal — een back-up die nooit teruggezet is,
 * is een aanname, geen back-up.
 */

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1 || process.argv[index + 1] === undefined) return fallback;
  return process.argv[index + 1];
}

const outDir = resolve(argument('out', resolve(process.cwd(), 'backup-keys')));
const passphrase = argument('passphrase', '');
const force = process.argv.includes('--force');

const publicPath = resolve(outDir, 'backup-public.pem');
const privatePath = resolve(outDir, 'backup-private.pem');

if (!force && (existsSync(publicPath) || existsSync(privatePath))) {
  process.stderr.write(
    `Er staan al sleutels in ${outDir}.\n` +
      'Overschrijven maakt élke bestaande back-up onherstelbaar. Gebruik --force als je dat echt wilt.\n',
  );
  process.exit(1);
}

process.stdout.write('RSA-4096 genereren (dit duurt even)…\n');

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 4096,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding:
    passphrase === ''
      ? { type: 'pkcs8', format: 'pem' }
      : { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
});

mkdirSync(dirname(publicPath), { recursive: true });
writeFileSync(publicPath, publicKey, { mode: 0o644 });
writeFileSync(privatePath, privateKey, { mode: 0o600 });

// Op Windows doet de mode in writeFileSync niets; expliciet nog eens proberen
// schaadt niet en werkt wél op Linux waar dit script in productie draait.
try {
  chmodSync(privatePath, 0o600);
} catch {
  // Geen POSIX-rechten beschikbaar; op Windows regelt de ACL van de map dit.
}

process.stdout.write(
  [
    '',
    `✓ publieke sleutel : ${publicPath}`,
    `✓ private sleutel  : ${privatePath}`,
    `  vingerafdruk     : ${fingerprint(publicKey)}`,
    passphrase === '' ? '  (geen passphrase — bewaar het bestand navenant)' : '  (beveiligd met een passphrase)',
    '',
    'Zet op de server:',
    `  STROOMLIJN_BACKUP_PUBLIC_KEY=${publicPath}`,
    '',
    'En haal de private sleutel van deze machine af zodra hij veilig staat.',
    '',
  ].join('\n'),
);
