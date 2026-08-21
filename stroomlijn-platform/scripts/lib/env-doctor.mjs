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
 * Is dit een adres op deze machine, maar op een andere poort dan het dashboard?
 *
 * @param {string} raw
 * @param {string} webPort
 * @returns {boolean}
 */
function isLoopbackOpAnderePoort(raw, webPort) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    // Onleesbaar: laat staan en laat loadConfig erover klagen, met zijn eigen
    // foutmelding die de variabele bij naam noemt.
    return false;
  }
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.hostname !== '[::1]') {
    return false;
  }
  const poort = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port;
  return poort !== webPort;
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
  const webOrigins = options.webOrigins ?? ['http://localhost:3001', 'http://127.0.0.1:3001'];
  /*
   * De poort van het dashboard, afgeleid uit de origins die de aanroeper
   * doorgeeft. Zo staat het nummer op één plek — `start-platform.mjs` bepaalt
   * het, en de CORS-allowlist en STROOMLIJN_DASHBOARD_URL hieronder volgen.
   */
  const webPort = new URL(webOrigins[0] ?? 'http://localhost:3001').port || '3001';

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

  /**
   * Een sleutel die nog op het sjabloon staat, telt als niet ingevuld.
   *
   * ==========================================================================
   * WAAROM DIT ER STAAT, EN WAT ER ZONDER GEBEURDE
   * ==========================================================================
   *
   * `.env` wordt aangemaakt door `.env.example` te kopiëren, en dat sjabloon
   * bevat drie URL's met het woord `WACHTWOORD` als plaatshouder. De controles
   * hieronder keken alleen of een sleutel *ontbrak of leeg was* — en dat is een
   * plaatshouder geen van beide. Dus bleven ze staan.
   *
   * Gevolg op een verse kloon, gemeten op 2026-08-21:
   *
   *     ✓ 12 migratie(s) toegepast
   *     ✕ tenant-isolatie is niet gegarandeerd:
   *       password authentication failed for user "stroomlijn_cp"
   *     ✕ De database is niet klaar voor gebruik.
   *
   * De eigenaarsrol werkte toevallig wél — die wordt aangemaakt mét het
   * wachtwoord uit dezelfde URL, dus beide kanten zeiden `WACHTWOORD` en dat
   * klopte met zichzelf. De applicatierol niet: `db:prepare` maakt die aan met
   * een eigen willekeurig wachtwoord, terwijl de URL de plaatshouder hield.
   *
   * **Een verse kloon kon dus niet starten**, en dat is precies de belofte die
   * `current_state.md` doet ("Node en verder niets") en die `schone-kloon` in
   * CI moet bewaken — een CI die nooit heeft gedraaid (G-0b).
   *
   * Bij `STROOMLIJN_ADMIN_DATABASE_URL` stond deze controle er al; iemand liep
   * er daar tegenaan en repareerde alleen die ene. Nu geldt hij voor alle drie.
   */
  const nogSjabloon = (sleutel) => {
    const waarde = values.get(sleutel);
    return waarde === undefined || waarde === '' || waarde.includes('WACHTWOORD');
  };

  if (nogSjabloon('STROOMLIJN_DATABASE_URL')) {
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

  if (nogSjabloon('STROOMLIJN_APP_DATABASE_URL')) {
    const appPassword = values.get('STROOMLIJN_DB_APP_PASSWORD') ?? randomBytes(18).toString('base64url');
    const url = `postgresql://stroomlijn_cp:${appPassword}@${pgHost}:${pgPort}/stroomlijn_control`;
    text = setKey(text, 'STROOMLIJN_DB_APP_PASSWORD', appPassword);
    text = setKey(text, 'STROOMLIJN_APP_DATABASE_URL', url);
    values.set('STROOMLIJN_DB_APP_PASSWORD', appPassword);
    values.set('STROOMLIJN_APP_DATABASE_URL', url);
    generated.push('STROOMLIJN_APP_DATABASE_URL');
  }

  if (nogSjabloon('STROOMLIJN_ADMIN_DATABASE_URL')) {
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

  /*
   * Waar het dashboard draait, en waarom dat lokaal apart gezet moet worden.
   *
   * `loadConfig` laat STROOMLIJN_DASHBOARD_URL bij ontbreken terugvallen op
   * STROOMLIJN_PUBLIC_BASE_URL. In productie klopt dat — daar zijn API en
   * dashboard hetzelfde adres (app.stroomlijn.ai). Lokaal niet: daar is de
   * publieke basis de API op 4000 en het dashboard iets anders. Zonder deze
   * regel wijst élke link die het platform naar buiten stuurt naar de API:
   * de bevestigingsmail na registreren, de herstellink, de uitnodiging, en de
   * terugkeer-URL's van Stripe. Die adressen bestaan daar niet, dus je krijgt
   * een 404 op een token dat je maar één keer hebt.
   *
   * Dit is een pad dat je bij dagelijks ontwikkelen niet raakt — je logt in met
   * een bestaand account — en dat daardoor pas opvalt op het moment dat je het
   * nodig hebt.
   */
  const dashboardUrl = `http://localhost:${webPort}`;
  const huidigDashboard = values.get('STROOMLIJN_DASHBOARD_URL') ?? '';
  if (huidigDashboard === '') {
    text = setKey(text, 'STROOMLIJN_DASHBOARD_URL', dashboardUrl);
    values.set('STROOMLIJN_DASHBOARD_URL', dashboardUrl);
    generated.push('STROOMLIJN_DASHBOARD_URL');
  } else if (isLoopbackOpAnderePoort(huidigDashboard, webPort)) {
    /*
     * Wél bijwerken, maar alleen als het een loopback-adres op de vérkeerde
     * poort is. Dat is de stand die overblijft nadat het dashboard verhuisde,
     * en die niemand handmatig zo bedoeld kan hebben.
     *
     * Een adres dat géén loopback is — een tunnel naar buiten om een
     * OAuth-terugkeer of een webhook te kunnen uitproberen — blijft staan.
     * Dat overschrijven zou precies de opstelling slopen waarvoor iemand hem
     * heeft ingesteld.
     */
    text = setKey(text, 'STROOMLIJN_DASHBOARD_URL', dashboardUrl);
    values.set('STROOMLIJN_DASHBOARD_URL', dashboardUrl);
    repaired.push('STROOMLIJN_DASHBOARD_URL');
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
