#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureServerEnv, parseEnv } from './lib/env-doctor.mjs';
import { fail, info, ok, panel, paint, step, warn } from './lib/log.mjs';
import { probePort, waitForHttp, waitForPort } from './lib/net.mjs';
import {
  commandExists,
  npmCommand,
  ownedProcesses,
  runToCompletion,
  startProcess,
  stopAll,
} from './lib/processes.mjs';

/**
 * Het hele Stroomlijn-platform met één commando: `npm run dev:start`.
 *
 * De volgorde is niet vrij te kiezen. n8n draait zijn eigen migraties bij de
 * eerste start (~4 minuten op een koude machine) en de workers mogen daar niet
 * doorheen fietsen; het Control Plane weigert te luisteren zolang Row Level
 * Security niet aantoonbaar geldt; en het dashboard heeft weinig te tonen
 * zonder API. Elke stap wacht daarom op een controleerbaar signaal — een poort
 * die luistert, een exitcode, een health-check die 200 geeft — en niet op een
 * vaste `sleep`.
 *
 * Wat dit script níét doet: de motor afsluiten bij Ctrl+C. Die kost minuten om
 * op te starten en draait bewust als achtergronddienst. Gebruik `npm run
 * dev:stop` om alles neer te halen.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENV = join(ROOT, 'apps', 'server', '.env');
const SERVER_ENV_EXAMPLE = join(ROOT, 'apps', 'server', '.env.example');
const ENGINE_ENV = join(ROOT, 'infra', 'n8n', '.env');
const ENGINE_SCRIPT = join(ROOT, 'infra', 'n8n', 'scripts', 'start-stack.ps1');

const options = parseArguments(process.argv.slice(2));

/** @param {readonly string[]} argv */
function parseArguments(argv) {
  const flag = (name) => argv.includes(`--${name}`);
  const value = (name, fallback) => {
    const index = argv.indexOf(`--${name}`);
    if (index === -1 || argv[index + 1] === undefined) return fallback;
    return argv[index + 1];
  };
  return {
    apiPort: Number(value('api-port', process.env['PORT'] ?? '4000')),
    webPort: Number(value('web-port', process.env['STROOMLIJN_WEB_PORT'] ?? '3000')),
    workers: Number(value('workers', '2')),
    webhookProcessors: Number(value('webhook-processors', '2')),
    skipEngine: flag('skip-engine'),
    open: !flag('no-open'),
    healthTimeoutMs: Number(value('health-timeout', '180')) * 1000,
  };
}

async function main() {
  process.stdout.write(
    `\n${paint('bold', 'Stroomlijn-platform')} ${paint('gray', '— Control Plane + afgeschermde executiemotor')}\n`,
  );

  const engineConfig = await prepareConfiguration();
  const engine = await startEngine();
  await prepareDatabase();
  const api = await startControlPlane(engine);
  await startDashboard();
  await verifyHealth();

  const dashboardUrl = `http://localhost:${options.webPort}`;
  /** Draait alles al buiten dit script om? Dan valt er hier niets te bewaken. */
  const supervising = ownedProcesses() > 0;

  panel('Het platform draait', [
    `${paint('bold', 'Dashboard')}      ${dashboardUrl}`,
    `${paint('bold', 'Control Plane')}  http://127.0.0.1:${options.apiPort}`,
    `${paint('bold', 'Systeemstatus')}  ${dashboardUrl}/systeem`,
    `${paint('gray', 'Motor')}          ${paint('gray', `http://127.0.0.1:${engineConfig.n8nPort} (intern, niet publiek)`)}`,
    '',
    supervising
      ? paint('gray', 'Ctrl+C stopt API en dashboard. `npm run dev:stop` stopt ook de motor.')
      : paint('gray', 'Alles draaide al; dit venster kan dicht. `npm run dev:stop` stopt het platform.'),
  ]);

  if (options.open) openBrowser(dashboardUrl);

  if (!supervising) {
    // Niets van dit script hangt hier nog aan. Blijven wachten zou een venster
    // openhouden dat niets doet — en bij `start-platform.cmd` zelfs de indruk
    // wekken dat het platform daaraan vastzit.
    return;
  }

  // Sterft de API onverwacht, dan heeft doordraaien geen zin meer.
  api?.on('close', (code) => {
    if (code !== 0 && code !== null) {
      fail(`Het Control Plane stopte met code ${code}.`);
      shutdown(1);
    }
  });

  await new Promise(() => undefined);
}

/* -------------------------------------------------------------------------- */
/*  Stap 1 — configuratie                                                      */
/* -------------------------------------------------------------------------- */

async function prepareConfiguration() {
  step('Configuratie controleren');

  const report = ensureServerEnv({
    envPath: SERVER_ENV,
    examplePath: SERVER_ENV_EXAMPLE,
    enginePath: ENGINE_ENV,
    webOrigins: [`http://localhost:${options.webPort}`, `http://127.0.0.1:${options.webPort}`],
  });

  if (report.created) ok('apps/server/.env aangemaakt op basis van het sjabloon');
  if (report.generated.length > 0) ok(`nieuwe waarden gegenereerd: ${report.generated.join(', ')}`);
  if (report.repaired.length > 0) ok(`bijgewerkt: ${report.repaired.join(', ')}`);
  if (report.created || report.generated.length + report.repaired.length > 0) {
    info('geheimen zijn willekeurig en 32 bytes groot — goed genoeg voor lokaal werk, niet voor productie');
  } else {
    ok('apps/server/.env is compleet');
  }
  for (const message of report.warnings) warn(message);

  const engineExists = existsSync(ENGINE_ENV);
  if (!engineExists && !options.skipEngine) {
    fail('infra/n8n/.env ontbreekt — draai eerst: pwsh -File infra/n8n/scripts/bootstrap.ps1');
    shutdown(1);
  }

  const engineValues = engineExists ? parseEnv(readFileSync(ENGINE_ENV, 'utf8')) : new Map();

  return {
    n8nPort: Number(engineValues.get('N8N_PORT') ?? 5678),
    postgresPort: Number(engineValues.get('DB_POSTGRESDB_PORT') ?? 5433),
    redisPort: Number(engineValues.get('QUEUE_BULL_REDIS_PORT') ?? 6380),
  };
}

/* -------------------------------------------------------------------------- */
/*  Stap 2 — PostgreSQL, Redis en de executiemotor                             */
/* -------------------------------------------------------------------------- */

async function startEngine() {
  step('PostgreSQL, Redis en de executiemotor starten');

  if (options.skipEngine) {
    warn('--skip-engine: de motor wordt niet gestart');
    return { webhookBaseUrl: null };
  }

  const alreadyUp = await probePort(5678);
  if (alreadyUp) {
    ok('de motor draait al op 127.0.0.1:5678');
  } else if (process.platform === 'win32') {
    await startEngineWindows();
  } else {
    await startEngineDocker();
  }

  // Aparte webhook-processen nemen de ingress over van het main-proces. Ze
  // hebben na het starten nog even nodig om hun poort te openen — één keer
  // peilen levert een onterecht "die zijn er niet". Komen ze niet op, dan blijft
  // 5678 de ingress: minder doorvoer, wel werkend.
  let webhookBaseUrl = null;
  if (options.webhookProcessors > 0) {
    for (const port of [5688, 5689].slice(0, options.webhookProcessors)) {
      if (await waitForPort(port, { timeoutMs: 45_000 })) {
        if (webhookBaseUrl === null) webhookBaseUrl = `http://127.0.0.1:${port}`;
        ok(`webhook-proces luistert op 127.0.0.1:${port}`);
      } else {
        warn(`webhook-proces op poort ${port} kwam niet op`);
      }
    }
  }
  if (webhookBaseUrl === null) {
    info('geen aparte webhook-processen — de ingress loopt via het main-proces op 5678');
  } else {
    info(`inkomende webhooks worden doorgezet naar ${webhookBaseUrl}`);
  }

  return { webhookBaseUrl };
}

async function startEngineWindows() {
  if (!existsSync(ENGINE_SCRIPT)) {
    fail(`Startscript van de motor ontbreekt: ${ENGINE_SCRIPT}`);
    shutdown(1);
  }
  const shell = commandExists('pwsh') ? 'pwsh' : 'powershell';
  info(`${shell} -File infra/n8n/scripts/start-stack.ps1 -Workers ${options.workers} -WebhookProcessors ${options.webhookProcessors}`);
  info('de eerste start draait ~124 migraties en duurt enkele minuten');

  const result = await runToCompletion({
    command: shell,
    args: [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      ENGINE_SCRIPT,
      '-Workers',
      String(options.workers),
      '-WebhookProcessors',
      String(options.webhookProcessors),
    ],
    cwd: ROOT,
  });

  if (result.code !== 0) {
    fail('De motor kon niet gestart worden. Zie D:\\StroomlijnRuntime\\logs voor details.');
    shutdown(1);
  }
  ok('PostgreSQL, Redis en n8n draaien');
}

async function startEngineDocker() {
  if (!commandExists('docker')) {
    fail('Docker is niet beschikbaar en dit is geen Windows-machine.');
    info('Start PostgreSQL (5433), Redis (6380) en n8n (5678) zelf en draai daarna met --skip-engine.');
    shutdown(1);
  }
  info('docker compose --env-file .env up -d');
  const result = await runToCompletion({
    command: 'docker',
    args: ['compose', '--env-file', '.env', 'up', '-d'],
    cwd: join(ROOT, 'infra', 'n8n'),
  });
  if (result.code !== 0) {
    fail('docker compose kon de stack niet starten.');
    shutdown(1);
  }
  if (!(await waitForPort(5678, { timeoutMs: 600_000 }))) {
    fail('n8n luistert niet binnen 10 minuten op poort 5678.');
    shutdown(1);
  }
  ok('PostgreSQL, Redis en n8n draaien in Docker');
}

/* -------------------------------------------------------------------------- */
/*  Stap 3 — database van het Control Plane                                    */
/* -------------------------------------------------------------------------- */

async function prepareDatabase() {
  step('Database van het Control Plane voorbereiden');

  const result = await runToCompletion({
    command: npmCommand,
    args: ['run', '--silent', 'db:prepare'],
    cwd: ROOT,
  });

  if (result.code !== 0) {
    fail('De database is niet klaar voor gebruik.');
    if (/ECONNREFUSED/.test(result.output)) {
      info('PostgreSQL lijkt niet te luisteren. Draait de motorstack?');
    }
    shutdown(1);
  }
  ok('migraties toegepast en row level security geverifieerd');
}

/* -------------------------------------------------------------------------- */
/*  Stap 4 en 5 — API en dashboard                                             */
/* -------------------------------------------------------------------------- */

/**
 * Draait er op deze poort al een Stroomlijn Control Plane?
 *
 * Het verschil tussen "de poort is bezet" en "ons eigen platform draait al" is
 * voor de gebruiker alles: het eerste is een probleem, het tweede juist niet.
 * Stap 2 maakt dat onderscheid voor de motor al; hier hoort het net zo te gaan.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function isOwnControlPlane(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return false;
    const body = await response.json();
    return body?.service === 'stroomlijn-control-plane';
  } catch {
    return false;
  }
}

/**
 * Draait er op deze poort al ons dashboard?
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function isOwnDashboard(port) {
  try {
    const response = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return false;
    return (await response.text()).includes('<title>Stroomlijn');
  } catch {
    return false;
  }
}

/** @param {{ webhookBaseUrl: string | null }} engine */
async function startControlPlane(engine) {
  step(`Control Plane starten op 127.0.0.1:${options.apiPort}`);

  if (await probePort(options.apiPort)) {
    if (await isOwnControlPlane(options.apiPort)) {
      ok(`draait al op http://127.0.0.1:${options.apiPort}`);
      if (engine.webhookBaseUrl !== null) {
        info('let op: dat proces gebruikt zijn eigen webhook-instelling, niet die van deze start');
      }
      return null;
    }
    fail(`Poort ${options.apiPort} is bezet door iets anders dan het Control Plane.`);
    info(`Stop dat proces, of start met --api-port <ander nummer>.`);
    shutdown(1);
  }

  const child = startProcess({
    name: 'api',
    command: npmCommand,
    args: ['run', '--silent', 'dev:server'],
    cwd: ROOT,
    env: {
      PORT: String(options.apiPort),
      ...(engine.webhookBaseUrl === null ? {} : { STROOMLIJN_N8N_WEBHOOK_BASE_URL: engine.webhookBaseUrl }),
    },
  });

  if (!(await waitForPort(options.apiPort, { timeoutMs: 90_000 }))) {
    fail('Het Control Plane luistert niet binnen 90 seconden — zie de [api]-regels hierboven.');
    shutdown(1);
  }
  ok(`luistert op http://127.0.0.1:${options.apiPort}`);
  return child;
}

async function startDashboard() {
  step(`Dashboard starten op localhost:${options.webPort}`);

  if (await probePort(options.webPort)) {
    if (await isOwnDashboard(options.webPort)) {
      ok(`draait al op http://localhost:${options.webPort}`);
      return;
    }
    fail(`Poort ${options.webPort} is bezet door iets anders dan het dashboard.`);
    info(`Stop dat proces, of start met --web-port <ander nummer>.`);
    shutdown(1);
  }

  startProcess({
    name: 'web',
    command: npmCommand,
    args: ['run', '--silent', 'dev:web'],
    cwd: ROOT,
    env: {
      STROOMLIJN_WEB_PORT: String(options.webPort),
      STROOMLIJN_API_URL: `http://127.0.0.1:${options.apiPort}`,
    },
  });

  if (!(await waitForPort(options.webPort, { timeoutMs: 90_000 }))) {
    fail('Het dashboard luistert niet binnen 90 seconden — zie de [web]-regels hierboven.');
    shutdown(1);
  }
  ok(`luistert op http://localhost:${options.webPort}`);
}

/* -------------------------------------------------------------------------- */
/*  Stap 6 — health                                                            */
/* -------------------------------------------------------------------------- */

async function verifyHealth() {
  step('Wachten op /api/health/deep');

  let lastReported = '';
  const health = await waitForHttp(`http://127.0.0.1:${options.apiPort}/api/health/deep`, {
    expect: 200,
    timeoutMs: options.healthTimeoutMs,
    onTick: (_elapsed, detail) => {
      if (detail !== lastReported) {
        info(detail);
        lastReported = detail;
      }
    },
  });

  if (!health.ok) {
    fail(`De diepe health-check bleef falen: ${health.detail}`);
    info('Het platform draait mogelijk deels. Bekijk de systeemstatus in het dashboard.');
    shutdown(1);
  }
  ok('database, row level security en de executiemotor zijn in orde');
}

/* -------------------------------------------------------------------------- */
/*  Afsluiten en browser                                                       */
/* -------------------------------------------------------------------------- */

/** @param {string} url */
function openBrowser(url) {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    ok(`browser geopend op ${url}`);
  } catch {
    warn(`Kon de browser niet openen. Ga zelf naar ${url}`);
  }
}

/**
 * Signaal om te stoppen, als exception.
 *
 * Waarom geen `process.exit()` op de plek zelf: dit script doet vlak vóór elke
 * stopbeslissing netwerkwerk — een poort peilen, een health-check ophalen — en
 * die sockets zijn dan nog aan het sluiten. Een harde `process.exit()` daar
 * bovenop trapt op Windows in een libuv-assertie (`UV_HANDLE_CLOSING` in
 * `async.c`). Door het als exception te gooien komt élk pad naar buiten op één
 * plek uit, ruimt daar op, en laat de event-loop zelf leeglopen.
 */
class StopSignal extends Error {
  /** @param {number} code */
  constructor(code) {
    super(`afsluiten met code ${code}`);
    this.name = 'StopSignal';
    this.code = code;
  }
}

/**
 * Stopt het script. Keert nooit terug — de aanroeper hoeft er dus niet zelf
 * achteraan te controleren of hij nog door mag.
 *
 * @param {number} code
 * @returns {never}
 */
function shutdown(code) {
  throw new StopSignal(code);
}

let stopping = false;

/** @param {number} code */
function finish(code) {
  if (stopping) return;
  stopping = true;
  stopAll();
  process.exitCode = code;
  // Normaal loopt de event-loop nu vanzelf leeg. Blijft er toch iets hangen,
  // dan sluit deze timer alsnog af — losgekoppeld, zodat hij het afsluiten
  // niet zelf tegenhoudt, en laat genoeg tijd om handles af te ronden.
  setTimeout(() => process.exit(code), 1000).unref();
}

for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
  process.on(signal, () => {
    if (stopping) return;
    process.stdout.write(`\n${paint('gray', 'Afsluiten — API en dashboard worden gestopt.')}\n`);
    finish(0);
  });
}

// Zonder dit blijven de kindprocessen achter als het script zelf struikelt.
process.on('uncaughtException', (error) => {
  fail(`Onverwachte fout: ${error.message}`);
  finish(1);
});
process.on('unhandledRejection', (reason) => {
  fail(`Onafgehandelde fout: ${reason instanceof Error ? reason.message : String(reason)}`);
  finish(1);
});

try {
  await main();
} catch (error) {
  if (error instanceof StopSignal) {
    finish(error.code);
  } else {
    fail(error instanceof Error ? error.message : String(error));
    finish(1);
  }
}
