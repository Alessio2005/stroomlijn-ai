import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Controleert `apps/server/.env` vóór er iets gestart wordt.
 *
 * Het Control Plane weigert bewust te starten zonder master key, JWT-geheim of
 * CORS-allowlist. Dat is juist gedrag in productie, maar het maakt de eerste
 * start op een schone machine tot een raadspelletje. Deze controle vult daarom
 * in ontwikkelmodus veilige willekeurige waarden aan — echte 32-byte geheimen,
 * geen "changeme" — en zegt precies wat hij deed.
 *
 * In productie (`NODE_ENV=production`) genereert hij niets: daar hoort een
 * ontbrekend geheim een harde fout te zijn, niet iets dat een script stilletjes
 * oplost met een waarde die niemand kent.
 */

/*
 * Er stond hier een lijst met waarden die het platform niet zelf kan verzinnen:
 * geheimen die in een ander systeem worden aangemaakt en dus alleen overgetypt
 * kunnen worden. Die lijst is sinds Fase 6 leeg -- het enige lid was de
 * API-sleutel van de externe executiemotor, en die motor is verwijderd
 * (DEC-008). Alles wat het Control Plane nodig heeft, kan het zelf genereren.
 *
 * De constante is weg in plaats van leeg gelaten: een lege verzameling die
 * nergens meer over gaat, is een vraag voor de volgende lezer.
 */

/**
 * @typedef {object} EnvReport
 * @property {boolean} created        Is het bestand nu pas aangemaakt?
 * @property {string[]} generated     Sleutels waarvoor een dev-waarde is gemaakt.
 * @property {string[]} repaired      Sleutels waarvan de waarde is bijgewerkt.
 * @property {string[]} warnings      Zaken die aandacht vragen maar niet blokkeren.
 * @property {Record<string, string>} values  De uiteindelijke inhoud.
 */

/** @param {string} text @returns {Map<string, string>} */
export function parseEnv(text) {
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index <= 0) continue;
    map.set(line.slice(0, index).trim(), line.slice(index + 1).trim());
  }
  return map;
}

/** 32 bytes, hex — precies wat AES-256-GCM verwacht. */
function masterKey() {
  return randomBytes(32).toString('hex');
}

/** Ruim boven de minimumlengte van 32 tekens. */
function secret() {
  return randomBytes(48).toString('base64url');
}

/**
 * Zet of vervangt een sleutel in de ruwe tekst, met behoud van commentaar en
 * volgorde. Een bestaande regel wordt vervangen; een nieuwe komt onderaan.
 *
 * @param {string} text @param {string} key @param {string} value
 */
function setKey(text, key, value) {
  const pattern = new RegExp(`^[ \\t]*(?:#[ \\t]*)?${key}[ \\t]*=.*$`, 'm');
  if (pattern.test(text)) return text.replace(pattern, `${key}=${value}`);
  const separator = text.endsWith('\n') || text === '' ? '' : '\n';
  return `${text}${separator}${key}=${value}\n`;
}

/**
 * @param {object} options
 * @param {string} options.envPath          Pad naar apps/server/.env
 * @param {string} options.examplePath      Pad naar apps/server/.env.example
 * @param {readonly string[]} [options.webOrigins]  Origins die de UI gebruikt
 * @param {boolean} [options.allowGenerate] Mag er een dev-waarde gemaakt worden?
 * @returns {EnvReport}
 */
export function ensureServerEnv(options) {
  const generated = [];
  const repaired = [];
  const warnings = [];
  const webOrigins = options.webOrigins ?? ['http://localhost:3000', 'http://127.0.0.1:3000'];

  let created = false;
  let text = '';
  if (existsSync(options.envPath)) {
    text = readFileSync(options.envPath, 'utf8');
  } else if (existsSync(options.examplePath)) {
    text = readFileSync(options.examplePath, 'utf8').replace(/^NODE_ENV=production$/m, 'NODE_ENV=development');
    created = true;
  } else {
    text = 'NODE_ENV=development\n';
    created = true;
  }

  const values = parseEnv(text);
  const allowGenerate = options.allowGenerate ?? (values.get('NODE_ENV') ?? 'development') !== 'production';

  /**
   * @param {string} key
   * @param {(current: string | undefined) => boolean} isValid
   * @param {() => string} make
   * @param {string} label
   */
  const require = (key, isValid, make, label) => {
    const current = values.get(key);
    if (isValid(current)) return;
    if (!allowGenerate) {
      warnings.push(`${key} ontbreekt of is ongeldig — vul die zelf in (${label})`);
      return;
    }
    const value = make();
    text = setKey(text, key, value);
    values.set(key, value);
    (current === undefined || current === '' ? generated : repaired).push(key);
  };

  /* --- Cryptografie: zonder deze drie start het Control Plane niet ---------- */

  require(
    'STROOMLIJN_MASTER_KEY',
    (value) => value !== undefined && /^[0-9a-fA-F]{64}$/.test(value),
    masterKey,
    '64 hex-tekens voor AES-256-GCM',
  );
  require(
    'STROOMLIJN_JWT_SECRET',
    (value) => value !== undefined && value.length >= 32,
    secret,
    'minstens 32 tekens',
  );
  require(
    'STROOMLIJN_INTERNAL_TOKEN',
    (value) => value !== undefined && value.length >= 32,
    secret,
    'minstens 32 tekens',
  );

  /* --- Database -------------------------------------------------------------
   *
   * De verbindingsgegevens kwamen tot Fase 6 uit de configuratie van de externe
   * motor: die bracht zijn eigen PostgreSQL mee en het Control Plane leende die.
   * Nu is de ontwikkeldatabase van onszelf (infra/dev/docker-compose.yml) en
   * staan de waarden hier, met dezelfde poort 5433 zodat een bestaande .env
   * blijft werken.
   */

  const pgHost = '127.0.0.1';
  const pgPort = '5433';
  const devPassword = process.env['STROOMLIJN_DEV_DB_PASSWORD'] ?? 'stroomlijn-lokaal';

  if (values.get('STROOMLIJN_DATABASE_URL') === undefined || values.get('STROOMLIJN_DATABASE_URL') === '') {
    if (!allowGenerate) {
      warnings.push('STROOMLIJN_DATABASE_URL ontbreekt -- vul die zelf in');
    } else {
      const ownerPassword = values.get('STROOMLIJN_DB_OWNER_PASSWORD') ?? randomBytes(18).toString('base64url');
      const url = `postgresql://stroomlijn:${ownerPassword}@${pgHost}:${pgPort}/stroomlijn_control`;
      text = setKey(text, 'STROOMLIJN_DB_OWNER_PASSWORD', ownerPassword);
      text = setKey(text, 'STROOMLIJN_DATABASE_URL', url);
      values.set('STROOMLIJN_DB_OWNER_PASSWORD', ownerPassword);
      values.set('STROOMLIJN_DATABASE_URL', url);
      generated.push('STROOMLIJN_DATABASE_URL');
    }
  }

  if (values.get('STROOMLIJN_APP_DATABASE_URL') === undefined || values.get('STROOMLIJN_APP_DATABASE_URL') === '') {
    const appPassword = values.get('STROOMLIJN_DB_APP_PASSWORD') ?? randomBytes(18).toString('base64url');
    const url = `postgresql://stroomlijn_cp:${appPassword}@${pgHost}:${pgPort}/stroomlijn_control`;
    text = setKey(text, 'STROOMLIJN_DB_APP_PASSWORD', appPassword);
    text = setKey(text, 'STROOMLIJN_APP_DATABASE_URL', url);
    values.set('STROOMLIJN_DB_APP_PASSWORD', appPassword);
    values.set('STROOMLIJN_APP_DATABASE_URL', url);
    generated.push('STROOMLIJN_APP_DATABASE_URL');
  }

  if (
    values.get('STROOMLIJN_ADMIN_DATABASE_URL') === undefined ||
    values.get('STROOMLIJN_ADMIN_DATABASE_URL') === '' ||
    values.get('STROOMLIJN_ADMIN_DATABASE_URL')?.includes('WACHTWOORD') === true
  ) {
    const url = `postgresql://postgres:${devPassword}@${pgHost}:${pgPort}/postgres`;
    const bestond = values.get('STROOMLIJN_ADMIN_DATABASE_URL') !== undefined;
    text = setKey(text, 'STROOMLIJN_ADMIN_DATABASE_URL', url);
    values.set('STROOMLIJN_ADMIN_DATABASE_URL', url);
    (bestond ? repaired : generated).push('STROOMLIJN_ADMIN_DATABASE_URL');
  }

  /* --- Netwerk: de UI-origin moet op de allowlist staan --------------------- */

  const currentOrigins = (values.get('STROOMLIJN_CORS_ORIGINS') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '' && entry !== '*');
  const missingOrigins = webOrigins.filter((origin) => !currentOrigins.includes(origin));
  if (missingOrigins.length > 0) {
    const merged = [...currentOrigins, ...missingOrigins].join(',');
    text = setKey(text, 'STROOMLIJN_CORS_ORIGINS', merged);
    values.set('STROOMLIJN_CORS_ORIGINS', merged);
    (currentOrigins.length === 0 ? generated : repaired).push('STROOMLIJN_CORS_ORIGINS');
  }

  if (values.get('STROOMLIJN_PUBLIC_BASE_URL') === undefined || values.get('STROOMLIJN_PUBLIC_BASE_URL') === '') {
    const port = values.get('PORT') ?? '4000';
    const url = `http://127.0.0.1:${port}`;
    text = setKey(text, 'STROOMLIJN_PUBLIC_BASE_URL', url);
    values.set('STROOMLIJN_PUBLIC_BASE_URL', url);
    generated.push('STROOMLIJN_PUBLIC_BASE_URL');
  }

  /* --- Het werk moet lokaal ook echt draaien ------------------------------
   *
   * `schedulerEnabled` staat standaard alleen in productie aan. Voor een
   * ontwikkelomgeving is dat de verkeerde stand: dan draait de worker niet, zet
   * de planner niets klaar, en gebeurt er dus niets -- terwijl juist het zien
   * gebeuren waar een ontwikkelomgeving voor is. De gezondheidscontrole meldt
   * de motor dan als `not_configured`, wat klopt en verwarrend is.
   *
   * Aanzetten is veilig: synchroniseren staat per tenant uit
   * (`reconciliation_settings.sync_enabled` is standaard false, migratie 009),
   * dus er gaat pas verkeer naar een leverancier zodra iemand dat bewust
   * inschakelt.
   */
  if (values.get('STROOMLIJN_SCHEDULER_ENABLED') === undefined) {
    text = setKey(text, 'STROOMLIJN_SCHEDULER_ENABLED', 'true');
    values.set('STROOMLIJN_SCHEDULER_ENABLED', 'true');
    generated.push('STROOMLIJN_SCHEDULER_ENABLED');
  }

  if (values.get('NODE_ENV') === undefined) {
    text = setKey(text, 'NODE_ENV', 'development');
    values.set('NODE_ENV', 'development');
  }

  const changed = created || generated.length > 0 || repaired.length > 0;
  if (changed) writeFileSync(options.envPath, text, { encoding: 'utf8', mode: 0o600 });

  return {
    created,
    generated,
    repaired,
    warnings,
    values: Object.fromEntries(values),
  };
}
