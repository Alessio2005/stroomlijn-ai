/**
 * Idempotentie aan onze kant van de lijn.
 *
 * Een `Idempotency-Key`-header helpt alleen als de leverancier hem honoreert.
 * Mollie doet dat, Moneybird en Exact Online documenteren dat niet. Daarom
 * onthoudt het platform zélf welk resultaat bij welke sleutel hoorde: een retry
 * van dezelfde logische opdracht levert dan het eerdere resultaat terug in
 * plaats van een tweede factuur of een tweede betaling.
 *
 * De opslag is een poort; de Control Plane vult die met een PostgreSQL-tabel
 * die per tenant is afgeschermd.
 */
export interface IdempotencyStore {
  /** Geeft het eerder opgeslagen resultaat als JSON-string, of `undefined`. */
  lookup(scope: string, key: string): Promise<string | undefined>;
  save(scope: string, key: string, result: string): Promise<void>;
}

export async function withIdempotency<T>(
  store: IdempotencyStore | undefined,
  scope: string,
  key: string | undefined,
  parse: (payload: unknown) => T,
  produce: () => Promise<T>,
): Promise<T> {
  if (store === undefined || key === undefined) return produce();

  const cached = await store.lookup(scope, key);
  if (cached !== undefined) return parse(JSON.parse(cached) as unknown);

  const result = await produce();
  await store.save(scope, key, JSON.stringify(result));
  return result;
}

/** Eenvoudige in-memory implementatie voor tests en éénmalige scripts. */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, string>();

  async lookup(scope: string, key: string): Promise<string | undefined> {
    return this.entries.get(`${scope}:${key}`);
  }

  async save(scope: string, key: string, result: string): Promise<void> {
    this.entries.set(`${scope}:${key}`, result);
  }
}
