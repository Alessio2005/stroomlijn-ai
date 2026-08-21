#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * De marketingsite en het platform naast elkaar, met één commando.
 *
 * Dit zijn bewust twee losse projecten: eigen package-lock, eigen
 * afhankelijkheden, geen gedeelde code. Ze horen niet in één workspace te
 * zitten — een marketingsite die de dependencytree van een financieel dashboard
 * meesleept is precies wat beide package.json's beschrijven te vermijden. Wat
 * er wél ontbrak, was een plek die ze tegelijk aanzet en vertelt waar ze staan.
 *
 * Geen `concurrently`, `turbo` of `nx`: dat is een pakket — en op termijn een
 * lockfile en een node_modules in de wortel — voor iets wat vijftig regels
 * `spawn` ook doet. Diezelfde afweging staat in `stroomlijn-website/scripts/lint.mjs`
 * en in `stroomlijn-website/server/index.js`. De conventies hieronder komen uit
 * `stroomlijn-platform/scripts/lib/processes.mjs`.
 *
 * Gebruik:
 *   node scripts/dev.mjs            beide
 *   node scripts/dev.mjs website    alleen de site
 *   node scripts/dev.mjs app        alleen het platform
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Eén plek voor de poortverdeling; de rest van dit script leest hier. */
const PORTS = {
  website: Number(process.env['WEBSITE_PORT'] ?? 3000),
  app: Number(process.env['APP_PORT'] ?? process.env['STROOMLIJN_WEB_PORT'] ?? 3001),
  api: Number(process.env['PORT'] ?? 4000),
};

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

/* -------------------------------------------------------------------------- */
/*  Kleur                                                                      */
/* -------------------------------------------------------------------------- */

const CODES = { reset: 0, bold: 1, gray: 90, red: 31, blue: 34, cyan: 36 };
const useColor = process.stdout.isTTY === true && process.env['NO_COLOR'] === undefined;

/**
 * @param {keyof typeof CODES} name
 * @param {string} text
 */
const paint = (name, text) => (useColor ? `\u001B[${CODES[name]}m${text}\u001B[0m` : text);

/* -------------------------------------------------------------------------- */
/*  Processen                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Sinds CVE-2024-27980 weigert Node op Windows een `.cmd` te starten zonder
 * shell. Met shell moet alles als één string mee: `args` combineren met
 * `shell: true` levert DEP0190 op en plakt de argumenten ongequoot aan elkaar —
 * en het pad van deze repository bevat een spatie ("...\\Ai Automate\\...").
 *
 * @param {string} argument
 */
function quote(argument) {
  if (argument === '') return '""';
  return /[\s&|<>^"]/.test(argument) ? `"${argument.replace(/"/g, '\\"')}"` : argument;
}

/** @type {{ name: string, child: import('node:child_process').ChildProcess }[]} */
const running = [];

/**
 * @param {object} options
 * @param {string} options.name
 * @param {'blue' | 'cyan'} options.color
 * @param {readonly string[]} options.args
 * @param {string} options.cwd
 * @param {Record<string, string>} [options.env]
 */
function start(options) {
  const label = paint(options.color, `[${options.name}]`);
  const command = isWindows ? [quote(npm), ...options.args.map(quote)].join(' ') : npm;

  const child = spawn(command, isWindows ? [] : [...options.args], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWindows,
    windowsHide: true,
  });

  /** @param {import('node:stream').Readable} stream */
  const forward = (stream) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        process.stdout.write(`${label} ${line}\n`);
      }
    });
  };
  if (child.stdout !== null) forward(child.stdout);
  if (child.stderr !== null) forward(child.stderr);

  child.on('error', (error) => {
    process.stdout.write(`${label} ${paint('red', error.message)}\n`);
  });

  running.push({ name: options.name, child });
  return child;
}

/**
 * `child.kill()` beëindigt op Windows alleen het npm-schilproces; de
 * node-processen eronder blijven staan en houden de poort bezet.
 *
 * @param {import('node:child_process').ChildProcess} child
 */
function killTree(child) {
  if (child.pid === undefined || child.killed) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Poorten                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Een verbindingspoging naar een adres.
 *
 * @param {number} port
 * @param {string} host
 * @returns {Promise<boolean>}
 */
function connectOnce(port, host) {
  return new Promise((done) => {
    const socket = createConnection({ port, host });
    let settled = false;
    /** @param {boolean} value */
    const settle = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      done(value);
    };
    socket.setTimeout(1000);
    socket.once('connect', () => settle(true));
    socket.once('timeout', () => settle(false));
    socket.once('error', () => settle(false));
  });
}

/**
 * Luistert er al iets op deze poort?
 *
 * Bewust vooraf peilen in plaats van `EADDRINUSE` afwachten: die melding komt
 * anders ergens tussen de uitvoer van twee processen naar buiten, in het
 * dialect van het framework dat toevallig als eerste struikelde.
 *
 * IPv4 en IPv6 allebei, om dezelfde reden als in
 * `stroomlijn-platform/scripts/lib/net.mjs`: Vite bindt op `localhost`, en dat
 * komt op Windows uit op `::1` alleen. Wie hier enkel 127.0.0.1 probeert,
 * concludeert dat de poort vrij is en laat het volgende proces alsnog op
 * `EADDRINUSE` stuklopen — precies de melding die dit moest voorkomen.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function inUse(port) {
  const results = await Promise.all(['127.0.0.1', '::1'].map((host) => connectOnce(port, host)));
  return results.includes(true);
}

/**
 * Draait onze eigen site al op deze poort?
 *
 * Het verschil tussen "de poort is bezet" en "onze site draait al" is voor de
 * gebruiker alles: het eerste is een probleem, het tweede juist niet. Diezelfde
 * afweging staat in `stroomlijn-platform/scripts/start-platform.mjs`, en hier
 * hoort het net zo te gaan — anders krijgt iemand die `npm run dev` een tweede
 * keer intikt een foutmelding over een toestand die volledig in orde is.
 *
 * De dev-server serveert het kale sjabloon, met `prerender:app` in `#root`;
 * `npm run preview` serveert dezelfde pagina geprerenderd, met de merknaam
 * erin. Beide tellen.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function isOwnWebsite(port) {
  try {
    const response = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return false;
    const body = await response.text();
    if (!body.includes('id="root"')) return false;
    return body.includes('prerender:app') || /stroomlijn/i.test(body);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Starten                                                                    */
/* -------------------------------------------------------------------------- */

function startWebsite() {
  return start({
    name: 'site',
    color: 'cyan',
    args: ['run', 'dev'],
    cwd: join(ROOT, 'stroomlijn-website'),
    env: {
      PORT: String(PORTS.website),
      /* De site linkt naar het portaal; in ontwikkeling staat dat op APP_PORT. */
      VITE_STROOMLIJN_APP_URL: `http://localhost:${PORTS.app}`,
    },
  });
}

function startPlatform() {
  return start({
    name: 'app',
    color: 'blue',
    /*
     * `--no-open`: dit script vertelt zelf waar alles staat, en één commando dat
     * ongevraagd een browsertabblad opent is meer bemoeienis dan hulp.
     */
    args: ['run', 'dev:start', '--', '--no-open', '--web-port', String(PORTS.app)],
    cwd: join(ROOT, 'stroomlijn-platform'),
    env: {
      STROOMLIJN_WEB_PORT: String(PORTS.app),
      PORT: String(PORTS.api),
      /* En het dashboard linkt terug naar de site. */
      VITE_STROOMLIJN_SITE_URL: `http://localhost:${PORTS.website}`,
    },
  });
}

/** @param {readonly string[]} argv */
async function main(argv) {
  const target = argv[0] ?? 'all';
  if (target !== 'all' && target !== 'website' && target !== 'app') {
    process.stdout.write(`Onbekend doel "${target}". Kies: website, app, of niets voor beide.\n`);
    finish(1);
    return;
  }

  const wantsWebsite = target === 'all' || target === 'website';
  const wantsApp = target === 'all' || target === 'app';

  process.stdout.write(`\n${paint('bold', 'Stroomlijn')} ${paint('gray', '- ontwikkelomgeving')}\n\n`);

  const lines = [];

  if (wantsWebsite) {
    if (await inUse(PORTS.website)) {
      if (!(await isOwnWebsite(PORTS.website))) {
        process.stdout.write(`${paint('red', 'Poort bezet')}\n\n`);
        process.stdout.write(
          `  De website kan niet starten: er luistert iets anders op ${PORTS.website}.\n`,
        );
        process.stdout.write(
          `  ${paint('gray', 'Stop dat proces, of start met WEBSITE_PORT=<nummer>.')}\n\n`,
        );
        finish(1);
        return;
      }
      lines.push(
        `  ${paint('bold', 'Website')}  http://localhost:${PORTS.website}  ${paint('gray', '(draaide al)')}`,
      );
    } else {
      startWebsite();
      lines.push(`  ${paint('bold', 'Website')}  http://localhost:${PORTS.website}`);
    }
  }

  if (wantsApp) {
    /*
     * Hier staat bewust géén poortcontrole vooraf.
     *
     * `start-platform.mjs` doet dat zelf, en beter: het vraagt de API of hij
     * `stroomlijn-control-plane` heet en het dashboard of het onze pagina
     * serveert, en meldt dan "draait al" of "bezet door iets anders" — per
     * onderdeel, en over drie poorten in plaats van één. Dat hier nog eens
     * overdoen levert twee meldingen op over dezelfde toestand, waarvan de
     * mijne de slechtste is.
     */
    startPlatform();
    lines.push(`  ${paint('bold', 'App')}      http://localhost:${PORTS.app}`);
    lines.push(`  ${paint('gray', 'API')}      ${paint('gray', `http://127.0.0.1:${PORTS.api}`)}`);
  }

  process.stdout.write(`${lines.join('\n')}\n\n`);

  if (running.length === 0) {
    /*
     * Alles draaide al. Blijven wachten zou een venster openhouden dat niets
     * doet en niets bewaakt — en met een Ctrl+C-belofte eronder die dan over
     * processen gaat die van iemand anders zijn.
     */
    process.stdout.write(`${paint('gray', 'Alles draaide al; dit venster kan dicht. `npm run stop` stopt het platform.')}\n\n`);
    return;
  }

  if (wantsApp) {
    process.stdout.write(
      `${paint('gray', 'De app doet er bij een koude start een minuut over: database, migraties, dan pas het dashboard.')}\n`,
    );
  }
  process.stdout.write(`${paint('gray', 'Ctrl+C stopt alles wat hier gestart is.')}\n\n`);

  /*
   * Sterft er een, dan is doordraaien misleidend: het scherm blijft twee
   * adressen tonen waarvan er nog maar een antwoordt.
   */
  for (const entry of running) {
    entry.child.on('exit', (code) => {
      if (stopping || code === 0 || code === null) return;
      process.stdout.write(`\n${paint('red', `${entry.name} stopte met code ${code}.`)}\n`);
      finish(code);
    });
  }

  await new Promise(() => undefined);
}

let stopping = false;

/** @param {number} code */
function finish(code) {
  if (stopping) return;
  stopping = true;
  for (const entry of running.splice(0)) killTree(entry.child);
  process.exitCode = code;
  /* Blijft er toch een handle hangen, dan sluit deze timer alsnog af. */
  setTimeout(() => process.exit(code), 1000).unref();
}

for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
  process.on(signal, () => {
    if (stopping) return;
    process.stdout.write(`\n${paint('gray', 'Afsluiten...')}\n`);
    finish(0);
  });
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stdout.write(`${paint('red', error instanceof Error ? error.message : String(error))}\n`);
  finish(1);
}
