import {
  EBOEKHOUDEN_BASE_URL_NL,
  SNELSTART_BASE_URL,
  eboekhoudenAuthorization,
  fetchSnelStartToken,
  getOAuth2Provider,
  openEBoekhoudenSession,
} from '@stroomlijn/connectors';
import type { Config } from '../config.js';
import type { Database } from '../db/pool.js';
import { ApiError } from '../http/errors.js';
import { vaultAad, type CredentialVault } from '../security/vault.js';
import type { OAuthManager } from './manager.js';
import { getCredential, getOAuthConnection } from '../repositories/secrets.js';

/**
 * Uitgaand verkeer namens een klant, met token-injectie op het laatste moment.
 *
 * Dit is het hart van de kluis en het stond tot nu toe in `routes/internal.ts`,
 * omdat alleen de externe motor er gebruik van maakte. Sinds de eigen motor
 * ín dit proces draait, zijn er twee aanroepers. Twee kopieën van code die
 * bepaalt welk token waar naartoe gaat, is precies één kopie te veel — vandaar
 * deze gedeelde module.
 *
 * Onveranderd blijft het principe: de workflow kent alleen het id van een
 * koppeling. Het access token wordt hier opgehaald, zo nodig ververst, en pas
 * op de uitgaande call gezet. Intrekken werkt daardoor onmiddellijk, zonder één
 * workflow aan te raken.
 */

/** Waar een koppeling naartoe mag praten. Alles daarbuiten wordt geweigerd. */
const PROVIDER_HOSTS: Readonly<Record<string, string>> = {
  moneybird: 'https://moneybird.com',
  exactonline: 'https://start.exactonline.nl',
};

export function providerBaseUrl(
  provider: string,
  externalAccountId: string | null,
  override: string | undefined,
): string {
  const root = (override ?? PROVIDER_HOSTS[provider] ?? '').replace(/\/$/, '');
  if (root === '') {
    throw ApiError.badRequest(`Er is geen bekende API-basis voor "${provider}"`);
  }
  if (provider === 'moneybird') {
    if (externalAccountId === null) {
      throw ApiError.conflict('Deze Moneybird-koppeling heeft nog geen administratie; koppel opnieuw.');
    }
    return `${root}/api/v2/${encodeURIComponent(externalAccountId)}`;
  }
  if (provider === 'exactonline') {
    if (externalAccountId === null) {
      throw ApiError.conflict('Deze Exact Online-koppeling heeft nog geen divisie; koppel opnieuw.');
    }
    return `${root}/api/v1/${encodeURIComponent(externalAccountId)}`;
  }
  return root;
}

export interface OutboundDependencies {
  readonly config: Config;
  readonly database: Database;
  readonly oauth: OAuthManager;
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** Alleen nodig voor koppelingen uit de credential-kluis. */
  readonly vault?: CredentialVault;
}

export interface ResolvedTarget {
  readonly tenantId: string;
  readonly baseUrl: string;
  readonly authorization: string;
  readonly provider: string;
  /**
   * Extra headers die bij élke call van deze provider mee moeten. SnelStart
   * eist naast de bearer ook onze subscription key; zonder die tweede header
   * geeft de gateway een 401 die niet van een auth-fout te onderscheiden is.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Zoekt de eigenaar van een koppeling op en levert het adres plus een verse
 * autorisatieheader.
 *
 * De eerste query draait bewust buiten tenant-context: de aanroeper (een
 * workflow) stuurt geen tenant mee — de koppeling wijst zelf zijn eigenaar aan.
 * Alles daarna draait wél binnen `withTenant`, zodat RLS het overneemt.
 */
export async function resolveConnectorTarget(
  dependencies: OutboundDependencies,
  connectionId: string,
): Promise<ResolvedTarget> {
  const { config, database, oauth } = dependencies;

  const owner = await database.withSystem((tx) =>
    tx.queryOne<{ tenant_id: string }>('SELECT tenant_id FROM oauth_connections WHERE id = $1', [connectionId]),
  );
  if (owner === undefined) throw ApiError.notFound('Koppeling bestaat niet');

  const connection = await database.withTenant(owner.tenant_id, (tx) => getOAuthConnection(tx, connectionId));
  if (connection === undefined) throw ApiError.notFound('Koppeling bestaat niet');

  const provider = getOAuth2Provider(connection.provider);
  const client = config.oauthClients[provider.id];
  const baseUrl = providerBaseUrl(connection.provider, connection.external_account_id, client?.apiBaseUrlOverride);
  const { accessToken, tokenType } = await oauth.getAccessToken(owner.tenant_id, connectionId);

  return {
    tenantId: owner.tenant_id,
    baseUrl,
    authorization: `${tokenType} ${accessToken}`,
    provider: connection.provider,
  };
}

/**
 * Controleert dat een koppeling van déze tenant is.
 *
 * De motor draait al binnen een tenant; een graaf die het id van andermans
 * koppeling bevat, mag daar niets mee. Zonder deze controle zou het raden van
 * een uuid genoeg zijn om met andermans boekhouding te praten.
 */
export function assertConnectionBelongsTo(target: ResolvedTarget, tenantId: string): void {
  if (target.tenantId !== tenantId) {
    throw ApiError.notFound('Koppeling bestaat niet');
  }
}

/* -------------------------------------------------------------------------- */
/*  Koppelingen uit de credential-kluis                                        */
/* -------------------------------------------------------------------------- */

/**
 * Providers die géén OAuth2 doen.
 *
 * e-Boekhouden werkt met een los API-token, SnelStart met een koppelsleutel en
 * onze subscription key. Geen van beide kent een autorisatie-URL of een
 * browser-redirect, dus ze horen niet in `oauth_connections` maar in de
 * credential-kluis — precies zoals Mollie dat al doet.
 */
export const CREDENTIAL_PROVIDERS = {
  eboekhouden: 'eboekhouden-api-token',
  snelstart: 'snelstart-client-key',
} as const;

export type CredentialProvider = keyof typeof CREDENTIAL_PROVIDERS;

/** Het voorvoegsel waarmee een graaf naar zo'n koppeling verwijst. */
export const CREDENTIAL_CONNECTION_PREFIX = 'credential:';

export function isCredentialConnectionId(connectionId: string): boolean {
  return connectionId.startsWith(CREDENTIAL_CONNECTION_PREFIX);
}

/**
 * Verse sessietokens hebben een beperkte levensduur en zijn niet gratis:
 * e-Boekhouden kent een lockout op herhaalde login-pogingen. Eén cache per
 * proces, met de tenant ín de sleutel — anders zou een workflow van de ene
 * klant een token van de andere kunnen pakken.
 */
const sessionCache = new Map<string, { authorization: string; expiresAt: number }>();

/** Alleen voor tests: de cache leegmaken tussen twee scenario's. */
export function clearCredentialSessionCache(): void {
  sessionCache.clear();
}

async function readCredential(
  dependencies: OutboundDependencies,
  tenantId: string,
  name: string,
  label: string,
): Promise<string> {
  const { database, vault } = dependencies;
  if (vault === undefined) {
    throw new ApiError(500, 'not_configured', 'De credential-kluis is hier niet beschikbaar');
  }
  // Bewust binnen `withTenant`: row level security bepaalt hier wie erbij mag.
  // Een graaf van klant A komt daardoor nooit bij de sleutel van klant B —
  // niet omdat we het id controleren, maar omdat de rij onzichtbaar is.
  const stored = await database.withTenant(tenantId, (tx) => getCredential(tx, name));
  if (stored === undefined) {
    throw ApiError.conflict(`Er is nog geen ${label} opgeslagen voor deze omgeving.`);
  }
  return vault.decrypt(stored.secret_box, vaultAad(tenantId, 'credential', name));
}

/**
 * Zoekt adres en autorisatie op voor een koppeling uit de kluis.
 *
 * Let op het verschil met `resolveConnectorTarget`: daar wijst de koppeling
 * zélf zijn eigenaar aan, hier is de tenant de invoer. Dat is geen slordigheid
 * maar het punt — een credential heeft geen publiek id dat een graaf kan raden.
 */
export async function resolveCredentialTarget(
  dependencies: OutboundDependencies,
  tenantId: string,
  provider: CredentialProvider,
): Promise<ResolvedTarget> {
  const { config, fetch: httpFetch } = dependencies;
  const cacheKey = `${tenantId}:${provider}`;
  const cached = sessionCache.get(cacheKey);

  if (provider === 'eboekhouden') {
    const baseUrl = `${(config.eboekhoudenBaseUrl ?? EBOEKHOUDEN_BASE_URL_NL).replace(/\/$/, '')}/v1`;
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      return { tenantId, baseUrl, authorization: cached.authorization, provider };
    }
    const token = await readCredential(
      dependencies,
      tenantId,
      CREDENTIAL_PROVIDERS.eboekhouden,
      'e-Boekhouden-token',
    );
    const session = await openEBoekhoudenSession({
      accessToken: token,
      ...(config.eboekhoudenBaseUrl === undefined ? {} : { baseUrl: config.eboekhoudenBaseUrl }),
      fetch: httpFetch,
    });
    const authorization = eboekhoudenAuthorization(session.token);
    sessionCache.set(cacheKey, { authorization, expiresAt: session.expiresAt });
    return { tenantId, baseUrl, authorization, provider };
  }

  const subscriptionKey = config.snelstartSubscriptionKey;
  if (subscriptionKey === undefined) {
    throw new ApiError(
      503,
      'not_configured',
      'SnelStart is nog niet ingericht door Stroomlijn (subscription key ontbreekt).',
    );
  }
  const baseUrl = (config.snelstartBaseUrl ?? SNELSTART_BASE_URL).replace(/\/$/, '');
  const headers = { 'ocp-apim-subscription-key': subscriptionKey };
  if (cached !== undefined && cached.expiresAt > Date.now()) {
    return { tenantId, baseUrl, authorization: cached.authorization, provider, headers };
  }
  const clientKey = await readCredential(
    dependencies,
    tenantId,
    CREDENTIAL_PROVIDERS.snelstart,
    'SnelStart-koppelsleutel',
  );
  const token = await fetchSnelStartToken({
    clientKey,
    ...(config.snelstartTokenUrl === undefined ? {} : { tokenUrl: config.snelstartTokenUrl }),
    fetch: httpFetch,
  });
  const authorization = `Bearer ${token.value}`;
  sessionCache.set(cacheKey, { authorization, expiresAt: token.expiresAt });
  return { tenantId, baseUrl, authorization, provider, headers };
}

/**
 * Het ene punt waar bepaald wordt welk pad een `connector.request` volgt.
 *
 * `credential:<provider>` gaat door de kluis, alles anders is een uuid uit
 * `oauth_connections` en gaat door de token-injectie. Die keuze staat hier en
 * nergens anders: een tweede plek die dit afleidt, is een tweede plek waar een
 * klant bij de verkeerde API kan uitkomen.
 */
export async function resolveRequestTarget(
  dependencies: OutboundDependencies,
  tenantId: string,
  connectionId: string,
): Promise<ResolvedTarget> {
  if (!isCredentialConnectionId(connectionId)) {
    const target = await resolveConnectorTarget(dependencies, connectionId);
    assertConnectionBelongsTo(target, tenantId);
    return target;
  }

  const provider = connectionId.slice(CREDENTIAL_CONNECTION_PREFIX.length);
  if (!Object.prototype.hasOwnProperty.call(CREDENTIAL_PROVIDERS, provider)) {
    throw ApiError.notFound('Koppeling bestaat niet');
  }
  return resolveCredentialTarget(dependencies, tenantId, provider as CredentialProvider);
}
