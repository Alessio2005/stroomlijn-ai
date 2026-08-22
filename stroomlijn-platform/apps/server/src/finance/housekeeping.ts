import type { Database } from '../db/pool.js';

/**
 * De twee opruimfuncties die bestonden en nergens draaiden.
 *
 * ============================================================================
 * WAAROM DIT BESTAAT
 * ============================================================================
 *
 * `purge_expired_audit_log()` en `expire_stale_approvals()` staan sinds migratie
 * 007 in het schema, zijn getest, en werden door **niets** aangeroepen.
 * [audit.md](../../../../docs/00_meta/audit.md) MED-03 en MED-04 staan daarom
 * sinds 2026-08-12 op *"RESOLVED (code), OPEN (operations)"* met de opmerking
 * die het precies zegt: **een opruimfunctie die niet gepland is, ruimt niets op.**
 *
 * Het waren geen kleine dingen om te laten liggen:
 *
 * - **De bewaartermijn.** `audit_log` groeit ongelimiteerd zolang niemand hem
 *   opruimt. Een bewaartermijn die in het schema staat maar nooit uitgevoerd
 *   wordt, is een AVG-claim die we niet kunnen onderbouwen — en het staat wél in
 *   [retention.md](../../../../docs/07_security_compliance/retention.md).
 * - **Verlopen goedkeuringen.** `approvals.expires_at` werd gezet en door niets
 *   gehandhaafd. Een goedkeuring van drie weken oud die nog steeds op `pending`
 *   staat, is een knop die iemand kan indrukken op een bedrag dat inmiddels
 *   anders is. De tweede verdedigingslinie — hervalidatie in
 *   `GuardedExecutionEngine` — vangt dat af bij uitvoering, maar dan heeft er wel
 *   iemand op geklikt.
 *
 * ============================================================================
 * WAAROM EEN EIGEN KLASSE EN NIET EEN RONDE IN DE SYNC-SCHEDULER
 * ============================================================================
 *
 * Andere vraag, ander ritme, andere faalmodus. `SyncScheduler` kijkt elke minuut
 * of er gesynchroniseerd moet worden; opruimen hoort een paar keer per dag en
 * mag nooit een synchronisatieronde ophouden. En als de purge omvalt, hoort dát
 * zichtbaar te zijn zonder dat het als "sync-scheduler ronde mislukte" in het
 * log komt.
 *
 * ============================================================================
 * WAAROM MET EEN LIMIET, EN WAAROM DAT GEEN HALF WERK IS
 * ============================================================================
 *
 * Beide functies nemen `max_rows`. Bij een eerste opruiming na maanden zou een
 * ongelimiteerde `DELETE` een lange transactie en een tabelvergrendeling
 * opleveren op precies de tabel waar elke schrijfactie doorheen gaat. De
 * volgende ronde pakt de rest; de achterstand loopt binnen een dag weg.
 *
 * ============================================================================
 * WAAROM PER TENANT, EN NIET IN ÉÉN KEER
 * ============================================================================
 *
 * Omdat de functies **`SECURITY INVOKER`** zijn — geen `SECURITY DEFINER`. Ze
 * draaien dus onder de row level security van de aanroeper.
 *
 * Dat is bij de eerste poging hier misgegaan, en op de gevaarlijkste manier:
 * aangeroepen onder de wachtrijbevoegdheid zag `purge_expired_audit_log()`
 * **nul rijen** en gaf keurig `0` terug. Geen fout, geen waarschuwing, gewoon
 * niets — en het zou er precies zo uitzien als een opgeruimde database. De
 * wachtrijpolicy uit migratie 009 geldt alleen voor `job_queue`; op `audit_log`
 * en `approvals` matcht zonder `app.tenant_id` niets.
 *
 * Vandaar deze vorm: één keer als eigenaar de tenants opvragen (een leesactie),
 * en daarna per tenant opruimen onder diens eigen policy. Dat is de kleinste
 * bevoegdheid die het werk kan doen, en het is dezelfde vorm als de rest van het
 * systeem. Het alternatief — de functies `SECURITY DEFINER` maken — geeft ze het
 * recht om overal te verwijderen, en dat is een grotere sleutel dan nodig.
 */

export interface HousekeepingOptions {
  readonly database: Database;
  /** Hoe vaak er opgeruimd wordt. Standaard elk uur. */
  readonly intervalMs?: number;
  readonly log?: (niveau: 'info' | 'warn' | 'error', bericht: string, velden?: Record<string, unknown>) => void;
}

export interface HousekeepingRound {
  /** Regels uit het auditlog verwijderd waarvan de bewaartermijn verstreken is. */
  readonly auditPurged: number;
  /** Goedkeuringen die over hun `expires_at` heen waren en nu `expired` zijn. */
  readonly approvalsExpired: number;
  readonly errors: readonly string[];
  readonly skipped: boolean;
}

const LEEG: HousekeepingRound = { auditPurged: 0, approvalsExpired: 0, errors: [], skipped: true };

export class Housekeeper {
  private readonly database: Database;
  private readonly intervalMs: number;
  private readonly log: NonNullable<HousekeepingOptions['log']>;
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(options: HousekeepingOptions) {
    this.database = options.database;
    // Elk uur. Vaker heeft geen zin — de bewaartermijn is in dagen — en minder
    // vaak laat een achterstand oplopen tot iets wat in één ronde niet meer weg
    // te werken is.
    this.intervalMs = options.intervalMs ?? 60 * 60 * 1000;
    this.log = options.log ?? (() => undefined);
  }

  start(): void {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.log('error', 'opruimronde mislukte', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  isRunning(): boolean {
    return this.timer !== undefined;
  }

  /**
   * Eén ronde. Losstaand zodat een test hem deterministisch kan aanroepen.
   *
   * De twee taken zijn onafhankelijk en falen apart: een auditlog dat niet
   * opgeruimd kan worden, mag geen verlopen goedkeuring laten staan. Beide
   * fouten komen in `errors` en geen van beide gooit — een opruimronde die het
   * proces omtrekt is erger dan een ronde die overslaat.
   *
   * Per tenant, onder diens eigen policy. Zie de toelichting bovenaan: de
   * opruimfuncties zijn SECURITY INVOKER, dus een tenant-overstijgende aanroep
   * verwijdert stilzwijgend nul rijen en meldt keurig succes.
   */
  async runOnce(): Promise<HousekeepingRound> {
    if (this.running) return LEEG;
    this.running = true;

    const errors: string[] = [];
    let auditPurged = 0;
    let approvalsExpired = 0;

    try {
      // De tenants ophalen is het enige wat als eigenaar gebeurt, en het is een
      // leesactie. Het opruimen zelf draait onder de policy van elke tenant.
      const tenants = await this.database.withSystem((tx) =>
        tx.query<{ id: string }>('SELECT id FROM tenants ORDER BY created_at ASC'),
      );

      for (const { id } of tenants) {
        for (const [naam, sql, doel] of [
          ['audit_log opruimen', 'SELECT purge_expired_audit_log() AS n', 'audit'],
          ['verlopen goedkeuringen', 'SELECT expire_stale_approvals() AS n', 'approvals'],
        ] as const) {
          try {
            const rijen = await this.database.withTenant(id, (tx) => tx.query<{ n: number }>(sql));
            const aantal = Number(rijen[0]?.n ?? 0);
            if (doel === 'audit') auditPurged += aantal;
            else approvalsExpired += aantal;
            if (aantal > 0) this.log('info', naam, { tenantId: id, aantal });
          } catch (error) {
            // Eén tenant die omvalt mag de rest niet tegenhouden: dan zou een
            // kapotte omgeving de bewaartermijn van alle andere blokkeren.
            const bericht = error instanceof Error ? error.message : String(error);
            errors.push(`${naam} (${id}): ${bericht}`);
            this.log('warn', `${naam} mislukte`, { tenantId: id, error: bericht });
          }
        }
      }
    } finally {
      this.running = false;
    }

    return { auditPurged, approvalsExpired, errors, skipped: false };
  }
}
