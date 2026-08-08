import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Migratierunner. Bewust minimaal: genummerde SQL-bestanden, één keer
 * uitgevoerd, met een checksum zodat een achteraf gewijzigde migratie opvalt in
 * plaats van stilletjes uiteen te lopen tussen omgevingen.
 *
 * Elke migratie draait in een eigen transactie. Faalt er één, dan is die
 * volledig teruggedraaid en stopt de rest.
 */

const { Client } = pg;

export function migrationsDirectory(): string {
  const override = process.env['STROOMLIJN_MIGRATIONS_DIR'];
  if (override !== undefined && override.trim() !== '') return resolve(override);
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', '..', '..', '..', 'infra', 'db', 'migrations');
}

export interface MigrationFile {
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export function readMigrations(directory: string = migrationsDirectory()): readonly MigrationFile[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((name) => {
      const sql = readFileSync(join(directory, name), 'utf8');
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

export async function runMigrations(
  databaseUrl: string,
  log: (message: string) => void = () => undefined,
  directory: string = migrationsDirectory(),
): Promise<MigrationResult> {
  const migrations = readMigrations(directory);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name        text PRIMARY KEY,
        checksum    text NOT NULL,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )
    `);

    const existing = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM schema_migrations',
    );
    const known = new Map(existing.rows.map((row) => [row.name, row.checksum]));

    for (const migration of migrations) {
      const previous = known.get(migration.name);
      if (previous !== undefined) {
        if (previous !== migration.checksum) {
          throw new Error(
            `Migratie ${migration.name} is gewijzigd nadat hij was toegepast ` +
              `(verwacht ${previous.slice(0, 12)}…, gevonden ${migration.checksum.slice(0, 12)}…). ` +
              'Maak een nieuwe migratie in plaats van een bestaande aan te passen.',
          );
        }
        skipped.push(migration.name);
        continue;
      }

      log(`→ ${migration.name}`);
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          migration.name,
          migration.checksum,
        ]);
        await client.query('COMMIT');
        applied.push(migration.name);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migratie ${migration.name} mislukte: ${(error as Error).message}`, { cause: error });
      }
    }
  } finally {
    await client.end();
  }

  return { applied, skipped };
}
