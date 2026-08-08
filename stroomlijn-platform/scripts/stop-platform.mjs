#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fail, info, ok, step } from './lib/log.mjs';
import { probePort, waitForPortFree } from './lib/net.mjs';
import { commandExists, runToCompletion } from './lib/processes.mjs';

/**
 * Alles neerhalen: dashboard, Control Plane en de motorstack.
 *
 * De API en het dashboard worden op poort gezocht in plaats van op naam. Ze
 * kunnen door `dev:start` gestart zijn, maar net zo goed handmatig in een eigen
 * terminal; op poort zoeken vindt beide.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STOP_ENGINE_SCRIPT = join(ROOT, 'infra', 'n8n', 'scripts', 'stop-stack.ps1');

const keepEngine = process.argv.includes('--keep-engine');
const ports = [
  { port: Number(process.env['STROOMLIJN_WEB_PORT'] ?? 3000), label: 'dashboard' },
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

  if (keepEngine) {
    info('--keep-engine: PostgreSQL, Redis en n8n blijven draaien');
    return;
  }

  step('Executiemotor stoppen');
  if (process.platform === 'win32') {
    if (!existsSync(STOP_ENGINE_SCRIPT)) {
      fail(`stop-stack.ps1 ontbreekt op ${STOP_ENGINE_SCRIPT}`);
      return;
    }
    const shell = commandExists('pwsh') ? 'pwsh' : 'powershell';
    const result = await runToCompletion({
      command: shell,
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', STOP_ENGINE_SCRIPT],
      cwd: ROOT,
    });
    if (result.code === 0) ok('PostgreSQL, Redis en n8n gestopt');
    else fail('de motorstack stopte niet volledig — zie de uitvoer hierboven');
  } else if (commandExists('docker')) {
    const result = await runToCompletion({
      command: 'docker',
      args: ['compose', '--env-file', '.env', 'down'],
      cwd: join(ROOT, 'infra', 'n8n'),
    });
    if (result.code === 0) ok('containers gestopt');
    else fail('docker compose down mislukte');
  } else {
    info('geen bekende manier om de motor te stoppen op dit platform');
  }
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
