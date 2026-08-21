import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error — plain JS-hulpje zonder types; bewust geen .d.ts erbij, want
// dan staat de vorm op twee plekken en loopt hij uiteen.
import { ensureServerEnv, parseEnv } from '../../../scripts/lib/env-doctor.mjs';

/**
 * De `.env` die een verse kloon krijgt.
 *
 * ============================================================================
 * WAAROM DEZE TESTS BESTAAN
 * ============================================================================
 *
 * Op 2026-08-21 bleek een verse kloon **niet te kunnen starten**:
 *
 *     ✓ 12 migratie(s) toegepast
 *     ✕ tenant-isolatie is niet gegarandeerd:
 *       password authentication failed for user "stroomlijn_cp"
 *     ✕ De database is niet klaar voor gebruik.
 *
 * Oorzaak: `.env` wordt gemaakt door `.env.example` te kopiëren, en dat sjabloon
 * bevat drie URL's met het woord `WACHTWOORD` als plaatshouder. De generator
 * keek of een sleutel *ontbrak of leeg was* — en dat is een plaatshouder geen
 * van beide, dus bleef hij staan. De eigenaarsrol werkte toevallig wel (beide
 * kanten zeiden `WACHTWOORD`), de applicatierol niet.
 *
 * Dat raakt de belofte in `current_state.md` dat lokaal ontwikkelen "Node en
 * verder niets" kost, en het is precies wat `schone-kloon` in CI zou vangen —
 * een CI die nooit gedraaid heeft omdat er geen remote is (G-0b).
 *
 * Er was geen enkele test op dit bestand. Nu wel, en dit is de eerste.
 */

const opruimen: string[] = [];

function tijdelijkeMap(): string {
  const map = mkdtempSync(join(tmpdir(), 'stroomlijn-env-'));
  opruimen.push(map);
  return map;
}

afterEach(() => {
  for (const map of opruimen.splice(0)) rmSync(map, { recursive: true, force: true });
});

/** Het echte sjabloon, niet een nagemaakte kopie — dáár zit de plaatshouder in. */
const SJABLOON = resolve(import.meta.dirname, '..', '.env.example');

describe('env-doctor — de .env van een verse kloon', () => {
  it('vervangt de plaatshouder in alle drie de database-URLs', () => {
    const map = tijdelijkeMap();
    const envPath = join(map, '.env');

    // Precies wat het opstartscript doet: het sjabloon kopiëren.
    writeFileSync(envPath, readFileSync(SJABLOON, 'utf8'), 'utf8');
    expect(readFileSync(envPath, 'utf8')).toContain('WACHTWOORD');

    ensureServerEnv({ envPath, allowGenerate: true });

    const inhoud = readFileSync(envPath, 'utf8');
    expect(inhoud, 'er staat nog een plaatshouder in de .env').not.toContain('WACHTWOORD');

    const waarden = parseEnv(inhoud) as Map<string, string>;
    for (const sleutel of [
      'STROOMLIJN_DATABASE_URL',
      'STROOMLIJN_APP_DATABASE_URL',
      'STROOMLIJN_ADMIN_DATABASE_URL',
    ]) {
      expect(waarden.get(sleutel), `${sleutel} ontbreekt`).toBeDefined();
      expect(waarden.get(sleutel), `${sleutel} draagt nog de plaatshouder`).not.toContain('WACHTWOORD');
    }
  });

  it('zet het applicatiewachtwoord er los bij, en gelijk aan wat in de URL staat', () => {
    // Dit is waar het misging: `db:prepare` maakt de rol aan met
    // STROOMLIJN_DB_APP_PASSWORD, terwijl de applicatie verbindt met wat er in
    // STROOMLIJN_APP_DATABASE_URL staat. Lopen die twee uiteen, dan slagen de
    // migraties (die gaan via de eigenaar) en faalt pas de RLS-controle — met
    // een foutmelding die naar authenticatie wijst en niet naar configuratie.
    const map = tijdelijkeMap();
    const envPath = join(map, '.env');
    writeFileSync(envPath, readFileSync(SJABLOON, 'utf8'), 'utf8');

    ensureServerEnv({ envPath, allowGenerate: true });

    const waarden = parseEnv(readFileSync(envPath, 'utf8')) as Map<string, string>;
    const wachtwoord = waarden.get('STROOMLIJN_DB_APP_PASSWORD');
    const url = waarden.get('STROOMLIJN_APP_DATABASE_URL');

    expect(wachtwoord, 'STROOMLIJN_DB_APP_PASSWORD is niet weggeschreven').toBeDefined();
    expect(wachtwoord).not.toBe('');
    expect(url).toContain(`:${wachtwoord}@`);
  });

  it('laat een ingevulde waarde met rust', () => {
    // Een tweede run mag geen nieuwe wachtwoorden verzinnen: dan werkt de
    // database die er al staat opeens niet meer, en dat is een storing die
    // ontstaat door hulpvaardigheid.
    const map = tijdelijkeMap();
    const envPath = join(map, '.env');
    writeFileSync(envPath, readFileSync(SJABLOON, 'utf8'), 'utf8');

    ensureServerEnv({ envPath, allowGenerate: true });
    const eerste = parseEnv(readFileSync(envPath, 'utf8')) as Map<string, string>;

    ensureServerEnv({ envPath, allowGenerate: true });
    const tweede = parseEnv(readFileSync(envPath, 'utf8')) as Map<string, string>;

    for (const sleutel of [
      'STROOMLIJN_DATABASE_URL',
      'STROOMLIJN_APP_DATABASE_URL',
      'STROOMLIJN_DB_APP_PASSWORD',
      'STROOMLIJN_MASTER_KEY',
      'STROOMLIJN_JWT_SECRET',
    ]) {
      expect(tweede.get(sleutel), `${sleutel} is bij de tweede run veranderd`).toBe(eerste.get(sleutel));
    }
  });

  it('genereert een master key van precies 32 bytes', () => {
    // AES-256-GCM verlangt 32 bytes, en `loadConfig` weigert te starten bij een
    // andere lengte. Een sleutel die één keer te kort gegenereerd wordt, levert
    // een startfout op die naar de configuratie wijst in plaats van hierheen.
    const map = tijdelijkeMap();
    const envPath = join(map, '.env');
    writeFileSync(envPath, readFileSync(SJABLOON, 'utf8'), 'utf8');

    ensureServerEnv({ envPath, allowGenerate: true });

    const waarden = parseEnv(readFileSync(envPath, 'utf8')) as Map<string, string>;
    const sleutel = waarden.get('STROOMLIJN_MASTER_KEY') ?? '';
    expect(sleutel).toMatch(/^[0-9a-f]{64}$/);
  });
});
