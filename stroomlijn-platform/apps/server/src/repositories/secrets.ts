import type { IdempotencyStore } from '@stroomlijn/connectors';
import type { Database, Tx } from '../db/pool.js';

/**
 * Opslag van geheimen: losse credentials, OAuth2-koppelingen en de
 * CSRF-states van de autorisatieflow.
 *
 * In deze laag staat uitsluitend de *versleutelde* vorm. Ontsleutelen gebeurt
 * in de kluis, met de tenant en het doel als meegetekende context — zie
 * `vaultAad`. Een doos die uit de rij van een andere tenant komt, opent hier
 * dus niet.
 */

/* -------------------------------------------------------------------------- */
/*  Credentials                                                                */
/* -------------------------------------------------------------------------- */

export interface CredentialRow {
  id: string;
  tenant_id: string;
  name: string;
  kind: string;
  secret_box: string;
  description: string;
  created_at: Date;
  updated_at: Date;
}

export async function listCredentials(tx: Tx): Promise<readonly Omit<CredentialRow, 'secret_box'>[]> {
  return tx.query<Omit<CredentialRow, 'secret_box'>>(
    'SELECT id, tenant_id, name, kind, description, created_at, updated_at FROM credentials ORDER BY name',
  );
}

export async function getCredential(tx: Tx, name: string): Promise<CredentialRow | undefined> {
  return tx.queryOne<CredentialRow>('SELECT * FROM credentials WHERE name = $1', [name]);
}

export async function upsertCredential(
  tx: Tx,
  input: { tenantId: string; name: string; kind: string; secretBox: string; description: string },
): Promise<CredentialRow> {
  const row = await tx.queryOne<CredentialRow>(
    `INSERT INTO credentials (tenant_id, name, kind, secret_box, description)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (tenant_id, name) DO UPDATE
        SET secret_box = EXCLUDED.secret_box,
            kind = EXCLUDED.kind,
            description = EXCLUDED.description,
            updated_at = now()
     RETURNING *`,
    [input.tenantId, input.name, input.kind, input.secretBox, input.description],
  );
  if (row === undefined) throw new Error('Credential opslaan leverde geen rij op');
  return row;
}

export async function deleteCredential(tx: Tx, name: string): Promise<boolean> {
  return (await tx.execute('DELETE FROM credentials WHERE name = $1', [name])) > 0;
}

/* -------------------------------------------------------------------------- */
/*  OAuth2-koppelingen                                                         */
/* -------------------------------------------------------------------------- */

export interface OAuthConnectionRow {
  id: string;
  tenant_id: string;
  provider: string;
  label: string;
  external_account_id: string | null;
  scopes: string[];
  access_token_box: string;
  refresh_token_box: string | null;
  token_type: string;
  expires_at: Date | null;
  status: string;
  last_error: string | null;
  last_refreshed_at: Date | null;
  n8n_credential_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export type PublicOAuthConnection = Omit<OAuthConnectionRow, 'access_token_box' | 'refresh_token_box'>;

export async function listOAuthConnections(tx: Tx): Promise<readonly PublicOAuthConnection[]> {
  return tx.query<PublicOAuthConnection>(
    `SELECT id, tenant_id, provider, label, external_account_id, scopes, token_type, expires_at,
            status, last_error, last_refreshed_at, n8n_credential_id, created_at, updated_at
       FROM oauth_connections ORDER BY provider, label`,
  );
}

export async function getOAuthConnection(tx: Tx, id: string): Promise<OAuthConnectionRow | undefined> {
  return tx.queryOne<OAuthConnectionRow>('SELECT * FROM oauth_connections WHERE id = $1', [id]);
}

export async function findOAuthConnection(
  tx: Tx,
  provider: string,
  label: string,
): Promise<OAuthConnectionRow | undefined> {
  return tx.queryOne<OAuthConnectionRow>(
    'SELECT * FROM oauth_connections WHERE provider = $1 AND label = $2',
    [provider, label],
  );
}

export async function upsertOAuthConnection(
  tx: Tx,
  input: {
    tenantId: string;
    provider: string;
    label: string;
    externalAccountId: string | null;
    scopes: readonly string[];
    accessTokenBox: string;
    refreshTokenBox: string | null;
    tokenType: string;
    expiresAt: Date | null;
    createdBy: string | null;
  },
): Promise<OAuthConnectionRow> {
  const row = await tx.queryOne<OAuthConnectionRow>(
    `INSERT INTO oauth_connections
       (tenant_id, provider, label, external_account_id, scopes, access_token_box, refresh_token_box,
        token_type, expires_at, created_by, status, last_error, last_refreshed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'connected', NULL, now())
     ON CONFLICT (tenant_id, provider, label) DO UPDATE
        SET external_account_id = EXCLUDED.external_account_id,
            scopes = EXCLUDED.scopes,
            access_token_box = EXCLUDED.access_token_box,
            refresh_token_box = COALESCE(EXCLUDED.refresh_token_box, oauth_connections.refresh_token_box),
            token_type = EXCLUDED.token_type,
            expires_at = EXCLUDED.expires_at,
            status = 'connected',
            last_error = NULL,
            last_refreshed_at = now(),
            updated_at = now()
     RETURNING *`,
    [
      input.tenantId,
      input.provider,
      input.label,
      input.externalAccountId,
      input.scopes,
      input.accessTokenBox,
      input.refreshTokenBox,
      input.tokenType,
      input.expiresAt,
      input.createdBy,
    ],
  );
  if (row === undefined) throw new Error('OAuth-koppeling opslaan leverde geen rij op');
  return row;
}

/**
 * Schrijft een ververst token weg. Providers die hun refresh-token roteren
 * (Exact Online) leveren een nieuwe mee; providers die dat niet doen laten het
 * bestaande staan — vandaar de COALESCE.
 */
export async function storeRefreshedTokens(
  tx: Tx,
  input: {
    id: string;
    accessTokenBox: string;
    refreshTokenBox: string | null;
    expiresAt: Date | null;
    scopes: readonly string[] | null;
  },
): Promise<OAuthConnectionRow | undefined> {
  return tx.queryOne<OAuthConnectionRow>(
    `UPDATE oauth_connections
        SET access_token_box = $2,
            refresh_token_box = COALESCE($3, refresh_token_box),
            expires_at = $4,
            scopes = COALESCE($5::text[], scopes),
            status = 'connected',
            last_error = NULL,
            last_refreshed_at = now(),
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [input.id, input.accessTokenBox, input.refreshTokenBox, input.expiresAt, input.scopes],
  );
}

export async function markOAuthConnectionFailed(
  tx: Tx,
  id: string,
  status: 'expired' | 'revoked' | 'error',
  message: string,
): Promise<void> {
  await tx.execute(
    'UPDATE oauth_connections SET status = $2, last_error = $3, updated_at = now() WHERE id = $1',
    [id, status, message.slice(0, 1000)],
  );
}

export async function setN8nCredentialId(tx: Tx, id: string, credentialId: string | null): Promise<void> {
  await tx.execute('UPDATE oauth_connections SET n8n_credential_id = $2, updated_at = now() WHERE id = $1', [
    id,
    credentialId,
  ]);
}

export async function deleteOAuthConnection(tx: Tx, id: string): Promise<boolean> {
  return (await tx.execute('DELETE FROM oauth_connections WHERE id = $1', [id])) > 0;
}

/* -------------------------------------------------------------------------- */
/*  OAuth2-states (CSRF)                                                       */
/* -------------------------------------------------------------------------- */

export interface OAuthStateRow {
  id: string;
  tenant_id: string;
  provider: string;
  redirect_uri: string;
  label: string;
  created_by: string | null;
  expires_at: Date;
  consumed_at: Date | null;
}

export async function createOAuthState(
  tx: Tx,
  input: {
    tenantId: string;
    provider: string;
    stateHash: string;
    redirectUri: string;
    label: string;
    createdBy: string | null;
    ttlSeconds: number;
  },
): Promise<OAuthStateRow> {
  const row = await tx.queryOne<OAuthStateRow>(
    `INSERT INTO oauth_states (tenant_id, provider, state_hash, redirect_uri, label, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
     RETURNING id, tenant_id, provider, redirect_uri, label, created_by, expires_at, consumed_at`,
    [input.tenantId, input.provider, input.stateHash, input.redirectUri, input.label, input.createdBy, input.ttlSeconds],
  );
  if (row === undefined) throw new Error('OAuth-state aanmaken leverde geen rij op');
  return row;
}

/**
 * Verzilvert de state éénmalig. De `consumed_at IS NULL`-voorwaarde in de UPDATE
 * maakt dit atomair: twee gelijktijdige callbacks kunnen niet allebei slagen.
 */
export async function consumeOAuthState(tx: Tx, stateHash: string): Promise<OAuthStateRow | undefined> {
  return tx.queryOne<OAuthStateRow>(
    `UPDATE oauth_states
        SET consumed_at = now()
      WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now()
      RETURNING id, tenant_id, provider, redirect_uri, label, created_by, expires_at, consumed_at`,
    [stateHash],
  );
}

/* -------------------------------------------------------------------------- */
/*  Idempotentie van uitgaande connector-calls                                 */
/* -------------------------------------------------------------------------- */

/**
 * De PostgreSQL-implementatie van de idempotentiepoort uit de connectorlaag.
 * Per tenant afgeschermd door RLS, zodat een sleutel van de ene klant nooit het
 * resultaat van een andere teruggeeft.
 */
export class PostgresIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly database: Database,
    private readonly tenantId: string,
  ) {}

  async lookup(scope: string, key: string): Promise<string | undefined> {
    return this.database.withTenant(this.tenantId, async (tx) => {
      const row = await tx.queryOne<{ result: string }>(
        'SELECT result FROM connector_idempotency WHERE scope = $1 AND key = $2',
        [scope, key],
      );
      return row?.result;
    });
  }

  async save(scope: string, key: string, result: string): Promise<void> {
    await this.database.withTenant(this.tenantId, async (tx) => {
      await tx.execute(
        `INSERT INTO connector_idempotency (tenant_id, scope, key, result)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, scope, key) DO NOTHING`,
        [this.tenantId, scope, key, result],
      );
    });
  }
}
