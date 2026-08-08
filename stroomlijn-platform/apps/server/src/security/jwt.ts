import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * JWT (HS256) voor de access-tokens van het Control Plane.
 *
 * Access-tokens zijn kortlevend en dragen de tenant mee, zodat elke request
 * zonder databaselookup weet in welke context hij draait. Het langlevende deel
 * — de refresh-token — is bewust géén JWT maar een ondoorzichtig geheim in de
 * database, zodat intrekken direct werkt.
 *
 * De verificatie controleert de handtekening vóór het lezen van de claims, en
 * weigert elk `alg` dat niet HS256 is. Dat sluit de klassieke `alg: none`- en
 * algoritme-verwisselingsaanvallen uit.
 */

export interface AccessTokenClaims {
  /** Gebruiker-id, of het API-sleutel-id bij machine-tot-machine-verkeer. */
  readonly sub: string;
  readonly tid: string;
  readonly role: string;
  readonly scopes: readonly string[];
  /** Sessie-id; ontbreekt bij API-sleutels. */
  readonly sid?: string;
  readonly iss: string;
  readonly aud: string;
  readonly iat: number;
  readonly exp: number;
  readonly jti: string;
}

export class JwtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JwtError';
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export interface SignAccessTokenInput {
  readonly subject: string;
  readonly tenantId: string;
  readonly role: string;
  readonly scopes: readonly string[];
  readonly sessionId?: string;
  readonly ttlSeconds: number;
  readonly issuer?: string;
  readonly audience?: string;
  readonly now?: number;
}

export const DEFAULT_ISSUER = 'stroomlijn-control-plane';
export const DEFAULT_AUDIENCE = 'stroomlijn-dashboard';

/**
 * Publiek van het tussentoken tussen wachtwoord en tweefactorcode.
 *
 * Bewust een ander publiek dan een gewone access-token. `verifyAccessToken`
 * controleert `aud`, dus dit token wordt overal in de API geweigerd behalve op
 * de route die de tweede factor afhandelt. Zonder dat onderscheid zou "het
 * wachtwoord klopte" al genoeg zijn om binnen te komen — en dan is 2FA een
 * formaliteit in plaats van een grendel.
 */
export const MFA_AUDIENCE = 'stroomlijn-mfa';

export function signAccessToken(input: SignAccessTokenInput, secret: string): string {
  const issuedAt = Math.floor((input.now ?? Date.now()) / 1000);
  const claims: AccessTokenClaims = {
    sub: input.subject,
    tid: input.tenantId,
    role: input.role,
    scopes: input.scopes,
    ...(input.sessionId === undefined ? {} : { sid: input.sessionId }),
    iss: input.issuer ?? DEFAULT_ISSUER,
    aud: input.audience ?? DEFAULT_AUDIENCE,
    iat: issuedAt,
    exp: issuedAt + input.ttlSeconds,
    jti: randomUUID(),
  };

  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify(claims));
  return `${header}.${body}.${sign(`${header}.${body}`, secret)}`;
}

export interface VerifyOptions {
  readonly issuer?: string;
  readonly audience?: string;
  readonly now?: number;
  /** Speling voor klokverschil tussen instanties. */
  readonly clockToleranceSeconds?: number;
}

export function verifyAccessToken(token: string, secret: string, options: VerifyOptions = {}): AccessTokenClaims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new JwtError('Token heeft niet het vorm header.payload.signature');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const expected = Buffer.from(sign(`${headerPart}.${payloadPart}`, secret), 'utf8');
  const actual = Buffer.from(signaturePart, 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new JwtError('Handtekening klopt niet');
  }

  const header = parseJson(headerPart, 'header');
  if (header['alg'] !== 'HS256') throw new JwtError(`Algoritme "${String(header['alg'])}" wordt niet geaccepteerd`);

  const payload = parseJson(payloadPart, 'payload');
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const tolerance = options.clockToleranceSeconds ?? 5;

  const exp = numberClaim(payload, 'exp');
  if (now > exp + tolerance) throw new JwtError('Token is verlopen');
  const iat = numberClaim(payload, 'iat');
  if (iat > now + tolerance + 60) throw new JwtError('Token komt uit de toekomst');

  const issuer = options.issuer ?? DEFAULT_ISSUER;
  if (payload['iss'] !== issuer) throw new JwtError('Onverwachte uitgever');
  const audience = options.audience ?? DEFAULT_AUDIENCE;
  if (payload['aud'] !== audience) throw new JwtError('Onverwacht publiek');

  const scopes = payload['scopes'];
  const claims: AccessTokenClaims = {
    sub: stringClaim(payload, 'sub'),
    tid: stringClaim(payload, 'tid'),
    role: stringClaim(payload, 'role'),
    scopes: Array.isArray(scopes) ? scopes.filter((scope): scope is string => typeof scope === 'string') : [],
    ...(typeof payload['sid'] === 'string' ? { sid: payload['sid'] } : {}),
    iss: issuer,
    aud: audience,
    iat,
    exp,
    jti: stringClaim(payload, 'jti'),
  };
  return claims;
}

function parseJson(part: string, what: string): Record<string, unknown> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
  } catch {
    throw new JwtError(`Token-${what} is geen geldige JSON`);
  }
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
    throw new JwtError(`Token-${what} is geen object`);
  }
  return decoded as Record<string, unknown>;
}

function stringClaim(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string' || value === '') throw new JwtError(`Claim "${key}" ontbreekt`);
  return value;
}

function numberClaim(payload: Record<string, unknown>, key: string): number {
  const value = payload[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new JwtError(`Claim "${key}" ontbreekt`);
  return value;
}
