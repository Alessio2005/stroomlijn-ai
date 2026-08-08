#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fail, info, ok, step } from './lib/log.mjs';
import { parseEnv } from './lib/env-doctor.mjs';

/**
 * Maakt een Public-API-sleutel aan in n8n en zet die in `apps/server/.env`.
 *
 * De sleutel is niet af te leiden en niet opnieuw op te vragen: n8n toont hem
 * exact één keer, bij het aanmaken. Vandaar dit script in plaats van een
 * handleiding met acht stappen.
 *
 * Twee dingen die niet in de documentatie staan maar wel zo zijn:
 *  - `/rest/login` verwacht het veld `emailOrLdapLoginId`, niet `email`.
 *  - de sleutel zit in `data.rawApiKey` van het antwoord op `/rest/api-keys`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENV = join(ROOT, 'apps', 'server', '.env');
const ENGINE_ENV = join(ROOT, 'infra', 'n8n', '.env');

const SCOPES = [
  'workflow:read',
  'workflow:list',
  'workflow:activate',
  'workflow:deactivate',
  'execution:read',
  'execution:list',
  'credential:create',
  'credential:delete',
];

async function main() {
  const engine = parseEnv(readFileSync(ENGINE_ENV, 'utf8'));
  const baseUrl = `http://127.0.0.1:${engine.get('N8N_PORT') ?? '5678'}`;

  step(`Aanmelden bij de motor op ${baseUrl}`);

  const email = process.argv[2] ?? (await ask('E-mailadres van de n8n-eigenaar: '));
  const password = process.argv[3] ?? (await ask('Wachtwoord: '));

  const login = await fetch(`${baseUrl}/rest/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ emailOrLdapLoginId: email, password }),
  });
  if (!login.ok) {
    fail(`Aanmelden mislukte (HTTP ${login.status}). Klopt het e-mailadres en wachtwoord?`);
    process.exit(1);
  }
  const cookie = login.headers.getSetCookie().join('; ');
  ok('aangemeld');

  step('API-sleutel aanmaken');
  const created = await fetch(`${baseUrl}/rest/api-keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ label: `stroomlijn-control-plane-${Date.now()}`, scopes: SCOPES, expiresAt: null }),
  });
  if (!created.ok) {
    fail(`Aanmaken mislukte (HTTP ${created.status}): ${await created.text()}`);
    process.exit(1);
  }
  const payload = await created.json();
  const rawKey = payload?.data?.rawApiKey;
  if (typeof rawKey !== 'string' || rawKey === '') {
    fail('n8n gaf geen sleutel terug. Controleer of de Public API aanstaat.');
    process.exit(1);
  }
  ok('sleutel aangemaakt');

  step('Sleutel wegschrijven in apps/server/.env');
  const text = readFileSync(SERVER_ENV, 'utf8');
  const pattern = /^[ \t]*(?:#[ \t]*)?STROOMLIJN_N8N_API_KEY[ \t]*=.*$/m;
  const line = `STROOMLIJN_N8N_API_KEY=${rawKey}`;
  writeFileSync(SERVER_ENV, pattern.test(text) ? text.replace(pattern, line) : `${text}\n${line}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  ok('opgeslagen');
  info('Start het Control Plane opnieuw zodat de sleutel wordt ingelezen.');
}

/** @param {string} question */
async function ask(question) {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await reader.question(question)).trim();
  } finally {
    reader.close();
  }
}

await main();
