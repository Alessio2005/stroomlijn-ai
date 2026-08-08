import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Credential-kluis: AES-256-GCM.
 *
 *  - 12-byte IV (nonce), vers per geheim. Voor GCM is 96 bit de standaardmaat;
 *    hergebruik van een nonce onder dezelfde sleutel breekt de vertrouwelijkheid
 *    volledig, dus hij komt altijd uit `randomBytes`.
 *  - 16-byte auth-tag, meegeslagen. Daarmee is knoeien met de opslag
 *    detecteerbaar: ontsleutelen faalt in plaats van rommel terug te geven.
 *  - Opslagformaat: `base64(iv).base64(tag).base64(ciphertext)`.
 *
 * Optioneel wordt er *additional authenticated data* meegetekend. Die data zit
 * niet in de doos, maar de tag hangt er wél van af. Door daar tenant-id en doel
 * in te zetten, is een gekopieerde doos uit de rij van een andere tenant niet
 * meer te ontsleutelen — de tag klopt dan niet.
 */
export class CredentialVault {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) {
      throw new Error('Master key moet exact 32 bytes (64 hex-tekens) zijn voor AES-256-GCM');
    }
  }

  encrypt(plaintext: string, aad?: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [iv, tag, ciphertext].map((part) => part.toString('base64')).join('.');
  }

  decrypt(box: string, aad?: string): string {
    const parts = box.split('.');
    if (parts.length !== 3) {
      throw new VaultError('Ongeldig kluisformaat: verwacht iv.tag.ciphertext');
    }
    const [ivB64, tagB64, dataB64] = parts as [string, string, string];
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    if (iv.length !== 12) throw new VaultError(`IV moet 12 bytes zijn, kreeg ${iv.length}`);
    if (tag.length !== 16) throw new VaultError(`Auth-tag moet 16 bytes zijn, kreeg ${tag.length}`);

    const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
    try {
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch (error) {
      throw new VaultError('Ontsleutelen mislukte: de doos is gewijzigd of hoort bij een andere context', {
        cause: error,
      });
    }
  }

  /** Hersleutelt een doos naar een nieuwe sleutel; gebruikt bij sleutelrotatie. */
  rotate(box: string, next: CredentialVault, aad?: string): string {
    return next.encrypt(this.decrypt(box, aad), aad);
  }
}

export class VaultError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VaultError';
  }
}

/**
 * De context waarmee een geheim is verzegeld. Wijzigt een van deze delen, dan
 * is de doos niet meer te openen — precies de bedoeling.
 */
export function vaultAad(tenantId: string, purpose: string, reference: string): string {
  return `stroomlijn:v1:${tenantId}:${purpose}:${reference}`;
}

/** Constant-time vergelijking van twee geheimen van gelijke aard. */
export function secretsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}
