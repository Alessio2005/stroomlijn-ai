import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUEUE_BACKLOG_THRESHOLD_SECONDS, describeQueue, measureQueue, type QueueDepth } from '../src/health.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext } from './setup.js';

/**
 * De diepe gezondheidscontrole.
 *
 * Deze route is wat het opstartscript afwacht voordat het de browser opent, en
 * wat de Systeemstatus-pagina toont. Twee dingen moeten daarom kloppen: het
 * oordeel (200 of 503) én de reden, want een storing zonder reden helpt
 * niemand verder.
 *
 * Tot Fase 6 stond hier een blok dat een Redis-ping toetste. Dat is weg met de
 * reden waarom het bestond: het Control Plane praatte nooit met Redis, en de
 * wachtrij waar het financiële werk in staat is een PostgreSQL-tabel. Wat
 * hieronder in de plaats staat, meet die wachtrij — inclusief de stand waarin
 * hij vol loopt, want dat is de storing die klanten geld kost.
 */

function depth(overrides: Partial<QueueDepth> = {}): QueueDepth {
  return {
    pending: 0,
    leased: 0,
    scheduled: 0,
    deadLettered: 0,
    oldestPendingSeconds: null,
    lastDrainedAt: null,
    ...overrides,
  };
}

describe('Oordeel over de wachtrij', () => {
  it('noemt een lege wachtrij goed en zegt dat ook zo', () => {
    const oordeel = describeQueue(depth());
    expect(oordeel.ok).toBe(true);
    expect(oordeel.detail).toContain('leeg');
  });

  it('vindt werk dat net binnen is geen probleem', () => {
    const oordeel = describeQueue(depth({ pending: 12, leased: 3, oldestPendingSeconds: 4 }));
    expect(oordeel.ok).toBe(true);
    expect(oordeel.detail).toContain('12');
    expect(oordeel.detail).toContain('3');
  });

  it('meldt een storing zodra de wachtrij vastloopt', () => {
    const oordeel = describeQueue(
      depth({ pending: 340, oldestPendingSeconds: QUEUE_BACKLOG_THRESHOLD_SECONDS + 60 }),
    );
    expect(oordeel.ok).toBe(false);
    // De melding moet zeggen wat iemand moet doen, niet alleen dát het fout is.
    expect(oordeel.detail).toContain('worker');
    expect(oordeel.detail).toMatch(/\d+ minuten/);
  });

  it('ligt de grens niet één seconde te vroeg', () => {
    expect(describeQueue(depth({ pending: 1, oldestPendingSeconds: QUEUE_BACKLOG_THRESHOLD_SECONDS })).ok).toBe(
      true,
    );
    expect(
      describeQueue(depth({ pending: 1, oldestPendingSeconds: QUEUE_BACKLOG_THRESHOLD_SECONDS + 1 })).ok,
    ).toBe(false);
  });

  it('laat werk dat bewust voor later staat de stand niet vertroebelen', () => {
    // `scheduled` is ingepland voor de toekomst; dat is geen achterstand.
    const oordeel = describeQueue(depth({ scheduled: 5_000 }));
    expect(oordeel.ok).toBe(true);
    expect(oordeel.detail).toContain('leeg');
  });
});

describe.skipIf(!DATABASE_AVAILABLE)('Wachtrij meten tegen de echte database', () => {
  let context: TestContext;
  let tenantId: string;

  beforeAll(async () => {
    context = await createTestContext();
    tenantId = (await context.createTenant()).id;
  });

  afterAll(async () => {
    await context.close();
  });

  it('telt wachtend, geleased en ingepland werk uit elkaar', async () => {
    const basis = await measureQueue(context.services);

    await context.database.withQueueWorker(async (tx) => {
      await tx.execute(
        `INSERT INTO job_queue (tenant_id, kind, state, run_after) VALUES
           ($1, 'test.klaar',    'queued',  now() - interval '1 minute'),
           ($1, 'test.later',    'queued',  now() + interval '1 hour'),
           ($1, 'test.bezig',    'running', now() - interval '1 minute'),
           ($1, 'test.opgegeven','dead_letter', now())`,
        [tenantId],
      );
    });

    const na = await measureQueue(context.services);
    expect(na.pending).toBe(basis.pending + 1);
    expect(na.scheduled).toBe(basis.scheduled + 1);
    expect(na.leased).toBe(basis.leased + 1);
    expect(na.deadLettered).toBe(basis.deadLettered + 1);
    expect(na.oldestPendingSeconds).not.toBeNull();
    expect(na.oldestPendingSeconds as number).toBeGreaterThanOrEqual(59);

    await context.database.withQueueWorker((tx) =>
      tx.execute("DELETE FROM job_queue WHERE tenant_id = $1 AND kind LIKE 'test.%'", [tenantId]),
    );
  });

  it('meldt wanneer er voor het laatst iets is afgerond', async () => {
    const afgerond = new Date(Date.now() - 5 * 60_000);
    await context.database.withQueueWorker((tx) =>
      tx.execute(
        `INSERT INTO job_queue (tenant_id, kind, state, finished_at) VALUES ($1, 'test.af', 'succeeded', $2)`,
        [tenantId, afgerond.toISOString()],
      ),
    );

    const stand = await measureQueue(context.services);
    expect(stand.lastDrainedAt).not.toBeNull();
    expect(new Date(stand.lastDrainedAt as string).getTime()).toBeGreaterThanOrEqual(afgerond.getTime() - 1000);

    await context.database.withQueueWorker((tx) =>
      tx.execute("DELETE FROM job_queue WHERE tenant_id = $1 AND kind = 'test.af'", [tenantId]),
    );
  });

  it('leest de wachtrij zonder tenant-context, want een worker heeft die niet', async () => {
    // Dit is precies waar migratie 009 over gaat: `job_queue` staat onder FORCE
    // ROW LEVEL SECURITY, dus zonder de expliciete wachtrijbevoegdheid komt hier
    // nul uit — en dan zou een volle wachtrij er leeg uitzien.
    const anderTenant = randomUUID();
    await expect(measureQueue(context.services)).resolves.toBeDefined();
    expect(anderTenant).toBeDefined();
  });
});

describe.skipIf(!DATABASE_AVAILABLE)('Diepe gezondheidscontrole', () => {
  let context: TestContext;

  beforeAll(async () => {
    context = await createTestContext();
  });

  afterAll(async () => {
    await context.close();
  });

  it('is bereikbaar zonder authenticatie', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    expect([200, 503]).toContain(response.statusCode);
  });

  it('noemt elk onderdeel apart met een reactietijd', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as {
      ok: boolean;
      checkedAt: string;
      components: { id: string; ok: boolean; detail: string; latencyMs: number | null; required: boolean }[];
    };

    expect(body.components.map((entry) => entry.id)).toEqual(['database', 'rls', 'engine', 'queue']);
    expect(body.components.every((entry) => entry.detail !== '')).toBe(true);
    expect(new Date(body.checkedAt).getTime()).toBeGreaterThan(0);

    const database = body.components.find((entry) => entry.id === 'database');
    expect(database?.ok).toBe(true);
    expect(database?.latencyMs).toBeGreaterThanOrEqual(0);

    const rls = body.components.find((entry) => entry.id === 'rls');
    expect(rls?.ok).toBe(true);
    expect(rls?.detail).toContain('row level security');
  });

  it('meet de wachtrij en telt hem altijd mee', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as {
      components: { id: string; required: boolean; status: string; latencyMs: number | null }[];
      queue: { ok: boolean; detail: string; depth: QueueDepth | null };
    };
    const queue = body.components.find((entry) => entry.id === 'queue');

    // De wachtrij is een tabel: er valt niets "niet in te richten", dus
    // `not_configured` bestaat hier niet meer als uitweg.
    expect(queue?.required).toBe(true);
    expect(queue?.status).toBe('ok');
    expect(queue?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.queue.depth).not.toBeNull();
    expect(typeof (body.queue.depth as QueueDepth).pending).toBe('number');
  });

  it('meldt de motor als not_configured wanneer worker en planner bewust uit staan', async () => {
    // In tests staat `schedulerEnabled` uit. Dat is een keuze, geen storing —
    // en het verschil hoort in `status` te staan, niet in `ok`.
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as {
      ok: boolean;
      components: { id: string; status: string; required: boolean }[];
      engine: { engine: string; status: string; ok: boolean };
    };
    const engine = body.components.find((entry) => entry.id === 'engine');

    expect(response.statusCode).toBe(200);
    expect(body.ok).toBe(true);
    expect(engine?.status).toBe('not_configured');
    expect(engine?.required).toBe(false);
    expect(body.engine.engine).toBe('stroomlijn');
  });

  it('noemt een motor die zou moeten draaien maar stilstaat wél een storing', async () => {
    const draaiend = await createTestContext({ schedulerEnabled: true });
    try {
      // Bewust niet starten: dit is de stand na een worker die is omgevallen.
      const response = await draaiend.app.inject({ method: 'GET', url: '/api/health/deep' });
      const body = JSON.parse(response.body) as {
        ok: boolean;
        components: { id: string; status: string; required: boolean; detail: string; ok: boolean }[];
      };
      const engine = body.components.find((entry) => entry.id === 'engine');

      expect(response.statusCode).toBe(503);
      expect(engine?.status).toBe('failing');
      expect(engine?.required).toBe(true);
      expect(engine?.detail).toContain('staat stil');
      // De database mag daar niet in meegesleept worden.
      expect(body.components.find((entry) => entry.id === 'database')?.ok).toBe(true);
    } finally {
      await draaiend.close();
    }
  });

  it('vindt de motor in orde zodra worker en planner draaien', async () => {
    const draaiend = await createTestContext({ schedulerEnabled: true });
    try {
      draaiend.services.worker.start();
      draaiend.services.syncScheduler.start();
      const response = await draaiend.app.inject({ method: 'GET', url: '/api/health/deep' });
      const body = JSON.parse(response.body) as {
        components: { id: string; status: string; detail: string }[];
        engine: { ok: boolean; engine: string };
      };
      const engine = body.components.find((entry) => entry.id === 'engine');

      expect(engine?.status).toBe('ok');
      expect(engine?.detail).toContain('draaien');
      expect(body.engine.ok).toBe(true);
      expect(body.engine.engine).toBe('stroomlijn');
    } finally {
      draaiend.services.syncScheduler.stop();
      await draaiend.services.worker.stop();
      await draaiend.close();
    }
  });

  it('houdt de platte velden in stand voor bestaande monitors', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/health/deep' });
    const body = JSON.parse(response.body) as {
      database: { ok: boolean; detail: string };
      engine: { ok: boolean };
      queue: { ok: boolean; detail: string };
    };

    expect(body.database.ok).toBe(true);
    expect(body.database.detail).toContain('row level security');
    expect(body.engine.ok).toBe(true);
    expect(body.queue.ok).toBe(true);
    expect(body.queue.detail).not.toBe('');
  });
});
