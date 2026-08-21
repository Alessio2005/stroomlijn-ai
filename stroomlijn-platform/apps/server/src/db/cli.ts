import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadEnvFile } from '../env.js';
import { hashPassword } from '../security/password.js';
import { createTenantWithOwner } from '../repositories/identity.js';
import { Database } from './pool.js';
import { runMigrations } from './migrate.js';

loadEnvFile();

/**
 * Beheercommando's voor de database.
 *
 *   npm run migrate -w @stroomlijn/control-plane
 *   npx tsx src/db/cli.ts bootstrap
 *   npx tsx src/db/cli.ts prepare
 *   npx tsx src/db/cli.ts seed-tenant --slug demo --name "Demo BV" --email a@b.nl
 *
 * `bootstrap` is de enige stap die superuser-rechten nodig heeft: hij maakt de
 * database, de eigenaarsrol en — cruciaal — de aparte applicatierol aan. Die
 * scheiding ís de tenant-isolatie: de applicatie draait onder een rol die de
 * tabellen niet bezit en RLS dus niet kan omzeilen.
 *
 * `prepare` is de startcommando-variant: bootstrap (als er superuser-gegevens
 * zijn), migreren en verifiëren dat Row Level Security écht geldt. Alle drie de
 * stappen zijn idempotent, zodat het opstartscript ze bij elke start kan draaien.
 */

const { Client } = pg;

function out(message: string): void {
  process.stdout.write(`${message}\n`);
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') fail(`Omgevingsvariabele ${name} ontbreekt`);
  return value.trim();
}

/** Identifiers kunnen niet als parameter mee; daarom expliciet valideren. */
function safeIdentifier(value: string, what: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(value)) {
    fail(`${what} "${value}" mag alleen kleine letters, cijfers en underscores bevatten`);
  }
  return value;
}

/**
 * @param options.withHints Toon de "zet dit in je omgeving"-regels aan het eind.
 *   Bij `prepare` staan die waarden er al; ze dan tóch tonen leest als een
 *   openstaande taak die er niet is.
 */
async function bootstrap(options: { withHints?: boolean } = {}): Promise<void> {
  const adminUrl = env('STROOMLIJN_ADMIN_DATABASE_URL');
  const databaseName = safeIdentifier(process.env['STROOMLIJN_DB_NAME'] ?? 'stroomlijn_control', 'Databasenaam');
  const ownerRole = safeIdentifier(process.env['STROOMLIJN_DB_OWNER'] ?? 'stroomlijn', 'Eigenaarsrol');
  const appRole = safeIdentifier(process.env['STROOMLIJN_DB_APP_ROLE'] ?? 'stroomlijn_cp', 'Applicatierol');
  const appPassword = process.env['STROOMLIJN_DB_APP_PASSWORD'] ?? randomBytes(18).toString('base64url');

  if (ownerRole === appRole) {
    fail('De applicatierol mag niet gelijk zijn aan de eigenaarsrol — dan omzeilt hij row level security');
  }

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    /*
     * De eigenaarsrol.
     *
     * Deze functie beloofde hem in zijn eigen toelichting al aan te maken, en
     * deed dat niet. Het gevolg was dat een verse database — of dat nu een
     * lege Docker-volume, een meegeleverd cluster of een nieuwe server was —
     * strandde op `role "stroomlijn" does not exist`, met als enige uitweg een
     * psql-commando dat alleen in de CI-configuratie stond. De testopstelling
     * loste het apart op, CI loste het apart op, en wie het lokaal probeerde
     * kwam er niet uit.
     *
     * Hij wordt hier aangemaakt en nergens anders. Bewust NOSUPERUSER en
     * NOBYPASSRLS: de eigenaar hoeft RLS niet te omzeilen om zijn werk te doen —
     * hij bezit de tabellen, dus policies gelden voor hem toch al niet. Wat hij
     * níét mag, is dat recht óók nog formeel hebben, want dan is de enige
     * overgebleven controle op een verkeerd geconfigureerde applicatierol
     * (`assertRowLevelSecurity()`) niet meer betekenisvol.
     */
    const ownerPassword =
      process.env['STROOMLIJN_DB_OWNER_PASSWORD'] ?? passwordFromUrl(process.env['STROOMLIJN_DATABASE_URL']);
    const existingOwner = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [ownerRole]);
    if (existingOwner.rowCount === 0) {
      if (ownerPassword === undefined) {
        fail(
          `Rol ${ownerRole} bestaat niet en er is geen wachtwoord om hem mee aan te maken.\n` +
            `  Oorzaak:     STROOMLIJN_DB_OWNER_PASSWORD ontbreekt en STROOMLIJN_DATABASE_URL bevat geen wachtwoord.\n` +
            `  Oplossing:   zet STROOMLIJN_DATABASE_URL met wachtwoord in apps/server/.env en draai opnieuw.\n` +
            `  Gevolg:      zonder eigenaarsrol kan de database niet aangemaakt worden.`,
        );
      }
      await admin.query(
        `CREATE ROLE ${ownerRole} LOGIN PASSWORD ${literal(ownerPassword)} NOSUPERUSER NOBYPASSRLS NOCREATEROLE`,
      );
      out(`✓ eigenaarsrol ${ownerRole} aangemaakt`);
    } else {
      out(`• eigenaarsrol ${ownerRole} bestaat al`);
    }

    const existingRole = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appRole]);
    if (existingRole.rowCount === 0) {
      await admin.query(`CREATE ROLE ${appRole} LOGIN PASSWORD ${literal(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
      out(`✓ applicatierol ${appRole} aangemaakt`);
      /*
       * Het wachtwoord alleen tonen als het hier bedacht is.
       *
       * Kwam het uit de omgeving, dan weet de aanroeper het al en is afdrukken
       * puur verlies: het staat daarna in de terminalgeschiedenis, in het
       * logbestand van het opstartscript en in de uitvoer van elke CI-run die
       * dit commando draait. AGENTS.md verbiedt het loggen van een wachtwoord;
       * de uitzondering is een waarde die anders onherhaalbaar verloren gaat.
       */
      if (process.env['STROOMLIJN_DB_APP_PASSWORD'] === undefined) {
        out(`  wachtwoord: ${appPassword}`);
        out('  zet dit in STROOMLIJN_DB_APP_PASSWORD — het is hierna niet meer op te vragen');
      }
    } else {
      if (process.env['STROOMLIJN_DB_APP_PASSWORD'] !== undefined) {
        await admin.query(`ALTER ROLE ${appRole} PASSWORD ${literal(appPassword)}`);
        out(`✓ wachtwoord van ${appRole} bijgewerkt`);
      } else {
        out(`• applicatierol ${appRole} bestaat al`);
      }
    }
    // Ook een bestaande rol mag RLS niet omzeilen.
    await admin.query(`ALTER ROLE ${appRole} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`);

    const existingDb = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
    if (existingDb.rowCount === 0) {
      /**
       * `TEMPLATE template0` is hier niet optioneel.
       *
       * PostgreSQL kopieert standaard `template1`, en dan mag je alleen de
       * codering vragen die `template1` al heeft. Is het cluster met een
       * andere systeemlocale geïnitialiseerd -- WIN1252 op een Nederlandse
       * Windows, LATIN1 op een oudere server -- dan weigert deze regel met
       * *"new encoding (UTF8) is incompatible with the encoding of the template
       * database"* en komt er geen database. `template0` is de lege sjabloon
       * die daar geen mening over heeft, en die deze opdracht dus draagbaar
       * maakt.
       *
       * Gevonden op 2026-08-21, en pas toen: dit pad werd op Windows nooit
       * gelopen omdat de testopstelling nooit tot hier kwam.
       */
      await admin.query(`CREATE DATABASE ${databaseName} OWNER ${ownerRole} TEMPLATE template0 ENCODING 'UTF8'`);
      out(`✓ database ${databaseName} aangemaakt (eigenaar ${ownerRole})`);
    } else {
      out(`• database ${databaseName} bestaat al`);
    }

    await admin.query(`GRANT CONNECT ON DATABASE ${databaseName} TO ${appRole}`);
  } finally {
    await admin.end();
  }

  // Publiek schema dichtzetten: alleen de eigenaar mag er objecten maken.
  const target = new URL(adminUrl);
  target.pathname = `/${databaseName}`;
  const inDatabase = new Client({ connectionString: target.toString() });
  await inDatabase.connect();
  try {
    await inDatabase.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await inDatabase.query(`GRANT USAGE ON SCHEMA public TO ${appRole}`);
    await inDatabase.query(`ALTER SCHEMA public OWNER TO ${ownerRole}`);
    out('✓ rechten op schema public gezet');
  } finally {
    await inDatabase.end();
  }

  if (options.withHints !== false) {
    out('');
    out('Zet nu in de omgeving:');
    out(`  STROOMLIJN_DATABASE_URL=postgresql://${ownerRole}:<wachtwoord>@<host>:<poort>/${databaseName}`);
    out(`  STROOMLIJN_APP_DATABASE_URL=postgresql://${appRole}:${appPassword}@<host>:<poort>/${databaseName}`);
  }
}

/** PostgreSQL-stringliteral; alleen voor waarden die niet als parameter kunnen. */
function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Het wachtwoord uit een verbindings-URL, als er een in staat.
 *
 * Zo hoeft niemand hetzelfde wachtwoord op twee plekken te zetten: de URL die
 * de applicatie tóch al gebruikt, is de bron.
 */
function passwordFromUrl(url: string | undefined): string | undefined {
  if (url === undefined || url.trim() === '') return undefined;
  try {
    const password = new URL(url).password;
    return password === '' ? undefined : decodeURIComponent(password);
  } catch {
    return undefined;
  }
}

async function migrate(): Promise<void> {
  const result = await runMigrations(env('STROOMLIJN_DATABASE_URL'), out);
  if (result.applied.length === 0) {
    out(`• geen nieuwe migraties (${result.skipped.length} al toegepast)`);
  } else {
    out(`✓ ${result.applied.length} migratie(s) toegepast`);
  }
}

async function seedTenant(): Promise<void> {
  const slug = argument('slug');
  const name = argument('name');
  const email = argument('email');
  const password = argument('password') ?? randomBytes(12).toString('base64url');
  if (slug === undefined || name === undefined || email === undefined) {
    fail('Gebruik: seed-tenant --slug <slug> --name "<naam>" --email <adres> [--password <wachtwoord>]');
  }
  if (password.length < 12) fail('Het wachtwoord moet minstens 12 tekens lang zijn');

  const database = new Database({
    databaseUrl: env('STROOMLIJN_DATABASE_URL'),
    appDatabaseUrl: process.env['STROOMLIJN_APP_DATABASE_URL'] ?? env('STROOMLIJN_DATABASE_URL'),
    poolSize: 2,
  });

  try {
    const passwordHash = await hashPassword(password);
    const result = await database.withSystem((tx) =>
      createTenantWithOwner(tx, {
        slug,
        name,
        ownerEmail: email,
        ownerPasswordHash: passwordHash,
        ownerName: email,
      }),
    );
    out(`✓ tenant ${result.tenant.slug} aangemaakt (${result.tenant.id})`);
    out(`✓ eigenaar ${result.owner.email}`);
    if (argument('password') === undefined) out(`  wachtwoord: ${password}`);
  } finally {
    await database.close();
  }
}

/**
 * Controleert dat de applicatierol daadwerkelijk onder RLS valt.
 *
 * Dit is dezelfde controle die het Control Plane bij het opstarten doet. Hem
 * hier apart draaien maakt het verschil tussen "de server start niet en ik weet
 * niet waarom" en een concrete melding vóór er iets luistert.
 */
async function checkRls(): Promise<void> {
  const database = new Database({
    databaseUrl: env('STROOMLIJN_DATABASE_URL'),
    appDatabaseUrl: env('STROOMLIJN_APP_DATABASE_URL'),
    poolSize: 2,
  });
  try {
    await database.assertRowLevelSecurity();
    out('✓ row level security is actief op de applicatierol');
  } catch (error) {
    fail(`✕ tenant-isolatie is niet gegarandeerd: ${(error as Error).message}`);
  } finally {
    await database.close();
  }
}

/** Alles wat er moet gebeuren voordat het Control Plane mag luisteren. */
async function prepare(): Promise<void> {
  const adminUrl = process.env['STROOMLIJN_ADMIN_DATABASE_URL']?.trim() ?? '';
  if (adminUrl === '') {
    out('• geen STROOMLIJN_ADMIN_DATABASE_URL — bootstrap overgeslagen');
  } else {
    await bootstrap({ withHints: false });
  }
  await migrate();
  await checkRls();
}

/**
 * Wat PostgreSQL zei, in één zin.
 *
 * Zonder deze vertaling belandde een databasefout hier als onafgehandelde
 * afwijzing, en dumpte Node veertien regels stacktrace uit `pg-protocol` over
 * het opstartscript heen. Dat is precies wat `AGENTS.md` verbiedt: een
 * startfout hoort een zin te zijn waar iemand iets mee kan, en niet het
 * binnenwerk van een pakket dat hij niet heeft geschreven.
 *
 * Alleen codes die hier daadwerkelijk zijn voorgekomen of die logisch volgen
 * uit de vier dingen die dit commando doet — verbinden, aanmaken, migreren,
 * controleren. Voor de rest blijft de oorspronkelijke melding staan.
 */
function verklaar(error: unknown): { melding: string; oplossing: string } | null {
  const code = (error as { code?: string } | null)?.code ?? '';
  switch (code) {
    case '57P03':
      return {
        melding: 'De database luistert wel, maar is nog bezig met opstarten.',
        oplossing:
          'Dit lost zichzelf op: PostgreSQL herstelt van een vorige sessie. Wacht tot ' +
          '.dev-database/postgres.log "ready to accept connections" meldt en start opnieuw.',
      };
    case '57P02':
      return {
        melding: 'De database is tijdens deze opdracht afgesloten.',
        oplossing: 'Kijk in .dev-database/postgres.log waarom, en start het platform opnieuw.',
      };
    case '28P01':
    case '28000':
      return {
        melding: 'De database weigert de opgegeven gegevens.',
        oplossing:
          'Het wachtwoord in apps/server/.env past niet bij deze database. Zet het juiste ' +
          'wachtwoord, of verwijder .dev-database/ voor een verse database.',
      };
    case 'ECONNREFUSED':
      return {
        melding: 'Er luistert niets op het adres van de database.',
        oplossing: 'Start het platform met `npm run dev:start`, dat zet de database zelf klaar.',
      };
    default:
      return null;
  }
}

const command = process.argv[2];
try {
  switch (command) {
    case 'bootstrap':
      await bootstrap();
      break;
    case 'migrate':
      await migrate();
      break;
    case 'check-rls':
      await checkRls();
      break;
    case 'prepare':
      await prepare();
      break;
    case 'seed-tenant':
      await seedTenant();
      break;
    default:
      fail('Onbekend commando. Gebruik: bootstrap | migrate | check-rls | prepare | seed-tenant');
  }
} catch (error) {
  const uitleg = verklaar(error);
  if (uitleg === null) {
    fail(error instanceof Error ? error.message : String(error));
  } else {
    process.stderr.write(`${uitleg.melding}\n${uitleg.oplossing}\n`);
    process.exit(1);
  }
}
