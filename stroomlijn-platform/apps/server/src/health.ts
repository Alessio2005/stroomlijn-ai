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
 *  - de executiemotor draait, met een worker die werk oppakt
 *  - de wachtrij loopt leeg, want werk dat blijft staan is werk dat niet gebeurt
 *
 * Tot Fase 6 pingde het laatste onderdeel Redis. Dat was al die tijd de
 * verkeerde vraag: het Control Plane praatte nooit met Redis, en de wachtrij
 * waar het financiële werk écht in staat is een PostgreSQL-tabel met
 * `SKIP LOCKED` (migratie 009). Een groene Redis-ping bewees dus niets over de
 * enige wachtrij die bestaat, en een lege Redis-instelling verborg dat er geen
 * meting was. Nu wordt de echte wachtrij gemeten.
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

/** De meetbare stand van de PostgreSQL-wachtrij. Alle tenants samen. */
export interface QueueDepth {
  /** Klaar om opgepakt te worden: `run_after` is verstreken. */
  readonly pending: number;
  /** Nu vastgehouden door een worker. */
  readonly leased: number;
  /** Ingepland voor later; geen teken van achterstand. */
  readonly scheduled: number;
  /** Opgegeven na alle pogingen. Vraagt altijd om een mens. */
  readonly deadLettered: number;
  /** Hoe lang staat het oudste oppakbare werk al klaar? `null` = niets klaar. */
  readonly oldestPendingSeconds: number | null;
  /** Wanneer liep er voor het laatst iets succesvol af? `null` = nog nooit. */
  readonly lastDrainedAt: string | null;
}

export interface HealthReport {
  readonly ok: boolean;
  readonly checkedAt: string;
  readonly components: readonly ComponentHealth[];
  /** Platte velden voor bestaande gebruikers van deze route. */
  readonly database: { ok: boolean; detail: string };
  readonly engine: { ok: boolean; detail: string; engine: 'stroomlijn'; status: ComponentStatus };
  readonly queue: { ok: boolean; detail: string; depth: QueueDepth | null };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - started };
}

/**
 * Vanaf wanneer heet wachtend werk een achterstand.
 *
 * Het getal is niet gekozen omdat het rond is. De worker slaapt één seconde
 * tussen lege rondes, dus normaal wordt werk binnen enkele seconden opgepakt.
 * Vijftien minuten is daar ruwweg duizend keer zoveel: dat haal je niet met een
 * drukke ochtend, alleen met een worker die niet draait, een lease die niet
 * vrijkomt of een database die niet meewerkt. Ruim genoeg om geen vals alarm te
 * geven, streng genoeg om een stilstaande wachtrij dezelfde dag te zien.
 */
export const QUEUE_BACKLOG_THRESHOLD_SECONDS = 15 * 60;

/**
 * Hoe diep staat de wachtrij, en loopt hij leeg?
 *
 * Draait onder `withQueueWorker`: `job_queue` valt onder FORCE ROW LEVEL
 * SECURITY en een gezondheidscontrole heeft per definitie geen tenant-context.
 * Zie migratie 009 voor waarom die bevoegdheid expliciet aangezet moet worden
 * in plaats van stilzwijgend te bestaan.
 */
export async function measureQueue(services: Pick<Services, 'database'>): Promise<QueueDepth> {
  const rows = await services.database.withQueueWorker((tx) =>
    tx.query<{
      pending: string;
      leased: string;
      scheduled: string;
      dead_lettered: string;
      oldest_pending_seconds: string | null;
      last_drained_at: Date | null;
    }>(
      `SELECT
         count(*) FILTER (WHERE state IN ('queued','retrying') AND run_after <= now())::text AS pending,
         count(*) FILTER (WHERE state = 'running')::text                                     AS leased,
         count(*) FILTER (WHERE state IN ('queued','retrying') AND run_after > now())::text  AS scheduled,
         count(*) FILTER (WHERE state = 'dead_letter')::text                                 AS dead_lettered,
         EXTRACT(EPOCH FROM (now() - min(run_after) FILTER (
           WHERE state IN ('queued','retrying') AND run_after <= now())))::text               AS oldest_pending_seconds,
         max(finished_at) FILTER (WHERE state = 'succeeded')                                  AS last_drained_at
       FROM job_queue`,
    ),
  );

  const row = rows[0];
  const oldest = row?.oldest_pending_seconds ?? null;
  return {
    pending: Number(row?.pending ?? 0),
    leased: Number(row?.leased ?? 0),
    scheduled: Number(row?.scheduled ?? 0),
    deadLettered: Number(row?.dead_lettered ?? 0),
    oldestPendingSeconds: oldest === null ? null : Math.round(Number(oldest)),
    lastDrainedAt: row?.last_drained_at?.toISOString() ?? null,
  };
}

/** Eén zin over de wachtrij, in de taal van iemand die moet beslissen of hij ingrijpt. */
export function describeQueue(depth: QueueDepth): { ok: boolean; detail: string } {
  const achterstand =
    depth.oldestPendingSeconds !== null && depth.oldestPendingSeconds > QUEUE_BACKLOG_THRESHOLD_SECONDS;

  if (achterstand) {
    const minuten = Math.round((depth.oldestPendingSeconds as number) / 60);
    return {
      ok: false,
      detail:
        `${depth.pending} taak(en) wachten, de oudste al ${minuten} minuten. ` +
        'De worker pakt niets op — controleer of het proces draait.',
    };
  }
  if (depth.pending === 0 && depth.leased === 0) {
    return { ok: true, detail: 'leeg — al het werk is afgerond' };
  }
  return {
    ok: true,
    detail: `${depth.pending} wachtend, ${depth.leased} in behandeling`,
  };
}

/**
 * Een storing in één zin, met de oorzaak en wat eraan te doen is.
 *
 * Hier stond `(error as Error).message`, en dat leverde op het systeemstatus-
 * scherm letterlijk "connect ECONNREFUSED 127.0.0.1:5433" op. Voor wie de
 * codebase kent is dat genoeg; voor de ondernemer die om half zes kijkt of zijn
 * boekhouding bijgewerkt is, staat er een foutcode zonder handeling. De
 * financiële uitzonderingen in dit systeem noemen probleem, oorzaak, actie en
 * gevolg — een storingsmelding hoort dat net zo goed te doen.
 *
 * De technische tekst blijft er achter staan. Die is nodig zodra iemand hem
 * moet doorgeven, en weglaten zou de melding onbruikbaar maken voor degene die
 * hem uiteindelijk oplost.
 */
export function explainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code ?? '';

  if (message.includes('ECONNREFUSED')) {
    return `De database antwoordt niet — er luistert niets op dat adres. Start hem met \`npm run dev:start\`, of controleer STROOMLIJN_DATABASE_URL. (${message})`;
  }
  if (code === '28P01' || /password authentication failed/i.test(message)) {
    return `De database weigert het wachtwoord. Dit gebeurt als de database opnieuw is aangemaakt terwijl .env het oude wachtwoord houdt. Controleer STROOMLIJN_DATABASE_URL. (${message})`;
  }
  if (code === '3D000' || /database .* does not exist/i.test(message)) {
    return `De database bestaat nog niet. \`npm run db:prepare\` maakt hem aan en draait de migraties. (${message})`;
  }
  if (code === '42P01' || /relation .* does not exist/i.test(message)) {
    return `Een tabel ontbreekt — de migraties zijn niet (volledig) toegepast. Draai \`npm run migrate\`. (${message})`;
  }
  if (code === '53300' || /too many clients/i.test(message)) {
    return `De database accepteert geen verbindingen meer. Verlaag STROOMLIJN_DB_POOL_SIZE of verhoog max_connections. (${message})`;
  }
  if (message.includes('ETIMEDOUT') || message.includes('ENOTFOUND')) {
    return `De database is niet te bereiken over het netwerk. Controleer host, poort en firewall. (${message})`;
  }
  return message;
}

export async function collectHealth(services: Services): Promise<HealthReport> {
  const { config, database, worker, syncScheduler } = services;

  const databaseCheck = await timed(async () => {
    try {
      await database.withSystem((tx) => tx.query('SELECT 1'));
      return { ok: true, detail: 'verbinding in orde' };
    } catch (error) {
      return { ok: false, detail: explainFailure(error) };
    }
  });

  const rlsCheck = await timed(async () => {
    try {
      await database.assertRowLevelSecurity();
      return { ok: true, detail: 'row level security actief op de applicatierol' };
    } catch (error) {
      return { ok: false, detail: explainFailure(error) };
    }
  });

  /**
   * De motor draait in dit proces, dus "bereikbaar" is geen zinnige vraag meer.
   * Wat wél stuk kan: de worker draait niet, of de scheduler zet niets klaar.
   * Dan neemt het platform werk aan en doet er niets mee — precies de storing
   * die een klant pas ontdekt als zijn boekhouding achterloopt.
   */
  const draaitMee = config.schedulerEnabled;
  const workerDraait = worker.isRunning();
  const schedulerDraait = syncScheduler.isRunning();
  const engineOk = !draaitMee || (workerDraait && schedulerDraait);
  const engineDetail = !draaitMee
    ? 'motor geladen; worker en planner staan uit (STROOMLIJN_SCHEDULER_ENABLED)'
    : engineOk
      ? 'worker en planner draaien'
      : `worker ${workerDraait ? 'draait' : 'staat stil'}, planner ${schedulerDraait ? 'draait' : 'staat stil'}`;

  const queueCheck = await timed(async () => {
    try {
      const depth = await measureQueue(services);
      return { ...describeQueue(depth), depth };
    } catch (error) {
      return { ok: false, detail: explainFailure(error), depth: null as QueueDepth | null };
    }
  });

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
      ok: engineOk,
      // Bewust uitgezet is geen storing, net als bij een niet-ingericht
      // onderdeel: iemand heeft die keuze gemaakt en het staat in `status`.
      status: statusOf(draaitMee, engineOk),
      detail: engineDetail,
      latencyMs: null,
      required: draaitMee,
    },
    {
      id: 'queue',
      label: 'Wachtrij',
      ok: queueCheck.value.ok,
      status: statusOf(true, queueCheck.value.ok),
      detail: queueCheck.value.detail,
      latencyMs: queueCheck.ms,
      // Anders dan de Redis-controle die hier stond: de wachtrij is er altijd,
      // want hij is een tabel. Er valt niets "niet in te richten".
      required: true,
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
      ok: engineOk,
      detail: engineDetail,
      engine: 'stroomlijn',
      status: statusOf(draaitMee, engineOk),
    },
    queue: { ok: queueCheck.value.ok, detail: queueCheck.value.detail, depth: queueCheck.value.depth },
  };
}
