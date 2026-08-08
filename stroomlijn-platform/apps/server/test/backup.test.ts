import { generateKeyPairSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error — de back-upscripts zijn platte ESM voor de infrastructuur,
// zonder typedeclaraties. Ze testen is belangrijker dan ze typeren.
import { createEnvelope, openEnvelope, readHeader, TAG_BYTES } from '../../../infra/backup/lib/envelope.mjs';

/**
 * De envelope-encryptie van de back-ups.
 *
 * Wat hier bewezen moet worden is niet "er komt iets onleesbaars uit", maar de
 * drie eigenschappen waar de hele opzet op rust: het gaat er weer ongeschonden
 * uit, geknoei valt op, en zonder de juiste private sleutel lukt het niet.
 */

interface Keys {
  publicKeyPem: string;
  privateKeyPem: string;
}

function makeKeys(modulusLength = 2048): Keys {
  // 2048 in plaats van de 4096 uit productie: dit is precies dezelfde code, en
  // 4096 genereren kost per sleutel seconden. De testtijd is die zekerheid niet
  // waard; de sleutellengte staat los van de correctheid van het formaat.
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/** Bootst backup.mjs na: kop, versleutelde inhoud, tag als staart. */
function sealBackup(keys: Keys, plaintext: Buffer, database = 'stroomlijn_control'): Buffer {
  const { cipher, prefix } = createEnvelope({ publicKeyPem: keys.publicKeyPem, database });
  const body = Buffer.concat([cipher.update(gzipSync(plaintext)), cipher.final()]);
  return Buffer.concat([prefix, body, cipher.getAuthTag()]);
}

/** Bootst restore.mjs na. */
function openBackup(keys: Keys, file: Buffer): Buffer {
  const { header, headerBytes, dataOffset } = readHeader(file);
  const authTag = file.subarray(file.length - TAG_BYTES);
  const decipher = openEnvelope({
    header,
    headerBytes,
    privateKeyPem: keys.privateKeyPem,
    authTag,
  });
  const body = file.subarray(dataOffset, file.length - TAG_BYTES);
  return gunzipSync(Buffer.concat([decipher.update(body), decipher.final()]));
}

describe('Back-up-encryptie', () => {
  let keys: Keys;
  const dump = Buffer.from(
    "--\n-- PostgreSQL database dump\n--\nCOPY \"tenants\" (id, slug) FROM stdin;\n1\tbakkerij-jansen\n\\.\n",
    'utf8',
  );

  beforeAll(() => {
    keys = makeKeys();
  });

  it('geeft de dump ongeschonden terug', () => {
    expect(openBackup(keys, sealBackup(keys, dump))).toEqual(dump);
  });

  it('overleeft een dump van enkele megabytes', () => {
    const groot = Buffer.alloc(3 * 1024 * 1024, 'INSERT INTO executions VALUES (1);\n');
    expect(openBackup(keys, sealBackup(keys, groot))).toEqual(groot);
  });

  it('zet de metagegevens leesbaar in de kop', () => {
    const { header } = readHeader(sealBackup(keys, dump));
    expect(header).toMatchObject({
      version: 1,
      database: 'stroomlijn_control',
      algorithm: 'aes-256-gcm',
      keyWrap: 'rsa-oaep-sha256',
      compression: 'gzip',
    });
    expect(typeof header.createdAt).toBe('string');
  });

  it('gebruikt per back-up een nieuwe datasleutel en nonce', () => {
    const eerste = readHeader(sealBackup(keys, dump)).header;
    const tweede = readHeader(sealBackup(keys, dump)).header;
    // Nonce-hergebruik onder dezelfde sleutel breekt GCM volledig; hier kán dat
    // niet, omdat ook de sleutel per back-up nieuw is.
    expect(eerste.iv).not.toBe(tweede.iv);
    expect(eerste.wrappedKey).not.toBe(tweede.wrappedKey);
  });

  it('bevat de inhoud van de dump niet in leesbare vorm', () => {
    const file = sealBackup(keys, dump);
    expect(file.toString('latin1')).not.toContain('bakkerij-jansen');
    expect(file.toString('latin1')).not.toContain('PostgreSQL database dump');
  });

  describe('Knoeien valt op', () => {
    it('weigert een gewijzigde byte in de inhoud', () => {
      const file = sealBackup(keys, dump);
      const { dataOffset } = readHeader(file);
      file[dataOffset + 5] = (file[dataOffset + 5] as number) ^ 0xff;
      expect(() => openBackup(keys, file)).toThrow();
    });

    it('weigert een gewijzigde kop', () => {
      const file = sealBackup(keys, dump);
      // De kop is meegetekend als AAD: de datum aanpassen breekt de tag, ook al
      // is er aan de versleutelde inhoud niets veranderd.
      const vervalst = Buffer.from(
        file.toString('latin1').replace(/"database":"stroomlijn_control"/, '"database":"iets_anders___"'),
        'latin1',
      );
      expect(() => openBackup(keys, vervalst)).toThrow();
    });

    it('weigert een afgekapt bestand', () => {
      const file = sealBackup(keys, dump);
      expect(() => openBackup(keys, file.subarray(0, file.length - 40))).toThrow();
    });

    it('weigert iets dat geen back-up is', () => {
      expect(() => readHeader(Buffer.from('gewoon een tekstbestand', 'utf8'))).toThrow(/geen Stroomlijn-back-up/);
    });
  });

  it('laat een andere private sleutel er niet in', () => {
    const file = sealBackup(keys, dump);
    const vreemde = makeKeys();
    expect(() => openBackup(vreemde, file)).toThrow();
  });

  it('werkt met een private sleutel die met een passphrase beveiligd is', () => {
    const passphrase = 'een lange zin die niemand raadt';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
    });

    const file = sealBackup({ publicKeyPem: publicKey, privateKeyPem: '' }, dump);
    const { header, headerBytes, dataOffset } = readHeader(file);
    const decipher = openEnvelope({
      header,
      headerBytes,
      privateKeyPem: privateKey,
      passphrase,
      authTag: file.subarray(file.length - TAG_BYTES),
    });
    const body = file.subarray(dataOffset, file.length - TAG_BYTES);
    expect(gunzipSync(Buffer.concat([decipher.update(body), decipher.final()]))).toEqual(dump);
  });
});
