import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../src/db/pool.js';
import { Worker } from '../src/finance/worker.js';
import { DATABASE_AVAILABLE, createTestContext, testConfig, type TestContext } from './setup.js';

/**
 * Netjes afsluiten, en klaar zijn om te beginnen.
 *
 * Twee dingen die pas bij een deploy blijken en dan een storing zijn:
 *
 *  1. Een worker die wordt afgekapt terwijl hij een job vasthoudt. De job is
 *     niet verloren -- de lease verloopt -- maar hij ligt wél vijf minuten stil,
 *     per instantie, bij elke herstart. Dat voelt als een storing en is het
 *     praktisch ook.
 *  2. Een instantie die verkeer krijgt voordat de migraties zijn toegepast. Dan
 *     faalt de eerste query op een kolom die er nog niet is, en de klant ziet
 *     een foutmelding die niets met hem te maken heeft.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

suite('Netjes afsluiten', () => {
  let database: Database;
  let tenantId: string;

  beforeAll(async () => {
    const config = testConfig();
    database = new Database({
      databaseUrl: config.databaseUrl,
      appDatabaseUrl: config.appDatabaseUrl,
      poolSize: 4,
    });
    tenantId = randomUUID();
    await database.withSystem((tx) =>
      tx.execute('INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)', [
        tenantId,
        `afsluiten-${tenantId.slice(0, 8)}`,
        'Afsluittest',
      ]),
    );
  });

  afterAll(async () => {
    await database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenantId]));
    await database.close();
  });

  async function stand(kind: string): Promise<{ state: string; locked_by: string | null } | undefined> {
    const rijen = await database.withQueueWorker((tx) =>
      tx.query<{ state: string; locked_by: string | null }>(
        'SELECT state, locked_by FROM job_queue WHERE tenant_id = $1 AND kind = $2',
        [tenantId, kind],
      ),
    );
    return rijen[0];
  }

  it('maakt de lopende job af voordat het proces stopt', async () => {
    const kind = `test.traag.${randomUUID().slice(0, 8)}`;
    await database.withQueueWorker((tx) =>
      tx.execute('INSERT INTO job_queue (tenant_id, kind) VALUES ($1, $2)', [tenantId, kind]),
    );

    let afgerond = false;
    const worker = new Worker({
      db: database,
      handlers: {
        [kind]: async () => {
          await new Promise((resolve) => setTimeout(resolve, 250));
          afgerond = true;
        },
      },
      idleDelayMs: 10,
    });

    worker.start();
    // Even laten claimen, dan midden in de job stoppen.
    await new Promise((resolve) => setTimeout(resolve, 80));
    await worker.stop();

    // `stop()` wacht op de lopende job. Zou hij afkappen, dan stond hier `false`
    // en zou de job later opnieuw draaien -- bij een boeking is dat precies wat
    // `indeterminate` moet voorkomen.
    expect(afgerond).toBe(true);
    expect((await stand(kind))?.state).toBe('succeeded');

    await database.withQueueWorker((tx) =>
      tx.execute('DELETE FROM job_queue WHERE tenant_id = $1 AND kind = $2', [tenantId, kind]),
    );
  });

  it('geeft een achtergebleven lease meteen terug in plaats van hem te laten verlopen', async () => {
    const kind = `test.blijft.${randomUUID().slice(0, 8)}`;
    const workerId = `worker-test-${randomUUID().slice(0, 8)}`;

    // Een job die deze worker vasthoudt zonder hem af te ronden: de stand na een
    // handler die halverwege afbrak.
    await database.withQueueWorker((tx) =>
      tx.execute(
        `INSERT INTO job_queue (tenant_id, kind, state, locked_by, locked_until, started_at)
         VALUES ($1, $2, 'running', $3, now() + interval '5 minutes', now())`,
        [tenantId, kind, workerId],
      ),
    );

    const worker = new Worker({ db: database, handlers: {}, workerId, idleDelayMs: 10 });
    await worker.stop();

    const na = await stand(kind);
    // Terug in de wachtrij, zonder eigenaar, en meteen oppakbaar. Zonder deze
    // stap zou een andere instantie vijf minuten moeten wachten.
    expect(na?.state).toBe('retrying');
    expect(na?.locked_by).toBeNull();

    await database.withQueueWorker((tx) =>
      tx.execute('DELETE FROM job_queue WHERE tenant_id = $1 AND kind = $2', [tenantId, kind]),
    );
  });

  it('raakt de leases van een andere worker niet aan', async () => {
    // Anders zou een rollende deploy het werk van de instantie die net gestart
    // is onder hem vandaan trekken.
    const kind = `test.ander.${randomUUID().slice(0, 8)}`;
    await database.withQueueWorker((tx) =>
      tx.execute(
        `INSERT INTO job_queue (tenant_id, kind, state, locked_by, locked_until, started_at)
         VALUES ($1, $2, 'running', 'een-andere-worker', now() + interval '5 minutes', now())`,
        [tenantId, kind],
      ),
    );

    const worker = new Worker({ db: database, handlers: {}, workerId: 'deze-worker', idleDelayMs: 10 });
    await worker.stop();

    const na = await stand(kind);
    expect(na?.state).toBe('running');
    expect(na?.locked_by).toBe('een-andere-worker');

    await database.withQueueWorker((tx) =>
      tx.execute('DELETE FROM job_queue WHERE tenant_id = $1 AND kind = $2', [tenantId, kind]),
    );
  });

  it('klapt niet wanneer het opruimen zelf misgaat', async () => {
    // Afsluiten mag nooit stukgaan op het opruimen: de job valt dan alsnog terug
    // via de lease -- trager, maar niet verloren.
    const kapotteDb = {
      withQueueWorker: async () => {
        throw new Error('database weg');
      },
    } as unknown as Database;

    const worker = new Worker({ db: kapotteDb, handlers: {}, idleDelayMs: 10 });
    await expect(worker.stop()).resolves.toBeUndefined();
  });
});

suite('Klaar om werk aan te nemen', () => {
  let context: TestContext;

  beforeAll(async () => {
    context = await createTestContext();
  });

  afterAll(async () => {
    await context.close();
  });

  it('meldt zich klaar wanneer de migraties er zijn en de isolatie geldt', async () => {
    const response = await context.app.inject({ method: 'GET', url: '/api/ready' });
    const body = JSON.parse(response.body) as {
      ready: boolean;
      migrationsApplied: boolean;
      tenantIsolation: boolean;
      worker: string;
      reasons: string[];
    };

    expect(response.statusCode).toBe(200);
    expect(body.ready).toBe(true);
    expect(body.migrationsApplied).toBe(true);
    expect(body.tenantIsolation).toBe(true);
    // In tests staat de scheduler uit; dan is een stilstaande worker geen reden
    // om geen verkeer aan te nemen.
    expect(body.worker).toBe('niet vereist');
    expect(body.reasons).toEqual([]);
  });

  it('is niet klaar wanneer de worker zou moeten draaien en stilstaat', async () => {
    const draaiend = await createTestContext({ schedulerEnabled: true });
    try {
      const response = await draaiend.app.inject({ method: 'GET', url: '/api/ready' });
      const body = JSON.parse(response.body) as { ready: boolean; reasons: string[] };

      // 503 en niet 200: een load balancer hoort hier geen verkeer heen te
      // sturen, want dat verkeer levert wel antwoorden op maar geen werk.
      expect(response.statusCode).toBe(503);
      expect(body.ready).toBe(false);
      expect(body.reasons).toContain('de worker draait niet');
    } finally {
      await draaiend.close();
    }
  });

  it('is iets anders dan /api/health', async () => {
    // `/api/health` zegt "het proces leeft" -- dat is wat een orchestrator moet
    // weten om hem niet te herstarten. Readiness zegt "stuur er verkeer heen".
    // Eén endpoint voor beide betekent óf verkeer naar een instantie die nog
    // migreert, óf een herstart van een instantie die het prima doet.
    const draaiend = await createTestContext({ schedulerEnabled: true });
    try {
      const health = await draaiend.app.inject({ method: 'GET', url: '/api/health' });
      const ready = await draaiend.app.inject({ method: 'GET', url: '/api/ready' });

      expect(health.statusCode).toBe(200);
      expect(ready.statusCode).toBe(503);
    } finally {
      await draaiend.close();
    }
  });
});
