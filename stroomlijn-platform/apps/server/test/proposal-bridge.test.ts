import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseMoney } from '@stroomlijn/finance';
import { runReconciliation } from '../src/finance/services/reconcile.js';
import { upsertOpenItem, upsertPayment, upsertPayout } from '../src/repositories/finance.js';
import { createTestContext, DATABASE_AVAILABLE, type TestContext, type TestTenant } from './setup.js';

/**
 * De brug van uitzondering naar voorstel, tegen een echte PostgreSQL.
 *
 * Deze tests bestaan naast de gouden tests in `packages/finance` en bewijzen iets
 * anders. Daar wordt bewezen dat de *boeking* klopt; hier dat hij ook
 * daadwerkelijk als goedkeuring in de wachtrij belandt, met de juiste status, de
 * juiste koppeling naar de uitzondering, en precies één keer.
 *
 * Waarom dat een echte database vereist en niet met nagebootste opslag kan:
 *
 *  - de idempotentie leunt op de **unieke index** op (tenant, idempotency_key).
 *    Een controle in de applicatie zou verliezen van twee gelijktijdige runs, en
 *    een nagebootste opslag zou precies het onderdeel wegnemen dat werkt;
 *  - `financial_executions` staat onder `FORCE ROW LEVEL SECURITY`. Of de brug
 *    daadwerkelijk binnen tenantcontext schrijft, is alleen daar te zien;
 *  - de statusovergangen zitten in een `CHECK`-constraint. Een status die het
 *    schema niet kent, valt hier om en nergens anders.
 */
describe.skipIf(!DATABASE_AVAILABLE)('Exception → Action bridge', () => {
  let context: TestContext;
  let tenant: TestTenant;
  let other: TestTenant;

  beforeAll(async () => {
    context = await createTestContext();
    tenant = await context.createTenant();
    other = await context.createTenant();
  });

  afterAll(async () => {
    await context.close();
  });

  /* ---------------------------------------------------------------------- */
  /*  Opstelling                                                             */
  /* ---------------------------------------------------------------------- */

  /** Zet dagboek en tegenrekening. Zonder deze twee stelt de brug bewust niets voor. */
  async function configureBooking(tenantId: string, journal = '90', suspense = '1600'): Promise<void> {
    await context.database.withTenant(tenantId, (tx) =>
      tx.execute(
        `INSERT INTO reconciliation_settings
           (tenant_id, exact_division, exact_bank_journal_code, exact_suspense_gl_account)
         VALUES ($1, 1234, $2, $3)
         ON CONFLICT (tenant_id) DO UPDATE
           SET exact_division = 1234, exact_bank_journal_code = $2, exact_suspense_gl_account = $3`,
        [tenantId, journal, suspense],
      ),
    );
  }

  async function clearBookingConfig(tenantId: string): Promise<void> {
    await context.database.withTenant(tenantId, (tx) =>
      tx.execute(
        `INSERT INTO reconciliation_settings (tenant_id) VALUES ($1)
         ON CONFLICT (tenant_id) DO UPDATE
           SET exact_division = NULL, exact_bank_journal_code = NULL, exact_suspense_gl_account = NULL`,
        [tenantId],
      ),
    );
  }

  interface Seed {
    readonly payoutId: string;
    readonly paymentExternalId: string;
  }

  /**
   * Zet één uitbetaling met één betaling neer, en optioneel de bijbehorende
   * openstaande post. De uitbetaling sluit altijd — een uitbetaling die niet
   * sluit is een inleesfout en stopt de reconciliatie vóór het matchen, en dan
   * valt er niets over de brug te zeggen.
   */
  async function seed(options: {
    tenantId: string;
    suffix: string;
    amount?: string;
    withOpenItem?: boolean;
    invoiceNumber?: string;
    outstanding?: string;
  }): Promise<Seed> {
    const amount = options.amount ?? '121.00';
    const paymentExternalId = `tr_${options.suffix}`;
    const invoiceNumber = options.invoiceNumber ?? `F-${options.suffix}`;

    return context.database.withTenant(options.tenantId, async (tx) => {
      await upsertPayment(tx, options.tenantId, {
        provider: 'mollie',
        externalId: paymentExternalId,
        status: 'paid',
        amount: parseMoney(amount, 'EUR'),
        description: options.withOpenItem === true ? `Bestelling ${invoiceNumber}` : 'iDEAL betaling',
        channelReference: options.withOpenItem === true ? invoiceNumber : null,
        method: 'ideal',
        paidAt: new Date('2026-03-01T09:30:00Z'),
        occurredAt: new Date('2026-03-01T09:29:00Z'),
        raw: {},
      });

      const payout = await upsertPayout(tx, options.tenantId, {
        provider: 'mollie',
        externalId: `stl_${options.suffix}`,
        amount: parseMoney(amount, 'EUR'),
        reference: `settlement-${options.suffix}`,
        paidOutAt: new Date('2026-03-02T04:00:00Z'),
        periodStart: null,
        periodEnd: null,
        lines: [
          {
            kind: 'payment',
            amount: parseMoney(amount, 'EUR'),
            relatedExternalId: paymentExternalId,
            description: null,
          },
        ],
        raw: {},
      });

      if (options.withOpenItem === true) {
        await upsertOpenItem(tx, options.tenantId, {
          ledger: 'exactonline',
          externalId: `guid-${options.suffix}`,
          kind: 'sales_invoice',
          reference: invoiceNumber,
          amount: parseMoney(options.outstanding ?? amount, 'EUR'),
          outstanding: parseMoney(options.outstanding ?? amount, 'EUR'),
          issuedAt: new Date('2026-02-28T09:00:00Z'),
          dueAt: null,
          customerReference: null,
          raw: {},
        });
      }

      return { payoutId: payout.id, paymentExternalId };
    });
  }

  const reconcile = (tenantId: string, payoutId: string, traceId = 'trace-test') =>
    runReconciliation(context.database, { tenantId, payoutId, traceId });

  interface ExecutionRowShape {
    id: string;
    status: string;
    action_kind: string;
    target_system: string;
    target_resource: string;
    amount: string;
    currency: string;
    idempotency_key: string;
    exception_id: string | null;
    approval_id: string | null;
    expected_outstanding: string | null;
    summary: string;
    policy_rule_id: string;
  }

  /**
   * De uitvoeringen van één tenant.
   *
   * De `WHERE tenant_id = $1` staat er expliciet bij, ook al zou row level
   * security hem overbodig maken. Dat is opzet: een test hoort te toetsen wat
   * hij beweert. Deze helper beweert "de uitvoeringen van deze tenant", niet
   * "row level security werkt" — dat laatste is een eigen test in
   * `reconciliation.test.ts` en verdient een eigen naam, zodat bij een rode test
   * meteen duidelijk is welke van de twee eigenschappen gebroken is.
   */
  const executions = (tenantId: string) =>
    context.database.withTenant(tenantId, (tx) =>
      tx.query<ExecutionRowShape>(
        `SELECT id, status, action_kind, target_system, target_resource, amount, currency,
                idempotency_key, exception_id, approval_id, expected_outstanding, summary, policy_rule_id
           FROM financial_executions WHERE tenant_id = $1 ORDER BY reserved_at ASC, id ASC`,
        [tenantId],
      ),
    );

  /* ---------------------------------------------------------------------- */
  /*  CODE 1 — EXACT_MATCH                                                   */
  /* ---------------------------------------------------------------------- */

  describe('CODE 1 — een exacte match levert een voorstel op', () => {
    let seeded: Seed;

    beforeAll(async () => {
      await configureBooking(tenant.id);
      seeded = await seed({ tenantId: tenant.id, suffix: 'code1', withOpenItem: true });
    });

    it('maakt bij het reconcilieren een voorstel dat op goedkeuring wacht', async () => {
      const result = await reconcile(tenant.id, seeded.payoutId);

      expect(result.balanced).toBe(true);
      expect(result.matched).toBe(1);
      expect(result.proposals).not.toBeNull();
      expect(result.proposals?.awaitingApproval).toBe(1);
      expect(result.proposals?.skipped).toBe(0);
    });

    it('zet de uitvoering op awaiting_approval — dat is de goedkeuringsstatus in dit schema', async () => {
      // De spec noemt deze toestand APPROVAL_REQUIRED; `financial_executions`
      // kent hem sinds migratie 006 als `awaiting_approval` en de CHECK-constraint
      // laat niets anders toe. Eén naam voor één toestand: een tweede
      // spelling toevoegen zou twee waarheden opleveren.
      const rows = await executions(tenant.id);
      const proposal = rows.find((row) => row.target_resource === 'F-code1');

      expect(proposal).toBeDefined();
      expect(proposal?.status).toBe('awaiting_approval');
      expect(proposal?.action_kind).toBe('book_bank_transaction');
      expect(proposal?.target_system).toBe('exactonline');
      expect(Number(proposal?.amount)).toBe(12_100);
      expect(proposal?.currency).toBe('EUR');
    });

    it('wijst de goedkeuring toe aan begeleide modus, met de reden erbij', async () => {
      const rows = await executions(tenant.id);
      const proposal = rows.find((row) => row.target_resource === 'F-code1');
      // Standaard staat `supervised_mode` aan; dat is de regel die hier hoort te
      // vuren en niet de bedraggrens.
      expect(proposal?.policy_rule_id).toBe('POL-005-supervised-mode');
      expect(proposal?.approval_id).not.toBeNull();
    });

    it('legt het openstaande bedrag vast voor de hervalidatie', async () => {
      const rows = await executions(tenant.id);
      const proposal = rows.find((row) => row.target_resource === 'F-code1');
      expect(Number(proposal?.expected_outstanding)).toBe(12_100);
    });

    it('draagt de volledige boeking in de goedkeuring', async () => {
      const approval = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ payload: Record<string, unknown> }>(
          `SELECT payload FROM approvals WHERE tenant_id = $1 AND kind = 'financial'
            ORDER BY requested_at DESC LIMIT 1`,
          [tenant.id],
        ),
      );

      const action = (approval?.payload as { action?: Record<string, unknown> }).action;
      const booking = action?.['booking'] as
        | { bankJournalCode: string; suspenseGLAccount: string; matchedOpenItemReference: string; lines: unknown[] }
        | undefined;

      expect(booking?.bankJournalCode).toBe('90');
      expect(booking?.suspenseGLAccount).toBe('1600');
      expect(booking?.matchedOpenItemReference).toBe('F-code1');
      expect(booking?.lines).toHaveLength(2);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  CODE 2 — PAYMENT_WITHOUT_OPEN_ITEM                                     */
  /* ---------------------------------------------------------------------- */

  describe('CODE 2 — een betaling zonder openstaande post levert een voorstel op', () => {
    let seeded: Seed;

    beforeAll(async () => {
      await configureBooking(tenant.id);
      seeded = await seed({ tenantId: tenant.id, suffix: 'code2', amount: '45.50' });
    });

    it('roept de uitzondering én maakt er een voorstel bij', async () => {
      const result = await reconcile(tenant.id, seeded.payoutId);

      expect(result.exceptionCodes).toContain('PAYMENT_WITHOUT_OPEN_ITEM');
      expect(result.proposals?.awaitingApproval).toBe(1);
    });

    it('knoopt het voorstel aan de uitzondering', async () => {
      // Zonder deze verwijzing staat de goedkeuring los in de wachtrij en is bij
      // het openen van de uitzondering niet te zien dát er een voorstel voor is.
      const row = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ id: string; approval_id: string | null }>(
          `SELECT id, approval_id FROM financial_exceptions
            WHERE tenant_id = $1 AND code = 'PAYMENT_WITHOUT_OPEN_ITEM' AND status = 'open'
            ORDER BY detected_at DESC LIMIT 1`,
          [tenant.id],
        ),
      );

      expect(row?.approval_id).not.toBeNull();

      const execution = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ exception_id: string | null }>(
          `SELECT exception_id FROM financial_executions
            WHERE tenant_id = $1 AND approval_id = $2`,
          [tenant.id, row?.approval_id],
        ),
      );
      expect(execution?.exception_id).toBe(row?.id);
    });

    it('boekt naar de tussenrekening zonder doelfactuur', async () => {
      const rows = await executions(tenant.id);
      const proposal = rows.find((row) => Number(row.amount) === 4_550);

      expect(proposal?.action_kind).toBe('book_bank_transaction');
      // Geen factuur betekent geen doelresource. Een verzonnen kenmerk zou de
      // hervalidatie op een aanname laten slagen.
      expect(proposal?.target_resource).toBe('');
      expect(proposal?.expected_outstanding).toBeNull();
      expect(proposal?.summary).toContain('1600');
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Idempotentie                                                           */
  /* ---------------------------------------------------------------------- */

  describe('Twee keer draaien levert één voorstel op', () => {
    let seeded: Seed;

    beforeAll(async () => {
      await configureBooking(tenant.id);
      seeded = await seed({ tenantId: tenant.id, suffix: 'idem', withOpenItem: true, amount: '77.77' });
    });

    it('onderdrukt het duplicaat bij de tweede run', async () => {
      const first = await reconcile(tenant.id, seeded.payoutId);
      expect(first.proposals?.awaitingApproval).toBe(1);

      const second = await reconcile(tenant.id, seeded.payoutId);
      expect(second.proposals?.awaitingApproval).toBe(0);
      expect(second.proposals?.duplicateSuppressed).toBe(1);
    });

    it('houdt precies één uitvoering en één goedkeuring over', async () => {
      // De unieke index op (tenant, idempotency_key) is wat dit afdwingt, niet
      // een controle in de applicatie.
      const rows = await executions(tenant.id);
      const forThis = rows.filter((row) => Number(row.amount) === 7_777);
      expect(forThis).toHaveLength(1);

      const approvals = await context.database.withTenant(tenant.id, (tx) =>
        tx.query<{ id: string }>(
          `SELECT id FROM approvals WHERE tenant_id = $1 AND kind = 'financial' AND title LIKE '%77,77%'`,
          [tenant.id],
        ),
      );
      expect(approvals).toHaveLength(1);
    });

    it('geeft bij beide runs dezelfde uitvoering terug', async () => {
      const before = (await executions(tenant.id)).filter((row) => Number(row.amount) === 7_777);
      await reconcile(tenant.id, seeded.payoutId);
      const after = (await executions(tenant.id)).filter((row) => Number(row.amount) === 7_777);

      expect(after).toHaveLength(1);
      expect(after[0]?.id).toBe(before[0]?.id);
      expect(after[0]?.idempotency_key).toBe(before[0]?.idempotency_key);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Niet ingericht is een toestand, geen fout                              */
  /* ---------------------------------------------------------------------- */

  describe('Zonder dagboek en tegenrekening wordt er niets voorgesteld', () => {
    it('slaat het voorstel over maar legt de uitzondering wél vast', async () => {
      // Boeken op een rekening die wij verzonnen hebben is erger dan niet
      // boeken. De uitzondering blijft zichtbaar, zodat de klant ziet dát er
      // iets ligt en waarom er nog niets mee gebeurt.
      await clearBookingConfig(other.id);
      const seeded = await seed({ tenantId: other.id, suffix: 'noconfig', amount: '33.00' });

      const result = await reconcile(other.id, seeded.payoutId);

      expect(result.exceptionCodes).toContain('PAYMENT_WITHOUT_OPEN_ITEM');
      expect(result.proposals?.skipped).toBe(1);
      expect(result.proposals?.awaitingApproval).toBe(0);
      expect(result.proposals?.results[0]?.detail).toMatch(/bankdagboek|tegenrekening/i);

      const rows = await executions(other.id);
      expect(rows).toHaveLength(0);
    });

    it('is geen fout: de reconciliatie loopt gewoon af', async () => {
      const seeded = await seed({ tenantId: other.id, suffix: 'noconfig2', amount: '34.00' });
      await expect(reconcile(other.id, seeded.payoutId)).resolves.toMatchObject({ balanced: true });
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Uitkomsten die bewust géén voorstel opleveren                          */
  /* ---------------------------------------------------------------------- */

  describe('Niet elke uitkomst verdient een voorstel', () => {
    beforeEach(async () => {
      await configureBooking(tenant.id);
    });

    it('stelt niets voor bij een deelbetaling', async () => {
      // Wat er met het restant gebeurt is een besluit van de ondernemer. Een
      // voorstel klaarzetten zou suggereren dat er één juist antwoord is.
      const seeded = await seed({
        tenantId: tenant.id,
        suffix: 'partial',
        amount: '50.00',
        withOpenItem: true,
        outstanding: '80.00',
      });

      const result = await reconcile(tenant.id, seeded.payoutId);
      expect(result.exceptionCodes.some((code) => code === 'PARTIAL_PAYMENT')).toBe(true);
      expect(result.proposals?.awaitingApproval).toBe(0);
    });

    it('stelt niets voor bij meerdere even goede kandidaten', async () => {
      // Kiezen zou een muntworp zijn met echt geld.
      const suffix = 'ambig';
      await context.database.withTenant(tenant.id, async (tx) => {
        for (const n of [1, 2]) {
          await upsertOpenItem(tx, tenant.id, {
            ledger: 'exactonline',
            externalId: `guid-${suffix}-${n}`,
            kind: 'sales_invoice',
            reference: `F-${suffix}-${n}`,
            amount: parseMoney('64.00', 'EUR'),
            outstanding: parseMoney('64.00', 'EUR'),
            issuedAt: new Date('2026-02-28T09:00:00Z'),
            dueAt: null,
            customerReference: null,
            raw: {},
          });
        }
      });

      const seeded = await seed({ tenantId: tenant.id, suffix, amount: '64.00' });
      const result = await reconcile(tenant.id, seeded.payoutId);

      expect(result.exceptionCodes).toContain('MULTIPLE_CANDIDATES');
      expect(result.proposals?.awaitingApproval).toBe(0);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  De API die de knop laat verschijnen                                    */
  /* ---------------------------------------------------------------------- */

  describe('De uitzonderingen- en goedkeuringen-API', () => {
    let token: string;

    beforeAll(async () => {
      await configureBooking(tenant.id);
      const seeded = await seed({ tenantId: tenant.id, suffix: 'api', amount: '99.00' });
      await reconcile(tenant.id, seeded.payoutId);
      token = await context.login(tenant);
    });

    const get = (url: string) =>
      context.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

    it('toont in de lijst welke uitzonderingen een voorstel hebben', async () => {
      const response = await get('/api/reconciliation/exceptions?limit=100');
      expect(response.statusCode).toBe(200);

      const body = JSON.parse(response.body) as {
        items: { code: string; impact: { amount: number } | null; proposedAction: unknown }[];
      };
      const item = body.items.find((entry) => entry.impact?.amount === 9_900);
      expect(item?.code).toBe('PAYMENT_WITHOUT_OPEN_ITEM');
      // Zonder dit veld moet de gebruiker elke uitzondering openen om te zien of
      // er iets te doen valt.
      expect(item?.proposedAction).not.toBeNull();
    });

    it('geeft op het detailscherm de boeking, de toelichting en het bewijs', async () => {
      const list = JSON.parse((await get('/api/reconciliation/exceptions?limit=100')).body) as {
        items: { id: string; impact: { amount: number } | null }[];
      };
      const id = list.items.find((entry) => entry.impact?.amount === 9_900)?.id;
      expect(id).toBeDefined();

      const detail = JSON.parse((await get(`/api/reconciliation/exceptions/${id ?? ''}`)).body) as {
        proposedAction: {
          approvalId: string;
          status: string;
          kind: string;
          amount: { amount: number; currency: string };
          idempotencyKey: string;
          booking: { bankJournalCode: string; suspenseGLAccount: string; lines: { side: string }[] };
          explanation: { whatHappened: string; why: string; proposedAction: string; risk: string; evidence: unknown[] };
          revalidation: { expectedOutstanding: unknown; stateSnapshot: unknown };
        } | null;
      };

      const proposal = detail.proposedAction;
      expect(proposal).not.toBeNull();
      expect(proposal?.status).toBe('pending');
      expect(proposal?.kind).toBe('book_bank_transaction');
      expect(proposal?.amount).toEqual({ amount: 9_900, currency: 'EUR' });
      expect(proposal?.idempotencyKey).toBeTruthy();

      expect(proposal?.booking.bankJournalCode).toBe('90');
      expect(proposal?.booking.suspenseGLAccount).toBe('1600');
      expect(proposal?.booking.lines.map((line) => line.side).sort()).toEqual(['credit', 'debit']);

      expect(proposal?.explanation.whatHappened).toBeTruthy();
      expect(proposal?.explanation.risk).toBeTruthy();
      expect(proposal?.explanation.evidence.length).toBeGreaterThan(0);
      expect(proposal?.revalidation.stateSnapshot).not.toBeNull();
    });

    it('toont het voorstel in de goedkeuringswachtrij', async () => {
      const response = await get('/api/reconciliation/approvals?limit=100');
      expect(response.statusCode).toBe(200);

      const rows = JSON.parse(response.body) as {
        id: string;
        approvalId: string;
        exceptionId: string | null;
        amount: { amount: number; currency: string } | null;
        booking: { suspenseGLAccount: string } | null;
        explanation: { risk: string } | null;
      }[];

      const entry = rows.find((row) => row.amount?.amount === 9_900);
      expect(entry).toBeDefined();
      // `id` blijft bestaan naast `approvalId`: bestaande clients lezen `id`.
      expect(entry?.id).toBe(entry?.approvalId);
      expect(entry?.exceptionId).not.toBeNull();
      expect(entry?.booking?.suspenseGLAccount).toBe('1600');
      expect(entry?.explanation?.risk).toBeTruthy();
    });

    it('laat het voorstel goedkeuren en zet de uitvoering in de wachtrij', async () => {
      const rows = JSON.parse((await get('/api/reconciliation/approvals?limit=100')).body) as {
        approvalId: string;
        amount: { amount: number } | null;
      }[];
      const approvalId = rows.find((row) => row.amount?.amount === 9_900)?.approvalId;
      expect(approvalId).toBeDefined();

      const response = await context.app.inject({
        method: 'POST',
        url: `/api/reconciliation/approvals/${approvalId ?? ''}/approve`,
        headers: { authorization: `Bearer ${token}` },
        payload: { note: 'Akkoord' },
      });

      // 202 en niet 200: aangenomen, nog niet uitgevoerd. De worker boekt, en
      // hervalideert vlak daarvoor nog een keer.
      expect(response.statusCode).toBe(202);

      const execution = await context.database.withTenant(tenant.id, (tx) =>
        tx.queryOne<{ status: string; job_id: string | null }>(
          `SELECT e.status, e.job_id FROM financial_executions e
            WHERE e.tenant_id = $1 AND e.approval_id = $2`,
          [tenant.id, approvalId],
        ),
      );
      expect(execution?.status).toBe('pending');
      expect(execution?.job_id).not.toBeNull();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  Tenant-isolatie                                                        */
  /* ---------------------------------------------------------------------- */

  /**
   * Dat de ene tenant de uitvoeringen van de andere niet *ziet*, is row level
   * security, en dat wordt bewezen in `reconciliation.test.ts`. Hier gaat het om
   * iets anders wat nergens anders getoetst wordt: dat de idempotentiesleutel
   * per tenant verschilt.
   *
   * Waarom dat een eigen test verdient: zonder tenant in de sleutel zouden twee
   * klanten met toevallig hetzelfde factuurnummer en bedrag op één sleutel
   * botsen. De unieke index is (tenant_id, idempotency_key), dus botsen zou
   * hier geen fout geven — het zou de tweede klant simpelweg zijn boeking laten
   * missen, stil. Dat is precies de soort fout die pas bij de jaarrekening
   * opvalt.
   */
  describe('Tenant-isolatie van de idempotentiesleutel', () => {
    it('geeft twee tenants met identieke gegevens verschillende sleutels', async () => {
      await configureBooking(tenant.id);
      await configureBooking(other.id);

      const mine = await seed({
        tenantId: tenant.id,
        suffix: 'shared',
        amount: '11.11',
        withOpenItem: true,
        invoiceNumber: 'F-SHARED',
      });
      const theirs = await seed({
        tenantId: other.id,
        suffix: 'shared',
        amount: '11.11',
        withOpenItem: true,
        invoiceNumber: 'F-SHARED',
      });

      await reconcile(tenant.id, mine.payoutId);
      await reconcile(other.id, theirs.payoutId);

      const forTenant = (await executions(tenant.id)).filter((row) => Number(row.amount) === 1_111);
      const forOther = (await executions(other.id)).filter((row) => Number(row.amount) === 1_111);

      // Beide klanten krijgen hun eigen voorstel, ook al is alles eraan gelijk.
      expect(forTenant).toHaveLength(1);
      expect(forOther).toHaveLength(1);
      expect(forOther[0]?.idempotency_key).not.toBe(forTenant[0]?.idempotency_key);
    });
  });
});
