import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import { collectHealth } from './health.js';
import { ApiError, registerErrorHandler } from './http/errors.js';
import { registerRawBodyParsers } from './http/rawBody.js';
import { httpDuration, httpRequests, renderMetrics, routeLabel } from './observability/metrics.js';
import { captureError } from './observability/sentry.js';
import { secretsEqual } from './security/vault.js';
import { registerAccountRoutes } from './routes/accounts.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerBillingRoutes } from './routes/billing.js';
import { registerTemplateRoutes } from './routes/templates.js';
import { registerCollaborationRoutes } from './routes/approvals.js';
import { registerReconciliationRoutes } from './routes/reconciliation.js';
import { registerReconciliationSetupRoutes } from './routes/reconciliationSetup.js';
import { registerConnectorRoutes } from './routes/connectors.js';
import { registerInternalRoutes } from './routes/internal.js';
import { registerSecretRoutes } from './routes/secrets.js';
import { registerWebhookRoutes } from './routes/webhooks.js';
import { registerWorkflowRoutes } from './routes/workflows.js';
import { createServices, type ServiceOverrides, type Services } from './services.js';

/**
 * Samenstelling van het Control Plane.
 *
 * `buildApp` is expres los van `index.ts`: de tests bouwen precies dezelfde
 * applicatie, inclusief CORS, rate limiting en foutafhandeling, maar dan zonder
 * een poort te openen. Wat getest wordt is daarmee wat er draait.
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface BuiltApp {
  readonly app: FastifyInstance;
  readonly services: Services;
}

export async function buildApp(config: Config, overrides: ServiceOverrides = {}): Promise<BuiltApp> {
  const services = createServices(config, overrides);

  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: MAX_BODY_BYTES,
    // Een verzoek-id per aanvraag; die komt ook in elke foutmelding terug.
    genReqId: () => globalThis.crypto.randomUUID(),
    /**
     * Bij `close()` ook de inactieve keep-alive-verbindingen verbreken.
     *
     * Zonder dit wacht Fastify tot elke open socket vanzelf sluit. De
     * dev-proxy en reverse proxies houden die juist bewust open, waardoor het
     * afsluiten seconden duurt en de poort al die tijd bezet blijft — met een
     * herstart die op EADDRINUSE strandt tot gevolg. Lopende verzoeken worden
     * nog wel netjes afgemaakt; alleen de stille verbindingen gaan meteen dicht.
     */
    forceCloseConnections: true,
  });

  registerRawBodyParsers(app, { bodyLimit: MAX_BODY_BYTES });

  /**
   * CORS met een expliciete allowlist.
   *
   * Hier stond ooit `origin: true`, wat betekent: weerkaats elke Origin en sta
   * hem toe. Met credentials in het spel maakt dat iedere website tot geldige
   * afzender namens een ingelogde klant. De allowlist komt nu uit de
   * configuratie en `loadConfig` weigert een `*` erin.
   */
  await app.register(cors, {
    origin: (origin, callback) => {
      // Geen Origin-header: server-naar-server verkeer (curl, webhooks).
      // Dat is geen browserverzoek en valt dus buiten het CORS-model.
      if (origin === undefined || origin === '') {
        callback(null, true);
        return;
      }
      if (config.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      /*
       * Weigeren met een 403 die zégt wat er mis is, niet met een kale Error.
       *
       * Hier stond `new Error(...)`. Het verzoek werd correct geweigerd — de
       * beveiliging was nooit in het geding — maar de foutafhandelaar maakte er
       * **500 "Er ging intern iets mis"** van. Gemeten op 2026-08-20: een
       * inlogpoging vanaf een origin buiten de allowlist geeft 500, dezelfde
       * origin binnen de allowlist geeft 200.
       *
       * Dat is de duurste soort foutmelding die dit platform kan geven. Wie na
       * een deploy `STROOMLIJN_CORS_ORIGINS` verkeerd heeft staan — bijvoorbeeld
       * op `https://stroomlijn.ai` in plaats van `https://app.stroomlijn.ai` —
       * krijgt op het inlogscherm te horen dat er intern iets misging, en niets
       * wijst naar de oorzaak. `design_system.md` §3 vraagt oorzaak, gevolg en
       * handeling; dit gaf geen van drieën.
       *
       * De uitkomst voor de browser verandert niet: geen CORS-header, dus het
       * antwoord is voor hem alsnog onbruikbaar. Wat verandert is wat er in de
       * serverlogs en in een curl-controle staat.
       */
      callback(
        ApiError.forbidden(
          `Origin ${origin} staat niet op de CORS-allowlist. Zet hem in STROOMLIJN_CORS_ORIGINS, ` +
            'of gebruik het adres dat daar wél in staat.',
        ),
        false,
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key'],
    exposedHeaders: ['retry-after'],
    maxAge: 600,
  });

  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: '1 minute',
    // Per tenant tellen waar dat kan; anders per IP.
    keyGenerator: (request) => request.auth?.tenantId ?? request.ip,
    // Webhooks van leveranciers mogen niet weggegooid worden door een limiet
    // die voor de UI bedoeld is; die routes hebben hun eigen ruimere config.
    allowList: [],
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    if (config.env === 'production') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  /**
   * Metrics per verzoek.
   *
   * `onResponse` en niet `onSend`: pas hier staat de statuscode vast én is de
   * verwerkingstijd compleet. Het routepatroon komt uit `routeOptions.url`,
   * nooit het ingevulde pad — zie `routeLabel` voor waarom dat verschil de
   * monitoring maakt of breekt.
   */
  app.addHook('onResponse', async (request, reply) => {
    const route = routeLabel(request.routeOptions?.url, reply.statusCode);
    // `/metrics` zichzelf laten tellen levert een reeks op die alleen groeit
    // doordat Prometheus hem uitleest.
    if (route === '/metrics') return;
    const labels = { method: request.method, route };
    httpRequests.inc({ ...labels, status: String(reply.statusCode) });
    httpDuration.observe(labels, reply.elapsedTime / 1000);
  });

  /**
   * Onverwachte fouten naar Sentry.
   *
   * Alleen 5xx: een 400 of 404 is een antwoord, geen incident. Zou alles
   * meegaan, dan verdrinkt het echte probleem in het ruis van scanners en
   * verkeerd ingevulde formulieren.
   */
  app.addHook('onError', async (request, reply, error) => {
    if (reply.statusCode > 0 && reply.statusCode < 500) return;
    captureError(error, {
      tenantId: request.auth?.tenantId,
      route: request.routeOptions?.url,
      requestId: String(request.id),
    });
  });

  registerErrorHandler(app);

  /**
   * Prometheus. Bestaat alleen wanneer er een token is ingesteld.
   *
   * Vergelijken in constante tijd, net als bij het interne servicetoken: het is
   * een geheim, en een verschil in reactietijd per byte maakt raden haalbaar.
   */
  if (config.metricsToken !== undefined) {
    app.get('/metrics', async (request, reply) => {
      const presented = request.headers['authorization'];
      const token = typeof presented === 'string' ? presented.replace(/^Bearer\s+/i, '') : '';
      if (!secretsEqual(token, config.metricsToken as string)) {
        return reply.code(401).send({ error: { code: 'unauthorized', message: 'Ongeldig metrics-token' } });
      }
      const { body, contentType } = await renderMetrics();
      return reply.header('content-type', contentType).send(body);
    });
  }

  app.get('/api/health', async () => ({
    ok: true,
    service: 'stroomlijn-control-plane',
    version: '1.0.0',
    environment: config.env,
  }));

  /**
   * Klaar om werk aan te nemen?
   *
   * Dit is een andere vraag dan `/api/health`, en het onderscheid is precies
   * waar een rollende deploy op stukgaat. `/api/health` zegt "het proces leeft"
   * -- dat is wat een container-orchestrator moet weten om hem niet te
   * herstarten. Readiness zegt "stuur er verkeer heen", en dat mag pas als:
   *
   *  - de migraties zijn toegepast (anders faalt de eerste query op een kolom
   *    die er nog niet is);
   *  - de tenant-isolatie aantoonbaar geldt;
   *  - de worker draait, wanneer hij hoort te draaien.
   *
   * Eén endpoint voor beide betekent óf dat een startende instantie verkeer
   * krijgt dat hij niet aankan, óf dat een gezonde instantie herstart wordt
   * omdat hij nog aan het migreren was. Beide zijn een keer per deploy raak.
   */
  app.get('/api/ready', async (_request, reply) => {
    const redenen: string[] = [];

    let migratiesToegepast = false;
    try {
      const rijen = await services.database.withSystem((tx) =>
        tx.query<{ naam: string }>('SELECT name AS naam FROM schema_migrations ORDER BY name DESC LIMIT 1'),
      );
      migratiesToegepast = rijen.length > 0;
      if (!migratiesToegepast) redenen.push('er zijn nog geen migraties toegepast');
    } catch (error) {
      // De tabel bestaat niet, of de database is er niet. In beide gevallen is
      // dit proces niet klaar om verkeer te ontvangen.
      redenen.push(`schema_migrations niet leesbaar: ${(error as Error).message}`);
    }

    let isolatie = false;
    try {
      await services.database.assertRowLevelSecurity();
      isolatie = true;
    } catch (error) {
      redenen.push(`tenant-isolatie niet gegarandeerd: ${(error as Error).message}`);
    }

    // Alleen eisen wanneer hij hoort te draaien: in tests en in een instantie
    // die bewust alleen de API serveert, is een stilstaande worker geen fout.
    const workerVereist = config.schedulerEnabled;
    const workerDraait = services.worker.isRunning();
    if (workerVereist && !workerDraait) redenen.push('de worker draait niet');

    const klaar = redenen.length === 0;
    return reply.code(klaar ? 200 : 503).send({
      ready: klaar,
      checkedAt: new Date().toISOString(),
      migrationsApplied: migratiesToegepast,
      tenantIsolation: isolatie,
      worker: workerVereist ? (workerDraait ? 'draait' : 'staat stil') : 'niet vereist',
      reasons: redenen,
    });
  });

  /**
   * Diepe controle: database, tenant-isolatie, motor en wachtrij.
   *
   * Bewust zonder authenticatie, want dit is precies wat het opstartscript en
   * een monitor moeten kunnen opvragen voordat er iemand ingelogd is. Er staat
   * dan ook niets in dat een aanvaller verder helpt: geen hostnamen, geen
   * versies, alleen "werkt het en zo niet, waarom niet".
   */
  app.get('/api/health/deep', async (_request, reply) => {
    const report = await collectHealth(services);
    return reply.code(report.ok ? 200 : 503).send(report);
  });

  registerAuthRoutes(app, services);
  registerAccountRoutes(app, services);
  registerBillingRoutes(app, services);
  registerTemplateRoutes(app, services);
  registerWorkflowRoutes(app, services);
  registerSecretRoutes(app, services);
  registerConnectorRoutes(app, services);
  registerWebhookRoutes(app, services);
  registerCollaborationRoutes(app, services);
  registerReconciliationRoutes(app, services);
  registerReconciliationSetupRoutes(app, services);
  registerInternalRoutes(app, services);

  await app.ready();
  return { app, services };
}
