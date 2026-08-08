import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { Database } from '../db/pool.js';
import { ApiError } from '../http/errors.js';
import { JwtError, verifyAccessToken } from '../security/jwt.js';
import { parseApiKey } from '../security/tokens.js';
import { secretsEqual } from '../security/vault.js';
import { findApiKeyByPrefix, isSessionActive, touchApiKey } from '../repositories/identity.js';

/**
 * Authenticatie van elke aanvraag.
 *
 * Twee soorten afzenders, allebei met een harde tenant-binding:
 *
 *  - **Gebruikers** met een kortlevend JWT. De tenant staat in de claim `tid`,
 *    die door de handtekening beschermd wordt. Bij elke aanvraag wordt ook de
 *    sessie gecontroleerd: uitloggen of intrekken werkt daardoor direct, en niet
 *    pas als het token vanzelf verloopt.
 *  - **API-sleutels** voor machine-tot-machine. Het niet-geheime voorvoegsel is
 *    de opzoeksleutel; de rest wordt constant-time vergeleken.
 *
 * De tenant komt nooit uit een header, query of body die de client kan kiezen.
 */

export type ActorType = 'user' | 'api_key';

export interface AuthContext {
  readonly tenantId: string;
  readonly actorType: ActorType;
  readonly actorId: string;
  readonly role: string;
  readonly scopes: readonly string[];
  readonly sessionId: string | undefined;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/** Rollen, van veel naar weinig rechten. */
const ROLE_RANK: Readonly<Record<string, number>> = {
  owner: 4,
  admin: 3,
  member: 2,
  viewer: 1,
};

export const ALL_SCOPES = [
  'workflows:read',
  'workflows:write',
  'executions:read',
  'executions:write',
  'credentials:read',
  'credentials:write',
  'approvals:read',
  'approvals:write',
  'webhooks:manage',
  'audit:read',
] as const;

export type Scope = (typeof ALL_SCOPES)[number];

/** Rolgebonden rechten voor ingelogde gebruikers. */
export function scopesForRole(role: string): readonly Scope[] {
  switch (role) {
    case 'owner':
    case 'admin':
      return [...ALL_SCOPES];
    case 'member':
      return [
        'workflows:read',
        'workflows:write',
        'executions:read',
        'executions:write',
        'approvals:read',
        'approvals:write',
        'credentials:read',
      ];
    default:
      return ['workflows:read', 'executions:read', 'approvals:read'];
  }
}

function bearerToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1];
}

export interface AuthenticatorOptions {
  readonly config: Config;
  readonly database: Database;
}

export class Authenticator {
  constructor(private readonly options: AuthenticatorOptions) {}

  /**
   * Vertaalt de aanvraag naar een `AuthContext`, of gooit 401. Geeft nooit
   * onderscheid tussen "token bestaat niet" en "token is verlopen" — dat is
   * gratis informatie voor een aanvaller.
   */
  async authenticate(request: FastifyRequest): Promise<AuthContext> {
    const token = bearerToken(request);
    if (token === undefined) {
      throw ApiError.unauthorized('Geen Bearer-token meegestuurd');
    }

    const apiKey = parseApiKey(token);
    if (apiKey !== undefined) return this.authenticateApiKey(apiKey.prefix, apiKey.hash);
    return this.authenticateJwt(token);
  }

  private async authenticateJwt(token: string): Promise<AuthContext> {
    let claims;
    try {
      claims = verifyAccessToken(token, this.options.config.jwtSecret);
    } catch (error) {
      if (error instanceof JwtError) throw ApiError.unauthorized('Token is ongeldig of verlopen');
      throw error;
    }

    if (claims.sid !== undefined) {
      const active = await this.options.database.withTenant(claims.tid, (tx) =>
        isSessionActive(tx, claims.sid as string),
      );
      if (!active) throw ApiError.unauthorized('Sessie is beëindigd; log opnieuw in');
    }

    return {
      tenantId: claims.tid,
      actorType: 'user',
      actorId: claims.sub,
      role: claims.role,
      scopes: claims.scopes,
      sessionId: claims.sid,
    };
  }

  private async authenticateApiKey(prefix: string, hash: string): Promise<AuthContext> {
    // Het voorvoegsel is niet geheim en bepaalt zelf de tenant; deze lookup
    // draait daarom over de systeempool.
    const row = await this.options.database.withSystem((tx) => findApiKeyByPrefix(tx, prefix));
    if (row === undefined || !secretsEqual(row.key_hash, hash)) {
      throw ApiError.unauthorized('API-sleutel is onbekend');
    }
    if (row.revoked_at !== null) throw ApiError.unauthorized('API-sleutel is ingetrokken');
    if (row.expires_at !== null && row.expires_at.getTime() < Date.now()) {
      throw ApiError.unauthorized('API-sleutel is verlopen');
    }
    if (row.tenant_status !== 'active') throw ApiError.forbidden('Deze omgeving is opgeschort');

    await this.options.database.withTenant(row.tenant_id, (tx) => touchApiKey(tx, row.id));

    return {
      tenantId: row.tenant_id,
      actorType: 'api_key',
      actorId: row.id,
      role: 'api_key',
      scopes: row.scopes,
      sessionId: undefined,
    };
  }
}

/** Haalt de context op nadat `requireAuth` gedraaid heeft. */
export function authOf(request: FastifyRequest): AuthContext {
  const auth = request.auth;
  if (auth === undefined) throw ApiError.unauthorized();
  return auth;
}

export type PreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

export function requireAuth(authenticator: Authenticator, ...required: readonly Scope[]): PreHandler {
  return async (request) => {
    const auth = await authenticator.authenticate(request);
    for (const scope of required) {
      if (!auth.scopes.includes(scope)) {
        throw ApiError.forbidden(`Deze actie vereist het recht "${scope}"`);
      }
    }
    request.auth = auth;
  };
}

/** Extra drempel voor beheerhandelingen; API-sleutels komen hier niet doorheen. */
export function requireRole(authenticator: Authenticator, minimum: 'owner' | 'admin'): PreHandler {
  return async (request) => {
    const auth = request.auth ?? (await authenticator.authenticate(request));
    request.auth = auth;
    if (auth.actorType !== 'user') {
      throw ApiError.forbidden('Deze actie kan alleen door een ingelogde beheerder worden uitgevoerd');
    }
    const rank = ROLE_RANK[auth.role] ?? 0;
    if (rank < (ROLE_RANK[minimum] ?? 99)) {
      throw ApiError.forbidden(`Deze actie vereist minstens de rol "${minimum}"`);
    }
  };
}
