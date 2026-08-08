import type { SleepLike, Throttle } from './http.js';

/**
 * Sliding-window throttle voor API's met een harde limiet per tijdvenster.
 *
 * Twee bronnen van waarheid, in deze volgorde:
 *  1. de eigen telling van verzonden requests binnen het venster (proactief:
 *     we lópen niet tegen de 429 aan, we wachten ervoor);
 *  2. de rate-limit-headers van de leverancier (reactief: als die zegt dat er
 *     nul over zijn, wachten we tot het opgegeven resetmoment).
 *
 * `acquire()` wordt geserialiseerd via een promise-ketting, anders zouden tien
 * gelijktijdige aanroepen alle tien dezelfde "er is nog ruimte"-beslissing nemen.
 */
export interface WindowThrottleOptions {
  readonly limit: number;
  readonly windowMs: number;
  /** Namen van de headers waaruit het resterende budget gelezen wordt. */
  readonly remainingHeader?: string;
  /** Header met het resetmoment; interpretatie via `resetUnit`. */
  readonly resetHeader?: string;
  /** `epoch-ms`, `epoch-s` of `delta-s` (aantal seconden vanaf nu). */
  readonly resetUnit?: 'epoch-ms' | 'epoch-s' | 'delta-s';
  readonly now?: () => number;
  readonly sleep?: SleepLike;
}

const defaultSleep: SleepLike = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });

export class WindowThrottle implements Throttle {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly remainingHeader: string | undefined;
  private readonly resetHeader: string | undefined;
  private readonly resetUnit: 'epoch-ms' | 'epoch-s' | 'delta-s';
  private readonly now: () => number;
  private readonly sleep: SleepLike;

  private timestamps: number[] = [];
  private blockedUntil = 0;
  private gate: Promise<void> = Promise.resolve();

  constructor(options: WindowThrottleOptions) {
    this.limit = Math.max(1, options.limit);
    this.windowMs = options.windowMs;
    this.remainingHeader = options.remainingHeader;
    this.resetHeader = options.resetHeader;
    this.resetUnit = options.resetUnit ?? 'epoch-ms';
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
  }

  acquire(): Promise<void> {
    const next = this.gate.then(() => this.reserve());
    // De ketting mag nooit breken op een afgewezen slot; anders blokkeert hij permanent.
    this.gate = next.catch(() => undefined);
    return next;
  }

  /**
   * Reserveert het volgende vrije slot en slaapt tot dat moment.
   *
   * Bewust géén "wacht en kijk opnieuw"-lus: die gaat ervan uit dat de klok
   * meebeweegt met de sleep. Wanneer een sleep vroeg terugkomt draait zo'n lus
   * onbegrensd door. Hier wordt het slot direct op een toekomstig tijdstip
   * vastgelegd, waarna deze aanroep in precies één stap klaar is.
   */
  private async reserve(): Promise<void> {
    const now = this.now();
    this.timestamps = this.timestamps.filter((t) => t > now - this.windowMs);

    let slot = Math.max(now, this.blockedUntil);
    if (this.timestamps.length >= this.limit) {
      const oldestRelevant = this.timestamps[this.timestamps.length - this.limit] ?? now;
      slot = Math.max(slot, oldestRelevant + this.windowMs);
    }

    this.timestamps.push(slot);
    if (slot > now) await this.sleep(slot - now);
  }

  observe(headers: Headers): void {
    if (this.remainingHeader === undefined) return;
    const remainingRaw = headers.get(this.remainingHeader);
    if (remainingRaw === null) return;
    const remaining = Number(remainingRaw);
    if (!Number.isFinite(remaining) || remaining > 0) return;

    const resetAt = this.readReset(headers);
    if (resetAt !== undefined) this.blockedUntil = Math.max(this.blockedUntil, resetAt);
  }

  private readReset(headers: Headers): number | undefined {
    if (this.resetHeader === undefined) return undefined;
    const raw = headers.get(this.resetHeader);
    if (raw === null) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value)) return undefined;
    if (this.resetUnit === 'epoch-ms') return value;
    if (this.resetUnit === 'epoch-s') return value * 1000;
    return this.now() + value * 1000;
  }
}
