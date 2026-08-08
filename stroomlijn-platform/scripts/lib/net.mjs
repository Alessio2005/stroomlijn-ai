import { connect } from 'node:net';

/**
 * Netwerkhulpjes voor het opstartscript.
 *
 * Wachten op een poort is bewust een TCP-connect en geen HTTP-verzoek: een
 * proces dat nog migraties draait luistert al wel, maar antwoordt nog niet. Voor
 * "is dit ding echt klaar" is er `waitForHttp`.
 */

/**
 * Eén verbindingspoging naar één adres.
 *
 * @param {number} port
 * @param {string} host
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
function connectOnce(port, host, timeoutMs) {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Luistert er iets op deze poort?
 *
 * Zowel IPv4 als IPv6 worden geprobeerd. Dat is geen overdaad: Vite bindt op
 * `localhost`, wat op Windows uitkomt op `::1` alleen. Een controle die enkel
 * 127.0.0.1 probeert concludeert dan dat het dashboard niet draait terwijl het
 * gewoon luistert — met als gevolg dat het opstartscript oneindig wacht.
 *
 * @param {number} port
 * @param {{ host?: string, timeoutMs?: number }} [options]
 * @returns {Promise<boolean>}
 */
export async function probePort(port, options = {}) {
  const timeoutMs = options.timeoutMs ?? 1000;
  const hosts = options.host === undefined ? ['127.0.0.1', '::1'] : [options.host];
  const results = await Promise.all(hosts.map((host) => connectOnce(port, host, timeoutMs)));
  return results.includes(true);
}

/** @param {number} ms */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {number} port
 * @param {{ host?: string, timeoutMs?: number, intervalMs?: number, onTick?: (elapsedMs: number) => void }} [options]
 * @returns {Promise<boolean>}
 */
export async function waitForPort(port, options = {}) {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 500;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await probePort(port, { ...(options.host === undefined ? {} : { host: options.host }), timeoutMs: 1000 })) {
      return true;
    }
    options.onTick?.(Date.now() - started);
    await sleep(intervalMs);
  }
  return false;
}

/** Wacht tot een poort juist níét meer luistert — nodig na het stoppen. */
export async function waitForPortFree(port, timeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (!(await probePort(port, { timeoutMs: 500 }))) return true;
    await sleep(250);
  }
  return false;
}

/**
 * Wacht tot een URL de verwachte statuscode geeft.
 *
 * @param {string} url
 * @param {{ expect?: number, timeoutMs?: number, intervalMs?: number, onTick?: (elapsedMs: number, detail: string) => void }} [options]
 * @returns {Promise<{ ok: boolean, status: number | null, body: unknown, detail: string }>}
 */
export async function waitForHttp(url, options = {}) {
  const expect = options.expect ?? 200;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const intervalMs = options.intervalMs ?? 1000;
  const started = Date.now();
  let last = { ok: false, status: /** @type {number | null} */ (null), body: /** @type {unknown} */ (null), detail: 'nog niet bereikbaar' };

  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      last = {
        ok: response.status === expect,
        status: response.status,
        body,
        detail: describe(response.status, body),
      };
      if (last.ok) return last;
    } catch (error) {
      last = { ok: false, status: null, body: null, detail: reason(error) };
    }
    options.onTick?.(Date.now() - started, last.detail);
    await sleep(intervalMs);
  }
  return last;
}

/** @param {number} status @param {unknown} body */
function describe(status, body) {
  if (body !== null && typeof body === 'object') {
    const record = /** @type {Record<string, unknown>} */ (body);
    const parts = [];
    for (const key of ['engine', 'database', 'queue']) {
      const value = record[key];
      if (value !== null && typeof value === 'object') {
        const nested = /** @type {Record<string, unknown>} */ (value);
        if (nested['ok'] !== true) parts.push(`${key}: ${String(nested['detail'] ?? 'niet in orde')}`);
      }
    }
    if (parts.length > 0) return `HTTP ${status} — ${parts.join('; ')}`;
  }
  return `HTTP ${status}`;
}

/** @param {unknown} error */
function reason(error) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'antwoordde niet binnen 5s';
    const cause = /** @type {{ code?: string } | undefined} */ (error.cause);
    if (cause?.code === 'ECONNREFUSED') return 'verbinding geweigerd';
    return error.message;
  }
  return 'onbekende fout';
}
