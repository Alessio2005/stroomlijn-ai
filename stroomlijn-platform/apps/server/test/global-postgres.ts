import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import { loadEnvFile } from '../src/env.js';

/**
 * Zorgt dat er een PostgreSQL is voordat de tests beginnen.
 *
 * De integratietests draaien tegen een échte database — dat is het hele punt,
 * want row level security bestaat alleen daar. Dat betekende tot nu toe dat wie
 * de repository vers uitcheckt eerst zelf een server moest installeren, een rol
 * moest aanmaken en een `.env` moest invullen. Deed je dat niet, dan sloegen de
 * integratietests zichzelf stil over en zag je een groene uitslag die niets
 * bewees. Stil overslaan is de gevaarlijkste uitkomst die een testsuite heeft.
 *
 * Daarom start deze opstelling zelf een PostgreSQL uit `embedded-postgres` —
 * dezelfde versie (18.4) als in productie, met meegeleverde binaries, dus geen
 * losse installatie en geen Docker.
 *
 * Wie wél een eigen database heeft draaien, houdt die: staan
 * `STROOMLIJN_DATABASE_URL` en `STROOMLIJN_APP_DATABASE_URL` al in de omgeving
 * of in `apps/server/.env`, dan doet dit bestand niets.
 */

const execFileAsync = promisify(execFile);

let postgres: EmbeddedPostgres | undefined;
let dataDirectory: string | undefined;

/** Een poort die op dit moment vrij is; de kernel wijst er zelf een aan. */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

function url(user: string, password: string, port: number, database: string): string {
  return `postgresql://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`;
}

export async function setup(): Promise<void> {
  loadEnvFile();

  if ((process.env['STROOMLIJN_DATABASE_URL'] ?? '') !== '' && (process.env['STROOMLIJN_APP_DATABASE_URL'] ?? '') !== '') {
    process.stdout.write('• database uit de omgeving — embedded PostgreSQL niet gestart\n');
    return;
  }

  const port = await findFreePort();
  const superuserPassword = randomBytes(18).toString('base64url');
  const ownerPassword = randomBytes(18).toString('base64url');
  const appPassword = randomBytes(18).toString('base64url');
  dataDirectory = mkdtempSync(join(tmpdir(), 'stroomlijn-pg-'));

  postgres = new EmbeddedPostgres({
    databaseDir: dataDirectory,
    port,
    user: 'postgres',
    password: superuserPassword,
    authMethod: 'scram-sha-256',
    // De data is per testrun; blijven staan zou alleen maar oude staat opleveren.
    persistent: false,
    // PostgreSQL weigert als root te draaien. In containers (en dus in CI) is
    // dat precies de situatie, en dan maakt de bibliotheek een aparte
    // systeemgebruiker aan om de binaries onder te draaien.
    createPostgresUser: typeof process.getuid === 'function' && process.getuid() === 0,
    onLog: () => {},
    onError: () => {},
  });

  process.stdout.write(`• embedded PostgreSQL 18.4 starten op poort ${port}\n`);
  await postgres.initialise();
  await postgres.start();

  // De eigenaarsrol moet bestaan vóór `bootstrap`: dat commando maakt de
  // database mét eigenaar, maar niet de eigenaar zelf. Bewust een aparte rol en
  // niet de superuser — de scheiding eigenaar/applicatie ís de tenant-isolatie
  // die hier getoetst wordt, en die moet in de test net zo liggen als in
  // productie.
  const admin = postgres.getPgClient('postgres', '127.0.0.1');
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE stroomlijn LOGIN PASSWORD '${ownerPassword.replace(/'/g, "''")}' NOSUPERUSER`);
  } finally {
    await admin.end();
  }

  process.env['STROOMLIJN_ADMIN_DATABASE_URL'] = url('postgres', superuserPassword, port, 'postgres');
  process.env['STROOMLIJN_DATABASE_URL'] = url('stroomlijn', ownerPassword, port, 'stroomlijn_control');
  process.env['STROOMLIJN_APP_DATABASE_URL'] = url('stroomlijn_cp', appPassword, port, 'stroomlijn_control');
  process.env['STROOMLIJN_DB_APP_PASSWORD'] = appPassword;

  // Dezelfde weg als een echte deploy: rollen, database, migraties en de
  // RLS-controle. Een aparte testvariant zou kunnen slagen waar productie faalt.
  const here = fileURLToPath(new URL('.', import.meta.url));
  const { stdout } = await execFileAsync(
    process.execPath,
    [join(here, '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(here, '..', 'src', 'db', 'cli.ts'), 'prepare'],
    { env: process.env, cwd: join(here, '..', '..', '..') },
  );
  process.stdout.write(`${stdout.trimEnd()}\n`);
}

export async function teardown(): Promise<void> {
  if (postgres !== undefined) {
    await postgres.stop();
    postgres = undefined;
  }
  if (dataDirectory !== undefined) {
    rmSync(dataDirectory, { recursive: true, force: true });
    dataDirectory = undefined;
  }
}
