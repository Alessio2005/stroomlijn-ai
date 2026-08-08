import { createCipheriv, createDecipheriv, createHash, privateDecrypt, publicEncrypt, randomBytes, constants } from 'node:crypto';

/**
 * Envelope-encryptie voor back-ups.
 *
 * Het uitgangspunt: **de machine die de back-up maakt, mag hem niet kunnen
 * lezen.** Een aanvaller die de databaseserver overneemt, heeft daarmee nog
 * geen toegang tot de historie — en dat is precies het scenario waarin een
 * back-up ertoe doet. Ook ransomware die alles versleutelt, kan de kopieën niet
 * eerst inzien.
 *
 * Daarom hybride:
 *
 *  - de dump zelf gaat door **AES-256-GCM** met een verse, willekeurige
 *    datasleutel (snel, en geschikt voor gigabytes);
 *  - die datasleutel wordt versleuteld met een **RSA-4096 publieke sleutel**
 *    (OAEP/SHA-256). Alleen de private sleutel — die offline hoort te liggen,
 *    niet op de server — kan hem weer openen.
 *
 * Bestandsformaat:
 *
 *   "SLBK1\n"            6 bytes, herkenbaar in een hexdump
 *   headerLen            4 bytes big-endian
 *   header               JSON, utf8
 *   ciphertext           de rest, op 16 bytes na
 *   authTag              laatste 16 bytes
 *
 * De header dient als *additional authenticated data*. Wie er iets in wijzigt —
 * de datum, de databasenaam, de verpakte sleutel — breekt de authenticatietag,
 * en dan faalt het ontsleutelen in plaats van rommel op te leveren.
 *
 * De tag staat achteraan omdat GCM hem pas kent als de laatste byte er doorheen
 * is. Bij het terugzetten wordt hij van het einde van het bestand gelezen; dat
 * kan, want een back-up is een bestand en geen stroom.
 */

export const MAGIC = Buffer.from('SLBK1\n', 'utf8');
export const TAG_BYTES = 16;
const IV_BYTES = 12;

/** Herkenbare, niet-geheime vingerafdruk van een sleutelpaar. */
export function fingerprint(publicKeyPem) {
  return createHash('sha256').update(publicKeyPem.trim()).digest('hex').slice(0, 16);
}

/**
 * Bouwt de kop van een back-upbestand plus de cipher waar de data doorheen gaat.
 * De aanroeper streamt zelf; deze functie kent de omvang van de dump niet.
 */
export function createEnvelope({ publicKeyPem, database, compression = 'gzip', extra = {} }) {
  const dataKey = randomBytes(32);
  const iv = randomBytes(IV_BYTES);

  const wrappedKey = publicEncrypt(
    { key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    dataKey,
  );

  const header = {
    version: 1,
    createdAt: new Date().toISOString(),
    database,
    algorithm: 'aes-256-gcm',
    keyWrap: 'rsa-oaep-sha256',
    keyFingerprint: fingerprint(publicKeyPem),
    compression,
    iv: iv.toString('base64'),
    wrappedKey: wrappedKey.toString('base64'),
    ...extra,
  };

  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const headerLength = Buffer.alloc(4);
  headerLength.writeUInt32BE(headerBytes.length);

  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  // De hele kop wordt meegetekend; knoeien erin is daarmee detecteerbaar.
  cipher.setAAD(headerBytes);

  // De datasleutel bestaat verder alleen nog versleuteld. Hem hier wissen is
  // geen garantie in een GC-taal, maar het verkleint het venster waarin hij in
  // een geheugendump terug te vinden is.
  dataKey.fill(0);

  return { cipher, prefix: Buffer.concat([MAGIC, headerLength, headerBytes]), header };
}

/** Leest de kop van een back-upbestand. Werkt op de eerste kilobytes. */
export function readHeader(buffer) {
  if (buffer.length < MAGIC.length + 4) {
    throw new Error('Bestand is te kort om een Stroomlijn-back-up te zijn');
  }
  if (!buffer.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Dit is geen Stroomlijn-back-up (magic ontbreekt)');
  }
  const headerLength = buffer.readUInt32BE(MAGIC.length);
  const start = MAGIC.length + 4;
  if (buffer.length < start + headerLength) {
    throw new Error('Bestand is afgekapt: de kop is onvolledig');
  }
  const headerBytes = buffer.subarray(start, start + headerLength);
  let header;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
  } catch (cause) {
    throw new Error(`De kop is geen geldige JSON: ${cause.message}`);
  }
  if (header.version !== 1) throw new Error(`Onbekende back-upversie ${header.version}`);
  return { header, headerBytes, dataOffset: start + headerLength };
}

/** Bouwt de decipher voor een gelezen kop. Vereist de private sleutel. */
export function openEnvelope({ header, headerBytes, privateKeyPem, passphrase, authTag }) {
  const dataKey = privateDecrypt(
    {
      key: privateKeyPem,
      ...(passphrase === undefined || passphrase === '' ? {} : { passphrase }),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(header.wrappedKey, 'base64'),
  );

  const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(header.iv, 'base64'));
  decipher.setAAD(headerBytes);
  decipher.setAuthTag(authTag);
  dataKey.fill(0);
  return decipher;
}
