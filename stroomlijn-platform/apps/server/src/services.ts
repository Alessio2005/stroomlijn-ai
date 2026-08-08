import type { Config } from './config.js';
import { Database } from './db/pool.js';
import { Engines, N8nEngine, StroomlijnEngine, type EngineLogger } from './engine/index.js';
import { LoggingMailer, PostmarkMailer, type Mailer } from './mail/mailer.js';
import { MailService } from './mail/service.js';
import { N8nClient } from './n8n/client.js';
import { OAuthManager } from './oauth/manager.js';
import { Authenticator } from './auth/context.js';
import { CredentialVault } from './security/vault.js';

/**
 * De onderdelen waar de routes op leunen, één keer opgebouwd en doorgegeven.
 * Alles is via de constructor te vervangen, zodat de tests een echte database
 * met een testfetch kunnen combineren zonder aan globale toestand te komen.
 */
export interface Services {
  readonly config: Config;
  readonly database: Database;
  readonly vault: CredentialVault;
  /**
   * De rauwe n8n-cliënt. Alleen nog voor de gezondheidscontrole en het
   * aanmaken van de servicecredential; alles wat met workflows te maken heeft
   * loopt via `engines`.
   */
  readonly n8n: N8nClient;
  /** De motoren, met de keuze per workflow. Zie `engine/port.ts`. */
  readonly engines: Engines;
  /** Transactionele e-mail, inclusief het verzendlogboek. */
  readonly mail: MailService;
  readonly oauth: OAuthManager;
  readonly authenticator: Authenticator;
  /**
   * De HTTP-uitgang van het platform. Elke uitgaande call loopt hierlangs —
   * de connector-proxy en het hervatten van workflows incluis — zodat er precies
   * één plek is waar dat verkeer te sturen en te observeren valt.
   */
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
}

export interface ServiceOverrides {
  readonly database?: Database;
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
  readonly engineLogger?: EngineLogger;
  /** Tests zetten hier een `RecordingMailer` neer om op de inhoud te toetsen. */
  readonly mailer?: Mailer;
}

export function createServices(config: Config, overrides: ServiceOverrides = {}): Services {
  const fetchImpl = overrides.fetch ?? ((input: string, init: RequestInit) => globalThis.fetch(input, init));
  const database =
    overrides.database ??
    new Database({
      databaseUrl: config.databaseUrl,
      appDatabaseUrl: config.appDatabaseUrl,
      poolSize: config.databasePoolSize,
    });

  const vault = new CredentialVault(config.masterKey);

  const n8n = new N8nClient({
    baseUrl: config.n8nBaseUrl,
    webhookBaseUrl: config.n8nWebhookBaseUrl,
    apiKey: config.n8nApiKey,
    timeoutMs: config.n8nRequestTimeoutMs,
    fetch: fetchImpl,
  });

  const oauth = new OAuthManager(config, database, vault, fetchImpl);
  const authenticator = new Authenticator({ config, database });

  const mailer: Mailer =
    overrides.mailer ??
    (config.postmark === undefined
      ? new LoggingMailer((message) => {
          // Zonder kanaal is dit de enige plek waar de herstellink te vinden is;
          // in ontwikkeling is dat precies wat je nodig hebt.
          process.stdout.write(`\n[e-mail → ${message.to}] ${message.subject}\n${message.textBody}\n`);
        })
      : new PostmarkMailer({
          token: config.postmark.token,
          from: config.postmark.from,
          replyTo: config.postmark.replyTo,
          messageStream: config.postmark.messageStream,
          fetch: fetchImpl,
        }));

  const mail = new MailService({ mailer, database });

  const engines = new Engines(
    new N8nEngine(n8n),
    new StroomlijnEngine({
      config,
      database,
      oauth,
      fetch: fetchImpl,
      ...(overrides.engineLogger === undefined ? {} : { logger: overrides.engineLogger }),
    }),
  );

  return { config, database, vault, n8n, engines, mail, oauth, authenticator, fetch: fetchImpl };
}
