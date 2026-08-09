import type { Tx } from '../db/pool.js';

/**
 * Tenants, gebruikers, sessies en API-sleutels.
 *
 * Alleen `findLoginByEmail` en `createTenantWithOwner` draaien over de
 * systeempool: een e-mailadres naar een tenant vertalen kan per definitie niet
 * binnen één tenant-context, en bij het aanmaken van een tenant bestaat die
 * context nog niet. Alle overige queries lopen via `withTenant` en zijn
 * daarmee door RLS afgeschermd.
 */

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  created_at: Date;
}

export interface UserRow {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  last_login_at: Date | null;
  created_at: Date;
}

export interface LoginRow {
  id: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  role: string;
  status: string;
  failed_logins: number;
  locked_until: Date | null;
  tenant_status: string;
}

export async function findLoginByEmail(tx: Tx, email: string): Promise<LoginRow | undefined> {
  return tx.queryOne<LoginRow>(
    `SELECT u.id, u.tenant_id, u.email, u.password_hash, u.role, u.status,
            u.failed_logins, u.locked_until, t.status AS tenant_status
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
      WHERE lower(u.email) = lower($1)`,
    [email],
  );
}

export async function registerFailedLogin(
  tx: Tx,
  userId: string,
  maxAttempts: number,
  lockMinutes: number,
): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET failed_logins = failed_logins + 1,
            locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END,
            updated_at = now()
      WHERE id = $1`,
    [userId, maxAttempts, lockMinutes],
  );
}

export async function registerSuccessfulLogin(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET failed_logins = 0, locked_until = NULL, last_login_at = now(), updated_at = now()
      WHERE id = $1`,
    [userId],
  );
}

export async function getUser(tx: Tx, userId: string): Promise<UserRow | undefined> {
  return tx.queryOne<UserRow>(
    `SELECT id, tenant_id, email, display_name, role, status, last_login_at, created_at
       FROM users WHERE id = $1`,
    [userId],
  );
}

export async function getTenant(tx: Tx, tenantId: string): Promise<TenantRow | undefined> {
  return tx.queryOne<TenantRow>(
    'SELECT id, slug, name, status, created_at FROM tenants WHERE id = $1',
    [tenantId],
  );
}

export async function listUsers(tx: Tx): Promise<readonly UserRow[]> {
  return tx.query<UserRow>(
    `SELECT id, tenant_id, email, display_name, role, status, last_login_at, created_at
       FROM users ORDER BY created_at`,
  );
}

export async function createUser(
  tx: Tx,
  input: {
    tenantId: string;
    email: string;
    passwordHash: string;
    displayName: string;
    role: string;
  },
): Promise<UserRow> {
  const row = await tx.queryOne<UserRow>(
    `INSERT INTO users (tenant_id, email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, tenant_id, email, display_name, role, status, last_login_at, created_at`,
    [input.tenantId, input.email, input.passwordHash, input.displayName, input.role],
  );
  if (row === undefined) throw new Error('Gebruiker aanmaken leverde geen rij op');
  return row;
}

/**
 * Is dit e-mailadres al in gebruik — in wélke omgeving dan ook?
 *
 * Bewust platform-breed. Er ligt een unieke index op `lower(email)`, omdat het
 * inloggen begint met een e-mail→tenant-vertaling: hetzelfde adres in twee
 * omgevingen zou betekenen dat niemand meer weet waar zo iemand hoort.
 */
export async function emailInUse(tx: Tx, email: string): Promise<boolean> {
  const row = await tx.queryOne<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1)) AS exists',
    [email],
  );
  return row?.exists === true;
}

export async function slugInUse(tx: Tx, slug: string): Promise<boolean> {
  const row = await tx.queryOne<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM tenants WHERE slug = $1) AS exists',
    [slug],
  );
  return row?.exists === true;
}

/** Tenant + eigenaar in één transactie; draait als eigenaar via `withSystem`. */
export async function createTenantWithOwner(
  tx: Tx,
  input: { slug: string; name: string; ownerEmail: string; ownerPasswordHash: string; ownerName: string },
): Promise<{ tenant: TenantRow; owner: UserRow }> {
  const tenant = await tx.queryOne<TenantRow>(
    `INSERT INTO tenants (slug, name) VALUES ($1, $2)
     RETURNING id, slug, name, status, created_at`,
    [input.slug, input.name],
  );
  if (tenant === undefined) throw new Error('Tenant aanmaken leverde geen rij op');

  const owner = await createUser(tx, {
    tenantId: tenant.id,
    email: input.ownerEmail,
    passwordHash: input.ownerPasswordHash,
    displayName: input.ownerName,
    role: 'owner',
  });
  return { tenant, owner };
}

/* -------------------------------------------------------------------------- */
/*  Sessies                                                                    */
/* -------------------------------------------------------------------------- */

export interface SessionRow {
  id: string;
  tenant_id: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  rotated_to: string | null;
}

export async function createSession(
  tx: Tx,
  input: {
    tenantId: string;
    userId: string;
    refreshTokenHash: string;
    ttlSeconds: number;
    userAgent: string;
    ipAddress: string | null;
  },
): Promise<SessionRow> {
  const row = await tx.queryOne<SessionRow>(
    `INSERT INTO sessions (tenant_id, user_id, refresh_token_hash, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5::inet, now() + make_interval(secs => $6))
     RETURNING id, tenant_id, user_id, expires_at, revoked_at, rotated_to`,
    [input.tenantId, input.userId, input.refreshTokenHash, input.userAgent, input.ipAddress, input.ttlSeconds],
  );
  if (row === undefined) throw new Error('Sessie aanmaken leverde geen rij op');
  return row;
}

export interface SessionLookupRow extends SessionRow {
  role: string;
  user_status: string;
  email: string;
}

export async function findSessionByRefreshHash(tx: Tx, hash: string): Promise<SessionLookupRow | undefined> {
  return tx.queryOne<SessionLookupRow>(
    `SELECT s.id, s.tenant_id, s.user_id, s.expires_at, s.revoked_at, s.rotated_to,
            u.role, u.status AS user_status, u.email
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.refresh_token_hash = $1`,
    [hash],
  );
}

export async function rotateSession(tx: Tx, oldSessionId: string, newSessionId: string): Promise<void> {
  await tx.execute('UPDATE sessions SET revoked_at = now(), rotated_to = $2, last_used_at = now() WHERE id = $1', [
    oldSessionId,
    newSessionId,
  ]);
}

export async function revokeSession(tx: Tx, sessionId: string): Promise<void> {
  await tx.execute('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [sessionId]);
}

/**
 * Alle sessies van een gebruiker intrekken. Dit is de reactie op hergebruik van
 * een al ingeleverde refresh-token: dat betekent dat iemand anders hem heeft.
 */
export async function revokeAllSessionsForUser(tx: Tx, userId: string): Promise<number> {
  return tx.execute('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

export async function isSessionActive(tx: Tx, sessionId: string): Promise<boolean> {
  const row = await tx.queryOne<{ ok: boolean }>(
    'SELECT (revoked_at IS NULL AND expires_at > now()) AS ok FROM sessions WHERE id = $1',
    [sessionId],
  );
  return row?.ok ?? false;
}

/* -------------------------------------------------------------------------- */
/*  API-sleutels                                                               */
/* -------------------------------------------------------------------------- */

export interface ApiKeyRow {
  id: string;
  tenant_id: string;
  name: string;
  prefix: string;
  scopes: string[];
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
}

export interface ApiKeyAuthRow extends ApiKeyRow {
  key_hash: string;
  tenant_status: string;
}

/**
 * Opzoeken op het niet-geheime voorvoegsel. Dit is de enige plek waar een query
 * buiten tenant-context nodig is voor API-sleutels: de tenant volgt juist uit de
 * sleutel. De vergelijking van de hash gebeurt daarna constant-time in code.
 */
export async function findApiKeyByPrefix(tx: Tx, prefix: string): Promise<ApiKeyAuthRow | undefined> {
  return tx.queryOne<ApiKeyAuthRow>(
    `SELECT k.id, k.tenant_id, k.name, k.prefix, k.key_hash, k.scopes, k.created_at,
            k.last_used_at, k.expires_at, k.revoked_at, t.status AS tenant_status
       FROM api_keys k
       JOIN tenants t ON t.id = k.tenant_id
      WHERE k.prefix = $1`,
    [prefix],
  );
}

export async function touchApiKey(tx: Tx, id: string): Promise<void> {
  await tx.execute('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [id]);
}

export async function listApiKeys(tx: Tx): Promise<readonly ApiKeyRow[]> {
  return tx.query<ApiKeyRow>(
    `SELECT id, tenant_id, name, prefix, scopes, created_at, last_used_at, expires_at, revoked_at
       FROM api_keys ORDER BY created_at DESC`,
  );
}

export async function createApiKey(
  tx: Tx,
  input: {
    tenantId: string;
    name: string;
    prefix: string;
    keyHash: string;
    scopes: readonly string[];
    createdBy: string | null;
    expiresAt: Date | null;
  },
): Promise<ApiKeyRow> {
  const row = await tx.queryOne<ApiKeyRow>(
    `INSERT INTO api_keys (tenant_id, name, prefix, key_hash, scopes, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, tenant_id, name, prefix, scopes, created_at, last_used_at, expires_at, revoked_at`,
    [input.tenantId, input.name, input.prefix, input.keyHash, input.scopes, input.createdBy, input.expiresAt],
  );
  if (row === undefined) throw new Error('API-sleutel aanmaken leverde geen rij op');
  return row;
}

export async function revokeApiKey(tx: Tx, id: string): Promise<boolean> {
  const affected = await tx.execute(
    'UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
    [id],
  );
  return affected > 0;
}

/* -------------------------------------------------------------------------- */
/*  Audit                                                                      */
/* -------------------------------------------------------------------------- */

export async function writeAudit(
  tx: Tx,
  input: {
    tenantId: string;
    actorType: 'user' | 'api_key' | 'system' | 'webhook';
    actorId: string | null;
    action: string;
    subject: string | null;
    metadata?: Readonly<Record<string, unknown>>;
    ipAddress?: string | null;
  },
): Promise<void> {
  await tx.execute(
    `INSERT INTO audit_log (tenant_id, actor_type, actor_id, action, subject, metadata, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::inet)`,
    [
      input.tenantId,
      input.actorType,
      input.actorId,
      input.action,
      input.subject,
      JSON.stringify(input.metadata ?? {}),
      input.ipAddress ?? null,
    ],
  );
}

export interface AuditRow {
  id: string;
  actor_type: string;
  actor_id: string | null;
  /** E-mailadres van de gebruiker, als de handeling van een gebruiker kwam. */
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  subject: string | null;
  metadata: Record<string, unknown>;
  created_at: Date;
}

/**
 * Het logboek, met de actor erbij.
 *
 * De join is er omdat een uuid geen antwoord is op "wie heeft dit gedaan".
 * Hij staat binnen dezelfde tenant-context, dus row level security geldt voor
 * beide tabellen; een verwijderde gebruiker levert gewoon `null` op in plaats
 * van de regel te laten verdwijnen.
 */
export async function listAudit(
  tx: Tx,
  options: { limit: number; action?: string; actorId?: string; since?: string },
): Promise<readonly AuditRow[]> {
  const conditions: string[] = [];
  const parameters: unknown[] = [];

  if (options.action !== undefined) {
    parameters.push(options.action);
    conditions.push(`a.action = $${parameters.length}`);
  }
  if (options.actorId !== undefined) {
    parameters.push(options.actorId);
    conditions.push(`a.actor_id = $${parameters.length}`);
  }
  if (options.since !== undefined) {
    parameters.push(options.since);
    conditions.push(`a.created_at >= $${parameters.length}`);
  }
  parameters.push(options.limit);

  return tx.query<AuditRow>(
    `SELECT a.id::text AS id, a.actor_type, a.actor_id, a.action, a.subject, a.metadata, a.created_at,
            u.email AS actor_email, u.display_name AS actor_name
       FROM audit_log a
       LEFT JOIN users u ON u.id::text = a.actor_id AND a.actor_type = 'user'
      ${conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`}
      ORDER BY a.created_at DESC
      LIMIT $${parameters.length}`,
    parameters,
  );
}

/** De verschillende soorten handelingen die in het logboek voorkomen. */
export async function listAuditActions(tx: Tx): Promise<readonly string[]> {
  const rows = await tx.query<{ action: string }>(
    'SELECT DISTINCT action FROM audit_log ORDER BY action ASC LIMIT 200',
  );
  return rows.map((row) => row.action);
}

/**
 * Wijzigt de naam van de omgeving.
 *
 * De slug blijft ongemoeid: die zit in adressen en verwijzingen, en hem laten
 * meebewegen met een naamswijziging breekt links die klanten al hebben.
 */
export async function updateTenantName(tx: Tx, tenantId: string, name: string): Promise<TenantRow | undefined> {
  return tx.queryOne<TenantRow>(
    `UPDATE tenants SET name = $2, updated_at = now() WHERE id = $1
     RETURNING id, slug, name, status, created_at`,
    [tenantId, name],
  );
}
