import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MollieSettlementsConnector } from '@stroomlijn/connectors';
import { MollieAdapter } from '../src/finance/adapters/mollie.js';
import { runSync } from '../src/finance/sync.js';
import { startMollie } from '../../../tools/simulator/mollie.js';
import { volumeDek } from '../../../tools/simulator/scenarios.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * De volumemeting — HIGH-03 van rekenwerk naar meting.
 *
 * ============================================================================
 * WAAROM DIT EEN APART BESTAND IS EN STANDAARD KLEIN DRAAIT
 * ============================================================================
 *
 * [audit.md](../../../../docs/00_meta/audit.md) HIGH-03 staat sinds 2026-08-11
 * open met deze woorden: *"Nobody has run a real backfill, so the 14-day
 * arithmetic is still arithmetic."* Het Schaal-pakket belooft 20.000 orders per
 * maand en niemand heeft ooit gemeten wat dat kost.
 *
 * Twintigduizend betalingen door de hele keten duurt minuten, en een suite die
 * bij elke wijziging minuten kost, is een suite die mensen overslaan. Daarom
 * draait dit standaard op **500** — genoeg om de pagineerlus, de
 * cursorafhandeling en de databaseschrijfsnelheid te meten — en met
 * `STROOMLIJN_SIMULATIE_VOLUME=20000` op het echte pakketformaat.
 *
 * Het getal staat in de uitvoer, altijd. Een meting waarvan je de omvang niet
 * ziet, is een getal zonder eenheid.
 *
 * ============================================================================
 * WAT DIT MEET, EN WAT NIET
 * ============================================================================
 *
 * **Wel:** wandkloktijd, HTTP-verzoeken, en het aantal regels dat werkelijk in
 * PostgreSQL belandt, over de echte keten met RLS aan.
 *
 * **Niet:** Exact Online's plafond van 60 aanroepen per minuut en 5.000 per dag.
 * Dat is het schríjfpad, dat staat achter policy en goedkeuring, en een
 * simulator die zichzelf goedkeuring geeft meet de verkeerde ketting. HIGH-03
 * gaat hiermee van "onbekend" naar "de leeskant is gemeten, de schrijfkant
 * niet". Dat is een eerlijker status dan hij had, en het is niet de hele
 * bevinding.
 */

const ORDERS = Number(process.env['STROOMLIJN_SIMULATIE_VOLUME'] ?? '500');
const RAPPORT = join(import.meta.dirname, '..', '..', '..', '.simulatie-volume.json');

describe.skipIf(!DATABASE_AVAILABLE)('Volumemeting', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let mollie: Awaited<ReturnType<typeof startMollie>>;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    mollie = await startMollie({
      afrekeningen: volumeDek(ORDERS),
      // Mollie's eigen standaard is 50 per pagina; hier iets ruimer omdat de
      // pagineerlus zelf al bewezen is in simulation.test.ts en deze meting over
      // doorvoer gaat.
      paginaGrootte: 100,
    });
  }, 600_000);

  afterAll(async () => {
    await mollie?.stop();
    await context?.close();
  });

  it('verwerkt een maand op pakketformaat en meldt wat het kostte', async () => {
    const begin = Date.now();

    const run = await runSync(
      context.database,
      new MollieAdapter({
        connector: new MollieSettlementsConnector({
          accessToken: async () => 'live_volumesleutel',
          baseUrl: `${mollie.basisUrl}/v2`,
          http: { sleep: async () => {}, retry: { maxAttempts: 2, jitter: false, baseDelayMs: 1 } },
        }),
        settlementsPerBatch: 25,
      }),
      {
        tenantId: tenant.id,
        system: 'mollie',
        resource: 'settlements',
        trigger: 'manual',
        traceId: 'volume',
        maxPages: 50,
      },
    );

    const duurMs = Date.now() - begin;

    const tel = async (tabel: string): Promise<number> => {
      const rijen = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${tabel} WHERE tenant_id = $1`, [tenant.id]),
      );
      return Number(rijen[0]?.n ?? 0);
    };

    const meting = {
      gedraaidOp: new Date().toISOString(),
      ordersGevraagd: ORDERS,
      uitbetalingen: await tel('canonical_payouts'),
      uitbetalingsregels: await tel('canonical_payout_lines'),
      betalingen: await tel('canonical_payments'),
      httpVerzoeken: mollie.verzoeken.length,
      duurMs,
      betalingenPerSeconde: Math.round((await tel('canonical_payments')) / (duurMs / 1000)),
    };

    writeFileSync(RAPPORT, `${JSON.stringify(meting, null, 2)}\n`, 'utf8');
    process.stdout.write(
      `\n  Volumemeting — ${meting.ordersGevraagd} orders gevraagd\n` +
        `    ${meting.uitbetalingen} uitbetalingen · ${meting.betalingen} betalingen · ` +
        `${meting.uitbetalingsregels} regels\n` +
        `    ${meting.httpVerzoeken} HTTP-verzoeken · ${(duurMs / 1000).toFixed(1)} s · ` +
        `${meting.betalingenPerSeconde} betalingen/s\n` +
        `    Niet gemeten: Exact Online's 60/min en 5.000/dag — dat is het schrijfpad.\n\n`,
    );

    expect(run.state).not.toBe('failed');
    expect(meting.betalingen).toBeGreaterThanOrEqual(ORDERS);
    // De pagineerlus moet werkelijk gelopen hebben: één verzoek per afrekening
    // zou betekenen dat er niets gepagineerd is.
    expect(meting.httpVerzoeken).toBeGreaterThan(meting.uitbetalingen);
  }, 1_800_000);
});
