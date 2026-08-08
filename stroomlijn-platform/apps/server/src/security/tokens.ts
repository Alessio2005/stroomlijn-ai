import { createHash, randomBytes } from 'node:crypto';

/**
 * Ondoorzichtige geheimen: refresh-tokens en API-sleutels.
 *
 * Beide worden alleen als hash bewaard. Ze bestaan uit 256 bits echte
 * willekeur, dus een snelle hash (SHA-256) volstaat — een woordenboekaanval
 * heeft hier niets te raden, in tegenstelling tot bij wachtwoorden.
 *
 * Een API-sleutel ziet eruit als `slk_<prefix>_<geheim>`. Het voorvoegsel is
 * niet-geheim en staat in de database, zodat opzoeken één indexlookup is en de
 * sleutel herkenbaar blijft in de UI zonder het geheim te tonen.
 */

export const API_KEY_PREFIX = 'slk';

export interface GeneratedApiKey {
  /** De volledige sleutel. Deze is hierna nooit meer op te vragen. */
  readonly token: string;
  /** Opzoeksleutel, bijvoorbeeld `slk_9f2a1c4d`. */
  readonly prefix: string;
  readonly hash: string;
}

export function generateApiKey(): GeneratedApiKey {
  const prefixPart = randomBytes(4).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  const prefix = `${API_KEY_PREFIX}_${prefixPart}`;
  const token = `${prefix}_${secret}`;
  return { token, prefix, hash: hashSecret(token) };
}

export interface ParsedApiKey {
  readonly prefix: string;
  readonly hash: string;
}

/**
 * Splitst een aangeboden sleutel; geeft undefined bij een vreemde vorm.
 *
 * Bewust met een regex en niet met `split('_')`: het geheime deel is base64url
 * en dat alfabet bevat zélf underscores. Splitsen op elk voorkomen breekt dan
 * willekeurig ongeveer de helft van alle sleutels.
 */
const API_KEY_PATTERN = new RegExp(`^${API_KEY_PREFIX}_([0-9a-f]{8})_([A-Za-z0-9_-]{32,})$`);

export function parseApiKey(token: string): ParsedApiKey | undefined {
  const match = API_KEY_PATTERN.exec(token);
  if (match === null) return undefined;
  return { prefix: `${API_KEY_PREFIX}_${match[1] ?? ''}`, hash: hashSecret(token) };
}

export interface GeneratedRefreshToken {
  readonly token: string;
  readonly hash: string;
}

export function generateRefreshToken(): GeneratedRefreshToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashSecret(token) };
}

export function hashSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Ondoorzichtig, URL-veilig pad voor een webhook-endpoint. */
export function generateWebhookSlug(): string {
  return randomBytes(16).toString('base64url');
}

/** CSRF-state voor de OAuth2-autorisatieflow. */
export function generateOAuthState(): GeneratedRefreshToken {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashSecret(token) };
}
