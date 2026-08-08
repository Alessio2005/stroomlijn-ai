import { ConnectorError } from './errors.js';
import { expectObject, optionalNumber, optionalString } from './json.js';

/**
 * Declaratieve beschrijving van een OAuth2-provider.
 *
 * De Control Plane kent de OAuth2-*flow*; de connectorlaag kent de *provider*.
 * Alles wat per leverancier verschilt staat hier, zodat er in de flow-code geen
 * enkele `if (provider === 'moneybird')` hoeft te staan.
 */
export interface OAuth2ProviderDefinition {
  readonly id: string;
  readonly label: string;
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly defaultScopes: readonly string[];
  readonly scopeSeparator: string;
  readonly authorizationParams: Readonly<Record<string, string>>;
  /** `basic` = client_id/secret in de Authorization-header, `body` = in de form-body. */
  readonly clientAuth: 'basic' | 'body';
  /** Levert de provider bij elke refresh een nieuwe refresh-token (rotatie)? */
  readonly rotatesRefreshToken: boolean;
  /** Hoeveel seconden vóór het verlopen we al verversen. */
  readonly refreshSkewSeconds: number;
  /** Levenduur die geldt wanneer de provider geen `expires_in` teruggeeft. */
  readonly fallbackExpiresInSeconds: number | null;
  /** Het n8n-credentialtype waarin het access token geïnjecteerd wordt. */
  readonly n8nCredentialType: 'httpHeaderAuth';
}

export const MONEYBIRD_OAUTH: OAuth2ProviderDefinition = {
  id: 'moneybird',
  label: 'Moneybird',
  authorizationUrl: 'https://moneybird.com/oauth/authorize',
  tokenUrl: 'https://moneybird.com/oauth/token',
  defaultScopes: ['sales_invoices', 'documents', 'estimates', 'bank', 'settings', 'time_entries'],
  scopeSeparator: ' ',
  authorizationParams: {},
  clientAuth: 'body',
  rotatesRefreshToken: false,
  refreshSkewSeconds: 300,
  // Moneybird geeft geen expires_in; de tokens zijn langlevend. We verversen
  // pas wanneer een call een 401 geeft (zie HttpClient.onUnauthorized).
  fallbackExpiresInSeconds: null,
  n8nCredentialType: 'httpHeaderAuth',
};

export const EXACT_ONLINE_OAUTH: OAuth2ProviderDefinition = {
  id: 'exactonline',
  label: 'Exact Online',
  authorizationUrl: 'https://start.exactonline.nl/api/oauth2/auth',
  tokenUrl: 'https://start.exactonline.nl/api/oauth2/token',
  // Exact stuurt de rechten mee op app-niveau; de scope-parameter blijft leeg.
  defaultScopes: [],
  scopeSeparator: ' ',
  // force_login=0 hergebruikt een bestaande Exact-sessie in plaats van altijd
  // opnieuw om inloggegevens te vragen.
  authorizationParams: { force_login: '0' },
  clientAuth: 'body',
  // Exact roteert de refresh-token bij élke refresh: de oude is daarna dood.
  rotatesRefreshToken: true,
  refreshSkewSeconds: 60,
  fallbackExpiresInSeconds: 600,
  n8nCredentialType: 'httpHeaderAuth',
};

export const OAUTH2_PROVIDERS: Readonly<Record<string, OAuth2ProviderDefinition>> = {
  [MONEYBIRD_OAUTH.id]: MONEYBIRD_OAUTH,
  [EXACT_ONLINE_OAUTH.id]: EXACT_ONLINE_OAUTH,
};

export function getOAuth2Provider(id: string): OAuth2ProviderDefinition {
  const provider = OAUTH2_PROVIDERS[id];
  if (provider === undefined) {
    throw new ConnectorError('oauth2', 'configuration', `Onbekende OAuth2-provider "${id}"`);
  }
  return provider;
}

export interface OAuth2TokenResponse {
  readonly accessToken: string;
  readonly refreshToken: string | undefined;
  readonly tokenType: string;
  readonly scope: readonly string[];
  readonly expiresInSeconds: number | undefined;
}

/**
 * Leest een token-respons volgens RFC 6749 §5.1 en normaliseert de verschillen
 * tussen providers (scope als string vs. ontbrekend, expires_in als string).
 */
export function parseOAuth2TokenResponse(
  provider: OAuth2ProviderDefinition,
  payload: unknown,
): OAuth2TokenResponse {
  const body = expectObject(provider.id, payload);

  const error = optionalString(body, 'error');
  if (error !== undefined) {
    const description = optionalString(body, 'error_description') ?? '';
    throw new ConnectorError(provider.id, 'auth', `Token-endpoint gaf "${error}" ${description}`.trim(), {
      retryable: error === 'temporarily_unavailable',
    });
  }

  const accessToken = optionalString(body, 'access_token');
  if (accessToken === undefined || accessToken === '') {
    throw new ConnectorError(provider.id, 'auth', 'Token-respons bevat geen access_token');
  }

  const rawExpires = body['expires_in'];
  const expiresIn =
    optionalNumber(body, 'expires_in') ??
    (typeof rawExpires === 'string' && /^\d+$/.test(rawExpires) ? Number(rawExpires) : undefined) ??
    (provider.fallbackExpiresInSeconds ?? undefined);

  const scopeRaw = optionalString(body, 'scope');
  const scope = scopeRaw === undefined || scopeRaw === '' ? [] : scopeRaw.split(/[\s,]+/).filter(Boolean);

  return {
    accessToken,
    refreshToken: optionalString(body, 'refresh_token'),
    tokenType: optionalString(body, 'token_type') ?? 'Bearer',
    scope,
    expiresInSeconds: expiresIn,
  };
}

/** Bouwt de autorisatie-URL waar de klant naartoe gestuurd wordt. */
export function buildAuthorizationUrl(
  provider: OAuth2ProviderDefinition,
  input: {
    readonly clientId: string;
    readonly redirectUri: string;
    readonly state: string;
    readonly scopes?: readonly string[];
    readonly authorizationUrlOverride?: string;
  },
): string {
  const url = new URL(input.authorizationUrlOverride ?? provider.authorizationUrl);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', input.state);
  const scopes = input.scopes ?? provider.defaultScopes;
  if (scopes.length > 0) url.searchParams.set('scope', scopes.join(provider.scopeSeparator));
  for (const [key, value] of Object.entries(provider.authorizationParams)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}
