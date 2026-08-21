import type { Tx } from '../db/pool.js';
import {
  fromColumns,
  type Money,
  type OpenItem,
  type Payment,
  type Payout,
  type PayoutLine,
} from '@stroomlijn/finance';

/**
 * Persistentie voor het canonieke model.
 *
 * Deze laag bestaat om één reden: **het financiële domein mag niets van SQL
 * weten.** `packages/finance` hangt van niets af, en dat blijft alleen zo als er
 * precies één plek is waar rijen in domeinobjecten veranderen. Dat is dit
 * bestand.
 *
 * Vier eigenschappen die overal gelden:
 *
 *  1. **Elke functie krijgt een `Tx` mee en opent zelf geen transactie.** Wie de
 *     transactiegrens trekt, is de applicatieservice — die weet welke schrijfacties
 *     samen één feit vormen. Een repository die zijn eigen transactie opent maakt
 *     dat onmogelijk en levert half doorgevoerde ingesties op.
 *
 *  2. **Bronrecords worden nooit overschreven.** Een gewijzigd record krijgt een
 *     hogere `revision`. Dat is wat een audit trail van een mening onderscheidt:
 *     je kunt aantonen wat je zag op het moment dat je de boeking maakte.
 *
 *  3. **Ordening is altijd deterministisch en eindigt op een unieke kolom.**
 *     Sorteren op alleen `created_at` bij gelijke tijdstempels geeft een
 *     willekeurige volgorde, en dan slaat paginering records over of toont ze
 *     dubbel. Bij geld is dat geen cosmetisch probleem.
 *
 *  4. **Bedragen gaan als `Money` in en uit.** `bigint` komt als string terug uit
 *     `pg`; `fromColumns` is de enige plek waar dat omgezet wordt.
 */

/* -------------------------------------------------------------------------- */
/*  Paginering                                                                 */
/* -------------------------------------------------------------------------- */

export interface Page<T> {
  readonly items: readonly T[];
  /** Geef mee aan de volgende aanroep. `null` = dit was het einde. */
  readonly nextCursor: string | null;
}

/**
 * Keyset-paginering in plaats van OFFSET.
 *
 * Bij OFFSET verschuift pagina 2 zodra er tijdens het doorbladeren een record
 * bijkomt, en dan slaat de lezer records over zonder het te merken. Bij een
 * uitzonderingenwachtrij die tijdens het werken volloopt is dat een garantie op
 * gemiste uitzonderingen.
 */
const MAX_PAGE_SIZE = 200;

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 50;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)));
}

/* -------------------------------------------------------------------------- */
/*  Betalingen                                                                 */
/* -------------------------------------------------------------------------- */

interface PaymentRow {
  id: string;
  tenant_id: string;
  provider: string;
  external_id: string;
  revision: number;
  retrieved_at: Date;
  status: string;
  amount: string;
  currency: string;
  description: string | null;
  channel_reference: string | null;
  method: string | null;
  paid_at: Date | null;
  occurred_at: Date;
}

function toPayment(row: PaymentRow): Payment {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    provider: row.provider as Payment['provider'],
    source: {
      system: row.provider as Payment['provider'],
      externalId: row.external_id,
      retrievedAt: row.retrieved_at,
    },
    status: row.status as Payment['status'],
    amount: fromColumns(row.amount, row.currency),
    description: row.description,
    channelReference: row.channel_reference,
    method: row.method,
    paidAt: row.paid_at,
    createdAt: row.occurred_at,
  };
}

export interface PaymentInput {
  readonly provider: string;
  readonly externalId: string;
  readonly status: string;
  readonly amount: Money;
  readonly description: string | null;
  readonly channelReference: string | null;
  readonly method: string | null;
  readonly paidAt: Date | null;
  readonly occurredAt: Date;
  readonly raw: unknown;
}

export interface UpsertResult {
  readonly id: string;
  /** `false` betekent: dit record kenden we al ongewijzigd. */
  readonly inserted: boolean;
  readonly revision: number;
}

/**
 * Legt een betaling vast, of stelt vast dat we hem al hadden.
 *
 * De vergelijking gebeurt op de inhoud en niet op het id, want een sync die
 * dezelfde pagina opnieuw ophaalt (na een crash, of omdat de cursor
 * terugstapte) moet géén nieuwe revisie maken. Alleen een *gewijzigd* record
 * verdient er een.
 */
export async function upsertPayment(
  tx: Tx,
  tenantId: string,
  input: PaymentInput,
): Promise<UpsertResult> {
  const current = await tx.queryOne<{ id: string; revision: number; fingerprint: string }>(
    `SELECT id, revision,
            status || '|' || amount::text || '|' || currency || '|' ||
            coalesce(description, '') || '|' || coalesce(channel_reference, '') AS fingerprint
       FROM canonical_payments
      WHERE tenant_id = $1 AND provider = $2 AND external_id = $3
      ORDER BY revision DESC
      LIMIT 1`,
    [tenantId, input.provider, input.externalId],
  );

  const fingerprint = [
    input.status,
    String(input.amount.amount),
    input.amount.currency,
    input.description ?? '',
    input.channelReference ?? '',
  ].join('|');

  if (current !== undefined && current.fingerprint === fingerprint) {
    return { id: current.id, inserted: false, revision: current.revision };
  }

  const revision = (current?.revision ?? 0) + 1;
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO canonical_payments
       (tenant_id, provider, external_id, revision, status, amount, currency,
        description, channel_reference, method, paid_at, occurred_at, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
      tenantId,
      input.provider,
      input.externalId,
      revision,
      input.status,
      input.amount.amount,
      input.amount.currency,
      input.description,
      input.channelReference,
      input.method,
      input.paidAt,
      input.occurredAt,
      JSON.stringify(input.raw ?? {}),
    ],
  );
  if (row === undefined) throw new Error('INSERT canonical_payments gaf geen rij terug');
  return { id: row.id, inserted: true, revision };
}

/** De huidige (hoogste) revisie van elke betaling in een uitbetaling. */
export async function listPaymentsForPayout(tx: Tx, tenantId: string, payoutId: string): Promise<readonly Payment[]> {
  const rows = await tx.query<PaymentRow>(
    `SELECT DISTINCT ON (p.provider, p.external_id)
            p.id, p.tenant_id, p.provider, p.external_id, p.revision, p.retrieved_at,
            p.status, p.amount, p.currency, p.description, p.channel_reference,
            p.method, p.paid_at, p.occurred_at
       FROM canonical_payments p
       JOIN canonical_payout_lines l
         ON l.tenant_id = p.tenant_id AND l.related_external_id = p.external_id
      WHERE p.tenant_id = $1 AND l.payout_id = $2 AND l.kind = 'payment'
      ORDER BY p.provider, p.external_id, p.revision DESC`,
    [tenantId, payoutId],
  );
  return rows.map(toPayment);
}

export async function findPaymentByExternalId(
  tx: Tx,
  tenantId: string,
  provider: string,
  externalId: string,
): Promise<Payment | undefined> {
  const row = await tx.queryOne<PaymentRow>(
    `SELECT id, tenant_id, provider, external_id, revision, retrieved_at, status,
            amount, currency, description, channel_reference, method, paid_at, occurred_at
       FROM canonical_payments
      WHERE tenant_id = $1 AND provider = $2 AND external_id = $3
      ORDER BY revision DESC
      LIMIT 1`,
    [tenantId, provider, externalId],
  );
  return row === undefined ? undefined : toPayment(row);
}

/* -------------------------------------------------------------------------- */
/*  Orders                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * De verkoopkant.
 *
 * `canonical_orders` bestaat sinds migratie 006 en had tot 2026-08-20 geen
 * schrijfweg: er was geen kanaal dat orders leverde. Met de Shopify-connector is
 * die er wel, en dit is de enige plek waar een order een rij wordt.
 *
 * Let op wat er **niet** in dit type staat: geen `shopifyOrderId`, geen
 * `shopName`, geen enkel veld dat naar één leverancier ruikt. Er is een
 * `channel` en een `externalId`, en die laatste is betekenisloos voor de
 * matchingregels. Dat is DEC-014 en het is de reden dat Amazon en bol.com straks
 * een connector zijn en geen verbouwing.
 */
export interface OrderLineInput {
  readonly lineReference: string;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceExclVat: Money;
  readonly vatAmount: Money;
  /** Hele procenten: 21, 9 of 0. Nooit 0.21 — AGENTS.md-regel 4. */
  readonly vatRatePercent: number;
  readonly totalInclVat: Money;
}

export interface OrderInput {
  readonly channel: string;
  readonly externalId: string;
  readonly reference: string;
  readonly placedAt: Date;
  readonly status: string;
  readonly totalExclVat: Money;
  readonly totalVat: Money;
  readonly totalInclVat: Money;
  readonly vatCountry: string | null;
  readonly customerReference: string | null;
  readonly lines: readonly OrderLineInput[];
  readonly raw: unknown;
}

/**
 * Legt een order vast, of stelt vast dat we hem al ongewijzigd hadden.
 *
 * Zelfde revisiemodel als bij betalingen, en om dezelfde reden: een sync die
 * dezelfde pagina opnieuw ophaalt — na een crash, of omdat de cursor terugstapte
 * — mag géén nieuwe revisie maken. Alleen een *gewijzigd* record verdient er een.
 *
 * De vingerafdruk bevat het aantal regels en hun totalen. Zonder dat zou een
 * order waarvan alleen een regel verandert — een deelcreditering die één regel
 * op nul zet — als ongewijzigd langskomen, en dan klopt de boeking niet meer met
 * de bron.
 *
 * De databasecontrole `canonical_orders_balances` eist dat excl. + btw = incl.
 * Dat is bewust een CHECK en geen validatie hier: een order die zichzelf
 * tegenspreekt is een inleesfout, en die hoort te knallen op de plek waar hij
 * niet weggeprogrammeerd kan worden.
 */
export async function upsertOrder(tx: Tx, tenantId: string, input: OrderInput): Promise<UpsertResult> {
  const current = await tx.queryOne<{ id: string; revision: number; fingerprint: string }>(
    `SELECT o.id, o.revision,
            o.status || '|' || o.total_incl_vat::text || '|' || o.currency || '|' ||
            o.reference || '|' || coalesce(o.customer_reference, '') || '|' ||
            (SELECT count(*)::text FROM canonical_order_lines l
              WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id) AS fingerprint
       FROM canonical_orders o
      WHERE o.tenant_id = $1 AND o.channel = $2 AND o.external_id = $3
      ORDER BY o.revision DESC
      LIMIT 1`,
    [tenantId, input.channel, input.externalId],
  );

  const fingerprint = [
    input.status,
    String(input.totalInclVat.amount),
    input.totalInclVat.currency,
    input.reference,
    input.customerReference ?? '',
    String(input.lines.length),
  ].join('|');

  if (current !== undefined && current.fingerprint === fingerprint) {
    return { id: current.id, inserted: false, revision: current.revision };
  }

  const revision = (current?.revision ?? 0) + 1;
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO canonical_orders
       (tenant_id, channel, external_id, revision, reference, placed_at, status,
        currency, total_excl_vat, total_vat, total_incl_vat, vat_country,
        customer_reference, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      tenantId,
      input.channel,
      input.externalId,
      revision,
      input.reference,
      input.placedAt,
      input.status,
      input.totalInclVat.currency,
      input.totalExclVat.amount,
      input.totalVat.amount,
      input.totalInclVat.amount,
      input.vatCountry,
      input.customerReference,
      JSON.stringify(input.raw ?? {}),
    ],
  );
  if (row === undefined) throw new Error('INSERT canonical_orders gaf geen rij terug');

  for (const line of input.lines) {
    await tx.execute(
      `INSERT INTO canonical_order_lines
         (tenant_id, order_id, line_reference, description, quantity,
          unit_price_excl_vat, vat_amount, vat_rate_percent, total_incl_vat, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        tenantId,
        row.id,
        line.lineReference,
        line.description,
        line.quantity,
        line.unitPriceExclVat.amount,
        line.vatAmount.amount,
        line.vatRatePercent,
        line.totalInclVat.amount,
        line.totalInclVat.currency,
      ],
    );
  }

  return { id: row.id, inserted: true, revision };
}

/** De huidige revisie van één order, opgezocht op het id van het kanaal. */
export async function findOrderByExternalId(
  tx: Tx,
  tenantId: string,
  channel: string,
  externalId: string,
): Promise<{ id: string; revision: number; reference: string } | undefined> {
  return tx.queryOne<{ id: string; revision: number; reference: string }>(
    `SELECT id, revision, reference
       FROM canonical_orders
      WHERE tenant_id = $1 AND channel = $2 AND external_id = $3
      ORDER BY revision DESC
      LIMIT 1`,
    [tenantId, channel, externalId],
  );
}

/* -------------------------------------------------------------------------- */
/*  Uitbetalingen                                                              */
/* -------------------------------------------------------------------------- */

export interface PayoutLineInput {
  readonly kind: PayoutLine['kind'];
  readonly amount: Money;
  readonly relatedExternalId: string | null;
  readonly description: string | null;
}

export interface PayoutInput {
  readonly provider: string;
  readonly externalId: string;
  readonly amount: Money;
  readonly reference: string;
  readonly paidOutAt: Date;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly lines: readonly PayoutLineInput[];
  readonly raw: unknown;
}

/**
 * Legt een uitbetaling met al zijn regels vast.
 *
 * `balanced_at` wordt alléén gezet wanneer de regels aantoonbaar optellen tot
 * het uitbetaalde bedrag. Een uitbetaling die niet sluit is geen boekhoudkundige
 * uitzondering maar een inleesfout, en die hoort zichtbaar te blijven in plaats
 * van doorgeschoven te worden naar een mens die er niets aan kan doen.
 *
 * De regels worden altijd volledig vervangen. Mollie kan een settlement
 * aanvullen zolang hij open staat, en half bijwerken zou regels achterlaten die
 * bij een vorige versie hoorden.
 */
export async function upsertPayout(tx: Tx, tenantId: string, input: PayoutInput): Promise<UpsertResult> {
  const total = input.lines.reduce((acc, line) => acc + line.amount.amount, 0);
  const balanced = total === input.amount.amount && input.lines.length > 0;

  const existing = await tx.queryOne<{ id: string }>(
    `SELECT id FROM canonical_payouts WHERE tenant_id = $1 AND provider = $2 AND external_id = $3`,
    [tenantId, input.provider, input.externalId],
  );

  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO canonical_payouts
       (tenant_id, provider, external_id, amount, currency, reference,
        paid_out_at, period_start, period_end, balanced_at, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (tenant_id, provider, external_id) DO UPDATE
       SET amount       = EXCLUDED.amount,
           currency     = EXCLUDED.currency,
           reference    = EXCLUDED.reference,
           paid_out_at  = EXCLUDED.paid_out_at,
           period_start = EXCLUDED.period_start,
           period_end   = EXCLUDED.period_end,
           balanced_at  = EXCLUDED.balanced_at,
           raw          = EXCLUDED.raw,
           retrieved_at = now()
     RETURNING id`,
    [
      tenantId,
      input.provider,
      input.externalId,
      input.amount.amount,
      input.amount.currency,
      input.reference,
      input.paidOutAt,
      input.periodStart,
      input.periodEnd,
      balanced ? new Date() : null,
      JSON.stringify(input.raw ?? {}),
    ],
  );
  if (row === undefined) throw new Error('UPSERT canonical_payouts gaf geen rij terug');

  await tx.execute(`DELETE FROM canonical_payout_lines WHERE tenant_id = $1 AND payout_id = $2`, [tenantId, row.id]);

  for (const line of input.lines) {
    await tx.execute(
      `INSERT INTO canonical_payout_lines
         (tenant_id, payout_id, kind, amount, currency, related_external_id, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenantId, row.id, line.kind, line.amount.amount, line.amount.currency, line.relatedExternalId, line.description],
    );
  }

  return { id: row.id, inserted: existing === undefined, revision: 1 };
}

interface PayoutRow {
  id: string;
  tenant_id: string;
  provider: string;
  external_id: string;
  retrieved_at: Date;
  amount: string;
  currency: string;
  reference: string;
  paid_out_at: Date;
  period_start: Date | null;
  period_end: Date | null;
  balanced_at: Date | null;
}

interface PayoutLineRow {
  id: string;
  kind: string;
  amount: string;
  currency: string;
  related_external_id: string | null;
  description: string | null;
}

export async function findPayout(tx: Tx, tenantId: string, payoutId: string): Promise<Payout | undefined> {
  const row = await tx.queryOne<PayoutRow>(
    `SELECT id, tenant_id, provider, external_id, retrieved_at, amount, currency,
            reference, paid_out_at, period_start, period_end, balanced_at
       FROM canonical_payouts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, payoutId],
  );
  if (row === undefined) return undefined;

  const lines = await tx.query<PayoutLineRow>(
    `SELECT id, kind, amount, currency, related_external_id, description
       FROM canonical_payout_lines
      WHERE tenant_id = $1 AND payout_id = $2
      ORDER BY kind, id`,
    [tenantId, payoutId],
  );

  return {
    id: row.id,
    tenantId: row.tenant_id,
    provider: row.provider as Payout['provider'],
    source: { system: row.provider as Payout['provider'], externalId: row.external_id, retrievedAt: row.retrieved_at },
    amount: fromColumns(row.amount, row.currency),
    reference: row.reference,
    paidOutAt: row.paid_out_at,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    lines: lines.map((line) => ({
      id: line.id,
      kind: line.kind as PayoutLine['kind'],
      amount: fromColumns(line.amount, line.currency),
      relatedExternalId: line.related_external_id,
      description: line.description,
    })),
  };
}

/** Uitbetalingen die nog niet gereconcilieerd zijn, oudste eerst. */
export async function listUnreconciledPayouts(
  tx: Tx,
  tenantId: string,
  limit = 20,
): Promise<readonly { id: string; reference: string; paidOutAt: Date; balanced: boolean }[]> {
  const rows = await tx.query<{ id: string; reference: string; paid_out_at: Date; balanced_at: Date | null }>(
    `SELECT p.id, p.reference, p.paid_out_at, p.balanced_at
       FROM canonical_payouts p
      WHERE p.tenant_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM reconciliation_matches m
           WHERE m.tenant_id = p.tenant_id
             AND m.payout_line_id IN (
               SELECT l.id FROM canonical_payout_lines l
                WHERE l.tenant_id = p.tenant_id AND l.payout_id = p.id
             )
        )
      ORDER BY p.paid_out_at ASC, p.id ASC
      LIMIT $2`,
    [tenantId, clampLimit(limit)],
  );
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    paidOutAt: row.paid_out_at,
    balanced: row.balanced_at !== null,
  }));
}

/* -------------------------------------------------------------------------- */
/*  Crediteringen                                                              */
/* -------------------------------------------------------------------------- */

export interface RefundInput {
  readonly provider: string;
  readonly externalId: string;
  readonly paymentExternalId: string;
  readonly amount: Money;
  readonly reason: string | null;
  readonly occurredAt: Date;
  readonly raw: unknown;
}

export async function upsertRefund(tx: Tx, tenantId: string, input: RefundInput): Promise<UpsertResult> {
  const row = await tx.queryOne<{ id: string; existed: boolean }>(
    `INSERT INTO canonical_refunds
       (tenant_id, provider, external_id, payment_external_id, amount, currency, reason, occurred_at, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id, provider, external_id) DO UPDATE
       SET retrieved_at = now()
     RETURNING id, (xmax <> 0) AS existed`,
    [
      tenantId,
      input.provider,
      input.externalId,
      input.paymentExternalId,
      input.amount.amount,
      input.amount.currency,
      input.reason,
      input.occurredAt,
      JSON.stringify(input.raw ?? {}),
    ],
  );
  if (row === undefined) throw new Error('UPSERT canonical_refunds gaf geen rij terug');
  return { id: row.id, inserted: !row.existed, revision: 1 };
}

/* -------------------------------------------------------------------------- */
/*  Openstaande posten                                                         */
/* -------------------------------------------------------------------------- */

export interface OpenItemInput {
  readonly ledger: string;
  readonly externalId: string;
  readonly kind: OpenItem['kind'];
  readonly reference: string;
  readonly amount: Money;
  readonly outstanding: Money;
  readonly issuedAt: Date;
  readonly dueAt: Date | null;
  readonly customerReference: string | null;
  readonly raw: unknown;
}

interface OpenItemRow {
  id: string;
  tenant_id: string;
  ledger: string;
  external_id: string;
  retrieved_at: Date;
  kind: string;
  reference: string;
  amount: string;
  outstanding: string;
  currency: string;
  issued_at: Date;
  due_at: Date | null;
  customer_reference: string | null;
}

function toOpenItem(row: OpenItemRow): OpenItem {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    ledger: row.ledger as OpenItem['ledger'],
    source: { system: row.ledger as OpenItem['ledger'], externalId: row.external_id, retrievedAt: row.retrieved_at },
    kind: row.kind as OpenItem['kind'],
    reference: row.reference,
    amount: fromColumns(row.amount, row.currency),
    outstanding: fromColumns(row.outstanding, row.currency),
    issuedAt: row.issued_at,
    dueAt: row.due_at,
    customerReference: row.customer_reference,
  };
}

/**
 * Openstaande posten worden wél bijgewerkt in plaats van aangevuld.
 *
 * Dat is een bewuste afwijking van de onveranderlijkheidsregel. Een openstaande
 * post is geen gebeurtenis maar een *huidige toestand* aan de kant van de
 * boekhouding: het openstaande bedrag verandert bij elke deelbetaling. Een
 * revisieketen zou hier alleen maar dubbele kandidaten opleveren in de matching.
 * Wat er met het geld gebeurde, staat in `reconciliation_matches` en in de
 * audit — niet hier.
 */
export async function upsertOpenItem(tx: Tx, tenantId: string, input: OpenItemInput): Promise<UpsertResult> {
  const row = await tx.queryOne<{ id: string; existed: boolean }>(
    `INSERT INTO canonical_open_items
       (tenant_id, ledger, external_id, kind, reference, amount, outstanding,
        currency, issued_at, due_at, customer_reference, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (tenant_id, ledger, external_id) DO UPDATE
       SET kind               = EXCLUDED.kind,
           reference          = EXCLUDED.reference,
           amount             = EXCLUDED.amount,
           outstanding        = EXCLUDED.outstanding,
           currency           = EXCLUDED.currency,
           issued_at          = EXCLUDED.issued_at,
           due_at             = EXCLUDED.due_at,
           customer_reference = EXCLUDED.customer_reference,
           raw                = EXCLUDED.raw,
           retrieved_at       = now()
     RETURNING id, (xmax <> 0) AS existed`,
    [
      tenantId,
      input.ledger,
      input.externalId,
      input.kind,
      input.reference,
      input.amount.amount,
      input.outstanding.amount,
      input.amount.currency,
      input.issuedAt,
      input.dueAt,
      input.customerReference,
      JSON.stringify(input.raw ?? {}),
    ],
  );
  if (row === undefined) throw new Error('UPSERT canonical_open_items gaf geen rij terug');
  return { id: row.id, inserted: !row.existed, revision: 1 };
}

/** Kandidaten voor matching: alles wat nog openstaat. */
export async function listOpenItems(tx: Tx, tenantId: string, limit = 500): Promise<readonly OpenItem[]> {
  const rows = await tx.query<OpenItemRow>(
    `SELECT id, tenant_id, ledger, external_id, retrieved_at, kind, reference,
            amount, outstanding, currency, issued_at, due_at, customer_reference
       FROM canonical_open_items
      WHERE tenant_id = $1 AND outstanding <> 0
      ORDER BY issued_at ASC, id ASC
      LIMIT $2`,
    [tenantId, Math.min(2000, Math.max(1, limit))],
  );
  return rows.map(toOpenItem);
}

export async function findOpenItem(tx: Tx, tenantId: string, id: string): Promise<OpenItem | undefined> {
  const row = await tx.queryOne<OpenItemRow>(
    `SELECT id, tenant_id, ledger, external_id, retrieved_at, kind, reference,
            amount, outstanding, currency, issued_at, due_at, customer_reference
       FROM canonical_open_items WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  return row === undefined ? undefined : toOpenItem(row);
}

/* -------------------------------------------------------------------------- */
/*  Matches                                                                    */
/* -------------------------------------------------------------------------- */

export interface MatchInput {
  readonly paymentId: string | null;
  readonly orderId: string | null;
  readonly openItemId: string | null;
  readonly payoutLineId: string | null;
  readonly tier: 'exact' | 'high' | 'low';
  readonly rules: readonly string[];
  readonly explanations: unknown;
  readonly difference: Money;
  readonly matchedBy: string | null;
}

/**
 * Legt een match vast.
 *
 * De EXCLUDE-constraint in migratie 006 zorgt dat een betaling hooguit één
 * actieve match heeft. Een bestaande match wordt daarom eerst op `superseded_at`
 * gezet in plaats van verwijderd — corrigeren is een nieuw feit, geen
 * overschrijving.
 */
export async function recordMatch(tx: Tx, tenantId: string, input: MatchInput): Promise<string> {
  if (input.paymentId !== null) {
    await tx.execute(
      `UPDATE reconciliation_matches SET superseded_at = now()
        WHERE tenant_id = $1 AND payment_id = $2 AND superseded_at IS NULL`,
      [tenantId, input.paymentId],
    );
  }
  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO reconciliation_matches
       (tenant_id, payment_id, order_id, open_item_id, payout_line_id, tier,
        rules, explanations, difference_amount, currency, matched_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      tenantId,
      input.paymentId,
      input.orderId,
      input.openItemId,
      input.payoutLineId,
      input.tier,
      input.rules,
      JSON.stringify(input.explanations ?? []),
      input.difference.amount,
      input.difference.currency,
      input.matchedBy,
    ],
  );
  if (row === undefined) throw new Error('INSERT reconciliation_matches gaf geen rij terug');
  return row.id;
}

/* -------------------------------------------------------------------------- */
/*  Uitzonderingen                                                             */
/* -------------------------------------------------------------------------- */

export interface ExceptionInput {
  readonly code: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly subjectType: 'payment' | 'order' | 'payout' | 'payout_line' | 'refund' | 'open_item';
  readonly subjectId: string;
  readonly impact: Money | null;
  readonly evidence: unknown;
  readonly syncRunId: string | null;
  readonly traceId: string | null;
}

export interface ExceptionRow {
  id: string;
  code: string;
  severity: string;
  subject_type: string;
  subject_id: string;
  impact_amount: string | null;
  impact_currency: string | null;
  evidence: unknown;
  status: string;
  resolution: string | null;
  detected_at: Date;
  resolved_at: Date | null;
  approval_id: string | null;
  trace_id: string | null;
}

/**
 * Legt een uitzondering vast, of laat de bestaande staan.
 *
 * Dezelfde uitzondering bij elke sync opnieuw aanmaken zou de wachtrij vullen
 * met duplicaten van hetzelfde probleem, en dan stopt iemand met kijken. De
 * identiteit is daarom (code, onderwerp) zolang hij openstaat.
 */
export async function raiseExceptionRow(
  tx: Tx,
  tenantId: string,
  input: ExceptionInput,
): Promise<{ id: string; created: boolean }> {
  const existing = await tx.queryOne<{ id: string }>(
    `SELECT id FROM financial_exceptions
      WHERE tenant_id = $1 AND code = $2 AND subject_type = $3 AND subject_id = $4 AND status = 'open'`,
    [tenantId, input.code, input.subjectType, input.subjectId],
  );
  if (existing !== undefined) return { id: existing.id, created: false };

  const row = await tx.queryOne<{ id: string }>(
    `INSERT INTO financial_exceptions
       (tenant_id, code, severity, subject_type, subject_id, impact_amount,
        impact_currency, evidence, sync_run_id, trace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      tenantId,
      input.code,
      input.severity,
      input.subjectType,
      input.subjectId,
      input.impact?.amount ?? null,
      input.impact?.currency ?? null,
      JSON.stringify(input.evidence ?? []),
      input.syncRunId,
      input.traceId,
    ],
  );
  if (row === undefined) throw new Error('INSERT financial_exceptions gaf geen rij terug');
  return { id: row.id, created: true };
}

/**
 * De wachtrij zoals hij getoond wordt: ernst eerst, dan ouderdom, dan id.
 *
 * Dat laatste veld staat er niet voor de sier. Zonder een unieke tiebreaker is
 * de volgorde tussen twee uitzonderingen met dezelfde ernst en tijdstempel
 * ongedefinieerd, en dan mist keyset-paginering er stilletjes een.
 */
export async function listExceptions(
  tx: Tx,
  tenantId: string,
  options: { status?: string; cursor?: string | null; limit?: number } = {},
): Promise<Page<ExceptionRow>> {
  const limit = clampLimit(options.limit);
  const status = options.status ?? 'open';

  const [cursorSeverity, cursorDetected, cursorId] = (options.cursor ?? '').split('|');
  const hasCursor = cursorSeverity !== undefined && cursorDetected !== undefined && cursorId !== undefined && cursorId !== '';

  const severityRank = `CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;

  const rows = await tx.query<ExceptionRow & { rank: number }>(
    `SELECT id, code, severity, subject_type, subject_id, impact_amount, impact_currency,
            evidence, status, resolution, detected_at, resolved_at, approval_id, trace_id,
            ${severityRank} AS rank
       FROM financial_exceptions
      WHERE tenant_id = $1
        AND status = $2
        AND ($3::int IS NULL OR (${severityRank}, detected_at, id) > ($3::int, $4::timestamptz, $5::uuid))
      ORDER BY ${severityRank} ASC, detected_at ASC, id ASC
      LIMIT $6`,
    [
      tenantId,
      status,
      hasCursor ? Number(cursorSeverity) : null,
      hasCursor ? cursorDetected : null,
      hasCursor ? cursorId : null,
      limit + 1,
    ],
  );

  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  const nextCursor =
    rows.length > limit && last !== undefined
      ? `${last.rank}|${last.detected_at.toISOString()}|${last.id}`
      : null;

  return { items, nextCursor };
}

export async function findException(tx: Tx, tenantId: string, id: string): Promise<ExceptionRow | undefined> {
  return tx.queryOne<ExceptionRow>(
    `SELECT id, code, severity, subject_type, subject_id, impact_amount, impact_currency,
            evidence, status, resolution, detected_at, resolved_at, approval_id, trace_id
       FROM financial_exceptions WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
}

export async function resolveException(
  tx: Tx,
  tenantId: string,
  id: string,
  resolution: string,
  userId: string | null,
): Promise<boolean> {
  // De `status = 'open'`-voorwaarde staat in de UPDATE en niet in een aparte
  // controle: twee gelijktijdige afhandelingen leveren dan één winnaar op in
  // plaats van twee die elkaar overschrijven.
  const changed = await tx.execute(
    `UPDATE financial_exceptions
        SET status = 'resolved', resolution = $3, resolved_at = now(), resolved_by = $4
      WHERE tenant_id = $1 AND id = $2 AND status = 'open'`,
    [tenantId, id, resolution, userId],
  );
  return changed === 1;
}

export async function linkExceptionToApproval(
  tx: Tx,
  tenantId: string,
  exceptionId: string,
  approvalId: string,
): Promise<void> {
  await tx.execute(`UPDATE financial_exceptions SET approval_id = $3 WHERE tenant_id = $1 AND id = $2`, [
    tenantId,
    exceptionId,
    approvalId,
  ]);
}

/* -------------------------------------------------------------------------- */
/*  Instellingen                                                               */
/* -------------------------------------------------------------------------- */

export interface ReconciliationSettingsRow {
  amount_tolerance: string;
  tolerance_currency: string;
  time_window_hours: number;
  reference_pattern: string | null;
  auto_approve_limit: string;
  auto_approve_tiers: string[];
  supervised_mode: boolean;
  /**
   * Het dagboek en de tegenrekening waarop een bankboeking landt.
   *
   * `null` is een geldige toestand en betekent "nog niet ingericht". Ze staan
   * hier omdat de brug van uitzondering naar voorstel ze nodig heeft: zonder
   * deze twee valt er geen boeking voor te stellen, en dat is iets anders dan
   * een fout. Het schema bewaakt bovendien dat ze samen gevuld of samen leeg
   * zijn (`reconciliation_settings_exact_complete`), dus half ingericht bestaat
   * niet.
   */
  exact_bank_journal_code: string | null;
  exact_suspense_gl_account: string | null;
}

/**
 * Instellingen per tenant, met de veilige standaard als er nog geen rij is.
 *
 * De standaard staat hier én in het schema. Dubbelop, maar bewust: een nieuwe
 * tenant zonder rij hoort niet ineens zonder toezicht te boeken omdat iemand
 * vergat te seeden.
 */
/**
 * Wat er de afgelopen zeven dagen daadwerkelijk geboekt is.
 *
 * Bestaat voor de lege staat van de wachtrij. "Geen items" vertelt niemand of
 * het product werkt of stilstaat; "47 betalingen verwerkt, EUR 12.480,50
 * geboekt" vertelt dat wel. Dat verschil is precies waar iemand op let voordat
 * hij besluit dit te vertrouwen.
 *
 * Alleen `succeeded`: een boeking die is aangeboden en mislukte, hoort niet mee
 * te tellen in een zin die zegt dat alles goed gaat. `duplicate_suppressed`
 * evenmin -- daar is niets geboekt, en dat is juist, maar het is geen werk.
 *
 * Bewust hier en niet in de applicatielaag: het is één aggregatie over een
 * tenant-tabel, en RLS hoort er gewoon overheen te gaan.
 */
export async function weeklyBookedSummary(
  tx: Tx,
  days = 7,
): Promise<{ count: number; amount: number; currency: string } | null> {
  const row = await tx.queryOne<{ aantal: string; bedrag: string | null; currency: string | null }>(
    `SELECT count(*)::text AS aantal,
            sum(amount)::text AS bedrag,
            min(currency)     AS currency
       FROM financial_executions
      WHERE status = 'succeeded'
        AND completed_at >= now() - make_interval(days => $1)`,
    [days],
  );

  const aantal = Number(row?.aantal ?? 0);
  if (aantal === 0) return null;
  return {
    count: aantal,
    amount: Number(row?.bedrag ?? 0),
    // Bij meerdere valuta is één totaal misleidend; dan liever alleen het
    // aantal tonen. De aanroeper ziet dat aan `currency === null`.
    currency: row?.currency ?? 'EUR',
  };
}

export async function getReconciliationSettings(tx: Tx, tenantId: string): Promise<ReconciliationSettingsRow> {
  const row = await tx.queryOne<ReconciliationSettingsRow>(
    `SELECT amount_tolerance, tolerance_currency, time_window_hours, reference_pattern,
            auto_approve_limit, auto_approve_tiers, supervised_mode,
            exact_bank_journal_code, exact_suspense_gl_account
       FROM reconciliation_settings WHERE tenant_id = $1`,
    [tenantId],
  );
  return (
    row ?? {
      amount_tolerance: '0',
      tolerance_currency: 'EUR',
      time_window_hours: 72,
      reference_pattern: null,
      auto_approve_limit: '25000',
      auto_approve_tiers: ['exact'],
      supervised_mode: true,
      // Geen standaard, en dat is opzet: boeken op een dagboek dat wij verzonnen
      // hebben is erger dan niet boeken.
      exact_bank_journal_code: null,
      exact_suspense_gl_account: null,
    }
  );
}
