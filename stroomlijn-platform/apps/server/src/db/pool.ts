import pg from 'pg';
import type { PoolClient, QueryResultRow } from 'pg';

/**
 * Databasetoegang met tenant-context.
 *
 * Twee pools, met opzet:
 *
 *  - **appPool** verbindt als `stroomlijn_cp`. Die rol bezit de tabellen niet,
 *    dus Row Level Security geldt onverkort. Elke query loopt via `withTenant`,
 *    die in dezelfde transactie `app.tenant_id` zet met `set_config(..., true)`.
 *    Dat `true` betekent transaction-local: bij commit of rollback verdwijnt de
 *    context weer, zodat een hergebruikte poolverbinding nooit met de context
 *    van een vorige klant verdergaat.
 *
 *  - **systemPool** verbindt als eigenaar en is bedoeld voor precies twee
 *    dingen die per definitie tenant-overstijgend zijn: een e-mailadres naar
 *    een tenant vertalen bij inloggen, en het aanmaken van een tenant.
 *    Elk ander gebruik hoort via `withTenant` te lopen.
 *
 * `SET LOCAL` accepteert geen parameters; `set_config()` wel. Dat is hier geen
 * detail maar het verschil tussen een veilige en een injecteerbare query.
 */

const { Pool } = pg;

export interface Tx {
  query<R extends QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R[]>;
  queryOne<R extends QueryResultRow>(text: string, params?: readonly unknown[]): Promise<R | undefined>;
  execute(text: string, params?: readonly unknown[]): Promise<number>;
}

function wrap(client: PoolClient): Tx {
  return {
    async query<R extends QueryResultRow>(text: string, params: readonly unknown[] = []): Promise<R[]> {
      const result = await client.query<R>(text, params as unknown[]);
      return result.rows;
    },
    async queryOne<R extends QueryResultRow>(
      text: string,
      params: readonly unknown[] = [],
    ): Promise<R | undefined> {
      const result = await client.query<R>(text, params as unknown[]);
      return result.rows[0];
    },
    async execute(text: string, params: readonly unknown[] = []): Promise<number> {
      const result = await client.query(text, params as unknown[]);
      return result.rowCount ?? 0;
    },
  };
}

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantContextError';
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DatabaseOptions {
  readonly databaseUrl: string;
  readonly appDatabaseUrl: string;
  readonly poolSize: number;
}

export class Database {
  private readonly appPool: pg.Pool;
  private readonly systemPool: pg.Pool;

  constructor(options: DatabaseOptions) {
    this.appPool = new Pool({ connectionString: options.appDatabaseUrl, max: options.poolSize });
    this.systemPool = new Pool({ connectionString: options.databaseUrl, max: Math.max(2, Math.ceil(options.poolSize / 4)) });
    // Zonder listener beëindigt een idle-verbindingsfout het hele proces.
    this.appPool.on('error', () => undefined);
    this.systemPool.on('error', () => undefined);
  }

  /** Draait `fn` in één transactie met de tenant-context actief. */
  async withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID_PATTERN.test(tenantId)) {
      throw new TenantContextError(`"${tenantId}" is geen geldig tenant-id`);
    }
    const client = await this.appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenantId]);
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Draait `fn` met de bevoegdheid om de wachtrij tenant-overstijgend te lezen.
   *
   * Dit is de enige manier om aan `job_queue` en `sync_schedule` te komen zonder
   * tenant-context, en het bestaat omdat een worker per definitie niet weet
   * welke tenant werk heeft.
   *
   * Waarom niet gewoon `withSystem`: op deze twee tabellen staat
   * `FORCE ROW LEVEL SECURITY`, en FORCE bindt óók de eigenaar aan de policies.
   * Zonder tenant-context leverde dat nul rijen op — de worker kon dus nooit
   * iets claimen. Dat is niet theoretisch: een integratietest tegen een echte
   * PostgreSQL ving het, nadat het met nagebootste opslag onzichtbaar was
   * gebleven. Zie migratie 009.
   *
   * De vlag is transaction-local (`set_config(..., true)`), dus hij verdwijnt
   * bij commit of rollback en reist nooit mee met een hergebruikte
   * poolverbinding. Er wordt bewust géén tenant gezet: dat is precies het
   * verschil met `withTenant`, en het maakt in een policy zichtbaar welke van de
   * twee je bent.
   *
   * **Gebruik dit alleen voor het claimen en afronden van werk.** Alles wat
   * daarna met de gegevens van één tenant gebeurt, hoort binnen `withTenant`.
   */
  async withQueueWorker<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', ['app.queue_worker', 'on']);
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Tenant-overstijgende operatie als eigenaar. Gebruik dit uitsluitend voor
   * inloggen (e-mail → tenant) en tenant-provisioning.
   */
  async withSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.systemPool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Startcontrole: draait de applicatiepool écht onder RLS?
   *
   * Een superuser, een rol met BYPASSRLS of de eigenaar van de tabellen omzeilt
   * elke policy. Dan lijkt alles te werken terwijl de isolatie weg is. Dat moet
   * bij het opstarten stuklopen, niet bij het eerste datalek.
   */
  async assertRowLevelSecurity(): Promise<void> {
    const client = await this.appPool.connect();
    try {
      const roleResult = await client.query<{
        rolname: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
      }>('SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
      const role = roleResult.rows[0];
      if (role === undefined) {
        throw new TenantContextError('Kon de huidige databaserol niet bepalen');
      }
      if (role.rolsuper || role.rolbypassrls) {
        throw new TenantContextError(
          `Rol "${role.rolname}" omzeilt Row Level Security (superuser of BYPASSRLS). ` +
            'Laat STROOMLIJN_APP_DATABASE_URL naar een gewone applicatierol wijzen.',
        );
      }

      const ownerResult = await client.query<{ owned: string | null }>(
        `SELECT string_agg(tablename, ', ') AS owned
           FROM pg_tables
          WHERE schemaname = 'public'
            AND tableowner = current_user
            AND tablename IN ('tenants', 'users', 'executions', 'oauth_connections')`,
      );
      const owned = ownerResult.rows[0]?.owned;
      if (owned !== null && owned !== undefined && owned !== '') {
        throw new TenantContextError(
          `Rol "${role.rolname}" is eigenaar van ${owned} en omzeilt daarmee de RLS-policies. ` +
            'Gebruik een aparte applicatierol zonder eigendom.',
        );
      }

      const rlsResult = await client.query<{ relname: string }>(
        `SELECT relname FROM pg_class
          WHERE relname IN ('tenants', 'users', 'executions', 'oauth_connections', 'webhook_events')
            AND relkind = 'r' AND NOT relrowsecurity`,
      );
      if (rlsResult.rows.length > 0) {
        throw new TenantContextError(
          `Row Level Security staat uit op: ${rlsResult.rows.map((row) => row.relname).join(', ')}`,
        );
      }
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await Promise.all([this.appPool.end(), this.systemPool.end()]);
  }
}
