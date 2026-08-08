/**
 * Uniforme uitvoer voor de platformscripts.
 *
 * Kleuren gaan uit zodra de uitvoer niet naar een terminal gaat (een logbestand,
 * een CI-runner), anders staat het scherm vol escape-codes.
 */

const useColor = process.stdout.isTTY === true && process.env['NO_COLOR'] === undefined;

const codes = {
  reset: '[0m',
  dim: '[2m',
  bold: '[1m',
  red: '[31m',
  green: '[32m',
  yellow: '[33m',
  blue: '[34m',
  cyan: '[36m',
  gray: '[90m',
};

/** @param {keyof typeof codes} color @param {string} text */
export function paint(color, text) {
  return useColor ? `${codes[color]}${text}${codes.reset}` : text;
}

let stepNumber = 0;

/** @param {string} message */
export function step(message) {
  stepNumber += 1;
  process.stdout.write(`\n${paint('cyan', `[${stepNumber}]`)} ${paint('bold', message)}\n`);
}

/** @param {string} message */
export function ok(message) {
  process.stdout.write(`    ${paint('green', '✓')} ${message}\n`);
}

/** @param {string} message */
export function info(message) {
  process.stdout.write(`    ${paint('gray', '·')} ${paint('gray', message)}\n`);
}

/** @param {string} message */
export function warn(message) {
  process.stdout.write(`    ${paint('yellow', '!')} ${paint('yellow', message)}\n`);
}

/** @param {string} message */
export function fail(message) {
  process.stderr.write(`    ${paint('red', '✕')} ${paint('red', message)}\n`);
}

/** @param {string} title @param {readonly string[]} lines */
export function panel(title, lines) {
  const width = Math.max(title.length, ...lines.map((line) => stripAnsi(line).length)) + 2;
  const bar = '─'.repeat(width);
  process.stdout.write(`\n${paint('green', `┌${bar}┐`)}\n`);
  process.stdout.write(`${paint('green', '│')} ${paint('bold', title.padEnd(width - 1))}${paint('green', '│')}\n`);
  process.stdout.write(`${paint('green', `├${bar}┤`)}\n`);
  for (const line of lines) {
    const padding = ' '.repeat(Math.max(0, width - 1 - stripAnsi(line).length));
    process.stdout.write(`${paint('green', '│')} ${line}${padding}${paint('green', '│')}\n`);
  }
  process.stdout.write(`${paint('green', `└${bar}┘`)}\n\n`);
}

/** @param {string} value */
function stripAnsi(value) {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\[[0-9;]*m/g, '');
}
