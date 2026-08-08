import type { Tx } from '../db/pool.js';

/**
 * Accountbeheer: eenmalige tokens, uitnodigingen, herstelcodes en 2FA.
 *
 * Eén patroon keert overal terug. Een token uit een e-mail wijst zélf de tenant
 * aan — de ontvanger is immers nog niet ingelogd. Het opzoeken gebeurt daarom
 * over de systeempool (`find*ByTokenHash`), en álles daarna binnen
 * `withTenant`, waar RLS het weer overneemt. Dat is dezelfde uitzondering als
 * bij inloggen op e-mailadres, en om dezelfde reden.
 *
 * Het inwisselen zelf is één UPDATE met de voorwaarden erin, niet lezen-dan-
 * schrijven. Twee kliks op dezelfde herstellink leveren daardoor één geldige
 * reset op en niet twee.
 */

export type AccountTokenPurpose = 'password_reset' | 'email_verification';

export interface AccountTokenOwner {
  tenant_id: string;
  user_id: string;
  purpose: AccountTokenPurpose;
}

export interface AccountTokenRow {
  id: string;
  tenant_id: string;
  user_id: string;
  purpose: AccountTokenPurpose;
  expires_at: Date;
  used_at: Date | null;
}

/** Wie hoort bij dit token? Draait buiten tenant-context; zie de kop. */
export async function findAccountTokenOwner(tx: Tx, tokenHash: string): Promise<AccountTokenOwner | undefined> {
  return tx.queryOne<AccountTokenOwner>(
    `SELECT a.tenant_id, a.user_id, a.purpose
       FROM account_tokens a
       JOIN tenants t ON t.id = a.tenant_id
      WHERE a.token_hash = $1 AND t.status = 'active'`,
    [tokenHash],
  );
}

export async function issueAccountToken(
  tx: Tx,
  input: {
    tenantId: string;
    userId: string;
    purpose: AccountTokenPurpose;
    tokenHash: string;
    expiresAt: Date;
    requestedIp: string | null;
  },
): Promise<AccountTokenRow> {
  // Een nieuwe aanvraag maakt de vorige ongeldig. Anders blijven er meerdere
  // werkende herstellinks in verschillende mailboxen rondslingeren.
  await tx.execute(
    `UPDATE account_tokens SET used_at = now()
      WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [input.userId, input.purpose],
  );

  const row = await tx.queryOne<AccountTokenRow>(
    `INSERT INTO account_tokens (tenant_id, user_id, purpose, token_hash, expires_at, requested_ip)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, tenant_id, user_id, purpose, expires_at, used_at`,
    [input.tenantId, input.userId, input.purpose, input.tokenHash, input.expiresAt, input.requestedIp],
  );
  if (row === undefined) throw new Error('Token uitgeven leverde geen rij op');
  return row;
}

/**
 * Wisselt een token in. Levert de gebruiker op, of `undefined` wanneer het
 * token niet bestaat, al gebruikt is of verlopen.
 */
export async function consumeAccountToken(
  tx: Tx,
  input: { tokenHash: string; purpose: AccountTokenPurpose },
): Promise<{ user_id: string } | undefined> {
  return tx.queryOne<{ user_id: string }>(
    `UPDATE account_tokens
        SET used_at = now()
      WHERE token_hash = $1
        AND purpose = $2
        AND used_at IS NULL
        AND expires_at > now()
      RETURNING user_id`,
    [input.tokenHash, input.purpose],
  );
}

/* -------------------------------------------------------------------------- */
/*  Wachtwoord en e-mailverificatie op de gebruiker                            */
/* -------------------------------------------------------------------------- */

export async function setPasswordHash(tx: Tx, userId: string, passwordHash: string): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET password_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = now()
      WHERE id = $1`,
    [userId, passwordHash],
  );
}

export async function markEmailVerified(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    'UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1',
    [userId],
  );
}

export interface UserSecurityRow {
  id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  email_verified_at: Date | null;
  totp_secret_box: string | null;
  totp_confirmed_at: Date | null;
  totp_last_counter: string | null;
}

export async function getUserSecurity(tx: Tx, userId: string): Promise<UserSecurityRow | undefined> {
  return tx.queryOne<UserSecurityRow>(
    `SELECT id, tenant_id, email, display_name, role, status,
            email_verified_at, totp_secret_box, totp_confirmed_at, totp_last_counter::text
       FROM users WHERE id = $1`,
    [userId],
  );
}

/* -------------------------------------------------------------------------- */
/*  Tweefactorauthenticatie                                                    */
/* -------------------------------------------------------------------------- */

/** Zet een nieuw, nog onbevestigd geheim klaar. */
export async function stageTotpSecret(tx: Tx, userId: string, secretBox: string): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET totp_secret_box = $2, totp_confirmed_at = NULL, totp_last_counter = NULL, updated_at = now()
      WHERE id = $1`,
    [userId, secretBox],
  );
}

/**
 * Bevestigt 2FA en legt meteen de eerste teller vast.
 *
 * De voorwaarde `totp_confirmed_at IS NULL` maakt dit één keer werkend: twee
 * gelijktijdige activaties leveren één bevestiging op.
 */
export async function confirmTotp(tx: Tx, userId: string, counter: number): Promise<boolean> {
  const row = await tx.queryOne<{ id: string }>(
    `UPDATE users
        SET totp_confirmed_at = now(), totp_last_counter = $2, updated_at = now()
      WHERE id = $1 AND totp_secret_box IS NOT NULL AND totp_confirmed_at IS NULL
      RETURNING id`,
    [userId, counter],
  );
  return row !== undefined;
}

export async function recordTotpCounter(tx: Tx, userId: string, counter: number): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET totp_last_counter = GREATEST(COALESCE(totp_last_counter, 0), $2), updated_at = now()
      WHERE id = $1`,
    [userId, counter],
  );
}

export async function disableTotp(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    `UPDATE users
        SET totp_secret_box = NULL, totp_confirmed_at = NULL, totp_last_counter = NULL, updated_at = now()
      WHERE id = $1`,
    [userId],
  );
  await tx.execute('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
}

/* -------------------------------------------------------------------------- */
/*  Herstelcodes                                                               */
/* -------------------------------------------------------------------------- */

/** Vervangt de hele set; oude codes vervallen daarmee in één keer. */
export async function replaceRecoveryCodes(
  tx: Tx,
  input: { tenantId: string; userId: string; codeHashes: readonly string[] },
): Promise<void> {
  await tx.execute('DELETE FROM recovery_codes WHERE user_id = $1', [input.userId]);
  if (input.codeHashes.length === 0) return;
  await tx.execute(
    `INSERT INTO recovery_codes (tenant_id, user_id, code_hash)
     SELECT $1, $2, hash FROM unnest($3::text[]) AS hash`,
    [input.tenantId, input.userId, [...input.codeHashes]],
  );
}

/** Wisselt één code in. Ook hier: één UPDATE, dus geen dubbel gebruik. */
export async function consumeRecoveryCode(tx: Tx, userId: string, codeHash: string): Promise<boolean> {
  const row = await tx.queryOne<{ id: string }>(
    `UPDATE recovery_codes
        SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
      RETURNING id`,
    [userId, codeHash],
  );
  return row !== undefined;
}

export async function countRecoveryCodes(tx: Tx, userId: string): Promise<number> {
  const row = await tx.queryOne<{ total: string }>(
    'SELECT count(*)::text AS total FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL',
    [userId],
  );
  return Number(row?.total ?? '0');
}

/* -------------------------------------------------------------------------- */
/*  Uitnodigingen                                                              */
/* -------------------------------------------------------------------------- */

export interface InvitationRow {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  invited_by: string | null;
  expires_at: Date;
  accepted_at: Date | null;
  accepted_user_id: string | null;
  revoked_at: Date | null;
  created_at: Date;
}

export async function createInvitation(
  tx: Tx,
  input: {
    tenantId: string;
    email: string;
    role: string;
    tokenHash: string;
    invitedBy: string | null;
    expiresAt: Date;
  },
): Promise<InvitationRow> {
  // Opnieuw uitnodigen mag; de vorige uitnodiging vervalt dan. De partiële
  // unieke index laat anders maar één openstaande per adres toe.
  await tx.execute(
    `UPDATE invitations SET revoked_at = now()
      WHERE tenant_id = $1 AND lower(email) = lower($2) AND accepted_at IS NULL AND revoked_at IS NULL`,
    [input.tenantId, input.email],
  );

  const row = await tx.queryOne<InvitationRow>(
    `INSERT INTO invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [input.tenantId, input.email, input.role, input.tokenHash, input.invitedBy, input.expiresAt],
  );
  if (row === undefined) throw new Error('Uitnodiging aanmaken leverde geen rij op');
  return row;
}

export async function listInvitations(tx: Tx): Promise<readonly InvitationRow[]> {
  return tx.query<InvitationRow>('SELECT * FROM invitations ORDER BY created_at DESC LIMIT 200');
}

export async function revokeInvitation(tx: Tx, id: string): Promise<boolean> {
  const row = await tx.queryOne<{ id: string }>(
    `UPDATE invitations SET revoked_at = now()
      WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
      RETURNING id`,
    [id],
  );
  return row !== undefined;
}

export interface InvitationLookup {
  tenant_id: string;
  tenant_name: string;
  email: string;
  role: string;
  expires_at: Date;
  accepted_at: Date | null;
  revoked_at: Date | null;
  inviter_name: string | null;
}

/** Buiten tenant-context: de uitgenodigde heeft nog geen account. */
export async function findInvitationByTokenHash(tx: Tx, tokenHash: string): Promise<InvitationLookup | undefined> {
  return tx.queryOne<InvitationLookup>(
    `SELECT i.tenant_id, t.name AS tenant_name, i.email, i.role, i.expires_at,
            i.accepted_at, i.revoked_at, u.display_name AS inviter_name
       FROM invitations i
       JOIN tenants t ON t.id = i.tenant_id
       LEFT JOIN users u ON u.id = i.invited_by
      WHERE i.token_hash = $1 AND t.status = 'active'`,
    [tokenHash],
  );
}

/** Sluit de uitnodiging af. Eén UPDATE, dus tweemaal accepteren kan niet. */
export async function acceptInvitation(
  tx: Tx,
  input: { tokenHash: string; userId: string },
): Promise<{ id: string } | undefined> {
  return tx.queryOne<{ id: string }>(
    `UPDATE invitations
        SET accepted_at = now(), accepted_user_id = $2
      WHERE token_hash = $1
        AND accepted_at IS NULL
        AND revoked_at IS NULL
        AND expires_at > now()
      RETURNING id`,
    [input.tokenHash, input.userId],
  );
}
