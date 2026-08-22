import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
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

/**
 * Antwoordt er werkelijk een database op deze URL?
 *
 * Bewust een échte verbinding en geen TCP-probe: op de poort van een
 * ontwikkeldatabase kan van alles luisteren, en "er staat iets open" is geen
 * bewijs dat de tests er terecht kunnen. Dit doet precies wat de eerste test
 * ook zou doen, alleen twee seconden eerder en met een leesbare uitkomst.
 */
async function databaseAntwoordt(connectionString: string): Promise<boolean> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 3_000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

export async function setup(): Promise<void> {
  loadEnvFile();

  const uitOmgeving = process.env['STROOMLIJN_DATABASE_URL'] ?? '';
  const appUitOmgeving = process.env['STROOMLIJN_APP_DATABASE_URL'] ?? '';

  if (uitOmgeving !== '' && appUitOmgeving !== '') {
    /**
     * Gezet is niet hetzelfde als bereikbaar.
     *
     * Tot 2026-08-21 keek deze controle alleen of de variabelen ergens een
     * waarde hadden. Op de machine van de oprichter wijst `.env` naar poort
     * 5433 en stond het meegeleverde cluster stil; het gevolg was 19 rode
     * bestanden, 248 stil overgeslagen tests -- en een `.vitest-count.json` die
     * er `full: true` van maakte. De terugval die twintig regels hieronder
     * staat en die dit bestand in zijn eigen commentaar belooft, sprong niet
     * in, omdat een niet-lege string als bewijs gold.
     *
     * Nu telt alleen een database die antwoordt. Een onbereikbare URL wordt
     * behandeld als afwezig, en de terugval doet waar hij voor bedoeld is.
     */
    if (await databaseAntwoordt(uitOmgeving)) {
      process.stdout.write('• database uit de omgeving — embedded PostgreSQL niet gestart\n');
      return;
    }
    process.stdout.write(
      `• STROOMLIJN_DATABASE_URL is gezet maar antwoordt niet — terugval op de meegeleverde PostgreSQL\n`,
    );
  }

  /**
   * De ontsnappingsklep, en hij bestaat voor precies één ding.
   *
   * De CI-taak `harnas-faalt-hard` toetst het omgekeerde van wat een suite
   * normaal toetst: dat hij rood wordt als de database er niet is. Zonder deze
   * vlag zou de terugval hierboven altijd inspringen en zou die taak niets
   * kunnen bewijzen -- en dan zou de reparatie van 2026-08-21 stilletjes kunnen
   * terugrotten bij de eerstvolgende refactor van dit bestand.
   *
   * Nergens anders gebruiken. Wie hem in een gewone run zet, krijgt precies de
   * stil-overgeslagen suite terug die hier bestreden wordt.
   */
  if ((process.env['STROOMLIJN_TEST_NO_EMBEDDED'] ?? '') !== '') {
    process.stdout.write('• STROOMLIJN_TEST_NO_EMBEDDED staat aan — geen terugval, de suite hoort nu om te vallen\n');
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
    /**
     * Dezelfde vlaggen als `scripts/lib/postgres.mjs`, en dat is geen
     * netheid maar een reparatie.
     *
     * Zonder `--encoding` neemt initdb de systeemlocale over. Op een
     * Nederlandse Windows is dat WIN1252, en dan valt `db:prepare` om op
     * *"new encoding (UTF8) is incompatible with the encoding of the template
     * database (WIN1252)"*. Dat gebeurde tot 2026-08-21 nooit, om de
     * verkeerde reden: het terugvalpad sprong hier nooit in (zie de probe
     * bovenaan), dus deze weg was op Windows nog nooit gelopen. De
     * opstartscripts wisten het antwoord al; deze opstelling niet.
     *
     * `C` en niet de systeemlocale, om dezelfde reden als daar: sorteervolgorde
     * die per machine verschilt maakt een `ORDER BY` per machine anders, en
     * dan is een groene suite lokaal geen uitspraak over CI.
     */
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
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
    await verwijderMetGeduld(dataDirectory);
    dataDirectory = undefined;
  }
}

/**
 * De datamap weggooien, en niet omvallen als Windows hem nog vasthoudt.
 *
 * ============================================================================
 * WAAROM HIER EEN LUS STAAT EN GEEN `rmSync`
 * ============================================================================
 *
 * `postgres.stop()` keert terug zodra het hoofdproces weg is. Op Windows leeft
 * de checkpointer soms nog een fractie langer, en zolang die een bestand open
 * heeft, geeft `rmdir` `EBUSY`. Dat kwam er in de uitvoer uit als:
 *
 *   `[Error: EBUSY: resource busy or locked, rmdir 'C:...stroomlijn-pg-14IFRb']`
 *
 * gevolgd door *"Tests closed successfully but something prevents the main
 * process from exiting"* — een groene suite met een rode staart. Op een
 * bouwmachine is dat geen schoonheidsfoutje: de job blijft hangen tot zijn
 * time-out.
 *
 * Vandaar: een paar korte pogingen, en daarna opgeven **met een melding**. Een
 * achtergebleven map in `%TEMP%` is geen testfout — de tests zijn al gedraaid en
 * al beoordeeld — maar hem stilzwijgend laten staan is hoe een tijdelijke map
 * een permanente wordt. Wie het ziet, kan hem weggooien.
 */
async function verwijderMetGeduld(map: string): Promise<void> {
  const pogingen = [0, 100, 250, 500, 1000];
  for (const wachten of pogingen) {
    if (wachten > 0) await new Promise((klaar) => setTimeout(klaar, wachten));
    try {
      rmSync(map, { recursive: true, force: true });
      return;
    } catch (fout) {
      const code = (fout as NodeJS.ErrnoException).code;
      // Alleen "hij is nog bezig" is het wachten waard. Een rechtenprobleem of
      // een kapot pad lost zich met tijd niet op.
      if (code !== 'EBUSY' && code !== 'ENOTEMPTY' && code !== 'EPERM') throw fout;
    }
  }
  process.stdout.write(
    [
      `! tijdelijke databasemap kon niet worden opgeruimd en blijft staan: ${map}`,
      '  (de tests zijn wel gedraaid; dit is opruiming, geen uitslag)',
      '',
    ].join('\n'),
  );
}
