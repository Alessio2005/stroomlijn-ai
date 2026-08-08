import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findUncoveredBoxColumns, rotateMasterKey } from '../src/security/rotate.js';
import { CredentialVault, vaultAad } from '../src/security/vault.js';
import { DATABASE_AVAILABLE, createTestContext, type TestContext, type TestTenant } from './setup.js';

/**
 * Sleutelrotatie.
 *
 * De vraag die deze tests moeten beantwoorden is niet "draait het script",
 * maar: kan een rotatie de kluis stukmaken? Alle drie de gevaarlijke scenario's
 * staan hieronder — een verkeerde huidige sleutel, een kolom die vergeten is,
 * en een halve rotatie.
 *
 * **Let op de opruiming per test.** Rotatie is platformbreed: hij pakt élke
 * doos van élke tenant. Blijft er uit een vorige test een tenant staan die al
 * op een andere sleutel over is, dan weigert de volgende rotatie terecht — die
 * kan die dozen immers niet openen. Dat is precies het gedrag dat je wilt, maar
 * het betekent dat elke test met een schone lei moet beginnen.
 */

const suite = DATABASE_AVAILABLE ? describe : describe.skip;

suite('Rotatie van de master key', () => {
  let context: TestContext;

  beforeAll(async () => {
    context = await createTestContext();
  });

  afterAll(async () => {
    await context.close();
  });

  /**
   * Een tenant die na afloop verdwijnt. Zie de kop: een achterblijver op een
   * andere sleutel maakt elke volgende rotatie in dit bestand onmogelijk.
   */
  async function withTenant(fn: (tenant: TestTenant) => Promise<void>): Promise<void> {
    const tenant = await context.createTenant();
    try {
      await fn(tenant);
    } finally {
      await context.database.withSystem((tx) => tx.execute('DELETE FROM tenants WHERE id = $1', [tenant.id]));
    }
  }

  /** Zet van elke soort geheim er één neer, met de juiste AAD. */
  async function seedSecrets(tenant: TestTenant, key: Buffer): Promise<Record<string, string>> {
    const vault = new CredentialVault(key);
    const plain = {
      access: `access-${randomBytes(6).toString('hex')}`,
      refresh: `refresh-${randomBytes(6).toString('hex')}`,
      credential: `mollie-key-${randomBytes(6).toString('hex')}`,
      webhook: `whsec-${randomBytes(6).toString('hex')}`,
      totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    };

    await context.database.withTenant(tenant.id, async (tx) => {
      await tx.execute(
        `INSERT INTO oauth_connections (tenant_id, provider, label, status, access_token_box, refresh_token_box)
         VALUES ($1, 'moneybird', 'Boekhouding', 'connected', $2, $3)`,
        [
          tenant.id,
          vault.encrypt(plain.access, vaultAad(tenant.id, 'oauth-access', 'moneybird')),
          vault.encrypt(plain.refresh, vaultAad(tenant.id, 'oauth-refresh', 'moneybird')),
        ],
      );
      await tx.execute(
        `INSERT INTO credentials (tenant_id, name, kind, secret_box) VALUES ($1, 'mollie', 'api_key', $2)`,
        [tenant.id, vault.encrypt(plain.credential, vaultAad(tenant.id, 'credential', 'mollie'))],
      );

      // De AAD van een webhook-geheim bevat het id van het endpoint, dus dat
      // moet eerst bestaan.
      const endpoint = await tx.queryOne<{ id: string }>(
        `INSERT INTO webhook_endpoints (tenant_id, slug, source, engine_webhook_path, require_signature)
         VALUES ($1, $2, 'mollie', '/webhook/test', true) RETURNING id`,
        [tenant.id, `rot-${randomBytes(8).toString('hex')}`],
      );
      await tx.execute('UPDATE webhook_endpoints SET signing_secret_box = $2 WHERE id = $1', [
        endpoint?.id,
        vault.encrypt(plain.webhook, vaultAad(tenant.id, 'webhook-secret', endpoint?.id as string)),
      ]);

      await tx.execute('UPDATE users SET totp_secret_box = $2 WHERE id = $1', [
        tenant.userId,
        vault.encrypt(plain.totp, vaultAad(tenant.id, 'totp', tenant.userId)),
      ]);
    });

    return plain;
  }

  /** Leest alle dozen van deze tenant terug en ontsleutelt ze met `key`. */
  async function readSecrets(tenant: TestTenant, key: Buffer): Promise<Record<string, string>> {
    const vault = new CredentialVault(key);
    return context.database.withTenant(tenant.id, async (tx) => {
      const oauth = await tx.queryOne<{ access_token_box: string; refresh_token_box: string }>(
        'SELECT access_token_box, refresh_token_box FROM oauth_connections WHERE tenant_id = $1',
        [tenant.id],
      );
      const credential = await tx.queryOne<{ secret_box: string }>(
        `SELECT secret_box FROM credentials WHERE tenant_id = $1 AND name = 'mollie'`,
        [tenant.id],
      );
      const endpoint = await tx.queryOne<{ id: string; signing_secret_box: string }>(
        'SELECT id::text AS id, signing_secret_box FROM webhook_endpoints WHERE signing_secret_box IS NOT NULL',
      );
      const user = await tx.queryOne<{ totp_secret_box: string }>('SELECT totp_secret_box FROM users WHERE id = $1', [
        tenant.userId,
      ]);

      return {
        access: vault.decrypt(oauth?.access_token_box as string, vaultAad(tenant.id, 'oauth-access', 'moneybird')),
        refresh: vault.decrypt(oauth?.refresh_token_box as string, vaultAad(tenant.id, 'oauth-refresh', 'moneybird')),
        credential: vault.decrypt(credential?.secret_box as string, vaultAad(tenant.id, 'credential', 'mollie')),
        webhook: vault.decrypt(
          endpoint?.signing_secret_box as string,
          vaultAad(tenant.id, 'webhook-secret', endpoint?.id as string),
        ),
        totp: vault.decrypt(user?.totp_secret_box as string, vaultAad(tenant.id, 'totp', tenant.userId)),
      };
    });
  }

  it('dekt elke kolom met versleutelde geheimen', async () => {
    // Deze test is het vangnet voor de volgende migratie: komt er een
    // `*_box`-kolom bij zonder dat BOX_SOURCES wordt aangevuld, dan valt hij
    // hier om in plaats van bij een klant die zijn koppeling kwijt is.
    const uncovered = await context.database.withSystem((tx) => findUncoveredBoxColumns(tx));
    expect(uncovered).toEqual([]);
  });

  it('hersleutelt alles en laat de inhoud ongewijzigd', async () => {
    await withTenant(async (tenant) => {
      const oldKey = context.config.masterKey;
      const newKey = randomBytes(32);

      const original = await seedSecrets(tenant, oldKey);

      const report = await context.database.withSystem((tx) =>
        rotateMasterKey(tx, { currentKey: oldKey, nextKey: newKey, skipUnreadable: true }),
      );
      expect(report.total).toBeGreaterThanOrEqual(5);
      // Verifiëren gebeurt vóór de commit; elk geroteerd geheim is opnieuw gelezen.
      expect(report.verified).toBe(report.total);

      expect(await readSecrets(tenant, newKey)).toEqual(original);
    });
  });

  it('laat de oude sleutel na rotatie niet meer werken', async () => {
    await withTenant(async (tenant) => {
      const oldKey = context.config.masterKey;
      const newKey = randomBytes(32);
      await seedSecrets(tenant, oldKey);

      await context.database.withSystem((tx) =>
        rotateMasterKey(tx, { currentKey: oldKey, nextKey: newKey, skipUnreadable: true }),
      );

      await expect(readSecrets(tenant, oldKey)).rejects.toThrow();
    });
  });

  it('breekt af en wijzigt niets bij een verkeerde huidige sleutel', async () => {
    await withTenant(async (tenant) => {
      const goedeSleutel = context.config.masterKey;
      const original = await seedSecrets(tenant, goedeSleutel);

      const verkeerd = randomBytes(32);
      await expect(
        context.database.withSystem((tx) => rotateMasterKey(tx, { currentKey: verkeerd, nextKey: randomBytes(32) })),
      ).rejects.toThrow(/kon niet ontsleuteld worden/);

      // De transactie is teruggedraaid, dus alles staat er nog zoals het was.
      expect(await readSecrets(tenant, goedeSleutel)).toEqual(original);
    });
  });

  it('meldt een doos die met geen enkele sleutel meer te openen is', async () => {
    await withTenant(async (tenant) => {
      const oldKey = context.config.masterKey;
      await seedSecrets(tenant, oldKey);

      // Een wees: versleuteld onder een sleutel die niemand meer heeft. Zulke
      // rijen ontstaan in de praktijk na een halve migratie of een verloren
      // sleutel, en zonder uitweg blokkeren ze elke volgende rotatie.
      const verdwenenSleutel = new CredentialVault(randomBytes(32));
      await context.database.withTenant(tenant.id, (tx) =>
        tx.execute(
          `INSERT INTO credentials (tenant_id, name, kind, secret_box) VALUES ($1, 'wees', 'api_key', $2)`,
          [tenant.id, verdwenenSleutel.encrypt('onbereikbaar', vaultAad(tenant.id, 'credential', 'wees'))],
        ),
      );

      // Zonder uitweg: alles stopt, en dat is de juiste standaard.
      await expect(
        context.database.withSystem((tx) =>
          rotateMasterKey(tx, { currentKey: oldKey, nextKey: randomBytes(32) }),
        ),
      ).rejects.toThrow(/kon niet ontsleuteld worden/);

      // Mét uitweg: de rest gaat door en de wees staat in het rapport.
      const newKey = randomBytes(32);
      const report = await context.database.withSystem((tx) =>
        rotateMasterKey(tx, { currentKey: oldKey, nextKey: newKey, skipUnreadable: true }),
      );

      const wees = report.unreadable.find((box) => box.tenantId === tenant.id);
      expect(wees).toMatchObject({ table: 'credentials', label: 'Credentials' });
      // De verificatie slaat overgeslagen dozen over; anders zou hij hier
      // struikelen over precies datgene waarvoor de uitweg bedoeld is.
      expect(report.verified).toBe(report.total);
    });
  });

  it('doet in een droogloop niets', async () => {
    await withTenant(async (tenant) => {
      const oldKey = context.config.masterKey;
      const original = await seedSecrets(tenant, oldKey);

      const report = await context.database.withSystem((tx) =>
        rotateMasterKey(tx, { currentKey: oldKey, nextKey: randomBytes(32), dryRun: true, skipUnreadable: true }),
      );
      expect(report.dryRun).toBe(true);
      expect(report.total).toBeGreaterThanOrEqual(5);
      expect(report.verified).toBe(0);

      expect(await readSecrets(tenant, oldKey)).toEqual(original);
    });
  });
});
