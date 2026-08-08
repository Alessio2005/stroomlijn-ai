import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Tweefactorauthenticatie: TOTP volgens RFC 6238, op HOTP (RFC 4226).
 *
 * Zelf geschreven en niet uit een pakket gehaald, om dezelfde reden als bij de
 * wachtwoord-hashing en de JWT's: dit is honderd regels goed gedocumenteerde
 * standaard, en elke afhankelijkheid die de inlogcode raakt is er één die je
 * bij een supply-chain-incident 's nachts moet controleren. De implementatie is
 * getoetst aan de testvectoren uit bijlage B van RFC 6238.
 *
 * Drie keuzes die de veiligheid bepalen:
 *
 *  - **HMAC-SHA1.** Voorgeschreven door de standaard en het enige dat élke
 *    authenticator-app aankan. Het bekende zwakke punt van SHA-1 is
 *    botsingsbestendigheid; HMAC leunt daar niet op.
 *  - **Vergelijken in constante tijd.** Een code is maar zes cijfers; een
 *    verschil in reactietijd per positie zou het aantal pogingen van een miljoen
 *    naar zestig terugbrengen.
 *  - **Replaybescherming via de teller.** Een onderschepte code blijft dertig
 *    seconden geldig. Door de hoogst gebruikte teller te bewaren, is elke code
 *    precies één keer bruikbaar.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Eén stap speling naar beide kanten: dekt klokverschil zonder het raadvenster onnodig te verbreden. */
export const TOTP_WINDOW = 1;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export class TotpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TotpError';
  }
}

/**
 * Leest base32 in. Tolerant voor wat mensen intypen: kleine letters, spaties en
 * opvulling met `=` gaan er zonder klagen af.
 */
export function base32Decode(value: string): Buffer {
  const cleaned = value.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (cleaned === '') throw new TotpError('Leeg base32-geheim');

  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];
  for (const character of cleaned) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index === -1) throw new TotpError(`"${character}" hoort niet in base32`);
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Eén HOTP-waarde (RFC 4226) voor een gegeven teller. */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', secret).update(message).digest();

  // Dynamic truncation, RFC 4226 §5.3: de laatste vier bits wijzen aan waar de
  // vier bytes beginnen die het antwoord vormen.
  const offset = (digest[digest.length - 1] as number) & 0x0f;
  const binary =
    (((digest[offset] as number) & 0x7f) << 24) |
    ((digest[offset + 1] as number) << 16) |
    ((digest[offset + 2] as number) << 8) |
    (digest[offset + 3] as number);

  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function totpCounter(now: Date | number = Date.now(), stepSeconds: number = TOTP_STEP_SECONDS): number {
  const milliseconds = typeof now === 'number' ? now : now.getTime();
  return Math.floor(milliseconds / 1000 / stepSeconds);
}

export function totp(
  secretBase32: string,
  options: { now?: Date | number; stepSeconds?: number; digits?: number } = {},
): string {
  const counter = totpCounter(options.now ?? Date.now(), options.stepSeconds ?? TOTP_STEP_SECONDS);
  return hotp(base32Decode(secretBase32), counter, options.digits ?? TOTP_DIGITS);
}

/** Vergelijkt twee codes zonder dat de duur iets over de inhoud zegt. */
function codesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) {
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

export interface TotpVerification {
  readonly valid: boolean;
  /** De geaccepteerde teller; bewaren om hergebruik te blokkeren. */
  readonly counter: number | null;
  readonly reason: string | null;
}

export function verifyTotp(
  secretBase32: string,
  code: string,
  options: {
    now?: Date | number;
    window?: number;
    /** Hoogste teller die deze gebruiker al heeft ingewisseld. */
    lastCounter?: number | null;
    stepSeconds?: number;
    digits?: number;
  } = {},
): TotpVerification {
  const normalized = code.replace(/[\s-]/g, '');
  const digits = options.digits ?? TOTP_DIGITS;
  if (!new RegExp(`^[0-9]{${digits}}$`).test(normalized)) {
    return { valid: false, counter: null, reason: `Een code bestaat uit ${digits} cijfers` };
  }

  const secret = base32Decode(secretBase32);
  const window = options.window ?? TOTP_WINDOW;
  const current = totpCounter(options.now ?? Date.now(), options.stepSeconds ?? TOTP_STEP_SECONDS);
  const lastCounter = options.lastCounter ?? null;

  let sawReplay = false;
  for (let offset = -window; offset <= window; offset += 1) {
    const counter = current + offset;
    if (counter < 0) continue;
    if (!codesEqual(hotp(secret, counter, digits), normalized)) continue;
    if (lastCounter !== null && counter <= lastCounter) {
      // De code klopt, maar hij is al gebruikt. Dat expliciet melden is beter
      // dan "code onjuist": de gebruiker moet weten dat hij op de vólgende code
      // moet wachten in plaats van dezelfde nog eens te proberen.
      sawReplay = true;
      continue;
    }
    return { valid: true, counter, reason: null };
  }

  return {
    valid: false,
    counter: null,
    reason: sawReplay ? 'Deze code is al gebruikt; wacht op de volgende' : 'De code klopt niet',
  };
}

/** 160 bits, de maat die RFC 4226 aanbeveelt en die elke app accepteert. */
export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

/**
 * De `otpauth://`-URL die achter de QR-code zit.
 *
 * Label en uitgever moeten allebei gecodeerd worden: een bedrijfsnaam met een
 * spatie of een dubbele punt breekt anders de URL, en dat merk je pas als een
 * klant zijn authenticator niet aan de praat krijgt.
 */
export function otpauthUri(input: {
  readonly secret: string;
  readonly account: string;
  readonly issuer: string;
  readonly digits?: number;
  readonly stepSeconds?: number;
}): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  const parameters = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: String(input.digits ?? TOTP_DIGITS),
    period: String(input.stepSeconds ?? TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${parameters.toString()}`;
}

/**
 * Herstelcodes: 20 base32-tekens (100 bits) in vier groepen van vijf.
 *
 * Groepjes omdat mensen ze overschrijven van papier. De entropie is hoog genoeg
 * dat de leesbaarheid niets kost.
 */
export function generateRecoveryCodes(count = 10): readonly string[] {
  const codes: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const raw = base32Encode(randomBytes(13)).slice(0, 20);
    codes.push((raw.match(/.{1,5}/g) ?? []).join('-'));
  }
  return codes;
}

/** Normaliseert een ingetypte herstelcode voordat hij gehasht wordt. */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}
