#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

/**
 * Ruimt de tenants op die de integratietests achterlaten.
 *
 * De tests draaien tegen een échte PostgreSQL en ruimen zichzelf op via
 * `close()` — maar een test die halverwege breekt komt daar niet aan toe. Zulke
 * restanten zijn meestal onschuldig, met één uitzondering: de rotatie van de
 * master key raakt élke doos in de database, en een achtergebleven tenant met
 * geheimen onder een weggegooide sleutel blokkeert dan iedere volgende rotatie.
 *
 * Alleen slugs die met `test-` beginnen; dat is het patroon uit `createTenant`
 * in de testopstelling. Echte klanten hebben een slug op basis van hun
 * bedrijfsnaam en blijven ongemoeid.
 */

function databaseUrl() {
  const fromEnv = process.env['STROOMLIJN_DATABASE_URL'];
  if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv.trim();

  const envPath = join(process.cwd(), 'apps', 'server', '.env');
  try {
    const match = /^STROOMLIJN_DATABASE_URL=(.*)$/m.exec(readFileSync(envPath, 'utf8'));
    if (match !== null) return (match[1] ?? '').trim();
  } catch {
    // Geen .env; dan moet de variabele uit de omgeving komen.
  }
  process.stderr.write('STROOMLIJN_DATABASE_URL ontbreekt\n');
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl() });
await client.connect();

try {
  // `test-…` komt uit `createTenant`, `testbedrijf-…` uit de registratieroute
  // die de accounttests aanroepen.
  const removed = await client.query("DELETE FROM tenants WHERE slug LIKE 'test-%' OR slug LIKE 'testbedrijf-%'");
  const remaining = await client.query('SELECT count(*)::int AS n FROM tenants');
  process.stdout.write(
    `✓ ${removed.rowCount} testtenant(s) verwijderd; ${remaining.rows[0].n} tenant(s) over\n`,
  );
} finally {
  await client.end();
}
