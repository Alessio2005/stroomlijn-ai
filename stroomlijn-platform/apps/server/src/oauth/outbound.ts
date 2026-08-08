import { getOAuth2Provider } from '@stroomlijn/connectors';
import type { Config } from '../config.js';
import type { Database } from '../db/pool.js';
import { ApiError } from '../http/errors.js';
import type { OAuthManager } from './manager.js';
import { getOAuthConnection } from '../repositories/secrets.js';

/**
 * Uitgaand verkeer namens een klant, met token-injectie op het laatste moment.
 *
 * Dit is het hart van de kluis en het stond tot nu toe in `routes/internal.ts`,
 * omdat alleen n8n er gebruik van maakte. Sinds er een tweede motor is die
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
}

export interface ResolvedTarget {
  readonly tenantId: string;
  readonly baseUrl: string;
  readonly authorization: string;
  readonly provider: string;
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
