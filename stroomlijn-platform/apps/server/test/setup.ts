import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { Database } from '../src/db/pool.js';
import { loadEnvFile } from '../src/env.js';
import { RecordingMailer } from '../src/mail/mailer.js';
import { hashPassword } from '../src/security/password.js';
import { createTenantWithOwner } from '../src/repositories/identity.js';
import type { ServiceOverrides, Services } from '../src/services.js';

/**
 * Testopstelling.
 *
 * De integratietests draaien tegen een **echte** PostgreSQL, want juist het
 * gedrag dat bewezen moet worden — row level security — bestaat alleen daar.
 * Een nagebootste database zou precies het onderdeel wegnemen dat getest wordt.
 *
 * Alleen de buitenwereld is vervangen: de OAuth-providers en de leveranciers
 * krijgen een gestuurde `fetch`, zodat de tests niets nodig hebben wat niet in
 * de repository staat.
 */

loadEnvFile();

export const DATABASE_AVAILABLE =
  (process.env['STROOMLIJN_DATABASE_URL'] ?? '') !== '' &&
  (process.env['STROOMLIJN_APP_DATABASE_URL'] ?? '') !== '';

export interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer | undefined;
}

export interface FakeUpstream {
  readonly calls: RecordedCall[];
  /** Antwoord per URL-fragment; eerste match wint. */
  respond(match: string, handler: (call: RecordedCall) => Response): void;
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
}

export function createFakeUpstream(): FakeUpstream {
  const calls: RecordedCall[] = [];
  const handlers: { match: string; handler: (call: RecordedCall) => Response }[] = [];

  const toBuffer = (body: RequestInit['body']): Buffer | undefined => {
    if (body === null || body === undefined) return undefined;
    if (typeof body === 'string') return Buffer.from(body, 'utf8');
    if (body instanceof Uint8Array) return Buffer.from(body);
    return undefined;
  };

  return {
    calls,
    respond(match, handler) {
      handlers.unshift({ match, handler });
    },
    fetch: async (url, init) => {
      const headers: Record<string, string> = {};
      const raw = init.headers;
      if (raw instanceof Headers) {
        raw.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
      } else if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (entry[0] !== undefined && entry[1] !== undefined) headers[entry[0].toLowerCase()] = entry[1];
        }
      } else if (raw !== undefined) {
        for (const [key, value] of Object.entries(raw)) headers[key.toLowerCase()] = String(value);
      }

      const call: RecordedCall = {
        url,
        method: init.method ?? 'GET',
        headers,
        body: toBuffer(init.body as RequestInit['body']),
      };
      calls.push(call);

      const found = handlers.find((entry) => url.includes(entry.match));
      if (found !== undefined) return found.handler(call);
      return new Response(JSON.stringify({ data: [], nextCursor: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  const base = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    STROOMLIJN_LOG_LEVEL: 'silent',
    /**
     * De worker en planner staan uit, ongeacht wat er in de lokale `.env` staat.
     *
     * Zonder deze regel erft de suite de instelling van de ontwikkelaar. Sinds
     * env-doctor `STROOMLIJN_SCHEDULER_ENABLED=true` in een verse `.env` zet --
     * terecht, want anders draait het product lokaal niet -- viel de suite
     * daardoor om: drie tests gingen ervan uit dat de worker stilstond. Een
     * testuitslag die afhangt van een bestand dat niet in versiebeheer staat, is
     * geen testuitslag. Tests die de motor wél willen zien draaien, zetten hem
     * zelf aan via `createTestContext({ schedulerEnabled: true })`.
     */
    STROOMLIJN_SCHEDULER_ENABLED: 'false',
    STROOMLIJN_CORS_ORIGINS: 'https://app.stroomlijn.test,http://localhost:5173',
    STROOMLIJN_PUBLIC_BASE_URL: 'https://app.stroomlijn.test',
    STROOMLIJN_JWT_SECRET: process.env['STROOMLIJN_JWT_SECRET'] ?? randomBytes(32).toString('hex'),
    STROOMLIJN_INTERNAL_TOKEN: process.env['STROOMLIJN_INTERNAL_TOKEN'] ?? randomBytes(32).toString('hex'),
    STROOMLIJN_MASTER_KEY: process.env['STROOMLIJN_MASTER_KEY'] ?? randomBytes(32).toString('hex'),
    STROOMLIJN_OAUTH_MONEYBIRD_CLIENT_ID: 'mb-client-id',
    STROOMLIJN_OAUTH_MONEYBIRD_CLIENT_SECRET: 'mb-client-secret',
    STROOMLIJN_OAUTH_EXACTONLINE_CLIENT_ID: 'eo-client-id',
    STROOMLIJN_OAUTH_EXACTONLINE_CLIENT_SECRET: 'eo-client-secret',
    STROOMLIJN_KVK_API_KEY: 'kvk-test-key',
    // SnelStart heeft náást de sleutel van de klant onze eigen subscription key
    // nodig; zonder die waarde staat de connector terecht op "nog niet
    // beschikbaar" en valt er niets te testen.
    STROOMLIJN_SNELSTART_SUBSCRIPTION_KEY: 'ss-subscription-key',
    // De limiet zelf wordt apart getest; hier zou hij alleen de andere tests
    // in de weg zitten.
    STROOMLIJN_AUTH_RATE_LIMIT: '5000',
  });
  return { ...base, ...overrides };
}

export interface TestTenant {
  readonly id: string;
  readonly slug: string;
  readonly email: string;
  readonly password: string;
  readonly userId: string;
}

export interface TestContext {
  readonly app: FastifyInstance;
  readonly services: Services;
  readonly config: Config;
  readonly upstream: FakeUpstream;
  /** Alles wat het platform verstuurd zou hebben, ongeopend bewaard. */
  readonly mailer: RecordingMailer;
  readonly database: Database;
  createTenant(): Promise<TestTenant>;
  login(tenant: TestTenant): Promise<string>;
  close(): Promise<void>;
}

export async function createTestContext(
  configOverrides: Partial<Config> = {},
  /**
   * Doorgeefluik naar `createServices`, voor de paden die niet via `fetch` lopen.
   *
   * Op dit moment is dat er precies één: `pinnedFetch`, de uitgaande weg van de
   * `http.request`-node. Die gaat bewust niet via `fetch` — zie `outbound.ts` —
   * dus de neptegenpartij hierboven onderschept hem niet.
   */
  serviceOverrides: Pick<ServiceOverrides, 'pinnedFetch'> = {},
): Promise<TestContext> {
  const config = testConfig(configOverrides);
  const upstream = createFakeUpstream();
  const database = new Database({
    databaseUrl: config.databaseUrl,
    appDatabaseUrl: config.appDatabaseUrl,
    poolSize: 5,
  });

  const mailer = new RecordingMailer();
  const { app, services } = await buildApp(config, { database, fetch: upstream.fetch, mailer, ...serviceOverrides });
  const createdTenants: string[] = [];

  return {
    app,
    services,
    config,
    upstream,
    mailer,
    database,

    async createTenant(): Promise<TestTenant> {
      const suffix = randomUUID().slice(0, 8);
      const slug = `test-${suffix}`;
      const email = `owner-${suffix}@test.stroomlijn.local`;
      const password = `Testwachtwoord-${suffix}`;
      const passwordHash = await hashPassword(password);
      const result = await database.withSystem((tx) =>
        createTenantWithOwner(tx, {
          slug,
          name: `Testtenant ${suffix}`,
          ownerEmail: email,
          ownerPasswordHash: passwordHash,
          ownerName: 'Test Eigenaar',
        }),
      );
      createdTenants.push(result.tenant.id);
      return { id: result.tenant.id, slug, email, password, userId: result.owner.id };
    },

    async login(tenant: TestTenant): Promise<string> {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: tenant.email, password: tenant.password },
      });
      if (response.statusCode !== 200) {
        throw new Error(`Inloggen mislukte in de testopstelling: ${response.statusCode} ${response.body}`);
      }
      return (JSON.parse(response.body) as { accessToken: string }).accessToken;
    },

    async close(): Promise<void> {
      // Tenants weggooien ruimt via ON DELETE CASCADE alles op wat de test
      // heeft aangemaakt; er blijft niets achter in de gedeelde database.
      //
      // Met een herhaling bij een deadlock (40P01), en alleen dan. Een webhook
      // wordt ná het 202-antwoord doorgezet (routes/webhooks.ts); `app.inject`
      // keert dan al terug. Een test die niet op dat staartje wacht, komt hier
      // aan terwijl het nog schrijft, en beide transacties raken tenant,
      // executie en gebeurtenis in een andere volgorde. PostgreSQL breekt er
      // dan één af. Op 2026-09-27 viel CI daarop om, onder de belasting van
      // veertien gelijktijdige runs. Omdat de tenant daardoor bleef staan,
      // faalde verderop ook de migratietest die een lege workflowtabel
      // verwacht: zijn endpoint verloor bij DELETE FROM workflows zijn doel.
      // PostgreSQL's eigen advies bij een deadlock is de transactie opnieuw
      // proberen; de andere is dan klaar.
      for (const tenantId of createdTenants) {
        for (let poging = 1; ; poging += 1) {
          try {
            await database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenantId]));
            break;
          } catch (error) {
            if ((error as { code?: string }).code !== '40P01' || poging >= 5) throw error;
            await new Promise((resolve) => setTimeout(resolve, 100 * poging));
          }
        }
      }
      await app.close();
      await database.close();
    },
  };
}

/**
 * Wacht tot een voorwaarde waar is. Nodig omdat het doorzetten van een webhook
 * bewust ná het `202`-antwoord gebeurt: de test moet dus even meelopen met dat
 * asynchrone staartje in plaats van een vaste tijd te slapen.
 */
export async function waitFor(
  condition: () => boolean | Promise<boolean>,
  options: { timeoutMs?: number; description?: string } = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 5000);
  for (;;) {
    if (await condition()) return;
    if (Date.now() > deadline) {
      throw new Error(`Time-out bij het wachten op: ${options.description ?? 'voorwaarde'}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
