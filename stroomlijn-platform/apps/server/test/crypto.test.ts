import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ISSUER, JwtError, signAccessToken, verifyAccessToken } from '../src/security/jwt.js';
import { assertPasswordPolicy, hashPassword, verifyPassword } from '../src/security/password.js';
import { generateApiKey, generateRefreshToken, hashSecret, parseApiKey } from '../src/security/tokens.js';
import { CredentialVault, VaultError, secretsEqual, vaultAad } from '../src/security/vault.js';

const KEY = randomBytes(32);
const SECRET = 'a'.repeat(48);

describe('CredentialVault — AES-256-GCM', () => {
  const vault = new CredentialVault(KEY);

  it('houdt het opslagformaat iv.tag.ciphertext aan', () => {
    const box = vault.encrypt('gevoelige waarde');
    const parts = box.split('.');
    expect(parts).toHaveLength(3);
    expect(Buffer.from(parts[0] as string, 'base64')).toHaveLength(12);
    expect(Buffer.from(parts[1] as string, 'base64')).toHaveLength(16);
  });

  it('ontsleutelt wat het versleutelde', () => {
    const box = vault.encrypt('refresh-token-abc');
    expect(vault.decrypt(box)).toBe('refresh-token-abc');
  });

  it('gebruikt per geheim een nieuwe nonce', () => {
    const first = vault.encrypt('zelfde waarde');
    const second = vault.encrypt('zelfde waarde');
    expect(first).not.toBe(second);
    expect(first.split('.')[0]).not.toBe(second.split('.')[0]);
  });

  it('merkt manipulatie van de ciphertext op', () => {
    const box = vault.encrypt('bedrag: 10.00');
    const [iv, tag, data] = box.split('.') as [string, string, string];
    const flipped = Buffer.from(data, 'base64');
    if (flipped[0] !== undefined) flipped[0] ^= 0xff;
    expect(() => vault.decrypt(`${iv}.${tag}.${flipped.toString('base64')}`)).toThrowError(VaultError);
  });

  it('weigert een doos met een verkeerde IV-lengte', () => {
    const box = vault.encrypt('x');
    const [, tag, data] = box.split('.') as [string, string, string];
    expect(() => vault.decrypt(`${randomBytes(8).toString('base64')}.${tag}.${data}`)).toThrowError(/IV moet 12 bytes/);
  });

  it('opent een doos niet met een andere master key', () => {
    const other = new CredentialVault(randomBytes(32));
    expect(() => other.decrypt(vault.encrypt('geheim'))).toThrowError(VaultError);
  });

  it('bindt een geheim aan zijn tenant via de meegetekende context', () => {
    const tenantA = '11111111-1111-1111-1111-111111111111';
    const tenantB = '22222222-2222-2222-2222-222222222222';
    const box = vault.encrypt('token-van-a', vaultAad(tenantA, 'oauth-access', 'moneybird'));

    expect(vault.decrypt(box, vaultAad(tenantA, 'oauth-access', 'moneybird'))).toBe('token-van-a');
    // Dezelfde doos in de rij van een andere tenant is onbruikbaar.
    expect(() => vault.decrypt(box, vaultAad(tenantB, 'oauth-access', 'moneybird'))).toThrowError(VaultError);
    // En ook voor een ander doel binnen dezelfde tenant.
    expect(() => vault.decrypt(box, vaultAad(tenantA, 'credential', 'moneybird'))).toThrowError(VaultError);
  });

  it('kan een geheim naar een nieuwe sleutel omzetten', () => {
    const next = new CredentialVault(randomBytes(32));
    const box = vault.encrypt('roteer mij');
    const rotated = vault.rotate(box, next);
    expect(next.decrypt(rotated)).toBe('roteer mij');
  });

  it('weigert een master key van de verkeerde lengte', () => {
    expect(() => new CredentialVault(randomBytes(16))).toThrowError(/32 bytes/);
  });
});

describe('Wachtwoorden', () => {
  it('verifieert een correct wachtwoord', async () => {
    const hash = await hashPassword('een-heel-lang-wachtwoord', { N: 16_384, r: 8, p: 1 });
    await expect(verifyPassword('een-heel-lang-wachtwoord', hash)).resolves.toBe(true);
  });

  it('wijst een verkeerd wachtwoord af', async () => {
    const hash = await hashPassword('een-heel-lang-wachtwoord', { N: 16_384, r: 8, p: 1 });
    await expect(verifyPassword('een-ander-lang-wachtwoord', hash)).resolves.toBe(false);
  });

  it('bewaart de parameters in de hash, zodat ze later verhoogd kunnen worden', async () => {
    const hash = await hashPassword('een-heel-lang-wachtwoord', { N: 16_384, r: 8, p: 1 });
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    // Een hash met andere parameters blijft verifieerbaar.
    const stronger = await hashPassword('een-heel-lang-wachtwoord', { N: 32_768, r: 8, p: 1 });
    await expect(verifyPassword('een-heel-lang-wachtwoord', stronger)).resolves.toBe(true);
  });

  it('geeft false in plaats van een fout bij een onleesbare hash', async () => {
    await expect(verifyPassword('wachtwoord', 'geen-geldige-hash')).resolves.toBe(false);
    await expect(verifyPassword('wachtwoord', 'bcrypt$1$2$3$4$5')).resolves.toBe(false);
  });

  it('handhaaft een minimumlengte', () => {
    expect(() => assertPasswordPolicy('kort')).toThrowError(/12 tekens/);
    expect(() => assertPasswordPolicy('a'.repeat(300))).toThrowError(/256 tekens/);
  });
});

describe('JWT', () => {
  const claims = {
    subject: 'user-1',
    tenantId: '33333333-3333-3333-3333-333333333333',
    role: 'admin',
    scopes: ['workflows:read'],
    sessionId: 'sess-1',
    ttlSeconds: 900,
  };

  it('tekent en verifieert een token', () => {
    const token = signAccessToken(claims, SECRET);
    const verified = verifyAccessToken(token, SECRET);
    expect(verified.sub).toBe('user-1');
    expect(verified.tid).toBe(claims.tenantId);
    expect(verified.sid).toBe('sess-1');
    expect(verified.iss).toBe(DEFAULT_ISSUER);
  });

  it('weigert een token dat met een ander geheim is getekend', () => {
    const token = signAccessToken(claims, SECRET);
    expect(() => verifyAccessToken(token, 'b'.repeat(48))).toThrowError(JwtError);
  });

  it('weigert alg: none — de klassieke JWT-aanval', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: 'aanvaller',
        tid: claims.tenantId,
        role: 'owner',
        scopes: [],
        iss: DEFAULT_ISSUER,
        aud: 'stroomlijn-dashboard',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
        jti: 'x',
      }),
    ).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${payload}.`, SECRET)).toThrowError(JwtError);
  });

  it('weigert een verlopen token', () => {
    const token = signAccessToken({ ...claims, ttlSeconds: 60, now: Date.now() - 3_600_000 }, SECRET);
    expect(() => verifyAccessToken(token, SECRET)).toThrowError(/verlopen/);
  });

  it('weigert een token met een gewijzigde payload', () => {
    const token = signAccessToken(claims, SECRET);
    const [header, , signature] = token.split('.') as [string, string, string];
    const forged = Buffer.from(
      JSON.stringify({ ...claims, tid: '44444444-4444-4444-4444-444444444444' }),
    ).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${forged}.${signature}`, SECRET)).toThrowError(JwtError);
  });

  it('weigert een token voor een ander publiek', () => {
    const token = signAccessToken({ ...claims, audience: 'iets-anders' }, SECRET);
    expect(() => verifyAccessToken(token, SECRET)).toThrowError(/publiek/);
  });
});

describe('Sleutels en tokens', () => {
  it('herkent een gegenereerde API-sleutel, ook met underscores in het geheim', () => {
    // base64url bevat zelf `_`; honderd sleutels dekt die kans ruimschoots af.
    for (let index = 0; index < 100; index += 1) {
      const generated = generateApiKey();
      const parsed = parseApiKey(generated.token);
      expect(parsed?.prefix).toBe(generated.prefix);
      expect(parsed?.hash).toBe(generated.hash);
    }
  });

  it('weigert onzin die op een sleutel lijkt', () => {
    expect(parseApiKey('slk_kort_abc')).toBeUndefined();
    expect(parseApiKey('anders_9f2a1c4d_' + 'a'.repeat(40))).toBeUndefined();
    expect(parseApiKey('een.jwt.token')).toBeUndefined();
  });

  it('levert unieke refresh-tokens met een bijbehorende hash', () => {
    const first = generateRefreshToken();
    const second = generateRefreshToken();
    expect(first.token).not.toBe(second.token);
    expect(first.hash).toBe(hashSecret(first.token));
  });

  it('vergelijkt geheimen zonder op lengte te struikelen', () => {
    expect(secretsEqual('abc', 'abc')).toBe(true);
    expect(secretsEqual('abc', 'abcd')).toBe(false);
    expect(secretsEqual('', '')).toBe(true);
  });
});
