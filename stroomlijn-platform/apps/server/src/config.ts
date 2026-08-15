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

  readonly n8nBaseUrl: string;
  /**
   * `undefined` betekent: de n8n-motor is niet ingericht.
   *
   * Dat is een geldige stand. Het platform heeft een eigen executiemotor, en
   * n8n is de tweede — een deployment die alleen de eigen motor gebruikt hoort
   * gewoon te kunnen starten. De sleutel is bovendien het enige geheim dat
   * niemand kan verzinnen: hij wordt ín n8n aangemaakt, dus hem verplicht
   * stellen bij het opstarten maakt van de eerste deploy een kip-en-ei-vraag.
   * Zonder sleutel meldt de diepe gezondheidscontrole `not_configured` en telt
   * de motor niet mee in het eindoordeel.
   */
  readonly n8nApiKey: string | undefined;
  readonly n8nWebhookBaseUrl: string;
  readonly n8nRequestTimeoutMs: number;
  /** Gedeeld geheim waarmee n8n-workflows bij het Control Plane aankloppen. */
  readonly internalToken: string;

  /**
   * Alleen voor de gezondheidscontrole. Het Control Plane praat verder niet met
   * Redis — dat doet de motor — maar zonder wachtrij worden executies wél
   * aangenomen en nooit uitgevoerd, en dat hoort zichtbaar te zijn.
   */
  readonly redisUrl: string | undefined;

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
 * Postmark. Alles of niets: een token zonder afzender levert bij elke
 * verzending een afwijzing op, en dat merk je pas als een klant zijn
 * herstelmail niet krijgt. Dan liever meteen niet starten.
 */
function parsePostmark(env: Env): Config['postmark'] {
  const token = optional(env, 'STROOMLIJN_POSTMARK_TOKEN');
  const from = optional(env, 'STROOMLIJN_MAIL_FROM');
  if (token === undefined && from === undefined) return undefined;
  if (token === undefined || from === undefined) {
    throw new ConfigError(
      'Geef STROOMLIJN_POSTMARK_TOKEN én STROOMLIJN_MAIL_FROM samen op, of laat ze allebei leeg.',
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

  return {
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

    n8nBaseUrl: parseUrl(env, 'STROOMLIJN_N8N_BASE_URL', 'http://127.0.0.1:5678'),
    n8nApiKey: optional(env, 'STROOMLIJN_N8N_API_KEY'),
    n8nWebhookBaseUrl: parseUrl(env, 'STROOMLIJN_N8N_WEBHOOK_BASE_URL', 'http://127.0.0.1:5678'),
    n8nRequestTimeoutMs: integer(env, 'STROOMLIJN_N8N_TIMEOUT_MS', 20_000, 1000, 120_000),
    internalToken,
    redisUrl: optional(env, 'STROOMLIJN_REDIS_URL'),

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
}
