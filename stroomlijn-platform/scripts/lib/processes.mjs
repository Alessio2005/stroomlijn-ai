import { spawn, spawnSync } from 'node:child_process';
import { paint } from './log.mjs';

/**
 * Langlopende kindprocessen aansturen.
 *
 * Twee dingen zijn hier niet vanzelfsprekend:
 *
 *  - **Uitvoer met een voorvoegsel.** De API en de UI schrijven door elkaar heen
 *    naar hetzelfde scherm. Zonder label is niet te zien wie wat zegt.
 *  - **Afsluiten op Windows.** `child.kill()` beëindigt daar alleen het
 *    npm-schilproces; de node-processen eronder blijven staan en houden poort
 *    4000 en 3001 bezet. Vandaar `taskkill /T`, dat de hele boom meeneemt.
 */

const isWindows = process.platform === 'win32';

/** npm heet op Windows npm.cmd; zonder die extensie vindt spawn hem niet. */
export const npmCommand = isWindows ? 'npm.cmd' : 'npm';

/**
 * Bepaalt of dit commando via `cmd.exe` moet lopen.
 *
 * Sinds CVE-2024-27980 weigert Node op Windows een `.cmd` of `.bat` te starten
 * zonder shell. Voor gewone executables (pwsh, docker, taskkill) is die shell
 * juist ongewenst: `shell: true` plakt de argumenten ongequoot aan elkaar,
 * waardoor een pad met een spatie — "…\Ai Automate\…" — in stukken breekt.
 *
 * @param {string} command
 */
function needsShell(command) {
  return isWindows && /\.(cmd|bat)$/i.test(command);
}

/**
 * Quoot één argument voor `cmd.exe`. Alleen nodig in het shell-pad hierboven.
 * @param {string} argument
 */
function quote(argument) {
  if (argument === '') return '""';
  if (!/[\s&|<>^"]/.test(argument)) return argument;
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * Zet commando en argumenten om naar wat `spawn` moet krijgen.
 *
 * In het shell-pad gaat alles als één string mee zonder losse `args`. Node
 * waarschuwt namelijk (DEP0190) zodra je `args` combineert met `shell: true`,
 * omdat het die dan ongeëscaped aan elkaar plakt — precies wat `quote()` hier
 * al netjes doet.
 *
 * @param {string} command
 * @param {readonly string[]} args
 * @returns {{ command: string, args: string[], shell: boolean }}
 */
function prepare(command, args) {
  if (!needsShell(command)) return { command, args: [...args], shell: false };
  return { command: [quote(command), ...args.map(quote)].join(' '), args: [], shell: true };
}

/** @type {{ name: string, child: import('node:child_process').ChildProcess }[]} */
const running = [];

const colors = /** @type {const} */ (['blue', 'cyan', 'yellow', 'gray']);
let colorIndex = 0;

/**
 * Start een kindproces en labelt zijn uitvoer.
 *
 * @param {object} options
 * @param {string} options.name
 * @param {string} options.command
 * @param {readonly string[]} options.args
 * @param {string} options.cwd
 * @param {Record<string, string | undefined>} [options.env]
 * @param {(line: string) => void} [options.onLine]
 * @returns {import('node:child_process').ChildProcess}
 */
export function startProcess(options) {
  const color = colors[colorIndex % colors.length];
  colorIndex += 1;
  const label = paint(color, `[${options.name}]`);

  const plan = prepare(options.command, options.args);
  const child = spawn(plan.command, plan.args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: plan.shell,
    windowsHide: true,
  });

  const forward = (stream) => {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        options.onLine?.(line);
        process.stdout.write(`${label} ${line}\n`);
      }
    });
  };
  if (child.stdout !== null) forward(child.stdout);
  if (child.stderr !== null) forward(child.stderr);

  running.push({ name: options.name, child });
  return child;
}

/**
 * Beëindigt één proces inclusief alles wat het zelf startte.
 * @param {import('node:child_process').ChildProcess} child
 */
export function killTree(child) {
  if (child.pid === undefined || child.killed) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

/** Beëindigt alles wat via `startProcess` is gestart. */
export function stopAll() {
  for (const entry of running.splice(0)) killTree(entry.child);
}

/** Hoeveel processen dit script zelf heeft gestart — en dus moet bewaken. */
export function ownedProcesses() {
  return running.length;
}

/**
 * Draait een commando tot het klaar is en geeft de uitvoer door.
 *
 * @param {object} options
 * @param {string} options.command
 * @param {readonly string[]} options.args
 * @param {string} options.cwd
 * @param {Record<string, string | undefined>} [options.env]
 * @param {boolean} [options.quiet] Uitvoer opvangen in plaats van tonen.
 * @param {number} [options.timeoutMs] Afbreken na zoveel milliseconden; code 124.
 * @returns {Promise<{ code: number, output: string }>}
 */
export function runToCompletion(options) {
  return new Promise((resolve) => {
    const plan = prepare(options.command, options.args);
    const child = spawn(plan.command, plan.args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: plan.shell,
      windowsHide: true,
    });

    let output = '';
    const collect = (stream) => {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        output += chunk;
        if (options.quiet !== true) process.stdout.write(indent(String(chunk)));
      });
    };
    if (child.stdout !== null) collect(child.stdout);
    if (child.stderr !== null) collect(child.stderr);

    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      // Losknippen van de pipes; zie de uitleg bij `exit` hieronder.
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve({ code, output });
    };

    child.on('error', (error) => {
      output += `\n${error.message}`;
      finish(1);
    });

    /**
     * Bewust `exit` en niet `close`.
     *
     * `close` wacht tot álle stdio-pipes dicht zijn, en een achtergronddienst
     * die het script start — de postmaster, een containerruntime — erft die pipes en houdt ze
     * open zolang hij draait. Het script is dan allang klaar terwijl `close`
     * nooit komt. `exit` zegt precies wat we willen weten: het commando zelf is
     * afgelopen. De korte pauze laat de laatste regels nog binnenkomen.
     */
    child.on('exit', (code) => {
      setTimeout(() => finish(code ?? 0), 200);
    });

    /*
     * Een grens aan het wachten.
     *
     * Niet elk commando faalt door te stoppen. `docker info` tegen een
     * containerruntime die halverwege opstarten blijft steken, antwoordt
     * simpelweg nooit — en dan hangt het opstartscript op iets waar het een
     * alternatief voor heeft. Code 124 is wat `timeout(1)` gebruikt.
     */
    if (options.timeoutMs !== undefined) {
      const timer = setTimeout(() => {
        killTree(child);
        finish(124);
      }, options.timeoutMs);
      timer.unref();
    }
  });
}

/** @param {string} text */
function indent(text) {
  return text
    .split(/\r?\n/)
    .map((line) => (line.trim() === '' ? '' : `      ${line}`))
    .join('\n');
}

/** Is dit commando aanwezig op deze machine? */
export function commandExists(command) {
  const probe = isWindows
    ? spawnSync('where', [command], { stdio: 'ignore', windowsHide: true })
    : spawnSync('command', ['-v', command], { stdio: 'ignore', shell: true });
  return probe.status === 0;
}
