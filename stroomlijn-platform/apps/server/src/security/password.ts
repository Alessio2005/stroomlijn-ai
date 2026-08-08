import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Wachtwoordopslag met scrypt (RFC 7914) uit de Node-standaardbibliotheek —
 * geheugenhard, en geen extra afhankelijkheid in de vertrouwensketen.
 *
 * Opslagformaat: `scrypt$N$r$p$saltB64$hashB64`. De parameters staan ín de hash,
 * zodat ze later verhoogd kunnen worden zonder bestaande wachtwoorden ongeldig
 * te maken: oude hashes blijven verifieerbaar met hun eigen parameters.
 */

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

export interface ScryptParameters {
  readonly N: number;
  readonly r: number;
  readonly p: number;
}

/** OWASP-richtlijn voor scrypt: N=2^17, r=8, p=1. */
export const DEFAULT_SCRYPT_PARAMETERS: ScryptParameters = { N: 131_072, r: 8, p: 1 };

const KEY_LENGTH = 64;

function maxmemFor(parameters: ScryptParameters): number {
  // Node's standaardlimiet (32 MB) is te krap voor N=2^17; ruim schatten.
  return 256 * parameters.N * parameters.r * 2;
}

export async function hashPassword(
  password: string,
  parameters: ScryptParameters = DEFAULT_SCRYPT_PARAMETERS,
): Promise<string> {
  assertPasswordPolicy(password);
  const salt = randomBytes(16);
  const derived = await scryptAsync(password.normalize('NFKC'), salt, KEY_LENGTH, {
    ...parameters,
    maxmem: maxmemFor(parameters),
  });
  return [
    'scrypt',
    parameters.N,
    parameters.r,
    parameters.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (salt.length === 0 || expected.length === 0) return false;

  const derived = await scryptAsync(password.normalize('NFKC'), salt, expected.length, {
    N,
    r,
    p,
    maxmem: maxmemFor({ N, r, p }),
  });
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export class PasswordPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PasswordPolicyError';
  }
}

/**
 * Lengte boven samenstelling: een lange passphrase is sterker dan "P@ss1!".
 * Twaalf tekens is de ondergrens; de bovengrens houdt scrypt-werk begrensd.
 */
export function assertPasswordPolicy(password: string): void {
  if (password.length < 12) {
    throw new PasswordPolicyError('Wachtwoord moet minstens 12 tekens lang zijn');
  }
  if (password.length > 256) {
    throw new PasswordPolicyError('Wachtwoord mag hoogstens 256 tekens lang zijn');
  }
  if (password.trim() === '') {
    throw new PasswordPolicyError('Wachtwoord mag niet alleen uit spaties bestaan');
  }
}
