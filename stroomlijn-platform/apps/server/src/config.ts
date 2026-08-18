/**
 * Configuratie van het Control Plane.
 *
 * Alles komt uit de omgeving en wordt hier één keer gevalideerd. Ontbreekt er
 * iets dat de veiligheid raakt — de master key, het JWT-geheim, de
 * CORS-allowlist — dan start het proces niet. Een platform dat "wel draait maar
 * zonder isolatie" is gevaarlijker dan een platform dat niet start.
 */

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface OAuthClientConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Bijvoorbeeld de Belgische Exact-omgeving. Leeg = de standaard van de provider. */
  readonly authorizationUrlOverride: string | undefined;
  readonly tokenUrlOverride: string | undefined;
  readonly apiBaseUrlOverride: string | undefined;
}

export interface Config {
  readonly env: 'development' | 'test' | 'production';
  readonly host: string;
  readonly port: number;
  readonly trustProxy: boolean;
  readonly logLevel: string;

  readonly databaseUrl: string;
  readonly appDatabaseUrl: string;
  readonly databasePoolSize: number;

  readonly masterKey: Buffer;
  readonly jwtSecret: string;
  readonly accessTokenTtlSeconds: number;
  readonly refreshTokenTtlSeconds: number;
  readonly maxFailedLogins: number;
  readonly loginLockMinutes: number;
  /** Aanvragen per minuut per IP op /api/auth/login en /api/auth/refresh. */
  readonly authRateLimitPerMinute: number;

  readonly corsOrigins: readonly string[];
  readonly publicBaseUrl: string;
  /**
   * Waar het dashboard draait. Alle links in e-mails wijzen hierheen.
   *
   * Los van `publicBaseUrl`, want die is het adres van de API. In productie
   * vallen ze samen (app.stroomlijn.ai), lokaal niet: de API luistert op 4000
   * en het dashboard op 3000. Zonder dit onderscheid komt elke herstellink in
   * ontwikkeling uit bij een API die geen HTML serveert.
   */
  readonly dashboardUrl: string;

  /**
   * Transactionele e-mail. `undefined` betekent: geen kanaal ingericht — dan
   * gaan berichten naar het log in plaats van de wereld in. Dat is bruikbaar
   * lokaal en zichtbaar fout in productie, precies zoals het hoort.
   */
  readonly postmark:
    | {
        readonly token: string;
        readonly from: string;
        readonly replyTo: string | undefined;
        readonly messageStream: string;
      }
    | undefined;

  /**
   * Een eigen SMTP-server als alternatief voor Postmark.
   *
   * Bestaat zodat dit product te draaien is zonder een account bij een
   * commerciele dienst. Staan beide ingesteld, dan wint Postmark: dat is de
   * expliciete keuze voor de aflevering die het meeste kost en het beste doet.
   */
  readonly smtp:
    | {
        readonly host: string;
        readonly port: number;
        readonly from: string;
        readonly replyTo: string | undefined;
        readonly username: string | undefined;
        readonly password: string | undefined;
        readonly security: 'implicit' | 'starttls' | 'none';
      }
    | undefined;

  /**
   * Hoe lang een uitgaande call van het platform mag duren.
   *
   * Geldt voor de connector-proxy, het hervatten van een goedgekeurde workflow
   * en de HTTP-node van de motor. Eén waarde voor alle drie, want het is
   * dezelfde vraag: hoe lang wachten we op iemand anders' server voordat we
   * concluderen dat het niet gaat lukken.
   *
   * Deze variabele is in Fase 6 hernoemd: hij droeg de naam van de verwijderde
   * externe motor terwijl hij daar al lang niets meer mee te maken had. De oude
   * naam staat in docs/00_meta/changelog.md, zodat een bestaande installatie
   * weet wat er omgezet moet worden.
   */
  readonly outboundRequestTimeoutMs: number;
  /** Gedeeld geheim waarmee de motor bij het Control Plane aanklopt. */
  readonly internalToken: string;

  /**
   * Hosts die de eigen motor met `http.request` mag bellen.
   *
   * Standaard leeg, en dat betekent: die node doet niets. Een klant stelt de
   * URL zelf in, en de motor draait in ons netwerk — zonder allowlist is dat
   * een uitnodiging om `127.0.0.1:4000` of het metadata-endpoint van de
   * cloudleverancier te laten aanroepen. Uit staan is hier de veilige stand.
   */
  readonly engineHttpAllowlist: readonly string[];

  /**
   * Stripe. `undefined` betekent: facturatie staat uit.
   *
   * Het platform draait dan gewoon door — verbruik wordt nog steeds geteld en
   * bevroren — alleen wordt er niets gemeld en kan er niets afgesloten worden.
   * Dat is de juiste stand voor een omgeving die nog geen betalende klanten
   * heeft, en het voorkomt dat een testomgeving per ongeluk echte facturen maakt.
   */
  readonly stripe:
    | {
        readonly secretKey: string;
        readonly webhookSecret: string;
        /** Naam van de meter waarop executies geteld worden. */
        readonly meterEventName: string;
        readonly usageMode: 'meter' | 'subscription_item';
      }
    | undefined;

  /** Draait de scheduler mee in dit proces? Uit in tests. */
  readonly schedulerEnabled: boolean;

  /** Leeg = Sentry staat uit. Niet "stil aan": er wordt dan niets verstuurd. */
  readonly sentryDsn: string | undefined;
  readonly sentryEnvironment: string;
  readonly sentryTracesSampleRate: number;
  /** Versie die in meldingen en metrics meekomt. */
  readonly release: string;

  /**
   * Zonder dit token bestaat `/metrics` niet.
   *
   * Metrics verraden meer dan mensen denken: hoeveel klanten er zijn, wanneer
   * het stil is, welke routes bestaan. Dat hoort niet open op internet, en een
   * endpoint dat er alleen is als je hem bewust aanzet, kan ook niet per
   * ongeluk blijven staan.
   */
  readonly metricsToken: string | undefined;

  readonly oauthClients: Readonly<Record<string, OAuthClientConfig>>;
  readonly kvkApiKey: string | undefined;
  readonly kvkBaseUrl: string | undefined;

  /**
   * e-Boekhouden en SnelStart draaien niet op OAuth2 en staan daarom niet in
   * `oauthClients`. De klant levert zelf een token of koppelsleutel (die gaat
   * de kluis in); wat hier staat, is wat Stroomlijn moet aanleveren.
   */
  /** `https://api.e-boekhouden.be` voor Belgische administraties. */
  readonly eboekhoudenBaseUrl: string | undefined;
  /**
   * Onze subscription key van het SnelStart-developerportaal. Zonder deze
   * sleutel geeft de Azure-gateway een 401 die op een auth-fout van de klant
   * lijkt — vandaar dat de connector zonder deze waarde "nog niet beschikbaar"
   * blijft in plaats van te laten proberen.
   */
  readonly snelstartSubscriptionKey: string | undefined;
  readonly snelstartBaseUrl: string | undefined;
  readonly snelstartTokenUrl: string | undefined;
}

type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, key: string): string {
  const value = env[key]?.trim();
  if (value === undefined || value === '') {
    throw new ConfigError(`Omgevingsvariabele ${key} is verplicht`);
  }
  return value;
}

function optional(env: Env, key: string): string | undefined {
  const value = env[key]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function integer(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = optional(env, key);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${key} moet een geheel getal tussen ${min} en ${max} zijn, kreeg "${raw}"`);
  }
  return value;
}

function boolean(env: Env, key: string, fallback: boolean): boolean {
  const raw = optional(env, key)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new ConfigError(`${key} moet true of false zijn, kreeg "${raw}"`);
}

function parseMasterKey(raw: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new ConfigError(
      'STROOMLIJN_MASTER_KEY moet exact 64 hexadecimale tekens zijn (32 bytes voor AES-256-GCM)',
    );
  }
  return Buffer.from(raw, 'hex');
}

/**
 * De allowlist. `*` is expliciet verboden: met credentials in het spel maakt
 * een wildcard elke andere site tot geldige afzender.
 */
function parseCorsOrigins(raw: string): readonly string[] {
  const origins = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');

  if (origins.length === 0) {
    throw new ConfigError('STROOMLIJN_CORS_ORIGINS mag niet leeg zijn');
  }
  for (const origin of origins) {
    if (origin === '*') {
      throw new ConfigError('STROOMLIJN_CORS_ORIGINS mag geen "*" bevatten — geef expliciete origins op');
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new ConfigError(`"${origin}" is geen geldige origin (verwacht https://host[:poort])`);
    }
    if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
      throw new ConfigError(`"${origin}" mag geen pad, query of fragment bevatten`);
    }
  }
  return origins.map((origin) => new URL(origin).origin);
}

function parseOAuthClients(env: Env): Readonly<Record<string, OAuthClientConfig>> {
  const clients: Record<string, OAuthClientConfig> = {};
  for (const provider of ['moneybird', 'exactonline'] as const) {
    const upper = provider.toUpperCase();
    const clientId = optional(env, `STROOMLIJN_OAUTH_${upper}_CLIENT_ID`);
    const clientSecret = optional(env, `STROOMLIJN_OAUTH_${upper}_CLIENT_SECRET`);
    if (clientId === undefined || clientSecret === undefined) continue;
    clients[provider] = {
      clientId,
      clientSecret,
      authorizationUrlOverride: optional(env, `STROOMLIJN_OAUTH_${upper}_AUTH_URL`),
      tokenUrlOverride: optional(env, `STROOMLIJN_OAUTH_${upper}_TOKEN_URL`),
      apiBaseUrlOverride: optional(env, `STROOMLIJN_OAUTH_${upper}_API_BASE_URL`),
    };
  }
  return clients;
}

/**
 * Postmark.
 *
 * Een token zónder afzender is altijd fout: Postmark weigert dan elk bericht,
 * en dat merk je pas als een klant zijn herstelmail niet krijgt. Dan liever
 * meteen niet starten.
 *
 * Andersom is het sinds Fase 6 géén fout meer. `STROOMLIJN_MAIL_FROM` is de
 * afzender van het platform en niet van Postmark: de eigen SMTP-client gebruikt
 * hem net zo goed. Wie alleen een afzender invult en verder niets, krijgt de
 * log-mailer -- zichtbaar, en de bedoelde stand tijdens ontwikkelen.
 */
function parsePostmark(env: Env): Config['postmark'] {
  const token = optional(env, 'STROOMLIJN_POSTMARK_TOKEN');
  const from = optional(env, 'STROOMLIJN_MAIL_FROM');
  if (token === undefined) return undefined;
  if (from === undefined) {
    throw new ConfigError(
      'Geef STROOMLIJN_MAIL_FROM op naast STROOMLIJN_POSTMARK_TOKEN: zonder afzender weigert Postmark elk bericht.',
    );
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from.replace(/^.*<|>$/g, ''))) {
    throw new ConfigError(`STROOMLIJN_MAIL_FROM ("${from}") is geen geldig afzenderadres`);
  }
  return {
    token,
    from,
    replyTo: optional(env, 'STROOMLIJN_MAIL_REPLY_TO'),
    messageStream: optional(env, 'STROOMLIJN_MAIL_STREAM') ?? 'outbound',
  };
}

/**
 * Een eigen SMTP-server.
 *
 * Host en afzender horen bij elkaar, om dezelfde reden als bij Postmark: een
 * server zonder afzender levert bij elke verzending een afwijzing op, en dat
 * merk je pas als een klant zijn herstelmail niet krijgt.
 *
 * De poort bepaalt de standaardbeveiliging, want in de praktijk hoort die
 * eenduidig bij elkaar: 465 is TLS vanaf de eerste byte, 587 is STARTTLS. Wie
 * iets anders wil, zegt dat expliciet.
 */
function parseSmtp(env: Env): Config['smtp'] {
  const host = optional(env, 'STROOMLIJN_SMTP_HOST');
  if (host === undefined) return undefined;

  const from = optional(env, 'STROOMLIJN_MAIL_FROM');
  if (from === undefined) {
    throw new ConfigError('Geef STROOMLIJN_MAIL_FROM op naast STROOMLIJN_SMTP_HOST.');
  }

  const port = integer(env, 'STROOMLIJN_SMTP_PORT', 587, 1, 65_535);
  const security = optional(env, 'STROOMLIJN_SMTP_SECURITY') ?? (port === 465 ? 'implicit' : 'starttls');
  if (security !== 'implicit' && security !== 'starttls' && security !== 'none') {
    throw new ConfigError('STROOMLIJN_SMTP_SECURITY moet implicit, starttls of none zijn');
  }

  const username = optional(env, 'STROOMLIJN_SMTP_USERNAME');
  const password = optional(env, 'STROOMLIJN_SMTP_PASSWORD');
  if ((username === undefined) !== (password === undefined)) {
    throw new ConfigError(
      'Geef STROOMLIJN_SMTP_USERNAME en STROOMLIJN_SMTP_PASSWORD samen op, of laat ze allebei leeg ' +
        '(dat laatste hoort bij een relay die op IP-adres vertrouwt).',
    );
  }

  // Onversleuteld naar een externe host is niet iets om per ongeluk te doen:
  // dan gaan inloggegevens en de inhoud van herstelmails over het net mee.
  const lokaal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (security === 'none' && !lokaal) {
    throw new ConfigError(
      `STROOMLIJN_SMTP_SECURITY=none mag alleen bij een server op deze machine, niet bij "${host}".`,
    );
  }

  return { host, port, from, replyTo: optional(env, 'STROOMLIJN_MAIL_REPLY_TO'), username, password, security };
}

/**
 * Stripe. Sleutel en webhook-geheim horen bij elkaar.
 *
 * Alleen een secret key zonder webhook-geheim betekent: we kunnen afschrijven
 * maar horen nooit of het gelukt is. Dan blijft een abonnement eeuwig op
 * "trialing" staan terwijl de klant al betaalt. Liever niet starten.
 */
function parseStripe(env: Env): Config['stripe'] {
  const secretKey = optional(env, 'STROOMLIJN_STRIPE_SECRET_KEY');
  const webhookSecret = optional(env, 'STROOMLIJN_STRIPE_WEBHOOK_SECRET');
  if (secretKey === undefined && webhookSecret === undefined) return undefined;
  if (secretKey === undefined || webhookSecret === undefined) {
    throw new ConfigError(
      'Geef STROOMLIJN_STRIPE_SECRET_KEY én STROOMLIJN_STRIPE_WEBHOOK_SECRET samen op, of laat ze allebei leeg.',
    );
  }
  if (!secretKey.startsWith('sk_') && !secretKey.startsWith('rk_')) {
    throw new ConfigError('STROOMLIJN_STRIPE_SECRET_KEY hoort met sk_ of rk_ te beginnen — dit lijkt een publishable key');
  }

  const usageMode = optional(env, 'STROOMLIJN_STRIPE_USAGE_MODE') ?? 'meter';
  if (usageMode !== 'meter' && usageMode !== 'subscription_item') {
    throw new ConfigError('STROOMLIJN_STRIPE_USAGE_MODE moet "meter" of "subscription_item" zijn');
  }

  return {
    secretKey,
    webhookSecret,
    meterEventName: optional(env, 'STROOMLIJN_STRIPE_METER_EVENT') ?? 'stroomlijn_executies',
    usageMode,
  };
}

function parseUrl(env: Env, key: string, fallback?: string): string {
  const raw = optional(env, key) ?? fallback;
  if (raw === undefined) throw new ConfigError(`Omgevingsvariabele ${key} is verplicht`);
  try {
    const url = new URL(raw);
    return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, ''));
  } catch {
    throw new ConfigError(`${key} moet een geldige URL zijn, kreeg "${raw}"`);
  }
}


/**
 * Weigert te starten wanneer productie naar de eigen machine wijst.
 *
 * De aanleiding is een concrete fout die al een keer is gemaakt.
 * `docker-compose.yml` laadde `apps/server/.env` in -- het ontwikkelbestand, met
 * `127.0.0.1` als database-adres. Binnen een compose-netwerk is dat niet de
 * host en niet de database-container, maar **de container zelf**. Het Control
 * Plane zoekt PostgreSQL dan in zijn eigen container, vindt niets, en meldt
 * "connection refused" op een adres waar niemand iets verwacht.
 *
 * Waarom dit een harde stop is en geen waarschuwing: een waarschuwing in een
 * containerlog leest niemand op het moment dat het ertoe doet, en het proces
 * draait dan door in een stand waarin niets werkt. Een proces dat weigert te
 * starten en zegt welke variabele het is, kost een minuut.
 *
 * Alleen bij `NODE_ENV=production`. Lokaal en in tests is localhost juist goed,
 * en daar moet deze controle dus niets doen.
 *
 * Bewust GEEN uitzondering via een omgevingsvariabele. Een ontsnappingsluik dat
 * "ik weet wat ik doe" heet, staat binnen een jaar in elke deployment aan.
 */
function assertProductionAddresses(env: Env, config: Config): void {
  if (config.env !== 'production') return;

  const teControleren: readonly [string, string][] = [
    ['STROOMLIJN_DATABASE_URL', config.databaseUrl],
    ['STROOMLIJN_APP_DATABASE_URL', config.appDatabaseUrl],
    ['STROOMLIJN_PUBLIC_BASE_URL', config.publicBaseUrl],
    ['STROOMLIJN_DASHBOARD_URL', config.dashboardUrl],
    ...config.corsOrigins.map((origin, index): [string, string] => [
      `STROOMLIJN_CORS_ORIGINS[${index}]`,
      origin,
    ]),
  ];

  const admin = optional(env, 'STROOMLIJN_ADMIN_DATABASE_URL');
  const alles = admin === undefined ? teControleren : [...teControleren, ['STROOMLIJN_ADMIN_DATABASE_URL', admin] as [string, string]];

  const fout = alles.filter(([, waarde]) => isLoopbackAddress(waarde));
  if (fout.length === 0) return;

  const regels = fout.map(([sleutel, waarde]) => `  ${sleutel} = ${maskCredentials(waarde)}`);
  throw new ConfigError(
    [
      `In productie mag geen enkel adres naar deze machine wijzen, maar ${fout.length === 1 ? 'dit adres doet dat' : 'deze adressen doen dat'}:`,
      ...regels,
      '',
      'Binnen een container betekent 127.0.0.1 de container zelf, niet de host en niet de database.',
      'Gebruik de servicenaam uit docker-compose.yml (bijvoorbeeld `postgres`) en de publieke',
      'hostnaam voor de URL-velden. Zie apps/server/.env.production.example.',
    ].join('\n'),
  );
}

/** Wijst deze URL naar de machine waarop het proces zelf draait? */
export function isLoopbackAddress(value: string): boolean {
  let host: string;
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    // Geen geldige URL: dan valt er niets over te zeggen, en er is elders al
    // een controle die daarover klaagt.
    return false;
  }
  // Node houdt de blokhaken om een IPv6-adres in `hostname`; zonder deze regel
  // glipt `http://[::1]:4000` er ongemerkt doorheen.
  const kaal = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (kaal === 'localhost' || kaal === '::1' || kaal === '0:0:0:0:0:0:0:1') return true;
  // Het hele 127.0.0.0/8-blok, niet alleen 127.0.0.1.
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(kaal)) return true;
  // `.localhost` is per RFC 6761 gereserveerd voor de eigen machine.
  return kaal.endsWith('.localhost');
}

/** Wachtwoord uit een URL halen voordat hij in een foutmelding belandt. */
function maskCredentials(value: string): string {
  try {
    const url = new URL(value);
    if (url.password !== '') url.password = '***';
    return url.toString();
  } catch {
    return value;
  }
}

export function loadConfig(env: Env = process.env): Config {
  const nodeEnv = optional(env, 'NODE_ENV') ?? 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new ConfigError(`NODE_ENV moet development, test of production zijn, kreeg "${nodeEnv}"`);
  }

  const jwtSecret = required(env, 'STROOMLIJN_JWT_SECRET');
  if (jwtSecret.length < 32) {
    throw new ConfigError('STROOMLIJN_JWT_SECRET moet minstens 32 tekens lang zijn');
  }

  const internalToken = required(env, 'STROOMLIJN_INTERNAL_TOKEN');
  if (internalToken.length < 32) {
    throw new ConfigError('STROOMLIJN_INTERNAL_TOKEN moet minstens 32 tekens lang zijn');
  }

  const config: Config = {
    env: nodeEnv,
    host: optional(env, 'STROOMLIJN_HOST') ?? '127.0.0.1',
    port: integer(env, 'PORT', 4000, 1, 65_535),
    trustProxy: boolean(env, 'STROOMLIJN_TRUST_PROXY', false),
    logLevel: optional(env, 'STROOMLIJN_LOG_LEVEL') ?? (nodeEnv === 'production' ? 'info' : 'debug'),

    databaseUrl: required(env, 'STROOMLIJN_DATABASE_URL'),
    appDatabaseUrl: required(env, 'STROOMLIJN_APP_DATABASE_URL'),
    databasePoolSize: integer(env, 'STROOMLIJN_DB_POOL_SIZE', 10, 1, 100),

    masterKey: parseMasterKey(required(env, 'STROOMLIJN_MASTER_KEY')),
    jwtSecret,
    accessTokenTtlSeconds: integer(env, 'STROOMLIJN_ACCESS_TOKEN_TTL', 900, 60, 86_400),
    refreshTokenTtlSeconds: integer(env, 'STROOMLIJN_REFRESH_TOKEN_TTL', 2_592_000, 3600, 31_536_000),
    maxFailedLogins: integer(env, 'STROOMLIJN_MAX_FAILED_LOGINS', 8, 3, 100),
    loginLockMinutes: integer(env, 'STROOMLIJN_LOGIN_LOCK_MINUTES', 15, 1, 1440),
    authRateLimitPerMinute: integer(env, 'STROOMLIJN_AUTH_RATE_LIMIT', 10, 1, 100_000),

    corsOrigins: parseCorsOrigins(required(env, 'STROOMLIJN_CORS_ORIGINS')),
    publicBaseUrl: parseUrl(env, 'STROOMLIJN_PUBLIC_BASE_URL', 'http://127.0.0.1:4000'),
    dashboardUrl: parseUrl(
      env,
      'STROOMLIJN_DASHBOARD_URL',
      parseUrl(env, 'STROOMLIJN_PUBLIC_BASE_URL', 'http://127.0.0.1:4000'),
    ),
    postmark: parsePostmark(env),
    smtp: parseSmtp(env),

    outboundRequestTimeoutMs: integer(env, 'STROOMLIJN_OUTBOUND_TIMEOUT_MS', 20_000, 1000, 120_000),
    internalToken,

    engineHttpAllowlist: (optional(env, 'STROOMLIJN_ENGINE_HTTP_ALLOWLIST') ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry !== ''),

    stripe: parseStripe(env),
    schedulerEnabled: boolean(env, 'STROOMLIJN_SCHEDULER_ENABLED', nodeEnv === 'production'),

    sentryDsn: optional(env, 'STROOMLIJN_SENTRY_DSN'),
    sentryEnvironment: optional(env, 'STROOMLIJN_SENTRY_ENVIRONMENT') ?? nodeEnv,
    // Standaard 0: traces zijn duur en de foutmeldingen zijn waar het om gaat.
    // Zet hem tijdelijk op 0.1 als je een traagheidsprobleem onderzoekt.
    sentryTracesSampleRate: Number(optional(env, 'STROOMLIJN_SENTRY_TRACES_SAMPLE_RATE') ?? '0'),
    release: optional(env, 'STROOMLIJN_RELEASE') ?? '1.0.0',
    metricsToken: optional(env, 'STROOMLIJN_METRICS_TOKEN'),

    oauthClients: parseOAuthClients(env),
    kvkApiKey: optional(env, 'STROOMLIJN_KVK_API_KEY'),
    kvkBaseUrl: optional(env, 'STROOMLIJN_KVK_BASE_URL'),
    eboekhoudenBaseUrl: optional(env, 'STROOMLIJN_EBOEKHOUDEN_BASE_URL'),
    snelstartSubscriptionKey: optional(env, 'STROOMLIJN_SNELSTART_SUBSCRIPTION_KEY'),
    snelstartBaseUrl: optional(env, 'STROOMLIJN_SNELSTART_BASE_URL'),
    snelstartTokenUrl: optional(env, 'STROOMLIJN_SNELSTART_TOKEN_URL'),
  };

  assertProductionAddresses(env, config);
  return config;
}
