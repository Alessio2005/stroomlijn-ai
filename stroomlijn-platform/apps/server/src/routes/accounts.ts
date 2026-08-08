import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalString, requireOneOf, requireString, requireUuid } from '../http/validate.js';
import { authOf, requireAuth, requireRole } from '../auth/context.js';
import {
  emailVerificationEmail,
  invitationEmail,
  passwordResetEmail,
  securityNoticeEmail,
} from '../mail/templates.js';
import {
  acceptInvitation,
  consumeAccountToken,
  consumeRecoveryCode,
  countRecoveryCodes,
  confirmTotp,
  createInvitation,
  disableTotp,
  findAccountTokenOwner,
  findInvitationByTokenHash,
  getUserSecurity,
  issueAccountToken,
  listInvitations,
  markEmailVerified,
  replaceRecoveryCodes,
  revokeInvitation,
  setPasswordHash,
  stageTotpSecret,
} from '../repositories/accounts.js';
import {
  createUser,
  emailInUse,
  findLoginByEmail,
  getTenant,
  getUser,
  revokeAllSessionsForUser,
  writeAudit,
} from '../repositories/identity.js';
import { assertPasswordPolicy, hashPassword, verifyPassword } from '../security/password.js';
import { hashSecret } from '../security/tokens.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../security/totp.js';
import { vaultAad } from '../security/vault.js';
import type { Services } from '../services.js';

/**
 * Accountbeheer: wachtwoordherstel, e-mailverificatie, uitnodigingen en 2FA.
 *
 * Drie regels lopen door alles heen:
 *
 *  1. **Geen enumeratie.** Routes waar een buitenstaander een e-mailadres in
 *     kan typen, antwoorden altijd hetzelfde — of het adres nu bestaat of niet.
 *     Anders is het herstelformulier een gratis ledenlijst.
 *  2. **Tokens bestaan alleen in de e-mail.** In de database ligt een hash. Ze
 *     zijn eenmalig, en het inwisselen is één UPDATE, dus een dubbelklik levert
 *     geen twee geldige resets op.
 *  3. **Een wachtwoordwissel beëindigt alle sessies.** Wie zijn wachtwoord
 *     herstelt omdat hij vermoedt dat iemand meekijkt, moet die ander er ook
 *     werkelijk uit gooien.
 */

const PASSWORD_RESET_TTL_MINUTES = 60;
const EMAIL_VERIFICATION_TTL_HOURS = 48;
const INVITATION_TTL_DAYS = 14;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Ondoorzichtig token voor een e-maillink: 256 bits, URL-veilig. */
function generateLinkToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashSecret(token) };
}

function clientIp(request: FastifyRequest): string | null {
  return request.ip === '' ? null : request.ip;
}

export function registerAccountRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, mail, vault, authenticator } = services;

  const dashboardLink = (path: string, token: string): string =>
    `${config.dashboardUrl}${path}?token=${encodeURIComponent(token)}`;

  /* ====================================================================== */
  /*  Wachtwoord vergeten                                                   */
  /* ====================================================================== */

  app.post('/api/auth/password/forgot', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const email = requireString(body, 'email', { maxLength: 320 });

      const login = await database.withSystem((tx) => findLoginByEmail(tx, email));

      // Bestaat het adres niet, of is het account gedeactiveerd, dan gebeurt er
      // niets — maar het antwoord is identiek. Zie regel 1 in de kop.
      if (login !== undefined && login.status === 'active' && login.tenant_status === 'active') {
        const { token, hash } = generateLinkToken();
        const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000);

        const user = await database.withTenant(login.tenant_id, async (tx) => {
          await issueAccountToken(tx, {
            tenantId: login.tenant_id,
            userId: login.id,
            purpose: 'password_reset',
            tokenHash: hash,
            expiresAt,
            requestedIp: clientIp(request),
          });
          await writeAudit(tx, {
            tenantId: login.tenant_id,
            actorType: 'user',
            actorId: login.id,
            action: 'password.reset_requested',
            subject: login.id,
            ipAddress: clientIp(request),
          });
          return getUser(tx, login.id);
        });

        await mail.deliver({
          tenantId: login.tenant_id,
          to: login.email,
          message: passwordResetEmail({
            name: user?.display_name === undefined || user.display_name === '' ? login.email : user.display_name,
            url: dashboardLink('/wachtwoord-herstellen', token),
            expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
          }),
        });
      }

      return reply.code(202).send({
        accepted: true,
        message: 'Als dit adres bij een account hoort, is er een herstellink onderweg.',
      });
    },
  });

  app.post('/api/auth/password/reset', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const token = requireString(body, 'token', { maxLength: 512 });
      const password = requireString(body, 'password', { maxLength: 256 });
      assertPasswordPolicy(password);

      const hash = hashSecret(token);
      const owner = await database.withSystem((tx) => findAccountTokenOwner(tx, hash));
      if (owner === undefined || owner.purpose !== 'password_reset') {
        throw ApiError.badRequest('Deze herstellink is niet (meer) geldig. Vraag een nieuwe aan.');
      }

      const passwordHash = await hashPassword(password);
      const result = await database.withTenant(owner.tenant_id, async (tx) => {
        const consumed = await consumeAccountToken(tx, { tokenHash: hash, purpose: 'password_reset' });
        if (consumed === undefined) return undefined;

        await setPasswordHash(tx, consumed.user_id, passwordHash);
        // Wie het adres kan lezen, heeft daarmee aangetoond dat het van hem is.
        await markEmailVerified(tx, consumed.user_id);
        const revoked = await revokeAllSessionsForUser(tx, consumed.user_id);
        await writeAudit(tx, {
          tenantId: owner.tenant_id,
          actorType: 'user',
          actorId: consumed.user_id,
          action: 'password.reset_completed',
          subject: consumed.user_id,
          metadata: { revokedSessions: revoked },
          ipAddress: clientIp(request),
        });
        return getUser(tx, consumed.user_id);
      });

      if (result === undefined) {
        throw ApiError.badRequest('Deze herstellink is al gebruikt of verlopen. Vraag een nieuwe aan.');
      }

      await mail.deliver({
        tenantId: owner.tenant_id,
        to: result.email,
        message: securityNoticeEmail({
          name: result.display_name === '' ? result.email : result.display_name,
          event: 'password_changed',
          at: new Date(),
        }),
      });

      return reply.code(200).send({ ok: true, message: 'Je wachtwoord is gewijzigd. Log opnieuw in.' });
    },
  });

  /* ====================================================================== */
  /*  E-mailverificatie                                                     */
  /* ====================================================================== */

  app.post('/api/auth/email/verify/send', {
    preHandler: requireAuth(authenticator),
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const auth = authOf(request);
      if (auth.actorType !== 'user') throw ApiError.forbidden('Alleen een ingelogde gebruiker kan dit');

      const { token, hash } = generateLinkToken();
      const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000);

      const user = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined) throw ApiError.notFound('Gebruiker bestaat niet');
        if (row.email_verified_at !== null) return row;
        await issueAccountToken(tx, {
          tenantId: auth.tenantId,
          userId: auth.actorId,
          purpose: 'email_verification',
          tokenHash: hash,
          expiresAt,
          requestedIp: clientIp(request),
        });
        return row;
      });

      if (user.email_verified_at !== null) {
        return reply.code(200).send({ alreadyVerified: true });
      }

      const delivery = await mail.deliver({
        tenantId: auth.tenantId,
        to: user.email,
        message: emailVerificationEmail({
          name: user.display_name === '' ? user.email : user.display_name,
          url: dashboardLink('/e-mail-bevestigen', token),
          expiresHours: EMAIL_VERIFICATION_TTL_HOURS,
        }),
      });

      return reply.code(202).send({ accepted: true, delivery: delivery.status });
    },
  });

  app.post('/api/auth/email/verify', {
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const token = requireString(body, 'token', { maxLength: 512 });
      const hash = hashSecret(token);

      const owner = await database.withSystem((tx) => findAccountTokenOwner(tx, hash));
      if (owner === undefined || owner.purpose !== 'email_verification') {
        throw ApiError.badRequest('Deze bevestigingslink is niet (meer) geldig.');
      }

      const done = await database.withTenant(owner.tenant_id, async (tx) => {
        const consumed = await consumeAccountToken(tx, { tokenHash: hash, purpose: 'email_verification' });
        if (consumed === undefined) return false;
        await markEmailVerified(tx, consumed.user_id);
        await writeAudit(tx, {
          tenantId: owner.tenant_id,
          actorType: 'user',
          actorId: consumed.user_id,
          action: 'email.verified',
          subject: consumed.user_id,
          ipAddress: clientIp(request),
        });
        return true;
      });

      if (!done) throw ApiError.badRequest('Deze bevestigingslink is al gebruikt of verlopen.');
      return reply.code(200).send({ verified: true });
    },
  });

  /* ====================================================================== */
  /*  Uitnodigingen                                                         */
  /* ====================================================================== */

  app.get('/api/auth/invitations', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      const rows = await database.withTenant(auth.tenantId, (tx) => listInvitations(tx));
      return rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        status:
          row.accepted_at !== null
            ? 'accepted'
            : row.revoked_at !== null
              ? 'revoked'
              : row.expires_at.getTime() < Date.now()
                ? 'expired'
                : 'pending',
        expiresAt: row.expires_at,
        acceptedAt: row.accepted_at,
        createdAt: row.created_at,
      }));
    },
  });

  app.post('/api/auth/invitations', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const email = requireString(body, 'email', { maxLength: 320, pattern: EMAIL_PATTERN });
      const role = requireOneOf(body, 'role', ['admin', 'member', 'viewer']);

      // Platform-breed, want er ligt een unieke index op lower(email): hetzelfde
      // adres in twee omgevingen maakt inloggen dubbelzinnig.
      if (await database.withSystem((tx) => emailInUse(tx, email))) {
        throw ApiError.conflict('Dit e-mailadres hoort al bij een account.');
      }

      const { token, hash } = generateLinkToken();
      const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000);

      const context = await database.withTenant(auth.tenantId, async (tx) => {
        const invitation = await createInvitation(tx, {
          tenantId: auth.tenantId,
          email,
          role,
          tokenHash: hash,
          invitedBy: auth.actorType === 'user' ? auth.actorId : null,
          expiresAt,
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'invitation.create',
          subject: invitation.id,
          metadata: { email, role },
        });
        const tenant = await getTenant(tx, auth.tenantId);
        const inviter = auth.actorType === 'user' ? await getUser(tx, auth.actorId) : undefined;
        return { invitation, tenant, inviter };
      });

      const delivery = await mail.deliver({
        tenantId: auth.tenantId,
        to: email,
        message: invitationEmail({
          inviterName: context.inviter?.display_name || context.inviter?.email || 'Een beheerder',
          tenantName: context.tenant?.name ?? 'je omgeving',
          role,
          url: dashboardLink('/uitnodiging', token),
          expiresDays: INVITATION_TTL_DAYS,
        }),
      });

      // Hier wél zichtbaar of de mail aankwam: de beheerder moet weten dat hij
      // de link zelf moet doorgeven als de verzending mislukte.
      return reply.code(201).send({
        id: context.invitation.id,
        email,
        role,
        expiresAt,
        delivery: delivery.status,
        deliveryError: delivery.error,
      });
    },
  });

  app.delete('/api/auth/invitations/:id', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'uitnodiging-id');
      const revoked = await database.withTenant(auth.tenantId, async (tx) => {
        const ok = await revokeInvitation(tx, id);
        if (ok) {
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: auth.actorType,
            actorId: auth.actorId,
            action: 'invitation.revoke',
            subject: id,
          });
        }
        return ok;
      });
      if (!revoked) throw ApiError.notFound('Uitnodiging bestaat niet of is al afgehandeld');
      return reply.code(204).send();
    },
  });

  /** Wat de uitgenodigde te zien krijgt vóór hij een wachtwoord kiest. */
  app.get('/api/auth/invitations/lookup', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    handler: async (request) => {
      const token = (request.query as { token?: unknown }).token;
      if (typeof token !== 'string' || token === '') throw ApiError.badRequest('token ontbreekt');

      const invitation = await database.withSystem((tx) => findInvitationByTokenHash(tx, hashSecret(token)));
      if (invitation === undefined) throw ApiError.notFound('Deze uitnodiging bestaat niet');
      if (invitation.accepted_at !== null) throw ApiError.conflict('Deze uitnodiging is al geaccepteerd');
      if (invitation.revoked_at !== null) throw ApiError.conflict('Deze uitnodiging is ingetrokken');
      if (invitation.expires_at.getTime() < Date.now()) throw ApiError.conflict('Deze uitnodiging is verlopen');

      return {
        email: invitation.email,
        role: invitation.role,
        tenantName: invitation.tenant_name,
        inviterName: invitation.inviter_name,
        expiresAt: invitation.expires_at,
      };
    },
  });

  app.post('/api/auth/invitations/accept', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const token = requireString(body, 'token', { maxLength: 512 });
      const password = requireString(body, 'password', { maxLength: 256 });
      const displayName = optionalString(body, 'displayName', { maxLength: 200 });
      assertPasswordPolicy(password);

      const hash = hashSecret(token);
      const invitation = await database.withSystem((tx) => findInvitationByTokenHash(tx, hash));
      if (invitation === undefined || invitation.revoked_at !== null) {
        throw ApiError.badRequest('Deze uitnodiging is niet (meer) geldig.');
      }
      if (invitation.accepted_at !== null) throw ApiError.conflict('Deze uitnodiging is al geaccepteerd.');
      if (invitation.expires_at.getTime() < Date.now()) throw ApiError.conflict('Deze uitnodiging is verlopen.');

      // Tussen het versturen van de uitnodiging en het accepteren kan het adres
      // elders in gebruik zijn genomen.
      if (await database.withSystem((tx) => emailInUse(tx, invitation.email))) {
        throw ApiError.conflict('Dit e-mailadres hoort inmiddels al bij een account.');
      }

      const passwordHash = await hashPassword(password);
      const created = await database.withTenant(invitation.tenant_id, async (tx) => {
        const user = await createUser(tx, {
          tenantId: invitation.tenant_id,
          email: invitation.email,
          passwordHash,
          displayName: displayName ?? invitation.email,
          role: invitation.role,
        });
        // Pas ná het aanmaken afsluiten: mislukt het aanmaken, dan blijft de
        // uitnodiging bruikbaar in plaats van verloren te gaan.
        const closed = await acceptInvitation(tx, { tokenHash: hash, userId: user.id });
        if (closed === undefined) throw ApiError.conflict('Deze uitnodiging is zojuist al geaccepteerd.');
        // De uitnodiging ging naar dit adres; wie hem opent, heeft het gelezen.
        await markEmailVerified(tx, user.id);
        await writeAudit(tx, {
          tenantId: invitation.tenant_id,
          actorType: 'user',
          actorId: user.id,
          action: 'invitation.accepted',
          subject: user.id,
          metadata: { role: invitation.role },
          ipAddress: clientIp(request),
        });
        return user;
      });

      return reply.code(201).send({
        id: created.id,
        email: created.email,
        role: created.role,
        message: 'Je account is aangemaakt. Log in met je nieuwe wachtwoord.',
      });
    },
  });

  /* ====================================================================== */
  /*  Tweefactorauthenticatie                                               */
  /* ====================================================================== */

  /** Zet een geheim klaar en levert de gegevens voor de QR-code. */
  app.post('/api/auth/totp/setup', {
    preHandler: requireAuth(authenticator),
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    handler: async (request) => {
      const auth = authOf(request);
      if (auth.actorType !== 'user') throw ApiError.forbidden('Alleen een ingelogde gebruiker kan dit');

      const secret = generateTotpSecret();
      const user = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined) throw ApiError.notFound('Gebruiker bestaat niet');
        if (row.totp_confirmed_at !== null) {
          throw ApiError.conflict('Tweefactorauthenticatie staat al aan. Zet hem eerst uit.');
        }
        // De AAD bindt de doos aan tenant én gebruiker: gekopieerd naar een
        // andere rij is hij niet meer te openen.
        await stageTotpSecret(tx, auth.actorId, vault.encrypt(secret, vaultAad(auth.tenantId, 'totp', auth.actorId)));
        return row;
      });

      const tenant = await database.withTenant(auth.tenantId, (tx) => getTenant(tx, auth.tenantId));
      return {
        secret,
        otpauthUri: otpauthUri({
          secret,
          account: user.email,
          issuer: `Stroomlijn${tenant === undefined ? '' : ` (${tenant.name})`}`,
        }),
        message: 'Scan de code in je authenticator-app en bevestig met de eerste code die je ziet.',
      };
    },
  });

  /** Bevestigt het geheim en levert de herstelcodes — één keer zichtbaar. */
  app.post('/api/auth/totp/activate', {
    preHandler: requireAuth(authenticator),
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    handler: async (request) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const code = requireString(body, 'code', { maxLength: 16 });

      const codes = generateRecoveryCodes();
      const user = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined) throw ApiError.notFound('Gebruiker bestaat niet');
        if (row.totp_confirmed_at !== null) throw ApiError.conflict('Tweefactorauthenticatie staat al aan');
        if (row.totp_secret_box === null) {
          throw ApiError.conflict('Er staat geen geheim klaar. Begin opnieuw bij het instellen.');
        }

        const secret = vault.decrypt(row.totp_secret_box, vaultAad(auth.tenantId, 'totp', auth.actorId));
        const verification = verifyTotp(secret, code);
        if (!verification.valid || verification.counter === null) {
          throw ApiError.badRequest(verification.reason ?? 'De code klopt niet');
        }

        if (!(await confirmTotp(tx, auth.actorId, verification.counter))) {
          throw ApiError.conflict('Tweefactorauthenticatie is zojuist al aangezet');
        }
        await replaceRecoveryCodes(tx, {
          tenantId: auth.tenantId,
          userId: auth.actorId,
          codeHashes: codes.map((entry) => hashSecret(normalizeRecoveryCode(entry))),
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'user',
          actorId: auth.actorId,
          action: 'totp.enabled',
          subject: auth.actorId,
          ipAddress: clientIp(request),
        });
        return row;
      });

      await mail.deliver({
        tenantId: auth.tenantId,
        to: user.email,
        message: securityNoticeEmail({
          name: user.display_name === '' ? user.email : user.display_name,
          event: 'totp_enabled',
          at: new Date(),
        }),
      });

      return {
        enabled: true,
        recoveryCodes: codes,
        message: 'Bewaar deze herstelcodes ergens veilig. Je ziet ze hierna niet meer.',
      };
    },
  });

  app.post('/api/auth/totp/recovery-codes', {
    preHandler: requireAuth(authenticator),
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    handler: async (request) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const password = requireString(body, 'password', { maxLength: 256 });

      const codes = generateRecoveryCodes();
      await database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined || row.totp_confirmed_at === null) {
          throw ApiError.conflict('Tweefactorauthenticatie staat niet aan');
        }
        const login = await tx.queryOne<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
          auth.actorId,
        ]);
        if (login === undefined || !(await verifyPassword(password, login.password_hash))) {
          throw ApiError.unauthorized('Het wachtwoord klopt niet');
        }
        await replaceRecoveryCodes(tx, {
          tenantId: auth.tenantId,
          userId: auth.actorId,
          codeHashes: codes.map((entry) => hashSecret(normalizeRecoveryCode(entry))),
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'user',
          actorId: auth.actorId,
          action: 'totp.recovery_codes_replaced',
          subject: auth.actorId,
          ipAddress: clientIp(request),
        });
      });

      return { recoveryCodes: codes, message: 'De vorige herstelcodes werken niet meer.' };
    },
  });

  /**
   * Uitzetten vraagt om wachtwoord én een geldige code.
   *
   * Alleen het wachtwoord zou betekenen dat een gestolen sessie genoeg is om de
   * tweede factor weg te halen — precies waar die factor tegen beschermt.
   */
  app.delete('/api/auth/totp', {
    preHandler: requireAuth(authenticator),
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    handler: async (request) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const password = requireString(body, 'password', { maxLength: 256 });
      const code = requireString(body, 'code', { maxLength: 32 });

      const user = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined || row.totp_confirmed_at === null || row.totp_secret_box === null) {
          throw ApiError.conflict('Tweefactorauthenticatie staat niet aan');
        }
        const login = await tx.queryOne<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
          auth.actorId,
        ]);
        if (login === undefined || !(await verifyPassword(password, login.password_hash))) {
          throw ApiError.unauthorized('Het wachtwoord klopt niet');
        }

        const secret = vault.decrypt(row.totp_secret_box, vaultAad(auth.tenantId, 'totp', auth.actorId));
        const verification = verifyTotp(secret, code, {
          lastCounter: row.totp_last_counter === null ? null : Number(row.totp_last_counter),
        });
        const viaRecovery =
          !verification.valid && (await consumeRecoveryCode(tx, auth.actorId, hashSecret(normalizeRecoveryCode(code))));
        if (!verification.valid && !viaRecovery) {
          throw ApiError.badRequest(verification.reason ?? 'De code klopt niet');
        }

        await disableTotp(tx, auth.actorId);
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'user',
          actorId: auth.actorId,
          action: 'totp.disabled',
          subject: auth.actorId,
          metadata: { viaRecovery },
          ipAddress: clientIp(request),
        });
        return row;
      });

      await mail.deliver({
        tenantId: auth.tenantId,
        to: user.email,
        message: securityNoticeEmail({
          name: user.display_name === '' ? user.email : user.display_name,
          event: 'totp_disabled',
          at: new Date(),
        }),
      });

      return { enabled: false };
    },
  });

  /** De stand van het eigen account, voor het instellingenscherm. */
  app.get('/api/auth/security', {
    preHandler: requireAuth(authenticator),
    handler: async (request) => {
      const auth = authOf(request);
      if (auth.actorType !== 'user') throw ApiError.forbidden('Alleen een ingelogde gebruiker kan dit');
      return database.withTenant(auth.tenantId, async (tx) => {
        const row = await getUserSecurity(tx, auth.actorId);
        if (row === undefined) throw ApiError.notFound('Gebruiker bestaat niet');
        return {
          email: row.email,
          emailVerified: row.email_verified_at !== null,
          emailVerifiedAt: row.email_verified_at,
          totpEnabled: row.totp_confirmed_at !== null,
          totpPending: row.totp_secret_box !== null && row.totp_confirmed_at === null,
          recoveryCodesLeft: row.totp_confirmed_at === null ? 0 : await countRecoveryCodes(tx, auth.actorId),
          mailConfigured: mail.delivers,
        };
      });
    },
  });
}
