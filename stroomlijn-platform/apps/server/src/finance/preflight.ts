import { loadEnvFile } from '../env.js';
import { loadConfig } from '../config.js';
import { createServices } from '../services.js';
import { ConnectorSetupError } from './connectorFactory.js';
import { runSync } from './sync.js';
import { runReconciliation } from './services/reconcile.js';
import { getReconciliationSettings, listUnreconciledPayouts, listExceptions } from '../repositories/finance.js';
import { listSyncRuns } from '../repositories/integration.js';

loadEnvFile();

/**
 * Preflight: is deze omgeving klaar voor een echte transactie?
 *
 *   npx tsx apps/server/src/finance/preflight.ts --tenant <uuid>
 *   npx tsx apps/server/src/finance/preflight.ts --tenant <uuid> --sync
 *
 * Waarom dit bestaat: de eerste echte run is bij Mollie onvermijdelijk een
 * *productiegebeurtenis*. Hun Settlements API kent geen testmodus, dus er is
 * geen zandbak waarin je dit een keer droog kunt oefenen. Wat je dan wél wilt,
 * is dat alles wat vooraf te controleren valt ook daadwerkelijk vooraf
 * gecontroleerd is — met echte aanroepen, niet met aannames.
 *
 * De volgorde loopt van goedkoop naar duur:
 *
 *  1. instellingen compleet?           (database, geen netwerk)
 *  2. koppelingen bereikbaar?          (één aanroep per leverancier)
 *  3. levert Mollie iets op?           (leest, schrijft niets)
 *  4. levert Exact openstaande posten? (leest, schrijft niets)
 *  5. reconcilieert het?               (rekent, schrijft niets naar buiten)
 *  6. komt er een voorstel uit?        (schrijft lokaal, wacht op een mens)
 *
 * **Er wordt in geen enkele stap naar buiten geschreven.** Dat is expres: een
 * preflight die iets boekt is geen preflight. De eerste boeking hoort door een
 * mens goedgekeurd te worden in de wachtrij, en dat is precies wat begeleide
 * modus afdwingt.
 *
 * Stap 6 is er sinds de uitzondering-naar-voorstelbrug (fase 5.1) en verdient
 * een waarschuwing, want hij verandert wat "read-only" hier betekent.
 * `runReconciliation` maakt nu voorstellen, en een voorstel is een rij in
 * `financial_executions` plus een goedkeuring. Dat is **lokaal** schrijven — er
 * gaat nog steeds niets naar Mollie of Exact — maar met één "als": zou
 * `supervised_mode` uit staan, dan zou het beleid een voorstel rechtstreeks in
 * de wachtrij kunnen zetten in plaats van bij een mens. Preflight zelf draait
 * geen worker en zou dus nog steeds niets boeken, maar het zou wél uitvoerbaar
 * werk achterlaten dat een draaiende worker oppakt.
 *
 * Daarom staat begeleide modus hieronder als **blokkerende controle** en niet
 * als aanname. Een garantie die afhangt van een standaardwaarde is geen
 * garantie; deze is nu gemeten.
 */

function out(message: string): void {
  process.stdout.write(`${message}\n`);
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const PASS = '✓';
const FAIL = '✗';
const WARN = '!';

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
  /** Blokkeert dit de echte run, of is het alleen iets om te weten? */
  readonly blocking: boolean;
}

async function main(): Promise<void> {
  const tenantId = argument('tenant');
  if (tenantId === undefined) {
    out('Gebruik: preflight.ts --tenant <uuid> [--sync]');
    out('');
    out('  --sync   haalt daadwerkelijk gegevens op en reconcilieert (leest alleen).');
    process.exit(1);
  }

  const config = loadConfig();
  const services = createServices(config);
  const checks: Check[] = [];

  try {
    out('');
    out('  STROOMLIJN — PREFLIGHT');
    out(`  tenant ${tenantId}`);
    out('  ─────────────────────────────────────────────────────────────');
    out('');

    /* ---------------------------------------------------------------- */
    /*  1. Instellingen                                                  */
    /* ---------------------------------------------------------------- */

    const status = await services.connectors.describe(tenantId);

    checks.push({
      name: 'Mollie-sleutel opgeslagen',
      ok: status.mollie.ready,
      detail: status.mollie.detail,
      blocking: true,
    });

    checks.push({
      name: 'Exact volledig ingesteld',
      ok: status.exact.ready,
      detail: status.exact.ready
        ? `administratie ${status.settings.exactDivision}, dagboek ${status.settings.exactBankJournalCode}, ` +
          `tegenrekening ${status.settings.exactSuspenseGlAccount}`
        : `ontbreekt: ${status.exact.missing.join(', ')}`,
      blocking: true,
    });

    // Begeleide modus is wat de belofte "er wordt hier niets geboekt" waarmaakt.
    // Staat hij uit, dan kan de brug een voorstel rechtstreeks in de wachtrij
    // zetten en pakt een draaiende worker het op — niet tijdens deze preflight,
    // maar wel meteen erna. Blokkerend, en met zoveel woorden in de uitleg.
    const reconSettings = await services.database.withTenant(tenantId, (tx) =>
      getReconciliationSettings(tx, tenantId),
    );

    checks.push({
      name: 'Begeleide modus staat aan',
      ok: reconSettings.supervised_mode,
      detail: reconSettings.supervised_mode
        ? 'Elk voorstel wordt eerst aan een mens voorgelegd; er gaat niets vanzelf door.'
        : 'UIT. Voorstellen zouden zonder goedkeuring in de uitvoeringswachtrij belanden en door de ' +
          'worker geboekt worden. Zet supervised_mode aan vóór de eerste echte run.',
      blocking: true,
    });

    /* ---------------------------------------------------------------- */
    /*  2. Bereikbaarheid                                                */
    /* ---------------------------------------------------------------- */

    const probe = async (label: string, build: () => Promise<{ health: () => Promise<{ ok: boolean; detail: string }> }>) => {
      try {
        const adapter = await build();
        const health = await adapter.health();
        checks.push({ name: label, ok: health.ok, detail: health.detail, blocking: true });
        return health.ok;
      } catch (error) {
        checks.push({
          name: label,
          ok: false,
          detail:
            error instanceof ConnectorSetupError
              ? `${error.reason}: ${error.message}`
              : error instanceof Error
                ? error.message
                : String(error),
          blocking: true,
        });
        return false;
      }
    };

    const mollieOk = await probe('Mollie bereikbaar', () => services.connectors.mollie(tenantId));
    const exactOk = await probe('Exact Online bereikbaar', () => services.connectors.exact(tenantId));

    /* ---------------------------------------------------------------- */
    /*  3. De testsleutel-val                                            */
    /* ---------------------------------------------------------------- */

    // Dit is de waarschuwing die de meeste tijd bespaart. Met een test-sleutel
    // werkt alles behalve het enige dat telt: er komt nooit een uitbetaling
    // binnen, want in Mollie's testmodus bestáán settlements niet.
    if (status.mollie.ready) {
      const isLive = await services.database.withTenant(tenantId, async (tx) => {
        const row = await tx.queryOne<{ secret_box: string }>(
          `SELECT secret_box FROM credentials WHERE name = $1`,
          [status.settings.mollieCredentialName],
        );
        if (row === undefined) return false;
        try {
          const { vaultAad } = await import('../security/vault.js');
          const key = services.vault.decrypt(
            row.secret_box,
            vaultAad(tenantId, 'credential', status.settings.mollieCredentialName),
          );
          return key.startsWith('live_');
        } catch {
          return false;
        }
      });

      checks.push({
        name: 'Mollie-sleutel is een live-sleutel',
        ok: isLive,
        detail: isLive
          ? 'Uitbetalingen zijn zichtbaar.'
          : 'TESTSLEUTEL. Mollie levert settlements niet in testmodus — er valt niets te reconciliëren.',
        blocking: true,
      });
    }

    /* ---------------------------------------------------------------- */
    /*  4. Echt ophalen                                                  */
    /* ---------------------------------------------------------------- */

    const doSync = process.argv.includes('--sync');

    if (doSync && mollieOk && exactOk) {
      out('  Gegevens ophalen (leest alleen)...');
      out('');

      const mollie = await services.connectors.mollie(tenantId);
      const mollieRun = await runSync(services.database, mollie, {
        tenantId,
        system: 'mollie',
        resource: 'settlements',
        trigger: 'manual',
        traceId: `preflight-${Date.now()}`,
        maxPages: 1,
      });

      checks.push({
        name: 'Mollie-uitbetalingen opgehaald',
        ok: mollieRun.state !== 'failed',
        detail:
          `${mollieRun.counters.recordsIngested} nieuw, ${mollieRun.counters.recordsDuplicate} al bekend, ` +
          `${mollieRun.counters.recordsRejected} geweigerd` +
          (mollieRun.error === null ? '' : ` — ${mollieRun.error}`),
        blocking: true,
      });

      const exact = await services.connectors.exact(tenantId);
      const exactRun = await runSync(services.database, exact, {
        tenantId,
        system: 'exactonline',
        resource: 'open_items',
        trigger: 'manual',
        traceId: `preflight-${Date.now()}`,
        maxPages: 2,
      });

      checks.push({
        name: 'Openstaande posten opgehaald',
        ok: exactRun.state !== 'failed',
        detail:
          `${exactRun.counters.recordsIngested} nieuw, ${exactRun.counters.recordsDuplicate} al bekend` +
          (exactRun.error === null ? '' : ` — ${exactRun.error}`),
        blocking: true,
      });

      /* -------------------------------------------------------------- */
      /*  5. Reconciliëren                                               */
      /* -------------------------------------------------------------- */

      const payouts = await services.database.withTenant(tenantId, (tx) =>
        listUnreconciledPayouts(tx, tenantId, 1),
      );

      if (payouts.length === 0) {
        checks.push({
          name: 'Er is een uitbetaling om te reconciliëren',
          ok: false,
          detail:
            'Geen ongereconcilieerde uitbetaling gevonden. Mogelijk is er nog niets uitbetaald, ' +
            'of staan alle uitbetalingen nog op "open" en zijn ze dus nog niet definitief.',
          blocking: true,
        });
      } else {
        const payout = payouts[0];
        if (payout !== undefined) {
          checks.push({
            name: 'Uitbetaling sluit',
            ok: payout.balanced,
            detail: payout.balanced
              ? `${payout.reference} — regels tellen op tot het uitbetaalde bedrag`
              : `${payout.reference} — regels tellen NIET op. Dit is een inleesfout, geen boekhoudkundige uitzondering.`,
            blocking: true,
          });

          const result = await runReconciliation(services.database, {
            tenantId,
            payoutId: payout.id,
            traceId: `preflight-${Date.now()}`,
          });

          checks.push({
            name: 'Reconciliatie uitgevoerd',
            ok: result.balanced,
            detail:
              `${result.paymentsConsidered} betalingen bekeken, ${result.matched} gekoppeld, ` +
              `${result.exceptionsRaised} uitzondering(en): ${result.exceptionCodes.join(', ') || 'geen'}`,
            blocking: false,
          });

          /* ------------------------------------------------------------ */
          /*  6. Kwam er een voorstel uit?                                 */
          /* ------------------------------------------------------------ */

          // Dit is de controle die de keten sluit. Vóór de brug eindigde een
          // preflight met "3 uitzonderingen gevonden" en dan hield het op: het
          // scherm toonde het probleem zonder knop. Nu hoort er een goedkeuring
          // tegenover te staan, en zo niet, dan wil je dát weten vóór de klant
          // meekijkt en niet erna.
          const proposals = result.proposals;

          checks.push({
            name: 'Voorstellen aangemaakt',
            ok: proposals !== null && proposals.awaitingApproval + proposals.duplicateSuppressed > 0,
            detail:
              proposals === null
                ? 'Geen voorstellen: de reconciliatie stopte vóór het matchen.'
                : `${proposals.awaitingApproval} wacht op goedkeuring, ` +
                  `${proposals.duplicateSuppressed} al bekend (idempotent onderdrukt), ` +
                  `${proposals.queued} rechtstreeks in de wachtrij, ${proposals.skipped} overgeslagen`,
            // Niet blokkerend: een uitbetaling waarin alles al gekoppeld was en
            // niets openstaat, is een geldige uitkomst zonder voorstellen.
            blocking: false,
          });

          if (proposals !== null && proposals.queued > 0) {
            // Dit hoort niet te kunnen met begeleide modus aan. Kan het toch,
            // dan is er iets mis met het beleid en niet met dit script.
            checks.push({
              name: 'Geen voorstel omzeilde de goedkeuring',
              ok: false,
              detail:
                `${proposals.queued} voorstel(len) staan rechtstreeks in de uitvoeringswachtrij zonder ` +
                `menselijke goedkeuring. Met begeleide modus aan hoort dat onmogelijk te zijn.`,
              blocking: true,
            });
          }

          for (const entry of proposals?.results ?? []) {
            if (entry.kind === 'skipped') {
              out(`    ! overgeslagen (${entry.trigger}): ${entry.detail}`);
            }
          }
        }
      }

      const open = await services.database.withTenant(tenantId, (tx) =>
        listExceptions(tx, tenantId, { status: 'open', limit: 100 }),
      );
      out(`  Openstaande uitzonderingen: ${open.items.length}`);
      for (const item of open.items.slice(0, 10)) {
        out(`    · ${item.severity.padEnd(8)} ${item.code}`);
      }
      out('');

      const runs = await services.database.withTenant(tenantId, (tx) => listSyncRuns(tx, tenantId, { limit: 4 }));
      out('  Laatste synchronisaties:');
      for (const run of runs) {
        out(
          `    · ${run.system}/${run.resource} ${run.state} — ${run.records_ingested} nieuw, ` +
            `trace ${run.trace_id ?? '-'}`,
        );
      }
      out('');
    } else if (doSync) {
      checks.push({
        name: 'Gegevens ophalen',
        ok: false,
        detail: 'Overgeslagen: niet beide koppelingen werken.',
        blocking: true,
      });
    }

    /* ---------------------------------------------------------------- */
    /*  Rapport                                                          */
    /* ---------------------------------------------------------------- */

    out('  ─────────────────────────────────────────────────────────────');
    for (const check of checks) {
      const mark = check.ok ? PASS : check.blocking ? FAIL : WARN;
      out(`  ${mark} ${check.name}`);
      out(`      ${check.detail}`);
    }
    out('  ─────────────────────────────────────────────────────────────');

    const blockers = checks.filter((check) => !check.ok && check.blocking);
    out('');
    if (blockers.length === 0) {
      out('  KLAAR. Alle controles geslaagd.');
      out('');
      out('  De volgende stap gebeurt niet hier maar in het scherm: open');
      out('  Uitzonderingen, bekijk een voorstel en keur het goed. De worker');
      out('  hervalideert dan vlak vóór het boeken en schrijft pas daarna.');
      out('');
      out('  Er is in deze preflight NIETS naar Mollie of Exact geschreven.');
      out('  Lokaal is er wél geschreven: opgehaalde brongegevens, eventuele');
      out('  uitzonderingen, en de voorstellen die op goedkeuring wachten.');
      out('  Dat is de bedoeling — een voorstel is een vraag, geen boeking.');
    } else {
      out(`  NIET KLAAR — ${blockers.length} blokkade(s):`);
      for (const blocker of blockers) out(`    ${FAIL} ${blocker.name}: ${blocker.detail}`);
    }
    out('');

    process.exitCode = blockers.length === 0 ? 0 : 1;
  } finally {
    await services.database.close();
  }
}

await main();
