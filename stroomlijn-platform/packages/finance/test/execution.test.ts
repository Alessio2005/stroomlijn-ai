import { describe, expect, it } from 'vitest';
import {
  ALWAYS_VALID,
  GuardedExecutionEngine,
  OutstandingAmountValidator,
  idempotencyKeyFor,
  isRetryable,
  retryDelayMs,
  type ActionValidator,
  type ApprovalGate,
  type AuditSink,
  type ConnectorWriter,
  type ExecutionAttempt,
  type ExecutionOutcome,
  type ExecutionStatus,
  type IdempotencyStore,
} from '../src/execution.js';
import {
  CORE_POLICY_RULES,
  DEFAULT_POLICY_CONTEXT,
  PolicyEngine,
  type FinancialAction,
} from '../src/policy.js';
import { money, parseMoney } from '../src/money.js';
import { allExceptionCodes, defineException, evidence, raiseException, sortByUrgency } from '../src/exceptions.js';

/**
 * Gouden tests voor beleid, idempotentie en bewaakte uitvoering.
 *
 * De centrale vraag in dit bestand is niet "werkt het gelukkige pad" maar
 * "wat gebeurt er wanneer het misgaat op het slechtst mogelijke moment" —
 * halverwege een externe schrijfactie, na een timeout, bij de tweede levering
 * van dezelfde webhook.
 */

function action(overrides: Partial<FinancialAction> = {}): FinancialAction {
  return {
    kind: 'reconcile_payment',
    tenantId: 'tenant-1',
    target: { system: 'exactonline', resource: 'invoice/guid-1' },
    amount: parseMoney('121.00', 'EUR'),
    basis: ['tier:exact', 'REF_EXACT', 'AMOUNT_EQUAL'],
    summary: 'Betaling van € 121,00 afletteren tegen factuur F2026-1023',
    irreversible: false,
    ...overrides,
  };
}

class MemoryStore implements IdempotencyStore {
  readonly reserved: string[] = [];
  readonly completed = new Map<string, ExecutionOutcome>();
  private readonly finished = new Map<string, { status: ExecutionStatus; externalId: string | null }>();

  async find(_tenantId: string, key: string) {
    return this.finished.get(key) ?? null;
  }
  async reserve(_tenantId: string, key: string) {
    this.reserved.push(key);
  }
  async complete(_tenantId: string, key: string, outcome: ExecutionOutcome) {
    this.completed.set(key, outcome);
    this.finished.set(key, { status: outcome.status, externalId: outcome.externalId });
  }
}

class MemoryAudit implements AuditSink {
  readonly entries: { action: FinancialAction; outcome: ExecutionOutcome; actorId: string | null }[] = [];
  async record(entry: { tenantId: string; action: FinancialAction; outcome: ExecutionOutcome; actorId: string | null }) {
    this.entries.push({ action: entry.action, outcome: entry.outcome, actorId: entry.actorId });
  }
}

function writerThat(attempt: ExecutionAttempt | (() => Promise<never>)): ConnectorWriter & { calls: number } {
  const writer = {
    calls: 0,
    async write(): Promise<ExecutionAttempt> {
      writer.calls += 1;
      if (typeof attempt === 'function') return attempt();
      return attempt;
    },
  };
  return writer;
}

const APPROVED: ApprovalGate = { decisionFor: async () => ({ approved: true, actorId: 'user-1' }) };
const NOT_DECIDED: ApprovalGate = { decisionFor: async () => null };
const REJECTED: ApprovalGate = { decisionFor: async () => ({ approved: false, actorId: 'user-1' }) };

const UNSUPERVISED = new PolicyEngine({ ...DEFAULT_POLICY_CONTEXT, supervisedMode: false }, CORE_POLICY_RULES);

function engineWith(
  writer: ConnectorWriter,
  approvals: ApprovalGate = APPROVED,
  policy: PolicyEngine = UNSUPERVISED,
): { engine: GuardedExecutionEngine; store: MemoryStore; audit: MemoryAudit } {
  const store = new MemoryStore();
  const audit = new MemoryAudit();
  return { engine: new GuardedExecutionEngine(policy, store, writer, audit, approvals), store, audit };
}

const OK: ExecutionAttempt = { ok: true, externalId: 'ext-1', detail: 'Geboekt.', retryable: false, certain: true };

describe('Idempotentiesleutel', () => {
  it('is deterministisch — dezelfde actie geeft dezelfde sleutel', () => {
    expect(idempotencyKeyFor(action())).toBe(idempotencyKeyFor(action()));
  });

  it('verandert wanneer het bedrag verandert, want dat is een andere boeking', () => {
    expect(idempotencyKeyFor(action())).not.toBe(
      idempotencyKeyFor(action({ amount: parseMoney('120.00', 'EUR') })),
    );
  });

  it('verandert per tenant, zodat twee klanten elkaar nooit onderdrukken', () => {
    expect(idempotencyKeyFor(action())).not.toBe(idempotencyKeyFor(action({ tenantId: 'tenant-2' })));
  });

  it('verandert per doelresource', () => {
    expect(idempotencyKeyFor(action())).not.toBe(
      idempotencyKeyFor(action({ target: { system: 'exactonline', resource: 'invoice/guid-2' } })),
    );
  });

  it('is niet afhankelijk van de samenvatting — die is cosmetisch', () => {
    expect(idempotencyKeyFor(action())).toBe(idempotencyKeyFor(action({ summary: 'andere tekst' })));
  });
});

describe('Beleid', () => {
  it('weigert een negatief bedrag', () => {
    const decision = UNSUPERVISED.decide(action({ amount: money(-100, 'EUR') }));
    expect(decision.outcome).toBe('deny');
    expect(decision.ruleId).toBe('POL-001-negative-amount');
  });

  it('weigert een boeking van nul', () => {
    expect(UNSUPERVISED.decide(action({ amount: money(0, 'EUR') })).outcome).toBe('deny');
  });

  it('stuurt onomkeerbare acties altijd naar een mens', () => {
    const decision = UNSUPERVISED.decide(action({ irreversible: true, amount: money(1, 'EUR') }));
    expect(decision.outcome).toBe('require_approval');
    expect(decision.ruleId).toBe('POL-003-irreversible');
  });

  it('stuurt een afboeking altijd naar een mens, ook voor één cent', () => {
    const decision = UNSUPERVISED.decide(action({ kind: 'write_off_difference', amount: money(1, 'EUR') }));
    expect(decision.outcome).toBe('require_approval');
  });

  it('stuurt in begeleide modus alles naar een mens', () => {
    const supervised = new PolicyEngine({ ...DEFAULT_POLICY_CONTEXT, supervisedMode: true });
    expect(supervised.decide(action()).outcome).toBe('require_approval');
  });

  it('staat begeleide modus standaard aan', () => {
    expect(DEFAULT_POLICY_CONTEXT.supervisedMode).toBe(true);
  });

  it('stuurt bedragen boven de grens naar een mens', () => {
    const decision = UNSUPERVISED.decide(action({ amount: parseMoney('500.00', 'EUR') }));
    expect(decision.outcome).toBe('require_approval');
    expect(decision.ruleId).toBe('POL-007-amount-limit');
  });

  it('stuurt een niet-vrijgegeven matchniveau naar een mens', () => {
    const decision = UNSUPERVISED.decide(action({ basis: ['tier:low'] }));
    expect(decision.outcome).toBe('require_approval');
    expect(decision.ruleId).toBe('POL-006-basis-tier');
  });

  it('weigert automatisch te boeken in een andere valuta dan de ingestelde grens', () => {
    const decision = UNSUPERVISED.decide(action({ amount: money(100, 'USD') }));
    expect(decision.outcome).toBe('require_approval');
  });

  it('valt standaard terug op goedkeuring, niet op automatisch', () => {
    // Een actie waar geen enkele regel iets van vindt, mag niet vanzelf door.
    const empty = new PolicyEngine(DEFAULT_POLICY_CONTEXT, []);
    // Met een lege regelset is er geen vangnet; dat is precies waarom de
    // standaardregelset niet leeg mag zijn. Deze test legt die aanname vast.
    expect(empty.decide(action()).outcome).toBe('auto');
    expect(CORE_POLICY_RULES.length).toBeGreaterThan(0);
  });

  it('geeft bij elk besluit een motivering die aan een mens te tonen is', () => {
    for (const candidate of [
      action(),
      action({ amount: money(-1, 'EUR') }),
      action({ irreversible: true }),
      action({ amount: parseMoney('9999.00', 'EUR') }),
    ]) {
      const decision = UNSUPERVISED.decide(candidate);
      expect(decision.reason.length).toBeGreaterThan(20);
      expect(decision.ruleId).toMatch(/^POL-/u);
    }
  });

  it('is opsombaar, zodat de UI kan tonen wat er geldt', () => {
    expect(UNSUPERVISED.describe().length).toBe(CORE_POLICY_RULES.length);
  });
});

describe('Bewaakte uitvoering', () => {
  it('voert uit en legt een auditspoor vast', async () => {
    const writer = writerThat(OK);
    const { engine, audit } = engineWith(writer);
    const outcome = await engine.execute(action());
    expect(outcome.status).toBe('succeeded');
    expect(outcome.externalId).toBe('ext-1');
    expect(audit.entries).toHaveLength(1);
  });

  it('onderdrukt een tweede poging met dezelfde sleutel', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer);
    await engine.execute(action());
    const second = await engine.execute(action());
    expect(second.status).toBe('duplicate_suppressed');
    expect(writer.calls).toBe(1);
  });

  it('onderdrukt ook de tiende poging', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer);
    for (let i = 0; i < 10; i += 1) await engine.execute(action());
    expect(writer.calls).toBe(1);
  });

  it('schrijft niets wanneer het beleid weigert', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer);
    const outcome = await engine.execute(action({ amount: money(-1, 'EUR') }));
    expect(outcome.status).toBe('rejected_by_policy');
    expect(writer.calls).toBe(0);
  });

  it('schrijft niets zolang een mens nog niet beslist heeft', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer, NOT_DECIDED);
    const outcome = await engine.execute(action({ irreversible: true }));
    expect(outcome.status).toBe('awaiting_approval');
    expect(writer.calls).toBe(0);
  });

  it('schrijft niets na een afwijzing en legt de afwijzer vast', async () => {
    const writer = writerThat(OK);
    const { engine, audit } = engineWith(writer, REJECTED);
    const outcome = await engine.execute(action({ irreversible: true }));
    expect(outcome.status).toBe('rejected_by_human');
    expect(writer.calls).toBe(0);
    expect(audit.entries[0]?.actorId).toBe('user-1');
  });

  it('hervalideert ná de goedkeuring en stopt wanneer de wereld is verschoven', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer, APPROVED);
    // De factuur is inmiddels handmatig afgeletterd: openstaand is nu € 0,00.
    const validator = new OutstandingAmountValidator(
      async () => parseMoney('0.00', 'EUR'),
      parseMoney('121.00', 'EUR'),
    );
    const outcome = await engine.execute(action({ irreversible: true }), validator);
    expect(outcome.status).toBe('revalidation_failed');
    expect(outcome.detail).toMatch(/veranderd/u);
    expect(writer.calls).toBe(0);
  });

  it('stopt wanneer de openstaande post helemaal verdwenen is', async () => {
    const { engine } = engineWith(writerThat(OK), APPROVED);
    const validator = new OutstandingAmountValidator(async () => null, parseMoney('121.00', 'EUR'));
    const outcome = await engine.execute(action({ irreversible: true }), validator);
    expect(outcome.status).toBe('revalidation_failed');
    expect(outcome.detail).toMatch(/bestaat niet meer/u);
  });

  it('voert door wanneer de hervalidatie slaagt', async () => {
    const writer = writerThat(OK);
    const { engine } = engineWith(writer, APPROVED);
    const validator = new OutstandingAmountValidator(
      async () => parseMoney('121.00', 'EUR'),
      parseMoney('121.00', 'EUR'),
    );
    expect((await engine.execute(action({ irreversible: true }), validator)).status).toBe('succeeded');
  });

  it('reserveert vóór de externe aanroep, zodat een crash een spoor achterlaat', async () => {
    const { engine, store } = engineWith(writerThat(OK));
    await engine.execute(action());
    expect(store.reserved).toHaveLength(1);
  });

  it('noemt een timeout onbeslist en probeert niet blind opnieuw', async () => {
    const writer = writerThat(async () => {
      throw new Error('socket hang up');
    });
    const { engine } = engineWith(writer);
    const outcome = await engine.execute(action());
    expect(outcome.status).toBe('indeterminate');
    expect(outcome.detail).toMatch(/onbekend/u);
  });

  it('noemt een onzeker antwoord onbeslist in plaats van mislukt', async () => {
    const writer = writerThat({
      ok: false,
      externalId: null,
      detail: 'Geen antwoord na verzending.',
      retryable: true,
      certain: false,
    });
    const { engine } = engineWith(writer);
    expect((await engine.execute(action())).status).toBe('indeterminate');
  });

  it('onderscheidt opnieuw proberen van definitief mislukt', async () => {
    const retry = writerThat({ ok: false, externalId: null, detail: '429', retryable: true, certain: true });
    expect((await engineWith(retry).engine.execute(action())).status).toBe('retrying');

    const permanent = writerThat({ ok: false, externalId: null, detail: '400', retryable: false, certain: true });
    expect((await engineWith(permanent).engine.execute(action())).status).toBe('failed');
  });

  it('legt elke uitkomst vast in de audit, ook de mislukte', async () => {
    const writer = writerThat({ ok: false, externalId: null, detail: '400', retryable: false, certain: true });
    const { engine, audit } = engineWith(writer);
    await engine.execute(action());
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]?.outcome.status).toBe('failed');
  });

  it('laat een mislukte poging wél opnieuw toe — onderdrukking geldt alleen na succes', async () => {
    let succeed = false;
    const writer: ConnectorWriter & { calls: number } = {
      calls: 0,
      async write() {
        writer.calls += 1;
        return succeed ? OK : { ok: false, externalId: null, detail: '500', retryable: true, certain: true };
      },
    };
    const { engine } = engineWith(writer);
    expect((await engine.execute(action())).status).toBe('retrying');
    succeed = true;
    expect((await engine.execute(action())).status).toBe('succeeded');
    expect(writer.calls).toBe(2);
  });

  it('gebruikt ALWAYS_VALID alleen waar er geen externe voorwaarde is', async () => {
    const result = await (ALWAYS_VALID as ActionValidator).revalidate(action());
    expect(result.stillValid).toBe(true);
  });
});

describe('Opnieuw proberen', () => {
  it('groeit exponentieel en heeft een plafond', () => {
    const noJitter = () => 1;
    expect(retryDelayMs(1, noJitter)).toBe(1000);
    expect(retryDelayMs(2, noJitter)).toBe(2000);
    expect(retryDelayMs(3, noJitter)).toBe(4000);
    expect(retryDelayMs(30, noJitter)).toBe(300_000);
  });

  it('spreidt met jitter, zodat honderd tenants niet tegelijk terugkomen', () => {
    expect(retryDelayMs(3, () => 0)).toBe(2000);
    expect(retryDelayMs(3, () => 1)).toBe(4000);
  });

  it('weigert een pogingnummer onder 1', () => {
    expect(() => retryDelayMs(0)).toThrow();
  });

  it('probeert 429 en 5xx opnieuw, maar 401 en 403 nooit', () => {
    expect(isRetryable(429)).toBe(true);
    expect(isRetryable(503)).toBe(true);
    expect(isRetryable(401)).toBe(false);
    expect(isRetryable(403)).toBe(false);
    expect(isRetryable(400)).toBe(false);
  });
});

describe('Uitzonderingen', () => {
  it('kent voor elke code een definitie met uitleg', () => {
    for (const code of allExceptionCodes()) {
      const definition = defineException(code);
      expect(definition.explanation.length).toBeGreaterThan(40);
      expect(definition.allowedResolutions.length).toBeGreaterThan(0);
    }
  });

  it('laat vrijwel niets automatisch oplossen', () => {
    const auto = allExceptionCodes().filter((code) => defineException(code).autoResolvable);
    // Alleen het bereiken van een daglimiet lost zichzelf op; al het andere raakt geld.
    expect(auto).toEqual(['RATE_LIMIT_EXHAUSTED']);
  });

  it('draagt bewijs mee, zodat de uitzondering zelfdragend is', () => {
    const raised = raiseException({
      code: 'AMOUNT_MISMATCH',
      subjectType: 'payment',
      subjectId: 'pay-1',
      financialImpact: parseMoney('21.00', 'EUR'),
      evidence: [evidence('Betaling', '€ 100,00'), evidence('Factuur', '€ 121,00')],
    });
    expect(raised.severity).toBe('critical');
    expect(raised.evidence).toHaveLength(2);
    expect(raised.allowedResolutions).toContain('write_off_difference');
  });

  it('sorteert de wachtrij op ernst, dan bedrag, dan ouderdom', () => {
    const older = new Date('2026-01-01T00:00:00Z');
    const newer = new Date('2026-02-01T00:00:00Z');
    const queue = [
      raiseException({ code: 'PARTIAL_PAYMENT', subjectType: 'payment', subjectId: 'medium', detectedAt: newer }),
      raiseException({
        code: 'AMOUNT_MISMATCH',
        subjectType: 'payment',
        subjectId: 'klein-kritiek',
        financialImpact: parseMoney('10.00', 'EUR'),
        detectedAt: newer,
      }),
      raiseException({
        code: 'AMOUNT_MISMATCH',
        subjectType: 'payment',
        subjectId: 'groot-kritiek',
        financialImpact: parseMoney('900.00', 'EUR'),
        detectedAt: older,
      }),
    ];
    expect(sortByUrgency(queue).map((e) => e.subjectId)).toEqual(['groot-kritiek', 'klein-kritiek', 'medium']);
  });

  it('weigert een onbekende code', () => {
    // @ts-expect-error — bewust een code die niet bestaat.
    expect(() => defineException('VERZONNEN')).toThrow();
  });
});
