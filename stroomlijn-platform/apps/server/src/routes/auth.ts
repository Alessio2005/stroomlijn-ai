import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/errors.js';
import { asObject, optionalNumber, optionalString, optionalStringArray, requireString, requireUuid } from '../http/validate.js';
import { MFA_AUDIENCE, signAccessToken, verifyAccessToken } from '../security/jwt.js';
import { assertPasswordPolicy, hashPassword, verifyPassword } from '../security/password.js';
import { generateApiKey, generateRefreshToken, hashSecret } from '../security/tokens.js';
import { normalizeRecoveryCode, verifyTotp } from '../security/totp.js';
import { vaultAad } from '../security/vault.js';
import {
  consumeRecoveryCode,
  getUserSecurity,
  issueAccountToken,
  recordTotpCounter,
} from '../repositories/accounts.js';
import { emailVerificationEmail } from '../mail/templates.js';
import { authEvents } from '../observability/metrics.js';
import {
  ALL_SCOPES,
  authOf,
  requireAuth,
  requireRole,
  scopesForRole,
  type Scope,
} from '../auth/context.js';
import {
  createApiKey,
  createSession,
  createTenantWithOwner,
  createUser,
  emailInUse,
  findLoginByEmail,
  findSessionByRefreshHash,
  getTenant,
  getUser,
  listApiKeys,
  listUsers,
  registerFailedLogin,
  registerSuccessfulLogin,
  revokeAllSessionsForUser,
  revokeApiKey,
  revokeSession,
  rotateSession,
  slugInUse,
  updateTenantName,
  writeAudit,
} from '../repositories/identity.js';
import {
  leesRefreshCookie,
  origineIsToegestaan,
  wisRefreshCookie,
  zetRefreshCookie,
} from '../auth/refreshCookie.js';
import type { Services } from '../services.js';

/**
 * Sessiebeheer.
 *
 * Access-tokens zijn kort geldig en bevatten de tenant; refresh-tokens zijn
 * ondoorzichtig, liggen gehasht in de database en **roteren bij elk gebruik**.
 * Wordt een al ingeleverde refresh-token opnieuw aangeboden, dan is hij
 * gestolen: op dat moment gaan alle sessies van die gebruiker eruit. Dat is de
 * standaardreactie op refresh-token-hergebruik (OAuth 2.1) en het verschil
 * tussen een gedetecteerde en een onopgemerkte inbraak.
 */

function clientIp(request: FastifyRequest): string | null {
  return request.ip === '' ? null : request.ip;
}

function userAgent(request: FastifyRequest): string {
  const value = request.headers['user-agent'];
  return typeof value === 'string' ? value.slice(0, 500) : '';
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Maakt van een bedrijfsnaam een slug die aan de CHECK-constraint voldoet:
 * `^[a-z0-9][a-z0-9-]{1,62}$`. Diakrieten gaan eraf (Café → cafe), de rest
 * wordt een koppelteken.
 */
export function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    // U+0300–U+036F: de losse accenttekens die NFD achterlaat.
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  // De constraint eist minstens twee tekens en een letter of cijfer vooraan.
  return base.length >= 2 ? base : `omgeving-${base}`.replace(/-$/, '');
}

/** Korte willekeurige staart voor een slug die anders zou botsen. */
function randomSuffix(): string {
  return randomBytes(4).toString('hex');
}

/** Hoe lang de gebruiker heeft om zijn tweede factor in te typen. */
const MFA_TOKEN_TTL_SECONDS = 300;
const EMAIL_VERIFICATION_TTL_HOURS = 48;

export function registerAuthRoutes(app: FastifyInstance, services: Services): void {
  const { config, database, mail, vault, authenticator } = services;

  function issueAccessToken(input: {
    userId: string;
    tenantId: string;
    role: string;
    sessionId: string;
  }): { token: string; expiresIn: number } {
    return {
      token: signAccessToken(
        {
          subject: input.userId,
          tenantId: input.tenantId,
          role: input.role,
          scopes: scopesForRole(input.role),
          sessionId: input.sessionId,
          ttlSeconds: config.accessTokenTtlSeconds,
        },
        config.jwtSecret,
      ),
      expiresIn: config.accessTokenTtlSeconds,
    };
  }

  /**
   * Opent een nieuwe omgeving: bedrijf, eigenaar en een sessie in één keer.
   *
   * Waarom dit géén variant is op `POST /api/auth/users`: die route hangt aan
   * een bestaande tenant en vraagt om een ingelogde beheerder. Hier bestaat er
   * nog niets — geen tenant, geen gebruiker, geen context. Het aanmaken van de
   * tenant is daarom de enige andere plek (naast de e-mail→tenant-vertaling bij
   * inloggen) waar bewust buiten de tenant-context gewerkt wordt.
   *
   * De registratie sluit af met precies hetzelfde antwoord als `login`, zodat
   * de klant na het aanmaken direct binnen is en niet nogmaals hoeft in te
   * loggen met gegevens die hij net zelf heeft ingetypt.
   */
  app.post('/api/auth/register', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const companyName = requireString(body, 'companyName', { maxLength: 200 });
      const email = requireString(body, 'email', { maxLength: 320, pattern: EMAIL_PATTERN });
      const password = requireString(body, 'password', { maxLength: 256 });
      const displayName = optionalString(body, 'displayName', { maxLength: 200 }) ?? email;

      // Het wachtwoordbeleid staat bij het hashen; het hier al toepassen
      // scheelt de klant een mislukte poging na het invullen van alles.
      assertPasswordPolicy(password);

      const taken = await database.withSystem((tx) => emailInUse(tx, email));
      if (taken) {
        throw ApiError.conflict(
          'Dit e-mailadres hoort al bij een omgeving. Log in of gebruik een ander adres.',
        );
      }

      const slug = await database.withSystem(async (tx) => {
        const wanted = slugify(companyName);
        if (!(await slugInUse(tx, wanted))) return wanted;
        // Een tweede "Bakkerij Jansen" mag gewoon bestaan; alleen de slug moet
        // uniek zijn. Eerst netjes doortellen, daarna willekeurig.
        for (let suffix = 2; suffix <= 20; suffix += 1) {
          const candidate = `${wanted.slice(0, 58)}-${suffix}`;
          if (!(await slugInUse(tx, candidate))) return candidate;
        }
        return `${wanted.slice(0, 54)}-${randomSuffix()}`;
      });

      const passwordHash = await hashPassword(password);
      const created = await database.withSystem((tx) =>
        createTenantWithOwner(tx, {
          slug,
          name: companyName,
          ownerEmail: email,
          ownerPasswordHash: passwordHash,
          ownerName: displayName,
        }),
      );

      const refresh = generateRefreshToken();
      const session = await database.withTenant(created.tenant.id, async (tx) => {
        const row = await createSession(tx, {
          tenantId: created.tenant.id,
          userId: created.owner.id,
          refreshTokenHash: refresh.hash,
          ttlSeconds: config.refreshTokenTtlSeconds,
          userAgent: userAgent(request),
          ipAddress: clientIp(request),
        });
        await writeAudit(tx, {
          tenantId: created.tenant.id,
          actorType: 'user',
          actorId: created.owner.id,
          action: 'tenant.register',
          subject: created.tenant.id,
          metadata: { slug, companyName },
          ipAddress: clientIp(request),
        });
        return row;
      });

      const access = issueAccessToken({
        userId: created.owner.id,
        tenantId: created.tenant.id,
        role: created.owner.role,
        sessionId: session.id,
      });

      request.log.info({ tenantId: created.tenant.id, slug }, 'nieuwe omgeving aangemaakt');

      // Verificatiemail meteen mee. Bewust ná het aanmaken en zonder de
      // registratie te laten falen als de verzending mislukt: de klant is dan
      // binnen en kan het later opnieuw aanvragen.
      const verification = generateRefreshToken();
      await database.withTenant(created.tenant.id, (tx) =>
        issueAccountToken(tx, {
          tenantId: created.tenant.id,
          userId: created.owner.id,
          purpose: 'email_verification',
          tokenHash: verification.hash,
          expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000),
          requestedIp: clientIp(request),
        }),
      );
      await mail.deliver({
        tenantId: created.tenant.id,
        to: created.owner.email,
        message: emailVerificationEmail({
          name: displayName,
          url: `${config.dashboardUrl}/e-mail-bevestigen?token=${encodeURIComponent(verification.token)}`,
          expiresHours: EMAIL_VERIFICATION_TTL_HOURS,
        }),
      });

      zetRefreshCookie(reply, config, refresh.token);
      return reply.code(201).send({
        accessToken: access.token,
        expiresIn: access.expiresIn,
        refreshExpiresIn: config.refreshTokenTtlSeconds,
        user: { id: created.owner.id, email: created.owner.email, role: created.owner.role },
        tenant: { id: created.tenant.id, slug: created.tenant.slug, name: created.tenant.name },
      });
    },
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const email = requireString(body, 'email', { maxLength: 320 });
      const password = requireString(body, 'password', { maxLength: 256 });

      // Eén platform-brede lookup: e-mail → tenant. Alle vervolgstappen
      // draaien binnen de tenant-context.
      const login = await database.withSystem((tx) => findLoginByEmail(tx, email));

      if (login === undefined) {
        // Even lang wachten als een echte verificatie, zodat het antwoord niet
        // verraadt of het adres bestaat.
        await verifyPassword(password, 'scrypt$16384$8$1$AAAA$AAAA');
        authEvents.inc({ event: 'failed' });
        throw ApiError.unauthorized('E-mailadres of wachtwoord klopt niet');
      }

      if (login.locked_until !== null && login.locked_until.getTime() > Date.now()) {
        throw new ApiError(429, 'account_locked', 'Te veel mislukte pogingen. Probeer het later opnieuw.');
      }

      const correct = await verifyPassword(password, login.password_hash);
      if (!correct) {
        await database.withTenant(login.tenant_id, (tx) =>
          registerFailedLogin(tx, login.id, config.maxFailedLogins, config.loginLockMinutes),
        );
        authEvents.inc({ event: 'failed' });
        throw ApiError.unauthorized('E-mailadres of wachtwoord klopt niet');
      }
      if (login.status !== 'active') throw ApiError.forbidden('Dit account is gedeactiveerd');
      if (login.tenant_status !== 'active') throw ApiError.forbidden('Deze omgeving is opgeschort');

      /**
       * Tweede factor: het wachtwoord klopt, maar dat is niet genoeg.
       *
       * Er komt hier bewust géén sessie en géén access-token. Wat de gebruiker
       * krijgt is een tussentoken met een eigen publiek, vijf minuten geldig,
       * waarmee hij precies één ding kan: `/api/auth/login/totp` aanroepen.
       */
      const security = await database.withTenant(login.tenant_id, (tx) => getUserSecurity(tx, login.id));
      if (security !== undefined && security.totp_confirmed_at !== null && security.totp_secret_box !== null) {
        authEvents.inc({ event: 'mfa_challenged' });
        return reply.code(200).send({
          mfaRequired: true,
          mfaToken: signAccessToken(
            {
              subject: login.id,
              tenantId: login.tenant_id,
              role: 'mfa',
              scopes: [],
              ttlSeconds: MFA_TOKEN_TTL_SECONDS,
              audience: MFA_AUDIENCE,
            },
            config.jwtSecret,
          ),
          expiresIn: MFA_TOKEN_TTL_SECONDS,
        });
      }

      const refresh = generateRefreshToken();
      const result = await database.withTenant(login.tenant_id, async (tx) => {
        await registerSuccessfulLogin(tx, login.id);
        const session = await createSession(tx, {
          tenantId: login.tenant_id,
          userId: login.id,
          refreshTokenHash: refresh.hash,
          ttlSeconds: config.refreshTokenTtlSeconds,
          userAgent: userAgent(request),
          ipAddress: clientIp(request),
        });
        const tenant = await getTenant(tx, login.tenant_id);
        authEvents.inc({ event: 'success' });
        await writeAudit(tx, {
          tenantId: login.tenant_id,
          actorType: 'user',
          actorId: login.id,
          action: 'auth.login',
          subject: session.id,
          ipAddress: clientIp(request),
        });
        return { session, tenant };
      });

      const access = issueAccessToken({
        userId: login.id,
        tenantId: login.tenant_id,
        role: login.role,
        sessionId: result.session.id,
      });

      zetRefreshCookie(reply, config, refresh.token);
      return reply.code(200).send({
        accessToken: access.token,
        expiresIn: access.expiresIn,
        refreshExpiresIn: config.refreshTokenTtlSeconds,
        user: { id: login.id, email: login.email, role: login.role },
        tenant:
          result.tenant === undefined
            ? null
            : { id: result.tenant.id, slug: result.tenant.slug, name: result.tenant.name },
      });
    },
  });

  /**
   * De tweede stap: de code uit de authenticator, of een herstelcode.
   *
   * Een mislukte poging telt mee in dezelfde teller als een fout wachtwoord.
   * Zonder dat zou iemand die het wachtwoord al heeft, ongelimiteerd zes cijfers
   * mogen raden — een miljoen mogelijkheden is niets als je mag blijven proberen.
   */
  app.post('/api/auth/login/totp', {
    config: { rateLimit: { max: config.authRateLimitPerMinute, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const body = asObject(request.body);
      const mfaToken = requireString(body, 'mfaToken', { maxLength: 2048 });
      const code = requireString(body, 'code', { maxLength: 32 });

      let claims;
      try {
        claims = verifyAccessToken(mfaToken, config.jwtSecret, { audience: MFA_AUDIENCE });
      } catch {
        throw ApiError.unauthorized('Deze inlogpoging is verlopen. Begin opnieuw.');
      }

      const outcome = await database.withTenant(claims.tid, async (tx) => {
        const security = await getUserSecurity(tx, claims.sub);
        if (security === undefined || security.status !== 'active') {
          throw ApiError.forbidden('Dit account is gedeactiveerd');
        }
        if (security.totp_confirmed_at === null || security.totp_secret_box === null) {
          throw ApiError.conflict('Voor dit account staat geen tweefactorauthenticatie aan');
        }

        const secret = vault.decrypt(security.totp_secret_box, vaultAad(claims.tid, 'totp', claims.sub));
        const verification = verifyTotp(secret, code, {
          lastCounter: security.totp_last_counter === null ? null : Number(security.totp_last_counter),
        });

        if (verification.valid && verification.counter !== null) {
          await recordTotpCounter(tx, claims.sub, verification.counter);
          return { ok: true as const, viaRecovery: false, security };
        }

        // Geen geldige code: misschien een herstelcode. Die zijn eenmalig.
        const usedRecovery = await consumeRecoveryCode(tx, claims.sub, hashSecret(normalizeRecoveryCode(code)));
        if (usedRecovery) return { ok: true as const, viaRecovery: true, security };

        await registerFailedLogin(tx, claims.sub, config.maxFailedLogins, config.loginLockMinutes);
        authEvents.inc({ event: 'mfa_failed' });
        return { ok: false as const, reason: verification.reason ?? 'De code klopt niet' };
      });

      if (!outcome.ok) throw ApiError.unauthorized(outcome.reason);
      authEvents.inc({ event: outcome.viaRecovery ? 'recovery_code_used' : 'mfa_success' });

      const refresh = generateRefreshToken();
      const result = await database.withTenant(claims.tid, async (tx) => {
        await registerSuccessfulLogin(tx, claims.sub);
        const session = await createSession(tx, {
          tenantId: claims.tid,
          userId: claims.sub,
          refreshTokenHash: refresh.hash,
          ttlSeconds: config.refreshTokenTtlSeconds,
          userAgent: userAgent(request),
          ipAddress: clientIp(request),
        });
        const tenant = await getTenant(tx, claims.tid);
        await writeAudit(tx, {
          tenantId: claims.tid,
          actorType: 'user',
          actorId: claims.sub,
          action: outcome.viaRecovery ? 'auth.login_recovery_code' : 'auth.login_totp',
          subject: session.id,
          ipAddress: clientIp(request),
        });
        return { session, tenant };
      });

      const access = issueAccessToken({
        userId: claims.sub,
        tenantId: claims.tid,
        role: outcome.security.role,
        sessionId: result.session.id,
      });

      zetRefreshCookie(reply, config, refresh.token);
      return reply.code(200).send({
        accessToken: access.token,
        expiresIn: access.expiresIn,
        refreshExpiresIn: config.refreshTokenTtlSeconds,
        usedRecoveryCode: outcome.viaRecovery,
        user: { id: claims.sub, email: outcome.security.email, role: outcome.security.role },
        tenant:
          result.tenant === undefined
            ? null
            : { id: result.tenant.id, slug: result.tenant.slug, name: result.tenant.name },
      });
    },
  });

  app.post('/api/auth/refresh', {
    config: { rateLimit: { max: config.authRateLimitPerMinute * 3, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      /**
       * CSRF, en waarom hier.
       *
       * Sinds de token in een cookie zit, stuurt de browser hem vanzelf mee —
       * ook wanneer een vreemde pagina dit endpoint aanroept. De nieuwe
       * access-token kan die pagina niet lezen (CORS), maar de verversing
       * **roteert** wel: het echte tabblad biedt daarna een ingeleverde token
       * aan, de diefstaldetectie slaat toe, en alle sessies van de gebruiker
       * gaan eruit. Zonder deze controle kan iedere website de gebruiker
       * uitloggen.
       *
       * De afweging tussen een origin-controle en een double-submit-token staat
       * bij `refreshCookie.ts` en in DEC-029.
       */
      if (!origineIsToegestaan(request, config)) {
        throw ApiError.forbidden('Dit verzoek komt niet van een bekende pagina');
      }

      const presented = leesRefreshCookie(request);
      if (presented === undefined) throw ApiError.unauthorized('Geen refresh-token meegestuurd');
      const hash = hashSecret(presented);

      // De refresh-token wijst zelf de tenant aan; die lookup kan niet binnen
      // een tenant-context omdat we die nog niet kennen.
      const session = await database.withSystem((tx) => findSessionByRefreshHash(tx, hash));
      if (session === undefined) {
        // Het cookie meteen weg. Anders blijft de browser bij elke poging
        // dezelfde dode token aanbieden en ziet de gebruiker een fout die hij
        // niet kan wegklikken.
        wisRefreshCookie(reply, config);
        throw ApiError.unauthorized('Onbekende refresh-token');
      }

      if (session.revoked_at !== null) {
        // Hergebruik van een ingeleverde token: alles van deze gebruiker eruit.
        const revoked = await database.withTenant(session.tenant_id, async (tx) => {
          const count = await revokeAllSessionsForUser(tx, session.user_id);
          await writeAudit(tx, {
            tenantId: session.tenant_id,
            actorType: 'system',
            actorId: null,
            action: 'auth.refresh_reuse_detected',
            subject: session.user_id,
            metadata: { revokedSessions: count },
            ipAddress: clientIp(request),
          });
          return count;
        });
        request.log.warn({ userId: session.user_id, revoked }, 'hergebruik van refresh-token gedetecteerd');
        wisRefreshCookie(reply, config);
        throw ApiError.unauthorized('Deze sessie is beëindigd. Log opnieuw in.');
      }

      // Bij elke definitieve afwijzing gaat het cookie weg: een token die nooit
      // meer werkt, hoort niet bij elke pagina-lading opnieuw aangeboden te
      // worden.
      if (session.expires_at.getTime() <= Date.now()) {
        wisRefreshCookie(reply, config);
        throw ApiError.unauthorized('Refresh-token is verlopen');
      }
      if (session.user_status !== 'active') {
        wisRefreshCookie(reply, config);
        throw ApiError.forbidden('Dit account is gedeactiveerd');
      }

      const next = generateRefreshToken();
      const created = await database.withTenant(session.tenant_id, async (tx) => {
        const fresh = await createSession(tx, {
          tenantId: session.tenant_id,
          userId: session.user_id,
          refreshTokenHash: next.hash,
          ttlSeconds: config.refreshTokenTtlSeconds,
          userAgent: userAgent(request),
          ipAddress: clientIp(request),
        });
        await rotateSession(tx, session.id, fresh.id);
        return fresh;
      });

      const access = issueAccessToken({
        userId: session.user_id,
        tenantId: session.tenant_id,
        role: session.role,
        sessionId: created.id,
      });

      zetRefreshCookie(reply, config, next.token);
      return reply.send({
        accessToken: access.token,
        expiresIn: access.expiresIn,
        refreshExpiresIn: config.refreshTokenTtlSeconds,
      });
    },
  });

  app.post('/api/auth/logout', {
    preHandler: requireAuth(authenticator),
    handler: async (request, reply) => {
      const auth = authOf(request);
      if (auth.sessionId !== undefined) {
        await database.withTenant(auth.tenantId, async (tx) => {
          await revokeSession(tx, auth.sessionId as string);
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: 'user',
            actorId: auth.actorId,
            action: 'auth.logout',
            subject: auth.sessionId ?? null,
            ipAddress: clientIp(request),
          });
        });
      }
      wisRefreshCookie(reply, config);
      return reply.code(204).send();
    },
  });

  app.get('/api/auth/me', {
    preHandler: requireAuth(authenticator),
    handler: async (request) => {
      const auth = authOf(request);
      return database.withTenant(auth.tenantId, async (tx) => {
        const tenant = await getTenant(tx, auth.tenantId);
        const user = auth.actorType === 'user' ? await getUser(tx, auth.actorId) : undefined;
        return {
          actorType: auth.actorType,
          role: auth.role,
          scopes: auth.scopes,
          user:
            user === undefined
              ? null
              : { id: user.id, email: user.email, displayName: user.display_name, role: user.role },
          tenant: tenant === undefined ? null : { id: tenant.id, slug: tenant.slug, name: tenant.name },
        };
      });
    },
  });

  /**
   * De naam van de omgeving wijzigen.
   *
   * Alleen de naam: de slug staat in adressen en in verwijzingen die klanten al
   * hebben, en die mee laten bewegen met een naamswijziging breekt links zonder
   * dat iemand het merkt.
   */
  app.patch('/api/auth/tenant', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      const name = requireString(asObject(request.body), 'name', { maxLength: 120 });

      const tenant = await database.withTenant(auth.tenantId, async (tx) => {
        const updated = await updateTenantName(tx, auth.tenantId, name);
        if (updated === undefined) return undefined;
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: auth.actorType,
          actorId: auth.actorId,
          action: 'tenant.rename',
          subject: auth.tenantId,
          metadata: { name },
        });
        return updated;
      });
      if (tenant === undefined) throw ApiError.notFound('Omgeving bestaat niet');

      return { id: tenant.id, slug: tenant.slug, name: tenant.name };
    },
  });

  app.get('/api/auth/users', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      const users = await database.withTenant(auth.tenantId, (tx) => listUsers(tx));
      return users.map((user) => ({
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        role: user.role,
        status: user.status,
        lastLoginAt: user.last_login_at,
      }));
    },
  });

  app.post('/api/auth/users', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const email = requireString(body, 'email', { maxLength: 320, pattern: /^[^@\s]+@[^@\s]+\.[^@\s]+$/ });
      const password = requireString(body, 'password', { maxLength: 256 });
      const displayName = optionalString(body, 'displayName', { maxLength: 200 }) ?? email;
      const role = optionalString(body, 'role') ?? 'member';
      if (!['admin', 'member', 'viewer'].includes(role)) {
        throw ApiError.badRequest('role moet admin, member of viewer zijn');
      }

      const passwordHash = await hashPassword(password);
      const user = await database.withTenant(auth.tenantId, async (tx) => {
        const created = await createUser(tx, {
          tenantId: auth.tenantId,
          email,
          passwordHash,
          displayName,
          role,
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'user',
          actorId: auth.actorId,
          action: 'user.create',
          subject: created.id,
          metadata: { role },
        });
        return created;
      });

      return reply.code(201).send({ id: user.id, email: user.email, role: user.role });
    },
  });

  /* ------------------------------- API-sleutels ------------------------------ */

  app.get('/api/auth/api-keys', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request) => {
      const auth = authOf(request);
      const keys = await database.withTenant(auth.tenantId, (tx) => listApiKeys(tx));
      return keys.map((key) => ({
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        createdAt: key.created_at,
        lastUsedAt: key.last_used_at,
        expiresAt: key.expires_at,
        revokedAt: key.revoked_at,
      }));
    },
  });

  app.post('/api/auth/api-keys', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const body = asObject(request.body);
      const name = requireString(body, 'name', { maxLength: 120 });
      const requested = optionalStringArray(body, 'scopes') ?? ['workflows:read', 'executions:read'];
      const invalid = requested.filter((scope) => !(ALL_SCOPES as readonly string[]).includes(scope));
      if (invalid.length > 0) {
        throw ApiError.badRequest(`Onbekende rechten: ${invalid.join(', ')}`);
      }
      const days = optionalNumber(body, 'expiresInDays', { min: 1, max: 3650 });
      const expiresAt = days === undefined ? null : new Date(Date.now() + days * 86_400_000);

      const generated = generateApiKey();
      const stored = await database.withTenant(auth.tenantId, async (tx) => {
        const row = await createApiKey(tx, {
          tenantId: auth.tenantId,
          name,
          prefix: generated.prefix,
          keyHash: generated.hash,
          scopes: requested as readonly Scope[],
          createdBy: auth.actorId,
          expiresAt,
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          actorType: 'user',
          actorId: auth.actorId,
          action: 'api_key.create',
          subject: row.id,
          metadata: { name, scopes: requested },
        });
        return row;
      });

      return reply.code(201).send({
        id: stored.id,
        name: stored.name,
        prefix: stored.prefix,
        scopes: stored.scopes,
        expiresAt: stored.expires_at,
        // De enige keer dat de sleutel volledig zichtbaar is.
        token: generated.token,
      });
    },
  });

  app.delete('/api/auth/api-keys/:id', {
    preHandler: requireRole(authenticator, 'admin'),
    handler: async (request, reply) => {
      const auth = authOf(request);
      const id = requireUuid((request.params as { id?: unknown }).id, 'API-sleutel-id');
      const revoked = await database.withTenant(auth.tenantId, async (tx) => {
        const ok = await revokeApiKey(tx, id);
        if (ok) {
          await writeAudit(tx, {
            tenantId: auth.tenantId,
            actorType: 'user',
            actorId: auth.actorId,
            action: 'api_key.revoke',
            subject: id,
          });
        }
        return ok;
      });
      if (!revoked) throw ApiError.notFound('API-sleutel bestaat niet of is al ingetrokken');
      return reply.code(204).send();
    },
  });
}
