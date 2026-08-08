import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Laadt `apps/server/.env` wanneer dat bestand er is.
 *
 * In productie komen de variabelen uit de omgeving (systemd, Docker, de
 * secrets-store); een `.env` is puur gemak voor lokaal werk. Bestaande
 * omgevingsvariabelen winnen altijd, zodat een deploy nooit stilletjes door een
 * achtergebleven bestand wordt overruled.
 */
export function loadEnvFile(path?: string): boolean {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidate = path ?? process.env['STROOMLIJN_ENV_FILE'] ?? join(here, '..', '.env');
  const file = resolve(candidate);
  if (!existsSync(file)) return false;

  // Waarden die er al waren, worden ná het laden teruggezet. Dat maakt de
  // voorrangsregel expliciet in plaats van afhankelijk van Node-gedrag.
  const before = new Map(Object.entries(process.env));
  process.loadEnvFile(file);
  for (const [key, value] of before) {
    if (value !== undefined) process.env[key] = value;
  }
  return true;
}
