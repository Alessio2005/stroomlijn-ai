import type { Database } from '../db/pool.js';
import { executions as executionMetric } from '../observability/metrics.js';
import { captureError } from '../observability/sentry.js';
import {
  freezeUsageDay,
  listBillableTenants,
  listUnreportedUsage,
  markUsageReported,
} from '../repositories/billing.js';
import type { StripeClient } from './stripe.js';

/**
 * De scheduler.
 *
 * Tot nu toe had het platform er geen — dat was bevinding 4 uit de
 * Go-to-Market-audit, en het is de reden dat verbruiksfacturatie niet kón: er
 * was niets dat uit zichzelf telde. Deze klasse doet twee dingen, elke nacht:
 *
 *  1. **Dagen afsluiten.** Voor elke tenant wordt het verbruik van een
 *     afgelopen dag geteld en bevroren. Daarna verandert dat getal nooit meer.
 *  2. **Melden bij Stripe.** Bevroren dagen die nog niet gemeld zijn, gaan
 *     alsnog de deur uit.
 *
 * Drie eigenschappen die het veilig maken om onbewaakt te laten draaien:
 *
 *  - **Een advisory lock.** Draaien er twee instanties, dan doet er één het
 *    werk. Zonder die grendel meldt elke instantie hetzelfde verbruik, en dan
 *    betaalt de klant dubbel.
 *  - **Terugkijken.** Er wordt niet alleen naar gisteren gekeken maar een aantal
 *    dagen terug. Een gemiste nacht — herstart, storing, uitgezette server —
 *    haalt zichzelf daarmee in.
 *  - **Tellen en melden zijn gescheiden.** Ligt Stripe eruit, dan is het
 *    verbruik toch geteld en bevroren; de melding volgt de eerstvolgende ronde.
 */

/** Zelfde getal op elke instantie; hiermee pakken ze dezelfde grendel. */
const ADVISORY_LOCK_KEY = 4_182_337_001;

/**
 * Hoeveel dagen er teruggekeken wordt bij het afsluiten.
 *
 * Zeven: dat overbrugt een weekend plus een werkdag zonder dat iemand hoeft in
 * te grijpen, en het is kort genoeg dat een dag niet ongemerkt weken blijft
 * liggen.
 */
const LOOKBACK_DAYS = 7;

export interface SchedulerDependencies {
  readonly database: Database;
  readonly stripe: StripeClient | undefined;
  /** Naam van de Stripe-meter waarop executies geteld worden. */
  readonly meterEventName: string;
  readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: Record<string, unknown>) => void;
  /** Injecteerbaar zodat tests niet van de echte klok afhangen. */
  readonly now?: () => Date;
}

export interface SchedulerRunReport {
  readonly frozenDays: number;
  readonly reportedDays: number;
  readonly skipped: boolean;
  readonly errors: readonly string[];
}

/** `YYYY-MM-DD` in UTC; dezelfde grens die de database gebruikt. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export class BillingScheduler {
  private readonly dependencies: SchedulerDependencies;
  private readonly log: NonNullable<SchedulerDependencies['log']>;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(dependencies: SchedulerDependencies) {
    this.dependencies = dependencies;
    this.log = dependencies.log ?? ((): void => undefined);
    this.now = dependencies.now ?? ((): Date => new Date());
  }

  /**
   * Start de lus.
   *
   * Elk kwartier, niet één keer per nacht op een vast tijdstip. Het werk is
   * idempotent en goedkoop als er niets te doen valt, en een korte tussenpoos
   * betekent dat een herstart nooit een hele dag hoeft te wachten.
   */
  start(intervalMs = 15 * 60_000): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.log('error', 'scheduler-ronde mislukte', { detail: (error as Error).message });
        captureError(error, { route: 'scheduler' });
      });
    }, intervalMs);
    // Node mag afsluiten terwijl deze timer loopt; anders blijft het proces
    // hangen bij een nette shutdown.
    this.timer.unref();
  }

  stop(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Eén ronde. Ook los aanroepbaar vanuit een beheerroute of een test. */
  async runOnce(): Promise<SchedulerRunReport> {
    if (this.running) return { frozenDays: 0, reportedDays: 0, skipped: true, errors: [] };
    this.running = true;
    const errors: string[] = [];

    try {
      const { database } = this.dependencies;

      // Eén instantie tegelijk. `pg_try_advisory_lock` wacht niet: is een
      // andere instantie bezig, dan slaan we deze ronde over.
      const lock = await database.withSystem((tx) =>
        tx.queryOne<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [ADVISORY_LOCK_KEY]),
      );
      if (lock?.locked !== true) {
        return { frozenDays: 0, reportedDays: 0, skipped: true, errors: [] };
      }

      try {
        const frozenDays = await this.freezeCompletedDays(errors);
        const reportedDays = await this.reportFrozenDays(errors);
        if (frozenDays > 0 || reportedDays > 0) {
          this.log('info', 'verbruik bijgewerkt', { frozenDays, reportedDays });
        }
        return { frozenDays, reportedDays, skipped: false, errors };
      } finally {
        await database.withSystem((tx) => tx.execute('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]));
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Sluit alle dagen af die volledig voorbij zijn.
   *
   * De dag van vandaag blijft er bewust buiten: die is nog niet klaar, en een
   * halve dag bevriezen betekent dat de rest ervan nooit gefactureerd wordt.
   */
  private async freezeCompletedDays(errors: string[]): Promise<number> {
    const { database } = this.dependencies;
    const tenants = await database.withSystem((tx) => listBillableTenants(tx));

    const days: string[] = [];
    for (let offset = LOOKBACK_DAYS; offset >= 1; offset -= 1) {
      days.push(isoDay(new Date(this.now().getTime() - offset * 86_400_000)));
    }

    let frozen = 0;
    for (const tenant of tenants) {
      for (const day of days) {
        try {
          const row = await database.withTenant(tenant.tenant_id, (tx) =>
            freezeUsageDay(tx, { tenantId: tenant.tenant_id, day }),
          );
          // `undefined` betekent: deze dag was al bevroren. Dat is de normale
          // uitkomst en geen fout.
          if (row !== undefined) frozen += 1;
        } catch (error) {
          const message = `afsluiten van ${day} voor tenant ${tenant.tenant_id}: ${(error as Error).message}`;
          errors.push(message);
          this.log('error', message);
        }
      }
    }
    return frozen;
  }

  /** Meldt bevroren dagen bij Stripe. */
  private async reportFrozenDays(errors: string[]): Promise<number> {
    const { database, stripe, meterEventName } = this.dependencies;
    if (stripe === undefined) return 0;

    const pending = await database.withSystem((tx) => listUnreportedUsage(tx));
    let reported = 0;

    for (const entry of pending) {
      if (entry.stripe_customer_id === null) continue;

      // Een dag zonder executies hoeft niet naar Stripe: nul melden verandert
      // niets aan de factuur en levert bij een stille klant zeven overbodige
      // aanroepen per week op. Wel als gemeld markeren, anders blijft hij in de
      // wachtrij staan.
      if (entry.executions === 0) {
        await database.withTenant(entry.tenant_id, (tx) =>
          markUsageReported(tx, { tenantId: entry.tenant_id, day: entry.day, stripeUsageRecordId: null }),
        );
        continue;
      }

      try {
        const result = await stripe.reportUsage({
          subscriptionItemId: entry.stripe_metered_item_id,
          meterEventName,
          stripeCustomerId: entry.stripe_customer_id,
          quantity: entry.executions,
          // Het einde van de dag waar het over gaat, niet "nu": Stripe rekent
          // verbruik toe aan de periode waarin de tijdstempel valt.
          timestamp: new Date(`${entry.day}T23:59:59.000Z`),
          // Deterministisch, dus een herhaling na een time-out telt niet dubbel.
          idempotencyKey: `usage:${entry.tenant_id}:${entry.day}`,
        });

        await database.withTenant(entry.tenant_id, (tx) =>
          markUsageReported(tx, {
            tenantId: entry.tenant_id,
            day: entry.day,
            stripeUsageRecordId: result.id,
          }),
        );
        reported += 1;
      } catch (error) {
        // Niet als definitief behandelen: `reported_at` blijft leeg, dus de
        // volgende ronde probeert het opnieuw. Verbruik gaat nooit verloren.
        const message = `melden van ${entry.day} voor tenant ${entry.tenant_id}: ${(error as Error).message}`;
        errors.push(message);
        this.log('warn', message);
      }
    }

    if (reported > 0) executionMetric.inc({ engine: 'billing', status: 'reported' }, reported);
    return reported;
  }
}
