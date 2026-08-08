import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hotp,
  normalizeRecoveryCode,
  otpauthUri,
  totp,
  totpCounter,
  verifyTotp,
} from '../src/security/totp.js';

/**
 * Zelfgeschreven cryptografie hoort tegen de standaard aangehouden te worden,
 * niet tegen zichzelf. De vectoren hieronder komen uit bijlage D van RFC 4226
 * en bijlage B van RFC 6238; slaagt de implementatie daarvoor, dan werkt hij
 * met elke authenticator-app.
 */

/** RFC 6238 gebruikt het ASCII-geheim "12345678901234567890". */
const RFC_SECRET_ASCII = '12345678901234567890';
const RFC_SECRET_BASE32 = base32Encode(Buffer.from(RFC_SECRET_ASCII, 'ascii'));

describe('Base32', () => {
  it('codeert en decodeert heen en weer', () => {
    const original = Buffer.from('Stroomlijn AI', 'utf8');
    expect(base32Decode(base32Encode(original))).toEqual(original);
  });

  it('komt uit op de bekende waarde voor het RFC-geheim', () => {
    expect(RFC_SECRET_BASE32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('vergeeft wat mensen intypen: kleine letters, spaties en opvulling', () => {
    expect(base32Decode('gezd gnbv gy3t qojq====')).toEqual(base32Decode('GEZDGNBVGY3TQOJQ'));
  });

  it('weigert tekens die niet in het alfabet zitten', () => {
    expect(() => base32Decode('GEZD1NBV')).toThrow(/base32/);
  });
});

describe('HOTP — RFC 4226 bijlage D', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];

  it.each(expected.map((code, counter) => ({ counter, code })))(
    'teller $counter levert $code',
    ({ counter, code }) => {
      expect(hotp(Buffer.from(RFC_SECRET_ASCII, 'ascii'), counter)).toBe(code);
    },
  );
});

describe('TOTP — RFC 6238 bijlage B', () => {
  // De RFC toont achtcijferige codes; de tijdstippen zijn in seconden.
  const vectors = [
    { seconds: 59, code: '94287082' },
    { seconds: 1_111_111_109, code: '07081804' },
    { seconds: 1_111_111_111, code: '14050471' },
    { seconds: 1_234_567_890, code: '89005924' },
    { seconds: 2_000_000_000, code: '69279037' },
    { seconds: 20_000_000_000, code: '65353130' },
  ];

  it.each(vectors)('op t=$seconds is de code $code', ({ seconds, code }) => {
    expect(totp(RFC_SECRET_BASE32, { now: seconds * 1000, digits: 8 })).toBe(code);
  });

  it('rekent de teller uit in stappen van dertig seconden', () => {
    expect(totpCounter(59_000)).toBe(1);
    expect(totpCounter(60_000)).toBe(2);
  });
});

describe('Verificatie', () => {
  const now = new Date('2026-08-08T12:00:00.000Z');
  const secret = generateTotpSecret();

  it('accepteert de code van dit moment', () => {
    const code = totp(secret, { now });
    expect(verifyTotp(secret, code, { now })).toMatchObject({ valid: true });
  });

  it('accepteert één stap speling voor klokverschil', () => {
    const vorige = totp(secret, { now: now.getTime() - 30_000 });
    const volgende = totp(secret, { now: now.getTime() + 30_000 });
    expect(verifyTotp(secret, vorige, { now }).valid).toBe(true);
    expect(verifyTotp(secret, volgende, { now }).valid).toBe(true);
  });

  it('weigert een code van twee stappen geleden', () => {
    const oud = totp(secret, { now: now.getTime() - 90_000 });
    expect(verifyTotp(secret, oud, { now }).valid).toBe(false);
  });

  it('weigert dezelfde code een tweede keer', () => {
    const code = totp(secret, { now });
    const eerste = verifyTotp(secret, code, { now });
    expect(eerste.valid).toBe(true);

    const tweede = verifyTotp(secret, code, { now, lastCounter: eerste.counter });
    expect(tweede.valid).toBe(false);
    // De melding moet uitleggen dat wachten helpt; "code onjuist" zou de
    // gebruiker dezelfde code laten herhalen.
    expect(tweede.reason).toMatch(/al gebruikt/);
  });

  it('accepteert de eerstvolgende code na een gebruikte', () => {
    const eerste = verifyTotp(secret, totp(secret, { now }), { now });
    const later = new Date(now.getTime() + 30_000);
    expect(verifyTotp(secret, totp(secret, { now: later }), { now: later, lastCounter: eerste.counter }).valid).toBe(
      true,
    );
  });

  it('weigert alles wat niet uit zes cijfers bestaat', () => {
    expect(verifyTotp(secret, '12345', { now }).valid).toBe(false);
    expect(verifyTotp(secret, 'abcdef', { now }).valid).toBe(false);
    expect(verifyTotp(secret, '', { now }).valid).toBe(false);
  });

  it('negeert spaties en streepjes in de invoer', () => {
    const code = totp(secret, { now });
    const opgemaakt = `${code.slice(0, 3)} ${code.slice(3)}`;
    expect(verifyTotp(secret, opgemaakt, { now }).valid).toBe(true);
  });
});

describe('Geheimen en herstelcodes', () => {
  it('genereert 160 bits, de maat die elke app aankan', () => {
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });

  it('levert tien unieke herstelcodes in leesbare groepjes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    }
  });

  it('normaliseert een overgetypte herstelcode', () => {
    expect(normalizeRecoveryCode(' abcde-fghij ')).toBe('ABCDEFGHIJ');
  });

  it('bouwt een otpauth-URL die een bedrijfsnaam met spaties overleeft', () => {
    const uri = otpauthUri({ secret: 'ABCD', account: 'jan@bakkerij.nl', issuer: 'Stroomlijn (Bakkerij Jansen)' });
    const parsed = new URL(uri);
    expect(parsed.protocol).toBe('otpauth:');
    expect(parsed.searchParams.get('secret')).toBe('ABCD');
    expect(parsed.searchParams.get('algorithm')).toBe('SHA1');
    expect(parsed.searchParams.get('period')).toBe('30');
    expect(decodeURIComponent(parsed.pathname)).toContain('jan@bakkerij.nl');
  });
});
