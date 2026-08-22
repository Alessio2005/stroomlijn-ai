#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseEnv } from './lib/env-doctor.mjs';
import { fail, info, ok, paint, panel, step, warn } from './lib/log.mjs';
import { probePort } from './lib/net.mjs';
import { clusterExists } from './lib/postgres.mjs';
import { commandExists, runToCompletion } from './lib/processes.mjs';

/**
 * `npm run doctor` — kijken, niets veranderen.
 *
 * Het opstartscript repareert zelf wat het kan: het vult een `.env` aan, maakt
 * een database aan, draait migraties. Dat is precies goed als je wilt starten,
 * en precies verkeerd als je wilt weten wáárom iets niet start — dan verandert
 * de diagnose de patiënt.
 *
 * Dit script raakt daarom niets aan. Het beantwoordt één vraag per regel, en
 * bij elk antwoord dat "nee" is, staat erbij wat de oorzaak is en welk commando
 * het oplost. Dat is dezelfde vorm die de financiële uitzonderingen aanhouden:
 * probleem, oorzaak, actie.
 *
 * De exitcode is 1 zodra er iets blokkeert, zodat dit ook in een script kan.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(ROOT, '..');
const SERVER_ENV = join(ROOT, 'apps', 'server', '.env');
const DEV_DB_DIR = join(ROOT, '.dev-database');
const DEV_DB_PORT = 5433;
const API_PORT = Number(process.env['PORT'] ?? 4000);
const WEB_PORT = Number(process.env['STROOMLIJN_WEB_PORT'] ?? 3001);

/** Sleutels waarzonder het Control Plane bewust weigert te starten. */
const REQUIRED_KEYS = [
  'STROOMLIJN_MASTER_KEY',
  'STROOMLIJN_JWT_SECRET',
  'STROOMLIJN_CORS_ORIGINS',
  'STROOMLIJN_ADMIN_DATABASE_URL',
  'STROOMLIJN_DATABASE_URL',
  'STROOMLIJN_APP_DATABASE_URL',
];

let blocking = 0;

/**
 * @param {string} what
 * @param {string} why    Waarom dit ertoe doet.
 * @param {string} how    Het commando dat het oplost.
 */
function problem(what, why, how) {
  blocking += 1;
  fail(what);
  info(`oorzaak:   ${why}`);
  info(`oplossing: ${how}`);
}

/* -------------------------------------------------------------------------- */

/**
 * De drie `engines`-velden en `.nvmrc`, naast elkaar gelegd.
 *
 * Aanleiding (F-14, 2026-08-20): `.nvmrc` zei 22, de wortel en de site zeiden
 * `>=22`, het platform zei `>=20`, en de platform-README zei *"Node 20+ (zie
 * `.nvmrc`)"* — die verwees dus naar het bestand dat hem tegensprak. CI merkte
 * er niets van, want die gebruikt `node-version-file: .nvmrc` en kreeg altijd
 * 22. Wie de README volgde op Node 20 kreeg een andere uitkomst dan CI en kon
 * niet zien waarom.
 *
 * Dit blokkeert bewust. Een omgeving waarin vier bestanden het oneens zijn over
 * de runtime is een omgeving waarin een foutmelding niets bewijst.
 */
function checkVersieAfspraak() {
  const nvmrcPad = join(REPO, '.nvmrc');
  if (!existsSync(nvmrcPad)) return;
  const nvmrc = readFileSync(nvmrcPad, 'utf8').trim();

  const pakketten = ['package.json', 'stroomlijn-platform/package.json', 'stroomlijn-website/package.json'];
  const afwijkend = [];
  for (const relatiefPad of pakketten) {
    const pad = join(REPO, relatiefPad);
    if (!existsSync(pad)) continue;
    let engines;
    try {
      engines = JSON.parse(readFileSync(pad, 'utf8'))?.engines?.node ?? '';
    } catch {
      continue;
    }
    // `>=22`, `22.x`, `^22` — alleen het hoofdversienummer telt.
    const genoemd = /(\d+)/.exec(String(engines))?.[1] ?? '';
    if (genoemd !== nvmrc) afwijkend.push(`${relatiefPad} zegt "${engines}"`);
  }

  if (afwijkend.length > 0) {
    problem(
      `.nvmrc zegt Node ${nvmrc}, maar niet elk package.json is het daarmee eens.`,
      `${afwijkend.join('; ')}. CI draait op .nvmrc, dus een lezer die het andere bestand volgt, bouwt op een andere runtime dan de build bewijst.`,
      `Zet alle engines-velden op ">=${nvmrc}", of verander .nvmrc bewust — en dan alle vier tegelijk.`,
    );
    return;
  }
  ok(`.nvmrc en de drie engines-velden zijn het eens: Node ${nvmrc}`);
}

/**
 * Zeggen alle plekken die een productversie noemen hetzelfde?
 *
 * Er zijn er tien: acht `package.json`-bestanden, `tauri.conf.json` en de
 * `Cargo.toml` van de schil. Tauri zet zijn versie in de bestandsnaam van elke
 * installer en in het Windows-versieblok; de downloadpagina van de website
 * leest die naam uit het release-manifest. Loopt er één uit de pas, dan wijst
 * de pagina naar een bestand dat niet bestaat — en dat merkt niemand vóór de
 * eerste download, want geen enkele compiler ziet dit.
 *
 * Dezelfde vorm als de Node-afspraak hierboven: geen mening over welk nummer
 * juist is, alleen de eis dat het er één is.
 */
function checkProductversie() {
  const pakketten = [
    'stroomlijn-platform/package.json',
    'stroomlijn-platform/apps/server/package.json',
    'stroomlijn-platform/apps/web/package.json',
    'stroomlijn-platform/apps/desktop/package.json',
    'stroomlijn-platform/packages/connectors/package.json',
    'stroomlijn-platform/packages/engine/package.json',
    'stroomlijn-platform/packages/finance/package.json',
    'stroomlijn-website/package.json',
  ];

  /** @type {Map<string, string[]>} versie -> de plekken waar hij staat */
  const gevonden = new Map();
  const noteer = (versie, waar) => {
    if (typeof versie !== 'string' || versie === '') return;
    gevonden.set(versie, [...(gevonden.get(versie) ?? []), waar]);
  };

  for (const relatiefPad of pakketten) {
    const pad = join(REPO, relatiefPad);
    if (!existsSync(pad)) continue;
    try {
      noteer(JSON.parse(readFileSync(pad, 'utf8')).version, relatiefPad);
    } catch {
      // Een onleesbaar package.json is een ander probleem dan een verkeerde
      // versie, en daar staat elders al een controle op.
    }
  }

  const tauriConf = join(REPO, 'stroomlijn-platform/apps/desktop/src-tauri/tauri.conf.json');
  if (existsSync(tauriConf)) {
    try {
      noteer(JSON.parse(readFileSync(tauriConf, 'utf8')).version, 'tauri.conf.json');
    } catch {
      /* zie boven */
    }
  }

  const cargo = join(REPO, 'stroomlijn-platform/apps/desktop/src-tauri/Cargo.toml');
  if (existsSync(cargo)) {
    // Alleen de versie van het pakket zelf, niet die van een afhankelijkheid —
    // vandaar dat de [package]-sectie eerst wordt afgebakend.
    const sectie = /\[package\]([\s\S]*?)(?:\n\[|$)/.exec(readFileSync(cargo, 'utf8'))?.[1] ?? '';
    noteer(/^\s*version\s*=\s*"([^"]+)"/m.exec(sectie)?.[1], 'src-tauri/Cargo.toml');
  }

  if (gevonden.size === 0) {
    warn('geen enkele productversie gevonden om te vergelijken');
    return;
  }

  if (gevonden.size > 1) {
    const regels = [...gevonden.entries()].map(([versie, waar]) => `${versie}: ${waar.join(', ')}`);
    problem(
      'Niet elke plek noemt dezelfde productversie.',
      `${regels.join(' | ')}. Tauri zet de versie in de bestandsnaam van elke installer, en de ` +
        'downloadpagina bouwt haar links uit het release-manifest. Loopt er één uit de pas, dan ' +
        'biedt de pagina een bestand aan dat niet bestaat.',
      'Zet ze allemaal op hetzelfde nummer.',
    );
    return;
  }

  const [versie] = [...gevonden.keys()];
  const aantal = [...gevonden.values()][0].length;

  /**
   * Het release-manifest mag leeg zijn — dat is een geldige toestand, en de
   * downloadpagina zegt dan dat er nog geen release is. Staat er wél een versie
   * in, dan hoort die te kloppen: een manifest dat een oudere versie noemt,
   * laat de pagina naar de vorige build wijzen.
   */
  const manifest = join(REPO, 'stroomlijn-website/client/src/releases.json');
  if (existsSync(manifest)) {
    try {
      const uitgebracht = JSON.parse(readFileSync(manifest, 'utf8')).versie ?? null;
      if (uitgebracht !== null && uitgebracht !== versie) {
        problem(
          `Het release-manifest noemt ${uitgebracht}, de broncode ${versie}.`,
          'De downloadpagina bouwt haar links uit het manifest, dus zij biedt een andere versie aan dan er gebouwd is.',
          'Draai scripts/write-releases.mjs opnieuw tegen de gebouwde installers.',
        );
        return;
      }
      ok(
        uitgebracht === null
          ? `${aantal} plekken noemen productversie ${versie}; het release-manifest is nog leeg`
          : `${aantal} plekken en het release-manifest noemen productversie ${versie}`,
      );
      return;
    } catch {
      warn('release-manifest is onleesbaar');
    }
  }

  ok(`${aantal} plekken noemen productversie ${versie}`);
}

function checkNode() {
  step('Node');
  const wanted = existsSync(join(REPO, '.nvmrc'))
    ? readFileSync(join(REPO, '.nvmrc'), 'utf8').trim()
    : null;
  const major = Number(process.versions.node.split('.')[0]);
  const minimum = wanted === null ? 22 : Number(wanted);

  if (major < minimum) {
    problem(
      `Node ${process.version} is te oud.`,
      `.nvmrc en de engines-velden vragen Node ${minimum} of nieuwer; oudere versies missen taalfuncties die de code gebruikt.`,
      `Installeer Node ${minimum} of nieuwer.`,
    );
    checkVersieAfspraak();
    return;
  }
  if (wanted !== null && String(major) !== wanted) {
    // Geen blokkade: het draait. Wel het vermelden waard, want CI draait op de
    // versie uit .nvmrc en een verschil verklaart een fout die daar niet optreedt.
    warn(`Node ${process.version}, terwijl .nvmrc ${wanted} noemt.`);
    info('Werkt in de praktijk; CI draait op de versie uit .nvmrc.');
  } else {
    ok(`Node ${process.version}`);
  }
  checkVersieAfspraak();
}

function checkDependencies() {
  step('Afhankelijkheden');
  if (!existsSync(join(ROOT, 'node_modules'))) {
    problem('node_modules ontbreekt.', 'Zonder installatie draait niets.', 'npm install');
    return;
  }
  ok('node_modules aanwezig');

  const platform = `${process.platform}-${process.arch}`;
  const pakket = join(ROOT, 'node_modules', '@embedded-postgres', platform.replace('win32', 'windows'));
  if (existsSync(pakket)) ok(`meegeleverde PostgreSQL beschikbaar (${platform})`);
  else warn(`geen meegeleverde PostgreSQL voor ${platform} — er is dan een containerruntime of eigen server nodig`);
}

function checkEnvironment() {
  step('Configuratie');
  if (!existsSync(SERVER_ENV)) {
    // Geen blokkade: het opstartscript maakt hem aan. Wel zeggen dat dat gaat gebeuren.
    warn('apps/server/.env bestaat nog niet.');
    info('`npm run dev:start` maakt hem aan op basis van .env.example, met verse geheimen.');
    return;
  }

  const values = parseEnv(readFileSync(SERVER_ENV, 'utf8'));
  const missing = REQUIRED_KEYS.filter((key) => (values.get(key) ?? '') === '');
  if (missing.length > 0) {
    problem(
      `apps/server/.env mist: ${missing.join(', ')}.`,
      'Het Control Plane weigert bewust te starten zonder deze waarden.',
      'Verwijder de lege regels en draai `npm run dev:start` — die vult ze buiten productie zelf aan.',
    );
  } else {
    ok(`apps/server/.env compleet (${values.size} sleutels)`);
  }

  const cors = values.get('STROOMLIJN_CORS_ORIGINS') ?? '';
  if (!cors.includes(String(WEB_PORT))) {
    warn(`STROOMLIJN_CORS_ORIGINS noemt poort ${WEB_PORT} niet.`);
    info('Het dashboard krijgt dan CORS-fouten op elk verzoek.');
  }

  if ((values.get('NODE_ENV') ?? 'development') === 'production') {
    warn('NODE_ENV=production in een lokale .env.');
    info('Er wordt dan niets automatisch aangevuld en een ontbrekende sleutel is een harde fout.');
  }
}

/** Wie luistert er op deze poort? Alleen de naam, niet het hele proces. */
function portHolder(port) {
  if (process.platform === 'win32') {
    const found = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$p=(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess; if ($p) { (Get-Process -Id $p).ProcessName + ' (pid ' + $p + ')' }`,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    return found.stdout.trim() === '' ? null : found.stdout.trim();
  }
  const found = spawnSync('lsof', ['-i', `tcp:${port}`, '-sTCP:LISTEN', '-Fcn'], { encoding: 'utf8' });
  const name = /^c(.+)$/m.exec(found.stdout ?? '');
  return name === null ? null : name[1];
}

async function checkPorts() {
  step('Poorten');
  for (const [port, what] of [
    [WEB_PORT, 'dashboard'],
    [API_PORT, 'Control Plane'],
    [DEV_DB_PORT, 'ontwikkeldatabase'],
  ]) {
    if (!(await probePort(Number(port)))) {
      ok(`${port} vrij (${what})`);
      continue;
    }
    const holder = portHolder(Number(port));
    // Bezet is niet hetzelfde als fout: dit is precies wat je ziet als het
    // platform al draait. Het opstartscript herkent zijn eigen processen.
    info(`${port} bezet door ${holder ?? 'een onbekend proces'} — ${what} draait mogelijk al`);
  }
}

async function checkDatabase() {
  step('Database');

  const up = await probePort(DEV_DB_PORT);
  if (!up) {
    if (clusterExists(DEV_DB_DIR)) {
      warn('Het meegeleverde cluster bestaat maar draait niet.');
      info('`npm run dev:start` start hem; `npm run dev:stop` stopt hem.');
    } else {
      info('Er draait nog geen ontwikkeldatabase; `npm run dev:start` maakt er een aan.');
    }
    /**
     * Het gevolg erbij, want wie het niet weet leidt het niet af.
     *
     * Tot 2026-08-21 stopte deze melding hier, en dat leek genoeg: de lezer
     * weet nu dat de database stilstaat. Maar de vraag die hij daarna stelt is
     * "kan ik dan wel testen?", en het antwoord daarop is sindsdien ja --
     * `npm test` start zijn eigen exemplaar zodra de geconfigureerde database
     * niet antwoordt. Voor die reparatie was het antwoord stilzwijgend nee, en
     * merkte niemand het, want de suite meldde groen.
     */
    info('`npm test` heeft hem niet nodig: die start zelf een exemplaar (eerste keer ~40 s langer).');
    return;
  }

  if (!existsSync(SERVER_ENV)) {
    info('Database luistert, maar zonder .env valt er niets te controleren.');
    return;
  }

  const values = parseEnv(readFileSync(SERVER_ENV, 'utf8'));
  const url = values.get('STROOMLIJN_DATABASE_URL');
  if (url === undefined || url === '') return;

  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (error) {
    problem(
      'Kan niet verbinden met de database.',
      error instanceof Error ? error.message : String(error),
      'Klopt het wachtwoord in STROOMLIJN_DATABASE_URL met de draaiende database? Bij twijfel: `npm run dev:stop` en opnieuw starten.',
    );
    return;
  }

  try {
    const applied = await client.query('SELECT count(*)::int AS n FROM schema_migrations');
    ok(`verbonden; ${applied.rows[0].n} migratie(s) toegepast`);
  } catch {
    warn('De database is bereikbaar maar heeft nog geen migraties.');
    info('`npm run db:prepare` past ze toe.');
  } finally {
    await client.end();
  }
}

async function checkContainerRuntime() {
  step('Containerruntime (optioneel)');
  if (!commandExists('docker')) {
    info('Geen docker-commando gevonden — het meegeleverde cluster wordt gebruikt.');
    return;
  }
  const probe = await runToCompletion({
    command: 'docker',
    args: ['info', '--format', '{{.ServerVersion}}'],
    cwd: ROOT,
    quiet: true,
    timeoutMs: 8000,
  });
  if (probe.code === 0) ok(`docker draait (server ${probe.output.trim()})`);
  else {
    // Uitdrukkelijk geen probleem: sinds het meegeleverde cluster bestaat, is
    // dit een voorkeur en geen vereiste. Het stond hier eerder wél in de weg.
    info('Het docker-commando bestaat maar de dienst antwoordt niet — dat is geen blokkade meer.');
  }
}

function checkDisk() {
  step('Schijfruimte');
  try {
    const stats = statfsSync(ROOT);
    const freeGb = (stats.bfree * stats.bsize) / 1024 ** 3;
    const text = `${freeGb.toFixed(1)} GB vrij op de schijf met de repository`;
    if (freeGb < 2) {
      problem(
        `Nog maar ${text}.`,
        'Een PostgreSQL-cluster, node_modules en een build passen daar niet meer bij.',
        'Maak ruimte vrij voordat u verder gaat.',
      );
    } else if (freeGb < 10) {
      warn(`${text} — krap.`);
    } else {
      ok(text);
    }
  } catch {
    info('Schijfruimte niet te bepalen op dit platform.');
  }
}

/* -------------------------------------------------------------------------- */

process.stdout.write(`\n${paint('bold', 'Stroomlijn doctor')} ${paint('gray', '— kijkt, verandert niets')}\n`);

// `--versions` draait alleen de afspraakcontrole. Dat is de enige controle in
// dit script die zinvol is in CI: poorten, .env en de ontwikkeldatabase gaan
// over een werkplek, niet over een build, en zouden daar altijd rood staan.
if (process.argv.includes('--versions')) {
  step('Versie-afspraak');
  checkVersieAfspraak();
  checkProductversie();
  process.exitCode = blocking === 0 ? 0 : 1;
  process.stdout.write('\n');
} else {

checkNode();
checkDependencies();
checkEnvironment();
await checkPorts();
await checkContainerRuntime();
await checkDatabase();
checkDisk();

if (blocking === 0) {
  panel('Niets blokkeert', ['Start het platform met `npm run dev:start`.']);
  process.exitCode = 0;
} else {
  process.stdout.write(
    `\n${paint('red', `${blocking} ding(en) blokkeren het starten.`)} Los ze op in de volgorde hierboven.\n`,
  );
  process.exitCode = 1;
}

}
