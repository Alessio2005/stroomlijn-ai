import { connect } from 'node:net';
import type { Services } from './services.js';

/**
 * Gezondheid van het platform, onderdeel voor onderdeel.
 *
 * De vraag die dit moet beantwoorden is niet "leeft de API" — dat weet je al
 * omdat je antwoord krijgt — maar "kan het platform zijn werk doen". Dat zijn
 * vier losse dingen, en ze kunnen los van elkaar stukgaan:
 *
 *  - PostgreSQL bereikbaar
 *  - Row Level Security écht actief (zonder dat is er geen tenant-isolatie)
 *  - de executiemotor bereikbaar
 *  - Redis bereikbaar, want zonder wachtrij worden executies wel aangenomen
 *    maar nooit uitgevoerd
 *
 * Redis wordt met een rauwe RESP-ping gecontroleerd in plaats van met een
 * clientbibliotheek. Het Control Plane praat verder nergens met Redis; er een
 * afhankelijkheid bij halen voor vier bytes verkeer is niet in verhouding.
 */

export type ComponentId = 'database' | 'rls' | 'engine' | 'queue';

/**
 * `not_configured` is bewust geen storing.
 *
 * Er is verschil tussen "dit onderdeel is stuk" en "dit onderdeel is er niet".
 * Alleen het eerste vraagt om actie; het tweede is een keuze die iemand gemaakt
 * heeft. `ok` alleen kan dat verschil niet dragen, vandaar dit veld ernaast.
 */
export type ComponentStatus = 'ok' | 'failing' | 'not_configured';

export interface ComponentHealth {
  readonly id: ComponentId;
  readonly label: string;
  readonly ok: boolean;
  readonly status: ComponentStatus;
  readonly detail: string;
  readonly latencyMs: number | null;
  /** Een onderdeel dat niet is ingericht telt niet mee in het eindoordeel. */
  readonly required: boolean;
}

/** `ok` en `required` samengevat tot één woord, zodat de UI niet hoeft te rekenen. */
function statusOf(configured: boolean, ok: boolean): ComponentStatus {
  if (!configured) return 'not_configured';
  return ok ? 'ok' : 'failing';
}

export interface HealthReport {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly components: readonly ComponentHealth[];
  /** Platte velden voor bestaande gebruikers van deze route. */
  readonly database: { ok: boolean; detail: string };
  readonly engine: { ok: boolean; detail: string; engine: 'n8n'; status: ComponentStatus };
  readonly queue: { ok: boolean; detail: string };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - started };
}

/** Eén rauwe RESP-ping. Antwoordt Redis met `+PONG`, dan leeft hij. */
export function pingRedis(url: string, timeoutMs = 2000): Promise<{ ok: boolean; detail: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.resolve({ ok: false, detail: `"${url}" is geen geldige Redis-URL` });
  }

  const port = parsed.port === '' ? 6379 : Number(parsed.port);
  const host = parsed.hostname === '' ? '127.0.0.1' : parsed.hostname;

  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settled = false;
    let received = '';

    const finish = (result: { ok: boolean; detail: string }): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      // Inline-commando's zijn onderdeel van RESP en vragen geen encoding.
      const auth = parsed.password === '' ? '' : `AUTH ${parsed.password}\r\n`;
      socket.write(`${auth}PING\r\n`);
    });
    socket.on('data', (chunk) => {
      received += chunk.toString('utf8');
      if (received.includes('+PONG')) finish({ ok: true, detail: `bereikbaar op ${host}:${port}` });
      else if (received.includes('-NOAUTH')) finish({ ok: false, detail: 'Redis vraagt om een wachtwoord' });
      else if (received.startsWith('-')) finish({ ok: false, detail: received.trim().slice(0, 120) });
    });
    socket.once('timeout', () => finish({ ok: false, detail: `geen antwoord binnen ${timeoutMs} ms` }));
    socket.once('error', (error) => finish({ ok: false, detail: error.message }));
  });
}

export async function collectHealth(services: Services): Promise<HealthReport> {
  const { config, database, n8n } = services;

  const databaseCheck = await timed(async () => {
    try {
      await database.withSystem((tx) => tx.query('SELECT 1'));
      return { ok: true, detail: 'verbinding in orde' };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  });

  const rlsCheck = await timed(async () => {
    try {
      await database.assertRowLevelSecurity();
      return { ok: true, detail: 'row level security actief op de applicatierol' };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  });

  // Geen sleutel = geen motor om te bevragen. Dat is dezelfde afweging als bij
  // Redis hieronder: niet ingericht telt niet mee in het eindoordeel.
  const engineConfigured = config.n8nApiKey !== undefined;
  const engineCheck = engineConfigured
    ? await timed(async () => {
        const result = await n8n.health();
        return { ok: result.ok, detail: result.detail };
      })
    : // `ok: true` net als bij een niet-ingerichte wachtrij hieronder: een
      // onderdeel dat er bewust niet is, is geen storing. Het verschil tussen
      // "in orde" en "niet ingericht" staat in `status`, zodat een monitor die
      // alleen `ok` leest hier geen loos alarm op geeft.
      { value: { ok: true, detail: 'niet ingericht — geen STROOMLIJN_N8N_API_KEY' }, ms: 0 };

  const queueCheck =
    config.redisUrl === undefined
      ? { value: { ok: true, detail: 'niet ingesteld — de motor beheert zijn eigen wachtrij' }, ms: 0 }
      : await timed(() => pingRedis(config.redisUrl as string));

  const components: readonly ComponentHealth[] = [
    {
      id: 'database',
      label: 'PostgreSQL',
      ok: databaseCheck.value.ok,
      status: statusOf(true, databaseCheck.value.ok),
      detail: databaseCheck.value.detail,
      latencyMs: databaseCheck.ms,
      required: true,
    },
    {
      id: 'rls',
      label: 'Tenant-isolatie',
      ok: rlsCheck.value.ok,
      status: statusOf(true, rlsCheck.value.ok),
      detail: rlsCheck.value.detail,
      latencyMs: rlsCheck.ms,
      required: true,
    },
    {
      id: 'engine',
      label: 'Executiemotor',
      ok: engineCheck.value.ok,
      status: statusOf(engineConfigured, engineCheck.value.ok),
      detail: engineCheck.value.detail,
      latencyMs: engineConfigured ? engineCheck.ms : null,
      required: engineConfigured,
    },
    {
      id: 'queue',
      label: 'Redis wachtrij',
      ok: queueCheck.value.ok,
      status: statusOf(config.redisUrl !== undefined, queueCheck.value.ok),
      detail: queueCheck.value.detail,
      latencyMs: config.redisUrl === undefined ? null : queueCheck.ms,
      required: config.redisUrl !== undefined,
    },
  ];

  return {
    ok: components.every((component) => !component.required || component.ok),
    checkedAt: new Date().toISOString(),
    components,
    // De diepe check heette ooit alleen deze twee velden; bestaande scripts en
    // monitors blijven daarop werken.
    database: { ok: rlsCheck.value.ok, detail: rlsCheck.value.detail },
    engine: {
      ok: engineCheck.value.ok,
      detail: engineCheck.value.detail,
      engine: 'n8n',
      status: statusOf(engineConfigured, engineCheck.value.ok),
    },
    queue: { ok: queueCheck.value.ok, detail: queueCheck.value.detail },
  };
}
