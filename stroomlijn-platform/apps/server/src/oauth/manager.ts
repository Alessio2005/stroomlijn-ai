import {
  ExactOnlineConnector,
  MoneybirdConnector,
  buildAuthorizationUrl,
  getOAuth2Provider,
  parseOAuth2TokenResponse,
  type OAuth2ProviderDefinition,
  type OAuth2TokenResponse,
} from '@stroomlijn/connectors';
import type { Config, OAuthClientConfig } from '../config.js';
import type { Database, Tx } from '../db/pool.js';
import { generateOAuthState, hashSecret } from '../security/tokens.js';
import { CredentialVault, vaultAad } from '../security/vault.js';
import {
  consumeOAuthState,
  createOAuthState,
  getOAuthConnection,
  markOAuthConnectionFailed,
  storeRefreshedTokens,
  upsertOAuthConnection,
  type OAuthConnectionRow,
} from '../repositories/secrets.js';

/**
 * Centraal OAuth2-beheer.
 *
 * Ontwerpbesluiten die hier het verschil maken:
 *
 *  - **Klanttokens komen de motor nooit binnen.** Die krijgt alleen een
 *    servicesleutel voor het Control Plane; het verse access token wordt pas
 *    ingevoegd op het moment dat de uitgaande call het platform verlaat (zie
 *    `routes/connectorProxy.ts`). Zo blijft het beheer van vervallen, roteren
 *    en intrekken volledig aan onze kant.
 *  - **Refresh is transactioneel en geserialiseerd.** De koppeling wordt met
 *    `SELECT … FOR UPDATE` vergrendeld, zodat tien gelijktijdige calls één
 *    refresh doen en niet tien — bij Exact Online zou dat fataal zijn, want daar
 *    maakt elke refresh de vorige refresh-token ongeldig.
 *  - **Tokens liggen versleuteld met tenant-gebonden context.** De AAD bevat
 *    tenant-id en koppeling-id; een doos uit een andere rij opent niet.
 */

export class OAuthError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'OAuthError';
    this.statusCode = statusCode;
  }
}

/**
 * Interne markering: het verversen is mislukt en de koppeling moet die status
 * onthouden.
 *
 * Waarom niet gewoon in dezelfde transactie wegschrijven? Omdat we daarna
 * gooien, en de transactie dan wordt teruggedraaid — inclusief de status. De
 * mislukking moet júist bewaard blijven, dus die update gaat in een eigen
 * transactie nadat de eerste is afgerold.
 */
class ConnectionFailure extends Error {
  constructor(
    readonly connectionId: string,
    readonly connectionStatus: 'expired' | 'revoked' | 'error',
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = 'ConnectionFailure';
  }
}

export interface OAuthProviderInfo {
  readonly id: string;
  readonly label: string;
  readonly configured: boolean;
  readonly scopes: readonly string[];
  readonly rotatesRefreshToken: boolean;
}

const STATE_TTL_SECONDS = 600;
/** Marge waarbinnen een token als "bijna verlopen" geldt. */
const MIN_REMAINING_SECONDS = 30;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class OAuthManager {
  private readonly vault: CredentialVault;
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly config: Config,
    private readonly database: Database,
    vault: CredentialVault,
    fetchImpl?: FetchLike,
  ) {
    this.vault = vault;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  listProviders(): readonly OAuthProviderInfo[] {
    return ['moneybird', 'exactonline'].map((id) => {
      const provider = getOAuth2Provider(id);
      return {
        id: provider.id,
        label: provider.label,
        configured: this.config.oauthClients[id] !== undefined,
        scopes: provider.defaultScopes,
        rotatesRefreshToken: provider.rotatesRefreshToken,
      };
    });
  }

  redirectUri(providerId: string): string {
    return `${this.config.publicBaseUrl}/api/oauth/callback/${providerId}`;
  }

  /** Stap 1: de klant naar de leverancier sturen, met een eenmalige state. */
  async startAuthorization(input: {
    tenantId: string;
    providerId: string;
    label: string;
    userId: string | null;
  }): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const provider = getOAuth2Provider(input.providerId);
    const client = this.requireClient(provider);
    const state = generateOAuthState();
    const redirectUri = this.redirectUri(provider.id);

    await this.database.withTenant(input.tenantId, async (tx) => {
      await createOAuthState(tx, {
        tenantId: input.tenantId,
        provider: provider.id,
        stateHash: state.hash,
        redirectUri,
        label: input.label,
        createdBy: input.userId,
        ttlSeconds: STATE_TTL_SECONDS,
      });
    });

    return {
      authorizationUrl: buildAuthorizationUrl(provider, {
        clientId: client.clientId,
        redirectUri,
        state: state.token,
        ...(client.authorizationUrlOverride === undefined
          ? {}
          : { authorizationUrlOverride: client.authorizationUrlOverride }),
      }),
      expiresInSeconds: STATE_TTL_SECONDS,
    };
  }

  /**
   * Stap 2: de callback. De state bepaalt om welke tenant het gaat — de klant
   * komt hier terug via de leverancier en heeft dus geen sessie-cookie bij zich.
   */
  async completeAuthorization(input: {
    providerId: string;
    code: string;
    state: string;
  }): Promise<{ tenantId: string; connectionId: string; provider: string; label: string }> {
    const provider = getOAuth2Provider(input.providerId);
    const client = this.requireClient(provider);

    // De state ligt onder RLS, maar we weten de tenant nog niet. Deze ene
    // lookup loopt daarom via de systeempool; de state-hash is het bewijs.
    const state = await this.database.withSystem((tx) => consumeOAuthState(tx, hashSecret(input.state)));
    if (state === undefined) {
      throw new OAuthError('De autorisatie is verlopen of al gebruikt. Start opnieuw.', 400);
    }
    if (state.provider !== provider.id) {
      throw new OAuthError('De state hoort bij een andere leverancier', 400);
    }

    const token = await this.exchange(provider, client, {
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: state.redirect_uri,
    });

    const externalAccountId = await this.discoverAccount(provider, client, token.accessToken);

    const connection = await this.database.withTenant(state.tenant_id, async (tx) =>
      upsertOAuthConnection(tx, {
        tenantId: state.tenant_id,
        provider: provider.id,
        label: state.label === '' ? provider.label : state.label,
        externalAccountId,
        scopes: token.scope,
        accessTokenBox: this.seal(state.tenant_id, 'oauth-access', provider.id, token.accessToken),
        refreshTokenBox:
          token.refreshToken === undefined
            ? null
            : this.seal(state.tenant_id, 'oauth-refresh', provider.id, token.refreshToken),
        tokenType: token.tokenType,
        expiresAt: expiryFrom(token.expiresInSeconds),
        createdBy: state.created_by,
      }),
    );

    return {
      tenantId: state.tenant_id,
      connectionId: connection.id,
      provider: provider.id,
      label: connection.label,
    };
  }

  /**
   * Levert een bruikbaar access token. Ververst zo nodig, binnen één
   * vergrendelde transactie zodat parallelle aanroepen elkaar niet in de weg
   * zitten.
   */
  async getAccessToken(tenantId: string, connectionId: string): Promise<{ accessToken: string; tokenType: string }> {
    return this.recordingFailure(tenantId, () =>
      this.database.withTenant(tenantId, async (tx) => {
        const connection = await lockConnection(tx, connectionId);
        if (connection === undefined) throw new OAuthError('Koppeling bestaat niet', 404);
        if (connection.status === 'revoked') {
          throw new OAuthError('Koppeling is ingetrokken; autoriseer opnieuw', 409);
        }

        if (!needsRefresh(connection, getOAuth2Provider(connection.provider))) {
          return {
            accessToken: this.open(tenantId, 'oauth-access', connection.provider, connection.access_token_box),
            tokenType: connection.token_type,
          };
        }

        const refreshed = await this.refreshLocked(tx, tenantId, connection);
        return { accessToken: refreshed.accessToken, tokenType: refreshed.tokenType };
      }),
    );
  }

  /** Handmatig verversen vanuit het dashboard. */
  async refresh(tenantId: string, connectionId: string): Promise<OAuthConnectionRow> {
    return this.recordingFailure(tenantId, () =>
      this.database.withTenant(tenantId, async (tx) => {
        const connection = await lockConnection(tx, connectionId);
        if (connection === undefined) throw new OAuthError('Koppeling bestaat niet', 404);
        const result = await this.refreshLocked(tx, tenantId, connection);
        return result.row;
      }),
    );
  }

  /** Bewaart een mislukking nádat de mislukte transactie is teruggedraaid. */
  private async recordingFailure<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof ConnectionFailure)) throw error;
      await this.database.withTenant(tenantId, (tx) =>
        markOAuthConnectionFailed(tx, error.connectionId, error.connectionStatus, error.message),
      );
      throw new OAuthError(error.message, error.statusCode);
    }
  }

  private async refreshLocked(
    tx: Tx,
    tenantId: string,
    connection: OAuthConnectionRow,
  ): Promise<{ accessToken: string; tokenType: string; row: OAuthConnectionRow }> {
    const provider = getOAuth2Provider(connection.provider);
    const client = this.requireClient(provider);

    if (connection.refresh_token_box === null) {
      throw new ConnectionFailure(
        connection.id,
        'expired',
        `De koppeling met ${provider.label} is verlopen en heeft geen refresh-token. Autoriseer opnieuw.`,
        409,
      );
    }

    const refreshToken = this.open(tenantId, 'oauth-refresh', provider.id, connection.refresh_token_box);

    let token: OAuth2TokenResponse;
    try {
      token = await this.exchange(provider, client, { grant_type: 'refresh_token', refresh_token: refreshToken });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ConnectionFailure(
        connection.id,
        'expired',
        `Verversen bij ${provider.label} mislukte: ${message}`,
        409,
      );
    }

    // Roteert de provider zijn refresh-token, dan móét de nieuwe opgeslagen
    // worden: de oude is op dit moment al dood.
    const newRefreshBox =
      token.refreshToken === undefined
        ? null
        : this.seal(tenantId, 'oauth-refresh', provider.id, token.refreshToken);
    if (provider.rotatesRefreshToken && newRefreshBox === null) {
      throw new ConnectionFailure(
        connection.id,
        'error',
        `${provider.label} leverde bij het verversen geen nieuwe refresh-token`,
        502,
      );
    }

    const row = await storeRefreshedTokens(tx, {
      id: connection.id,
      accessTokenBox: this.seal(tenantId, 'oauth-access', provider.id, token.accessToken),
      refreshTokenBox: newRefreshBox,
      expiresAt: expiryFrom(token.expiresInSeconds),
      scopes: token.scope.length > 0 ? token.scope : null,
    });
    if (row === undefined) throw new OAuthError('Koppeling verdween tijdens het verversen', 409);

    return { accessToken: token.accessToken, tokenType: token.tokenType, row };
  }

  /** Uitwisseling met het token-endpoint volgens RFC 6749. */
  private async exchange(
    provider: OAuth2ProviderDefinition,
    client: OAuthClientConfig,
    parameters: Readonly<Record<string, string>>,
  ): Promise<OAuth2TokenResponse> {
    const form = new URLSearchParams(parameters);
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    };

    if (provider.clientAuth === 'basic') {
      const basic = Buffer.from(`${client.clientId}:${client.clientSecret}`, 'utf8').toString('base64');
      headers['authorization'] = `Basic ${basic}`;
    } else {
      form.set('client_id', client.clientId);
      form.set('client_secret', client.clientSecret);
    }

    const url = client.tokenUrlOverride ?? provider.tokenUrl;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers,
        body: form.toString(),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new OAuthError(`Kon ${provider.label} niet bereiken: ${(error as Error).message}`, 502);
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text.trim() !== '') {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        throw new OAuthError(`${provider.label} gaf een onleesbaar antwoord (HTTP ${response.status})`, 502);
      }
    }

    if (!response.ok && payload === null) {
      throw new OAuthError(`${provider.label} gaf HTTP ${response.status} op het token-endpoint`, 502);
    }
    // Bij een fout staat de reden in de body; parseOAuth2TokenResponse leest die.
    return parseOAuth2TokenResponse(provider, payload);
  }

  /**
   * Haalt op waar deze koppeling precies bij hoort: de administratie bij
   * Moneybird, de divisie bij Exact Online. Mislukt dat, dan is de koppeling
   * nog steeds bruikbaar — het is verrijking, geen voorwaarde.
   */
  private async discoverAccount(
    provider: OAuth2ProviderDefinition,
    client: OAuthClientConfig,
    accessToken: string,
  ): Promise<string | null> {
    try {
      if (provider.id === 'moneybird') {
        const connector = new MoneybirdConnector({
          administrationId: 'onbekend',
          accessToken: async () => accessToken,
          ...(client.apiBaseUrlOverride === undefined ? {} : { baseUrl: client.apiBaseUrlOverride }),
          http: { fetch: this.fetchImpl, retry: { maxAttempts: 2 } },
        });
        const administrations = await connector.listAdministrations();
        return administrations[0]?.id ?? null;
      }
      if (provider.id === 'exactonline') {
        const connector = new ExactOnlineConnector({
          division: 1,
          accessToken: async () => accessToken,
          ...(client.apiBaseUrlOverride === undefined ? {} : { baseUrl: client.apiBaseUrlOverride }),
          http: { fetch: this.fetchImpl, retry: { maxAttempts: 2 } },
        });
        const me = await connector.me();
        return String(me.currentDivision);
      }
    } catch {
      return null;
    }
    return null;
  }

  private requireClient(provider: OAuth2ProviderDefinition): OAuthClientConfig {
    const client = this.config.oauthClients[provider.id];
    if (client === undefined) {
      throw new OAuthError(
        `Er is geen OAuth2-app geconfigureerd voor ${provider.label}. ` +
          `Zet STROOMLIJN_OAUTH_${provider.id.toUpperCase()}_CLIENT_ID en _CLIENT_SECRET.`,
        503,
      );
    }
    return client;
  }

  private seal(tenantId: string, purpose: string, reference: string, plaintext: string): string {
    return this.vault.encrypt(plaintext, vaultAad(tenantId, purpose, reference));
  }

  private open(tenantId: string, purpose: string, reference: string, box: string): string {
    return this.vault.decrypt(box, vaultAad(tenantId, purpose, reference));
  }
}

async function lockConnection(tx: Tx, id: string): Promise<OAuthConnectionRow | undefined> {
  // FOR UPDATE serialiseert gelijktijdige verversingen van dezelfde koppeling.
  const locked = await tx.queryOne<OAuthConnectionRow>(
    'SELECT * FROM oauth_connections WHERE id = $1 FOR UPDATE',
    [id],
  );
  return locked ?? (await getOAuthConnection(tx, id));
}

/**
 * Moet deze koppeling nu ververst worden?
 *
 * Geëxporteerd omdat het antwoord per leverancier een **venster** is en geen
 * gevoel: Exact accepteert een verversing pas in de laatste dertig seconden.
 * Dat is te toetsen, en zonder export zou het alleen via een echte koppeling
 * met een echte klok te toetsen zijn — en dus in de praktijk niet.
 */
export function needsRefresh(connection: OAuthConnectionRow, provider: OAuth2ProviderDefinition): boolean {
  if (connection.status === 'expired' || connection.status === 'error') return true;
  if (connection.expires_at === null) return false;
  const remainingSeconds = (connection.expires_at.getTime() - Date.now()) / 1000;
  return remainingSeconds <= Math.max(provider.refreshSkewSeconds, MIN_REMAINING_SECONDS);
}

function expiryFrom(expiresInSeconds: number | undefined): Date | null {
  return expiresInSeconds === undefined ? null : new Date(Date.now() + expiresInSeconds * 1000);
}
