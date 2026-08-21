#!/usr/bin/env node
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fail, info, ok, step } from './lib/log.mjs';
import { probePort, waitForPortFree } from './lib/net.mjs';
import { clusterExists, clusterRunning, stopCluster } from './lib/postgres.mjs';
import { commandExists, runToCompletion } from './lib/processes.mjs';

/**
 * Alles neerhalen: dashboard, Control Plane en de ontwikkeldatabase.
 *
 * De API en het dashboard worden op poort gezocht in plaats van op naam. Ze
 * kunnen door `dev:start` gestart zijn, maar net zo goed handmatig in een eigen
 * terminal; op poort zoeken vindt beide.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEV_COMPOSE = join(ROOT, 'infra', 'dev', 'docker-compose.yml');
const DEV_DB_DIR = join(ROOT, '.dev-database');
const DEV_DB_PORT = 5433;

/** `--keep-database` laat PostgreSQL draaien; de oude vlag heette `--keep-engine`. */
const keepDatabase = process.argv.includes('--keep-database') || process.argv.includes('--keep-engine');
const ports = [
  { port: Number(process.env['STROOMLIJN_WEB_PORT'] ?? 3001), label: 'dashboard' },
  { port: Number(process.env['PORT'] ?? 4000), label: 'Control Plane' },
];

async function main() {
  step('Dashboard en Control Plane stoppen');
  for (const entry of ports) {
    if (!(await probePort(entry.port))) {
      info(`${entry.label} draaide niet op poort ${entry.port}`);
      continue;
    }
    // Eén proces per poort is de regel, maar na een harde afsluiter kan er een
    // wees blijven hangen naast de nieuwe; blijven proberen tot de poort vrij is.
    let killed = false;
    for (let attempt = 0; attempt < 3 && (await probePort(entry.port)); attempt += 1) {
      killed = (await killByPort(entry.port)) || killed;
      await waitForPortFree(entry.port, 4000);
    }
    if (killed && !(await probePort(entry.port))) ok(`${entry.label} gestopt (poort ${entry.port})`);
    else fail(`kon het proces op poort ${entry.port} niet stoppen`);
  }

  if (keepDatabase) {
    info('--keep-database: PostgreSQL blijft draaien');
    return;
  }

  step('PostgreSQL stoppen');

  /*
   * Twee mogelijke databases, in de volgorde waarin `dev:start` ze kiest.
   *
   * Het meegeleverde cluster eerst: dat is de weg die het opstartscript neemt
   * zodra er geen werkende containerruntime is, en wie die weg heeft genomen
   * heeft geen container om te stoppen. Beide zijn stil als ze er niet zijn —
   * een stopcommando dat klaagt over iets dat nooit draaide, leert niemand iets.
   */
  if (clusterExists(DEV_DB_DIR) && (await clusterRunning(DEV_DB_DIR))) {
    if (await stopCluster({ dataDir: DEV_DB_DIR, port: DEV_DB_PORT })) {
      ok('PostgreSQL gestopt (de gegevens in .dev-database/ blijven bewaard)');
    } else {
      fail('Het meegeleverde cluster wilde niet stoppen — kijk in .dev-database/postgres.log.');
    }
    return;
  }

  /*
   * `commandExists('docker')` is hier niet genoeg — dezelfde valkuil als in
   * het opstartscript. Docker Desktop laat het commando achter op het pad, ook
   * wanneer de dienst eronder niet draait. Dat leverde bij een gewone stop een
   * rood kruis op ("docker compose down mislukte") terwijl er niets aan de hand
   * was: het meegeleverde cluster stond al stil en er viel niets te stoppen.
   *
   * Een stopcommando dat klaagt over iets dat er niet is, leert niemand iets.
   */
  const dockerAntwoordt =
    commandExists('docker') &&
    (
      await runToCompletion({
        command: 'docker',
        args: ['info', '--format', '{{.ServerVersion}}'],
        cwd: ROOT,
        quiet: true,
        timeoutMs: 8000,
      })
    ).code === 0;

  if (!dockerAntwoordt) {
    info('Geen database van ons gevonden; draait u er zelf een, dan stopt u die zelf.');
    return;
  }
  const result = await runToCompletion({
    command: 'docker',
    args: ['compose', '-f', DEV_COMPOSE, 'down'],
    cwd: ROOT,
    timeoutMs: 60_000,
  });
  // Bewust zonder `-v`: het volume met de ontwikkeldatabase blijft staan. Een
  // stopcommando dat data weggooit is een stopcommando dat iemand een keer per
  // ongeluk draait.
  if (result.code === 0) ok('PostgreSQL gestopt (de gegevens blijven bewaard)');
  else if (result.code === 124) fail('docker compose down antwoordde niet binnen een minuut');
  else fail('docker compose down mislukte');
}

/**
 * Zoekt het proces dat op deze poort luistert en beëindigt het inclusief zijn
 * kinderen — een `npm run dev` laat anders het node-proces eronder achter.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function killByPort(port) {
  if (process.platform === 'win32') {
    const found = await runToCompletion({
      command: 'powershell',
      args: [
        '-NoProfile',
        '-Command',
        `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`,
      ],
      cwd: ROOT,
      quiet: true,
    });
    const pid = Number(found.output.trim());
    if (!Number.isInteger(pid) || pid <= 0) return false;
    const killed = await runToCompletion({
      command: 'taskkill',
      args: ['/pid', String(pid), '/T', '/F'],
      cwd: ROOT,
      quiet: true,
    });
    return killed.code === 0;
  }

  const found = await runToCompletion({
    command: 'lsof',
    args: ['-ti', `tcp:${port}`],
    cwd: ROOT,
    quiet: true,
  });
  const pids = found.output
    .split(/\s+/)
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);
  if (pids.length === 0) return false;
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return false;
    }
  }
  return true;
}

await main();
