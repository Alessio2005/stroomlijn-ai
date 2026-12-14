import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { waitForPort, waitForPortFree } from './net.mjs';

/**
 * Een ontwikkeldatabase zonder Docker.
 *
 * De testopstelling (`apps/server/test/global-postgres.ts`) startte al een echte
 * PostgreSQL 18.4 uit `embedded-postgres`, met meegeleverde binaries en zonder
 * losse installatie. Het opstartscript kon dat niet: dat had Docker nodig, en
 * Docker start op de ontwikkelmachine van deze repository al drie fases niet.
 * Het gevolg was een platform dat je niet kon starten om een reden die niets
 * met het platform te maken had.
 *
 * **Waarom hier niet de `EmbeddedPostgres`-klasse zelf gebruikt wordt.** Die
 * registreert een exit-hook die het cluster neerhaalt zodra het proces dat hem
 * importeerde afsluit. Voor een testrun is dat precies goed. Voor `dev:start`
 * is het verkeerd: de database hoort een achtergronddienst te zijn die een
 * Ctrl+C op het opstartscript overleeft — dat is de afspraak die `dev:stop`
 * waarmaakt. Daarom spreken we `pg_ctl` rechtstreeks aan en laat het cluster
 * los van dit proces.
 *
 * **Waarom `pg_ctl` losgekoppeld en zonder omleidingen start.** De postmaster
 * erft anders de stdout/stderr-handles van de aanroeper en sluit die nooit,
 * waardoor het aanroepende commando blijft hangen tot de database stopt. Dat
 * kostte eerder uren. `pg_ctl` schrijft zelf naar `-l`; wij wachten op de poort.
 */

/** Waar de binaries staan, per platform. Spiegelt `embedded-postgres/dist/binary.js`. */
async function binaries() {
  const platform = process.platform;
  const arch = process.arch;
  const pakket =
    platform === 'win32' && arch === 'x64'
      ? '@embedded-postgres/windows-x64'
      : platform === 'darwin' && (arch === 'arm64' || arch === 'x64')
        ? `@embedded-postgres/darwin-${arch}`
        : platform === 'linux' && ['x64', 'arm64', 'arm', 'ia32', 'ppc64'].includes(arch)
          ? `@embedded-postgres/linux-${arch}`
          : null;

  if (pakket === null) {
    throw new Error(`Geen meegeleverde PostgreSQL voor ${platform}/${arch}.`);
  }

  try {
    return /** @type {{ pg_ctl: string, initdb: string, postgres: string }} */ (await import(pakket));
  } catch (error) {
    throw new Error(
      `Het pakket ${pakket} is niet geïnstalleerd. Draai \`npm install\` in stroomlijn-platform/. ` +
        `(${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

/** Is deze map al een PostgreSQL-cluster? `PG_VERSION` is het eerste dat initdb schrijft. */
export function clusterExists(dataDir) {
  return existsSync(join(dataDir, 'PG_VERSION'));
}

/** Draait er een postmaster voor deze map? */
export async function clusterRunning(dataDir) {
  const { pg_ctl } = await binaries();
  const result = spawnSync(pg_ctl, ['-D', dataDir, 'status'], { encoding: 'utf8', windowsHide: true });
  // pg_ctl status: 0 = draait, 3 = draait niet, 4 = geen geldige datamap.
  return result.status === 0;
}

/**
 * Maakt het cluster aan als het nog niet bestaat.
 *
 * Het wachtwoord komt via een bestand en niet via de omgeving of de
 * commandoregel: op een gedeelde machine is een commandoregel voor iedereen
 * leesbaar in de processenlijst.
 *
 * @param {{ dataDir: string, password: string, log?: (message: string) => void }} options
 */
async function initialiseCluster({ dataDir, password, log }) {
  const { initdb } = await binaries();
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');

  mkdirSync(dataDir, { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), 'stroomlijn-initdb-'));
  const passwordFile = join(tempDir, 'pw');
  writeFileSync(passwordFile, password, { encoding: 'utf8', mode: 0o600 });

  try {
    log?.('cluster aanmaken (eenmalig, ongeveer een halve minuut)');
    const result = spawnSync(
      initdb,
      [
        '--pgdata', dataDir,
        '--username', 'postgres',
        '--pwfile', passwordFile,
        '--auth', 'scram-sha-256',
        '--encoding', 'UTF8',
        // `C` en niet de systeemlocale: dezelfde sorteervolgorde als in CI en in
        // productie. Een database die lokaal anders sorteert dan in productie
        // levert testresultaten op die nergens anders gelden.
        '--locale', 'C',
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    if (result.status !== 0) {
      throw new Error(`initdb faalde (code ${result.status}): ${(result.stderr || result.stdout || '').trim()}`);
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Zorgt dat er een PostgreSQL luistert op `port`, met `postgres`/`password` als
 * superuser. Bestaat het cluster nog niet, dan wordt het aangemaakt.
 *
 * @param {{ dataDir: string, port: number, password: string, log?: (message: string) => void }} options
 * @returns {Promise<void>}
 */
export async function startCluster({ dataDir, port, password, log }) {
  const { pg_ctl } = await binaries();

  if (!clusterExists(dataDir)) {
    await initialiseCluster({ dataDir, password, log });
  }

  const logFile = join(dataDir, 'postgres.log');
  log?.(`pg_ctl start -D ${dataDir} (log: ${logFile})`);

  // Losgekoppeld en zonder overgenomen handles: zie de toelichting bovenaan.
  const child = spawn(
    pg_ctl,
    ['-D', dataDir, '-l', logFile, '-o', `-p ${port} -h 127.0.0.1`, '-w', 'start'],
    { detached: true, stdio: 'ignore', windowsHide: true },
  );
  child.unref();

  if (!(await waitForPort(port, { timeoutMs: 60_000 }))) {
    throw new Error(
      `PostgreSQL luistert niet binnen een minuut op poort ${port}. Kijk in ${logFile} wat er misging.`,
    );
  }
}

/**
 * Wacht tot PostgreSQL daadwerkelijk verbindingen accepteert.
 *
 * Een luisterende poort is niet hetzelfde als een bruikbare database, en dat
 * verschil kostte hier een mislukte start. De postmaster bindt zijn socket
 * meteen en weigert daarna élke verbinding met `57P03: the database system is
 * starting up` zolang hij herstelt van een vorige sessie die niet netjes werd
 * afgesloten. Op deze machine duurde dat gemeten 37 seconden — het cluster
 * synchroniseert dan zijn datamap, en een virusscanner maakt dat langzamer:
 * `.dev-database/postgres.log` meldde er ook een `sharing violation` bij.
 *
 * Stap 3 startte in die 37 seconden, kreeg 57P03 terug en viel om, terwijl de
 * database twee tellen later prima werkte. `pg_ctl -w` had dit voorkomen, maar
 * die vlag doet hier niets: het proces wordt bewust losgekoppeld gestart (zie
 * de toelichting bovenaan dit bestand), dus er wacht niemand op.
 *
 * **Wat "klaar" betekent.** Elk antwoord dat géén "ik start nog op" is. Een
 * afgewezen wachtwoord of een ontbrekende database bewijst óók dat de server
 * verbindingen aanneemt — en dat is precies wat de volgende stap nodig heeft.
 * Zo werkt deze controle ook zonder geldige gegevens.
 *
 * @param {{ port: number, user?: string, password?: string, timeoutMs?: number, log?: (message: string) => void }} options
 * @returns {Promise<boolean>}
 */
export async function waitForReady({ port, user = 'postgres', password = '', timeoutMs = 180_000, log }) {
  const { default: pg } = await import('pg');

  /*
   * Een leeg wachtwoord is geen wachtwoord.
   *
   * Tegen een cluster met scram-sha-256 klapt `pg` er dan clientzijdig op stuk
   * ("SASL: client password must be a string") vóórdat de server iets terugzegt
   * — en dan meet deze controle niets meer. Met een willekeurige waarde krijgen
   * we netjes 28P01 terug, en dat is óók een antwoord: de server neemt
   * verbindingen aan. Precies wat hier vastgesteld moet worden.
   */
  const wachtwoord = password === '' ? 'x' : password;

  /** Antwoorden die bewijzen dat de server luistert én antwoordt. */
  const KLAAR = new Set(['28P01', '28000', '3D000']);
  /** Antwoorden die betekenen: nog even geduld. */
  const BEZIG = new Set(['57P03', '57P02', '08006', '08001', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT']);

  const deadline = Date.now() + timeoutMs;
  let gemeld = false;

  while (Date.now() < deadline) {
    const client = new pg.Client({
      host: '127.0.0.1',
      port,
      user,
      password: wachtwoord,
      database: 'postgres',
      connectionTimeoutMillis: 5000,
    });
    try {
      await client.connect();
      await client.end();
      return true;
    } catch (error) {
      const code = /** @type {{ code?: string }} */ (error)?.code ?? '';
      try {
        await client.end();
      } catch {
        // Een verbinding die nooit tot stand kwam, hoeft niet netjes dicht.
      }
      if (KLAAR.has(code)) return true;
      /*
       * Geen SQLSTATE, maar wél een antwoord: alles wat over authenticatie
       * gaat bewijst dat de server verbindingen aanneemt. Dat is waar deze
       * controle over gaat -- of de gegevens kloppen, blijkt bij de volgende
       * stap, met een nette melding.
       */
      const melding = error instanceof Error ? error.message : String(error);
      if (code === '' && /SASL|password|authenticat/i.test(melding)) return true;
      /*
       * De allereerste start van de postgres-container (Docker Desktop, ook op
       * Windows): de image start eerst een tijdelijke server die alleen op een
       * unix-socket luistert, voert daar de initialisatie uit, en herstart pas
       * daarna met TCP. Docker neemt de verbinding op de gepubliceerde poort al
       * wel aan en verbreekt hem meteen weer, en `pg` meldt dat zonder SQLSTATE
       * als "Connection terminated unexpectedly". Dat is "nog even geduld",
       * geen afgewezen wachtwoord -- en het hoort dus niet als fout te eindigen.
       */
      const TIJDELIJK = code === '' && /terminated unexpectedly|ECONNRESET|ECONNREFUSED|timeout|starting up/i.test(melding);
      if (!BEZIG.has(code) && !TIJDELIJK) throw error;
      if (!gemeld) {
        log?.('de database herstelt van een vorige sessie; ik wacht tot hij verbindingen aanneemt');
        gemeld = true;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  return false;
}

/**
 * Stopt het cluster. `-m fast` rolt lopende transacties terug en sluit netjes
 * af; `smart` zou wachten tot de laatste verbinding weg is, en dat is bij een
 * blijven hangen dev-server nooit.
 *
 * @param {{ dataDir: string, port: number }} options
 * @returns {Promise<boolean>}
 */
export async function stopCluster({ dataDir, port }) {
  if (!clusterExists(dataDir)) return false;
  const { pg_ctl } = await binaries();
  const result = spawnSync(pg_ctl, ['-D', dataDir, '-m', 'fast', '-w', 'stop'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return false;
  await waitForPortFree(port, 10_000);
  return true;
}

/**
 * Haalt de superuser-gegevens uit een verbindings-URL.
 *
 * Het cluster wordt aangemaakt met precies het wachtwoord dat `.env` al
 * noemt, en niet andersom. De configuratie is de waarheid; de database past
 * zich aan. Zou het omgekeerd zijn, dan werkt een verse database niet met een
 * bestaande `.env` — en dat is precies de fout die iemand een uur kost, omdat
 * hij zich voordoet als "wachtwoordauthenticatie mislukt".
 *
 * @param {string | undefined} url
 * @returns {{ user: string, password: string, port: number } | null}
 */
export function parseAdminUrl(url) {
  if (url === undefined || url === '') return null;
  try {
    const parsed = new URL(url);
    if (parsed.password === '') return null;
    return {
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      port: Number(parsed.port === '' ? 5432 : parsed.port),
    };
  } catch {
    return null;
  }
}
