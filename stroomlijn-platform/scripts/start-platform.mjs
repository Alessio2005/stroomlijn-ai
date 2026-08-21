#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureServerEnv } from './lib/env-doctor.mjs';
import { fail, info, ok, panel, paint, step, warn } from './lib/log.mjs';
import { probePort, waitForHttp, waitForPort } from './lib/net.mjs';
import { parseAdminUrl, startCluster, waitForReady } from './lib/postgres.mjs';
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
 * De volgorde is niet vrij te kiezen: het Control Plane weigert te luisteren
 * zolang Row Level Security niet aantoonbaar geldt, en het dashboard heeft
 * weinig te tonen zonder API. Elke stap wacht daarom op een controleerbaar
 * signaal — een poort die luistert, een exitcode, een health-check die 200
 * geeft — en niet op een vaste `sleep`.
 *
 * Sinds Fase 6 is dit aanzienlijk minder werk. De externe executiemotor die
 * hier stond bracht zijn eigen PostgreSQL, zijn eigen wachtrijdienst, ~124 eigen
 * migraties en een startduur van minuten mee. Die is verwijderd (DEC-008); wat
 * overblijft is één database, de API en het dashboard.
 *
 * Wat dit script níét doet: de database afsluiten bij Ctrl+C. Die draait bewust
 * als achtergronddienst. Gebruik `npm run dev:stop` om alles neer te halen.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENV = join(ROOT, 'apps', 'server', '.env');
const SERVER_ENV_EXAMPLE = join(ROOT, 'apps', 'server', '.env.example');
const DEV_COMPOSE = join(ROOT, 'infra', 'dev', 'docker-compose.yml');
/** De ontwikkeldatabase luistert bewust niet op 5432; zie infra/dev/docker-compose.yml. */
const DEV_DB_PORT = 5433;
/** Datamap van het meegeleverde cluster, gebruikt als er geen containerruntime is. */
const DEV_DB_DIR = join(ROOT, '.dev-database');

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
    webPort: Number(value('web-port', process.env['STROOMLIJN_WEB_PORT'] ?? '3001')),
    skipDatabase: flag('skip-database'),
    /*
     * `--no-container` dwingt de weg zonder containerruntime af.
     *
     * Nodig om die weg te kúnnen toetsen: een CI-runner heeft docker altijd,
     * dus zonder deze vlag bewijst een groene build alleen dat het pad werkt
     * dat al werkte. De schone-kloontest draait hier bewust mee.
     */
    useContainer: !flag('no-container'),
    open: !flag('no-open'),
    healthTimeoutMs: Number(value('health-timeout', '180')) * 1000,
  };
}

async function main() {
  process.stdout.write(
    `\n${paint('bold', 'Stroomlijn-platform')} ${paint('gray', '— Control Plane + dashboard')}\n`,
  );

  const configuration = await prepareConfiguration();
  await startDatabase(configuration.values['STROOMLIJN_ADMIN_DATABASE_URL']);
  await prepareDatabase();
  const api = await startControlPlane();
  await startDashboard();
  await verifyHealth();

  const dashboardUrl = `http://localhost:${options.webPort}`;
  /** Draait alles al buiten dit script om? Dan valt er hier niets te bewaken. */
  const supervising = ownedProcesses() > 0;

  panel('Het platform draait', [
    `${paint('bold', 'Dashboard')}      ${dashboardUrl}`,
    `${paint('bold', 'Control Plane')}  http://127.0.0.1:${options.apiPort}`,
    `${paint('bold', 'Systeemstatus')}  ${dashboardUrl}/systeem`,
    `${paint('gray', 'Database')}       ${paint('gray', `127.0.0.1:${DEV_DB_PORT} (alleen lokaal)`)}`,
    '',
    supervising
      ? paint('gray', 'Ctrl+C stopt API en dashboard. `npm run dev:stop` stopt ook de database.')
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
  return report;
}

/* -------------------------------------------------------------------------- */
/*  Stap 2 -- PostgreSQL                                                       */
/* -------------------------------------------------------------------------- */

/**
 * De ontwikkeldatabase.
 *
 * Hier stond tot Fase 6 het starten van een hele externe stack: PostgreSQL,
 * een wachtrijdienst en een executiemotor met eigen migraties, samen goed voor minuten
 * wachten bij een koude start. Twee van de drie waren er alleen omdat de derde
 * ze nodig had. Wat het platform zelf gebruikt is deze ene database.
 */
/**
 * Is er een containerruntime die ook echt antwoordt?
 *
 * `commandExists('docker')` was hier niet genoeg. Docker Desktop laat het
 * commando achter op het pad, ook wanneer de dienst eronder niet draait — en
 * dan bestaat het commando wel, maar doet het niets. Dit is precies de situatie
 * op de ontwikkelmachine van deze repository, en het verschil tussen "er is een
 * probleem" en "we nemen de andere weg".
 */
async function dockerUsable() {
  if (!options.useContainer) return false;
  if (!commandExists('docker')) return false;
  const probe = await runToCompletion({
    command: 'docker',
    args: ['info', '--format', '{{.ServerVersion}}'],
    cwd: ROOT,
    quiet: true,
    timeoutMs: 8000,
  });
  return probe.code === 0;
}

/**
 * @param {string | undefined} adminUrl De superuser-URL uit apps/server/.env.
 */
async function startDatabase(adminUrl) {
  step('PostgreSQL starten');

  if (options.skipDatabase) {
    warn('--skip-database: er wordt geen database gestart');
    return;
  }

  /*
   * De configuratie bepaalt het wachtwoord, niet de database.
   *
   * Andersom is de valkuil: een verse database met een eigen wachtwoord naast
   * een bestaande `.env` geeft "password authentication failed", en dat leest
   * als een kapotte database terwijl er niets kapot is. Beide wegen hieronder
   * krijgen daarom hetzelfde wachtwoord opgelegd — dat wat er al staat.
   */
  const admin = parseAdminUrl(adminUrl);

  /**
   * Elke weg hieronder eindigt hier.
   *
   * Deze stap was klaar zodra de poort luisterde, en dat is te vroeg: een
   * postmaster die herstelt van een vorige sessie bindt zijn socket meteen en
   * weigert daarna alles met `57P03`. Stap 3 liep daar op stuk. Nu is stap 2
   * pas klaar als de database antwoordt.
   *
   * @param {string} herkomst
   */
  const wachtTotBruikbaar = async (herkomst) => {
    let bruikbaar = false;
    try {
      bruikbaar = await waitForReady({
        port: DEV_DB_PORT,
        user: admin?.user,
        password: admin?.password,
        log: info,
      });
    } catch (error) {
      fail(`PostgreSQL luistert, maar weigert de verbinding: ${error instanceof Error ? error.message : String(error)}`);
      info('Oorzaak:   dit is geen opstartprobleem — de gegevens in apps/server/.env passen niet bij deze database.');
      info('Oplossing: gooi .dev-database/ weg voor een verse database, of zet het juiste wachtwoord in .env.');
      shutdown(1);
    }
    if (!bruikbaar) {
      fail('PostgreSQL luistert wel, maar neemt binnen drie minuten geen verbindingen aan.');
      info(`Oorzaak:   waarschijnlijk een langdurig herstel na een onnette afsluiting.`);
      info(`Oplossing: kijk in ${join(DEV_DB_DIR, 'postgres.log')} en start opnieuw zodra daar "ready to accept connections" staat.`);
      shutdown(1);
    }
    ok(`PostgreSQL neemt verbindingen aan op 127.0.0.1:${DEV_DB_PORT} (${herkomst})`);
  };

  if (await probePort(DEV_DB_PORT)) {
    info(`er luistert al iets op 127.0.0.1:${DEV_DB_PORT}`);
    await wachtTotBruikbaar('draaide al');
    return;
  }

  if (admin === null) {
    fail('STROOMLIJN_ADMIN_DATABASE_URL ontbreekt of bevat geen wachtwoord.');
    info('Oorzaak:   zonder superuser-gegevens kan er geen database aangemaakt worden.');
    info('Oplossing: verwijder de regel uit apps/server/.env en start opnieuw — hij wordt dan aangevuld.');
    shutdown(1);
  }

  if (!options.useContainer) info('--no-container: het meegeleverde cluster wordt gebruikt');

  if (await dockerUsable()) {
    info('docker compose -f infra/dev/docker-compose.yml up -d');
    const result = await runToCompletion({
      command: 'docker',
      args: ['compose', '-f', DEV_COMPOSE, 'up', '-d'],
      cwd: ROOT,
      // Een bestaand volume houdt zijn eigen wachtwoord; dit geldt alleen bij
      // de allereerste start van dat volume. Zie de melding hieronder.
      env: { STROOMLIJN_DEV_DB_PASSWORD: admin.password },
    });
    if (result.code === 0 && (await waitForPort(DEV_DB_PORT, { timeoutMs: 120_000 }))) {
      await wachtTotBruikbaar('container');
      return;
    }
    warn('De containerruntime kon PostgreSQL niet starten; ik val terug op het meegeleverde cluster.');
  } else {
    info('geen werkende containerruntime — ik gebruik de meegeleverde PostgreSQL');
  }

  /*
   * Het meegeleverde cluster.
   *
   * Dezelfde hoofdversie en dezelfde binaries als de testopstelling gebruikt,
   * dus geen losse installatie en geen container. De data blijft staan in
   * `.dev-database/`; `dev:stop` stopt het cluster maar gooit niets weg.
   */
  try {
    await startCluster({
      dataDir: DEV_DB_DIR,
      port: DEV_DB_PORT,
      password: admin.password,
      log: info,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    info(`Oplossing: start zelf een PostgreSQL 18 op poort ${DEV_DB_PORT} en draai met --skip-database.`);
    shutdown(1);
  }
  await wachtTotBruikbaar('meegeleverd cluster in .dev-database/');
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
      info('PostgreSQL lijkt niet te luisteren. Draai `docker compose -f infra/dev/docker-compose.yml up -d`.');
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
 * Stap 2 maakt dat onderscheid voor de database al; hier hoort het net zo te gaan.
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

async function startControlPlane() {
  step(`Control Plane starten op 127.0.0.1:${options.apiPort}`);

  if (await probePort(options.apiPort)) {
    if (await isOwnControlPlane(options.apiPort)) {
      ok(`draait al op http://127.0.0.1:${options.apiPort}`);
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
