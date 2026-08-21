import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MollieSettlementsConnector } from '@stroomlijn/connectors';
import { MollieAdapter } from '../src/finance/adapters/mollie.js';
import { runSync } from '../src/finance/sync.js';
import { listUnreconciledPayouts } from '../src/repositories/finance.js';
import { startMollie } from '../../../tools/simulator/mollie.js';
import { NIET_GEDEKT, SCENARIOS } from '../../../tools/simulator/scenarios.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * De gesimuleerde begeleide run.
 *
 * ============================================================================
 * WAAROM DIT BESTAAT, IN ÉÉN ALINEA
 * ============================================================================
 *
 * `GET /v2/settlements` kent geen testmodus. Mollie zegt het zelf: *"all API
 * endpoints which are related to business operations, do not support test
 * mode."* **Niemand** kan het afletterpad sandboxen — een goedgekeurd account
 * met een KvK-nummer evenmin. Er blijven twee wegen over: een echte uitbetaling
 * op een echt account, of een simulator die de gedocumenteerde vorm spreekt.
 * Dit is de tweede ([DEC-027](../../../../docs/00_meta/decisions.md)).
 *
 * ============================================================================
 * WAAROM DIT EEN TESTBESTAND IS EN GEEN LOS SCRIPT
 * ============================================================================
 *
 * Omdat het een echte PostgreSQL nodig heeft met de applicatie op de
 * **niet-superuser rol** — row level security bestaat alleen daar, en een
 * simulatie die dat overslaat bewijst niets over tenant-isolatie. Die
 * opstelling staat al in `global-postgres.ts` en `setup.ts`. Een tweede kopie
 * ernaast zou uit elkaar lopen, en de kopie die niet meedoet in `npm test` is
 * de kopie die stilletjes verrot.
 *
 * Gevolg: dit draait mee in elke suite. `npm run simulate` is een dun laagje
 * eromheen dat het rapport afdrukt — dezelfde vorm als `test:corpus` en
 * `validate-corpus.mjs`.
 *
 * ============================================================================
 * WAT HIER WÉL DOORHEEN LOOPT
 * ============================================================================
 *
 * De echte `HttpClient` met zijn retries, de echte pagineerlus, de echte
 * `MollieAdapter`, de echte `runSync` met cursors en sync-runs, de echte
 * repositorylaag, en een echte database met RLS. Er wordt niets gestubd behalve
 * de andere kant van de socket.
 *
 * ============================================================================
 * WAT HIER NIET UIT VOLGT
 * ============================================================================
 *
 * Dat Mollie zich aan zijn eigen specificatie houdt. De simulator is naar
 * diezelfde specificatie gebouwd en kan haar dus niet tegenspreken. Zie
 * `NIET_GEDEKT` voor de volledige lijst; die lijst hoort in het rapport en niet
 * in een voetnoot.
 */

const RAPPORT = join(import.meta.dirname, '..', '..', '..', '.simulatie-rapport.json');

interface Regel {
  readonly scenario: number;
  readonly naam: string;
  readonly waarom: string;
  readonly uitbetaald: number;
  readonly regels: number;
  readonly kostenregels: number;
  readonly kostenCenten: number;
  readonly sluit: boolean;
  readonly verwachtSluit: boolean;
  readonly nietBewezen: string | null;
}

describe.skipIf(!DATABASE_AVAILABLE)('Gesimuleerde begeleide run', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let buurman: TestTenant;
  let mollie: Awaited<ReturnType<typeof startMollie>>;
  let adapter: MollieAdapter;
  const regels: Regel[] = [];

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    buurman = await context.createTenant();

    mollie = await startMollie({
      afrekeningen: SCENARIOS.map((s) => s.afrekening),
      // Klein, zodat de pagineerlus echt loopt: tien afrekeningen worden vijf
      // pagina's, en elke deelverzameling die niet in één pagina past ook.
      paginaGrootte: 2,
      // Eén 500 op de eerste lijstoproep. Toetst dat de retry werkt tegen een
      // echte socket in plaats van tegen een geïnjecteerde fetch.
      eenmaligeStoring: '/v2/settlements',
    });

    adapter = new MollieAdapter({
      connector: new MollieSettlementsConnector({
        accessToken: async () => 'live_simulatorsleutel',
        baseUrl: `${mollie.basisUrl}/v2`,
        // Geen echte wachttijden: de throttle wordt elders getoetst en zou hier
        // alleen de suite vertragen.
        http: { sleep: async () => {}, retry: { maxAttempts: 3, jitter: false, baseDelayMs: 1 } },
      }),
      // Alle scenario's in één run, zodat de cursorlogica over meerdere
      // pagina's heen bewezen wordt in plaats van per stuk.
      settlementsPerBatch: SCENARIOS.length,
    });
  }, 120_000);

  afterAll(async () => {
    await mollie?.stop();
    await context?.close();
  });

  /* ------------------------------------------------------------------------ */
  /*  1. De keten, van socket tot database                                     */
  /* ------------------------------------------------------------------------ */

  it('haalt alle afrekeningen op, over meerdere pagina´s en door een storing heen', async () => {
    const run = await runSync(context.database, adapter, {
      tenantId: tenant.id,
      system: 'mollie',
      resource: 'settlements',
      trigger: 'manual',
      traceId: 'simulatie-1',
      maxPages: 20,
    });

    expect(run.state).not.toBe('failed');

    // Op het aantal **uitbetalingen** tellen en niet op `recordsIngested`: die
    // teller telt élk canoniek record — uitbetalingen, betalingen én
    // crediteringen bij elkaar. Daarop asserteren zou een getal vastleggen dat
    // verandert zodra iemand een betaling aan een scenario toevoegt, en dat is
    // een test die om de verkeerde reden rood wordt.
    const definitief = SCENARIOS.filter((s) => s.afrekening.status !== 'open').length;
    const geteld = await context.database.withTenant(tenant.id, (tx) =>
      tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM canonical_payouts WHERE tenant_id = $1`, [tenant.id]),
    );
    expect(Number(geteld[0]?.n ?? 0)).toBe(definitief);

    // De `open` afrekening is geweigerd met een reden, niet stilzwijgend
    // overgeslagen. Een record dat verdwijnt zonder telling is een record dat
    // niemand mist.
    expect(run.counters.recordsRejected).toBeGreaterThan(0);

    // De storing is werkelijk opgetreden en werkelijk hersteld.
    const lijstOproepen = mollie.verzoeken.filter((v) => v.pad === '/v2/settlements');
    expect(lijstOproepen.length).toBeGreaterThan(1);
  }, 120_000);

  it('legt per scenario de juiste regels vast, inclusief de kosten met vier decimalen', async () => {
    const uitbetalingen = await context.database.withTenant(tenant.id, (tx) =>
      listUnreconciledPayouts(tx, tenant.id, 100),
    );

    for (const scenario of SCENARIOS) {
      if (scenario.afrekening.status === 'open') continue;

      const gevonden = uitbetalingen.find((u) => u.reference === scenario.afrekening.reference);
      expect(gevonden, `scenario ${scenario.nummer} (${scenario.naam}) is niet vastgelegd`).toBeDefined();
      if (gevonden === undefined) continue;

      const lijnen = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ kind: string; amount: string }>(
          `SELECT kind, amount::text FROM canonical_payout_lines WHERE tenant_id = $1 AND payout_id = $2`,
          [tenant.id, gevonden.id],
        ),
      );
      const kop = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ amount: string }>(`SELECT amount::text FROM canonical_payouts WHERE tenant_id = $1 AND id = $2`, [
          tenant.id,
          gevonden.id,
        ]),
      );
      const bedrag = Number(kop[0]?.amount ?? 0);
      const kostenregels = lijnen.filter((l) => l.kind === 'fee');
      const kostenCenten = kostenregels.reduce((som, l) => som + Number(l.amount), 0);

      regels.push({
        scenario: scenario.nummer,
        naam: scenario.naam,
        waarom: scenario.waarom,
        uitbetaald: bedrag,
        regels: lijnen.length,
        kostenregels: kostenregels.length,
        kostenCenten,
        sluit: gevonden.balanced,
        verwachtSluit: scenario.sluit,
        nietBewezen: scenario.nietBewezen ?? null,
      });

      // Dit is de assertie die het defect van 2026-08-21 zou hebben gevangen:
      // een afrekening mét kosten hoort een kostenregel op te leveren, en die
      // regel hoort niet nul te zijn.
      if (scenario.afrekening.kosten.length > 0) {
        expect(kostenregels.length, `scenario ${scenario.nummer} verloor zijn kostenregel`).toBeGreaterThan(0);
        expect(kostenCenten, `scenario ${scenario.nummer} boekte €0,00 aan kosten`).toBeLessThan(0);
      }

      expect(gevonden.balanced, `scenario ${scenario.nummer} (${scenario.naam})`).toBe(scenario.sluit);

      // Scenario 6 legt een gemeten eigenaardigheid vast: dezelfde betaling
      // twee keer in één afrekening levert twee uitbetalingsregels op met
      // dezelfde herkomst, maar één canonieke betaling. De uitbetaling sluit —
      // Mollie's bedrag telde de dubbele post immers ook mee — en de dubbele
      // regel blijft daarna zichtbaar in plaats van weggewerkt. Deze assertie
      // bestaat zodat niemand dat later "oplost" met een sluitpost.
      if (scenario.nummer === 6) {
        const herkomsten = await context.database.withTenant(tenant.id, (tx) =>
          tx.query<{ related_external_id: string; n: string }>(
            `SELECT related_external_id, count(*)::text AS n
               FROM canonical_payout_lines
              WHERE tenant_id = $1 AND payout_id = $2 AND kind = 'payment'
              GROUP BY related_external_id
              ORDER BY count(*) DESC`,
            [tenant.id, gevonden.id],
          ),
        );
        expect(Number(herkomsten[0]?.n ?? 0)).toBe(2);

        const betalingen = await context.database.withTenant(tenant.id, (tx) =>
          tx.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM canonical_payments WHERE tenant_id = $1 AND external_id = $2`,
            [tenant.id, herkomsten[0]?.related_external_id ?? ''],
          ),
        );
        expect(Number(betalingen[0]?.n ?? 0)).toBe(1);
      }
    }

    expect(regels.length).toBeGreaterThan(0);
  }, 120_000);

  /* ------------------------------------------------------------------------ */
  /*  2. De invarianten die een begeleide run tot een begeleide run maken      */
  /* ------------------------------------------------------------------------ */

  it('is idempotent: dezelfde run nog eens levert geen enkele nieuwe regel op', async () => {
    const tel = async (): Promise<number> => {
      const rijen = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM canonical_payout_lines WHERE tenant_id = $1`, [
          tenant.id,
        ]),
      );
      return Number(rijen[0]?.n ?? 0);
    };

    const voor = await tel();
    const run = await runSync(context.database, adapter, {
      tenantId: tenant.id,
      system: 'mollie',
      resource: 'settlements',
      trigger: 'manual',
      traceId: 'simulatie-2',
      maxPages: 20,
      restart: true,
    });
    const na = await tel();

    expect(run.state).not.toBe('failed');
    expect(na).toBe(voor);
    expect(run.counters.recordsIngested).toBe(0);
  }, 120_000);

  it('laat geen enkele regel bij de buurman terechtkomen', async () => {
    // Tenant-isolatie is een release gate in AGENTS.md. Een simulatie die de
    // hele keten doorloopt en dit niet toetst, bewijst het duurste deel niet.
    const bijBuurman = await context.database.withTenant(buurman.id, (tx) =>
      tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM canonical_payout_lines WHERE tenant_id = $1`, [
        buurman.id,
      ]),
    );
    expect(Number(bijBuurman[0]?.n ?? -1)).toBe(0);

    // En de sterkere vorm: de buurman ziet ook niets als hij er niet om vraagt.
    const alles = await context.database.withTenant(buurman.id, (tx) =>
      tx.query<{ n: string }>(`SELECT count(*)::text AS n FROM canonical_payout_lines`),
    );
    expect(Number(alles[0]?.n ?? -1)).toBe(0);
  }, 60_000);

  it('stuurt de sleutel nooit in een URL', async () => {
    // Een token in een pad belandt in elk toegangslog onderweg. Dit is de enige
    // plek waar dat over een échte socket te controleren valt.
    for (const verzoek of mollie.verzoeken) {
      expect(verzoek.pad).not.toContain('live_');
      expect(verzoek.query.toString()).not.toContain('live_');
    }
  });

  /* ------------------------------------------------------------------------ */
  /*  3. Het rapport                                                           */
  /* ------------------------------------------------------------------------ */

  it('schrijft het rapport weg', () => {
    writeFileSync(
      RAPPORT,
      `${JSON.stringify(
        {
          gedraaidOp: new Date().toISOString(),
          scenarios: regels,
          verzoeken: mollie.verzoeken.length,
          nietGedekt: NIET_GEDEKT,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    expect(regels.length).toBeGreaterThan(0);
  });
});
