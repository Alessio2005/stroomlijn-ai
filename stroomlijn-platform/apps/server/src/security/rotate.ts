import { randomBytes } from 'node:crypto';
import type { Tx } from '../db/pool.js';
import { CredentialVault, vaultAad } from './vault.js';

/**
 * Sleutelrotatie voor `STROOMLIJN_MASTER_KEY`.
 *
 * Alles wat een klant ons toevertrouwt — OAuth-tokens naar zijn boekhouding,
 * API-sleutels, webhook-geheimen, TOTP-secrets — ligt versleuteld onder één
 * master key. Die sleutel roteren hoort routine te zijn: na het vertrek van een
 * beheerder, na een vermoeden van een lek, of gewoon jaarlijks. Zonder script
 * gebeurt dat nooit, want met de hand is het te eng.
 *
 * Twee eigenschappen maken dit veilig genoeg om écht te draaien:
 *
 *  1. **Alles in één transactie.** Loopt er halverwege iets stuk, dan is er
 *     niets gewijzigd. Een half geroteerde kluis zou betekenen dat een deel van
 *     de klanten niet meer bij zijn koppelingen kan.
 *  2. **Verifiëren vóór de commit.** Na het hersleutelen wordt élke doos
 *     opnieuw gelezen mét de nieuwe sleutel. Faalt er één, dan gaat de hele
 *     transactie terug. Het is dus onmogelijk om af te sluiten met geheimen die
 *     niemand meer kan openen.
 *
 * De *additional authenticated data* blijft ongewijzigd: dezelfde tenant, hetzelfde
 * doel, dezelfde verwijzing. Alleen de sleutel eronder verandert.
 */

/** Eén verzameling dozen met dezelfde vorm. */
interface BoxSource {
  readonly label: string;
  readonly table: string;
  readonly column: string;
  readonly purpose: string;
  /** Kolom die als verwijzing in de AAD zit. */
  readonly referenceColumn: string;
}

/**
 * Elke plek waar een versleuteld geheim staat.
 *
 * Deze lijst is de zwakke plek van de rotatie: komt er een kolom bij zonder dat
 * hij hier belandt, dan blijft die achter op de oude sleutel en valt dat pas op
 * als een klant zijn koppeling niet meer kan gebruiken. `assertAllBoxesCovered`
 * hieronder controleert daarom bij elke run dat er in het schema geen
 * `%_box`-kolom bestaat die hier ontbreekt.
 */
export const BOX_SOURCES: readonly BoxSource[] = [
  {
    label: 'OAuth access-tokens',
    table: 'oauth_connections',
    column: 'access_token_box',
    purpose: 'oauth-access',
    referenceColumn: 'provider',
  },
  {
    label: 'OAuth refresh-tokens',
    table: 'oauth_connections',
    column: 'refresh_token_box',
    purpose: 'oauth-refresh',
    referenceColumn: 'provider',
  },
  {
    label: 'Credentials',
    table: 'credentials',
    column: 'secret_box',
    purpose: 'credential',
    referenceColumn: 'name',
  },
  {
    label: 'Webhook-ondertekening',
    table: 'webhook_endpoints',
    column: 'signing_secret_box',
    purpose: 'webhook-secret',
    referenceColumn: 'id',
  },
  {
    label: 'TOTP-geheimen',
    table: 'users',
    column: 'totp_secret_box',
    purpose: 'totp',
    referenceColumn: 'id',
  },
];

export interface RotationCount {
  readonly label: string;
  readonly rotated: number;
  readonly skipped: number;
}

/** Een doos die met de huidige sleutel niet te openen was. */
export interface UnreadableBox {
  readonly table: string;
  readonly id: string;
  readonly tenantId: string;
  readonly label: string;
}

export interface RotationReport {
  readonly counts: readonly RotationCount[];
  readonly total: number;
  readonly verified: number;
  readonly dryRun: boolean;
  readonly unreadable: readonly UnreadableBox[];
}

interface BoxRow {
  id: string;
  tenant_id: string;
  reference: string;
  box: string;
}

/**
 * Vindt kolommen die op een kluisdoos lijken maar niet in `BOX_SOURCES` staan.
 *
 * Goedkoop, en het vangt precies de fout die je pas maanden later ontdekt.
 */
export async function findUncoveredBoxColumns(tx: Tx): Promise<readonly string[]> {
  const rows = await tx.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name LIKE '%\\_box'
      ORDER BY table_name, column_name`,
  );
  const known = new Set(BOX_SOURCES.map((source) => `${source.table}.${source.column}`));
  return rows
    .map((row) => `${row.table_name}.${row.column_name}`)
    .filter((name) => !known.has(name));
}

/**
 * Hersleutelt alle geheimen van de oude naar de nieuwe master key.
 *
 * Draait binnen één transactie; de aanroeper bepaalt of die gecommit wordt.
 * Bij `dryRun` wordt er alleen ontsleuteld — dat bewijst dat de opgegeven oude
 * sleutel klopt, zonder iets te wijzigen.
 */
export async function rotateMasterKey(
  tx: Tx,
  options: {
    currentKey: Buffer;
    nextKey: Buffer;
    dryRun?: boolean;
    /**
     * Ga door wanneer een doos met de huidige sleutel niet te openen is.
     *
     * Standaard uit, en dat hoort zo: normaal betekent zo'n doos dat de
     * verkeerde master key is opgegeven, en dan moet alles stoppen. Maar een
     * database met historie kan een wees bevatten — een geheim uit een tijd
     * waarin een andere sleutel gold, dat niemand ooit nog kan openen. Zonder
     * deze uitweg blokkeert die ene rij elke toekomstige rotatie, en dan is het
     * alternatief handwerk in de database. Wat overgeslagen wordt, staat in het
     * rapport; negeer dat niet.
     */
    skipUnreadable?: boolean;
  },
): Promise<RotationReport> {
  const current = new CredentialVault(options.currentKey);
  const next = new CredentialVault(options.nextKey);
  const dryRun = options.dryRun === true;

  const uncovered = await findUncoveredBoxColumns(tx);
  if (uncovered.length > 0) {
    throw new Error(
      `Deze kolommen bevatten versleutelde geheimen maar staan niet in BOX_SOURCES: ${uncovered.join(', ')}. ` +
        'Vul de lijst aan, anders blijven die geheimen achter op de oude sleutel.',
    );
  }

  const counts: RotationCount[] = [];
  const unreadable: UnreadableBox[] = [];
  const rotatedIds = new Map<string, Set<string>>();
  let total = 0;

  for (const source of BOX_SOURCES) {
    const rows = await tx.query<BoxRow>(
      `SELECT id::text AS id, tenant_id::text AS tenant_id,
              ${source.referenceColumn}::text AS reference, ${source.column} AS box
         FROM ${source.table}
        WHERE ${source.column} IS NOT NULL`,
    );

    let rotated = 0;
    let skipped = 0;
    const done = new Set<string>();

    for (const row of rows) {
      const aad = vaultAad(row.tenant_id, source.purpose, row.reference);
      let rewrapped: string;
      try {
        rewrapped = current.rotate(row.box, next, aad);
      } catch (cause) {
        if (options.skipUnreadable === true) {
          unreadable.push({ table: source.table, id: row.id, tenantId: row.tenant_id, label: source.label });
          skipped += 1;
          continue;
        }
        throw new Error(
          `${source.label}: ${source.table}.${row.id} kon niet ontsleuteld worden met de huidige master key. ` +
            'Klopt STROOMLIJN_MASTER_KEY? De rotatie is afgebroken; er is niets gewijzigd. ' +
            `(${(cause as Error).message})`,
        );
      }

      if (!dryRun) {
        await tx.execute(`UPDATE ${source.table} SET ${source.column} = $2 WHERE id = $1`, [row.id, rewrapped]);
      }
      done.add(row.id);
      rotated += 1;
    }

    counts.push({ label: source.label, rotated, skipped });
    rotatedIds.set(`${source.table}.${source.column}`, done);
    total += rotated;
  }

  if (dryRun) return { counts, total, verified: 0, dryRun, unreadable };

  /* --- Verifiëren vóór de commit ------------------------------------------ */
  //  Alleen wat we zojuist hersleuteld hebben. Overgeslagen wezen zijn per
  //  definitie ook met de nieuwe sleutel niet te openen; die meenemen zou de
  //  controle laten falen op precies datgene waarvoor `skipUnreadable` bestaat.
  let verified = 0;
  for (const source of BOX_SOURCES) {
    const done = rotatedIds.get(`${source.table}.${source.column}`) ?? new Set<string>();
    if (done.size === 0) continue;

    const rows = await tx.query<BoxRow>(
      `SELECT id::text AS id, tenant_id::text AS tenant_id,
              ${source.referenceColumn}::text AS reference, ${source.column} AS box
         FROM ${source.table}
        WHERE ${source.column} IS NOT NULL`,
    );
    for (const row of rows) {
      if (!done.has(row.id)) continue;
      try {
        next.decrypt(row.box, vaultAad(row.tenant_id, source.purpose, row.reference));
      } catch (cause) {
        throw new Error(
          `Controle mislukte op ${source.table}.${row.id}: met de nieuwe sleutel is deze doos niet te openen. ` +
            `De transactie wordt teruggedraaid. (${(cause as Error).message})`,
        );
      }
      verified += 1;
    }
  }

  return { counts, total, verified, dryRun, unreadable };
}

/** Verse master key: 32 bytes voor AES-256, als 64 hex-tekens. */
export function generateMasterKey(): string {
  return randomBytes(32).toString('hex');
}

export function parseMasterKey(raw: string, what: string): Buffer {
  const value = raw.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${what} moet exact 64 hexadecimale tekens zijn (32 bytes voor AES-256-GCM)`);
  }
  return Buffer.from(value, 'hex');
}
