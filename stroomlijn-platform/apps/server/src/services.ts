import type { Config } from './config.js';
import { Database } from './db/pool.js';
import { BillingScheduler } from './billing/scheduler.js';
import { StripeClient } from './billing/stripe.js';
import { Engines, StroomlijnEngine, type EngineLogger } from './engine/index.js';
import type { pinnedFetch } from './engine/outbound.js';
import { LoggingMailer, PostmarkMailer, type Mailer } from './mail/mailer.js';
import { SmtpMailer } from './mail/smtp.js';
import { MailService } from './mail/service.js';
import { OAuthManager } from './oauth/manager.js';
import { Authenticator } from './auth/context.js';
import { CredentialVault } from './security/vault.js';
import { DatabaseConnectorFactory } from './finance/connectorFactory.js';
import { Housekeeper } from './finance/housekeeping.js';
import { SyncScheduler } from './finance/scheduler.js';
import { Worker } from './finance/worker.js';
import { financeHandlers } from './finance/jobs.js';

/**
 * De onderdelen waar de routes op leunen, één keer opgebouwd en doorgegeven.
 * Alles is via de constructor te vervangen, zodat de tests een echte database
 * met een testfetch kunnen combineren zonder aan globale toestand te komen.
 */
export interface Services {
  readonly config: Config;
  readonly database: Database;
  readonly vault: CredentialVault;
  /** De motor. Zie `engine/port.ts`. */
  readonly engines: Engines;
  /** Transactionele e-mail, inclusief het verzendlogboek. */
  readonly mail: MailService;
  /** `undefined` wanneer er geen Stripe-sleutels zijn ingesteld. */
  readonly stripe: StripeClient | undefined;
  /** Telt verbruik en meldt het; zie `billing/scheduler.ts`. */
  readonly scheduler: BillingScheduler;
  /** Bouwt connectoren uit opgeslagen, versleutelde koppelingsgegevens. */
  readonly connectors: DatabaseConnectorFactory;
  /** Zet periodiek synchronisatiewerk klaar; zie `finance/scheduler.ts`. */
  readonly syncScheduler: SyncScheduler;
  /** Ruimt periodiek op: bewaartermijn en verlopen goedkeuringen. Zie `finance/housekeeping.ts`. */
  readonly housekeeper: Housekeeper;
  /** Voert het financiële werk uit. Het enige pad dat naar buiten schrijft. */
  readonly worker: Worker;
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
  /**
   * De gepinde uitgaande weg van de motor, apart van `fetch`.
   *
   * `http.request` is de enige node waar de **klant** de URL bepaalt, en die
   * loopt daarom niet via `fetch` maar via een client die op het gekeurde IP
   * pint. Een test die dat pad wil zien zonder het net op te gaan, zet hier zijn
   * eigen implementatie neer.
   */
  readonly pinnedFetch?: typeof pinnedFetch;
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

  const oauth = new OAuthManager(config, database, vault, fetchImpl);
  const authenticator = new Authenticator({ config, database });

  /**
   * Welk kanaal de post neemt, in volgorde van uitgesprokenheid.
   *
   * Postmark eerst: wie een token invult, kiest daar bewust voor. Daarna een
   * eigen SMTP-server, het pad waarmee dit product zonder commerciele dienst
   * draait. Zonder allebei gaat de post naar het log in plaats van stilzwijgend
   * te mislukken -- lokaal is dat precies wat je wilt, en in productie is het
   * zichtbaar fout.
   */
  const mailer: Mailer =
    overrides.mailer ??
    (config.postmark !== undefined
      ? new PostmarkMailer({
          token: config.postmark.token,
          from: config.postmark.from,
          replyTo: config.postmark.replyTo,
          messageStream: config.postmark.messageStream,
          fetch: fetchImpl,
        })
      : config.smtp !== undefined
        ? new SmtpMailer(config.smtp)
        : new LoggingMailer((message) => {
            // Zonder kanaal is dit de enige plek waar de herstellink te vinden
            // is; in ontwikkeling is dat precies wat je nodig hebt.
            process.stdout.write(`
[e-mail -> ${message.to}] ${message.subject}
${message.textBody}
`);
          }));

  const mail = new MailService({ mailer, database });

  const engines = new Engines(
    new StroomlijnEngine({
      config,
      database,
      oauth,
      vault,
      fetch: fetchImpl,
      ...(overrides.pinnedFetch === undefined ? {} : { pinnedFetch: overrides.pinnedFetch }),
      ...(overrides.engineLogger === undefined ? {} : { logger: overrides.engineLogger }),
    }),
  );

  const stripe =
    config.stripe === undefined
      ? undefined
      : new StripeClient({
          secretKey: config.stripe.secretKey,
          usageMode: config.stripe.usageMode,
          fetch: fetchImpl,
        });

  const scheduler = new BillingScheduler({
    database,
    stripe,
    meterEventName: config.stripe?.meterEventName ?? 'stroomlijn_executies',
  });

  // De financiële keten. Deze drie horen bij elkaar en worden hier één keer
  // opgebouwd: de fabriek maakt adapters uit databasegegevens, de scheduler zet
  // werk klaar en de worker voert het uit. Zonder alle drie gebeurt er niets —
  // dat was tot nu toe precies het gat tussen "getest" en "draaiend".
  const connectors = new DatabaseConnectorFactory({ database, vault, oauth, fetch: fetchImpl });
  const syncScheduler = new SyncScheduler({ database });
  /**
   * De opruimer. Hoort hier omdat hij dezelfde levensduur heeft als de rest van
   * de keten, en niet in de sync-scheduler omdat het een andere vraag is met
   * een ander ritme. MED-03 en MED-04 stonden open omdat deze regel ontbrak.
   */
  const housekeeper = new Housekeeper({ database });
  const worker = new Worker({
    db: database,
    handlers: financeHandlers({ db: database, connectors }),
  });

  return {
    config,
    database,
    vault,
    engines,
    mail,
    stripe,
    scheduler,
    connectors,
    syncScheduler,
    housekeeper,
    worker,
    oauth,
    authenticator,
    fetch: fetchImpl,
  };
}
