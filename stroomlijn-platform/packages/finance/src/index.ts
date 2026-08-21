/**
 * @stroomlijn/finance — de financiële kern.
 *
 * Dit pakket hangt bewust van **niets** af: geen HTTP, geen database, geen
 * connector, geen Fastify. Dat is AGENTS.md-regel 1 ("domeinlogica hangt van
 * niets af") en het heeft een praktische reden: dit is de code waar geld doorheen
 * gaat, en die wil je kunnen testen zonder de halve wereld op te starten. De
 * gouden tests draaien dan ook in milliseconden en zonder database.
 *
 * De keten, van binnen naar buiten:
 *
 *   money      — een bedrag is een geheel aantal minor units plus een valuta
 *   canonical  — leveranciersneutrale vorm van orders, betalingen, uitbetalingen
 *   matching   — benoemde regels, geen confidence score
 *   exceptions — wat er misging, waarom, en wat je eraan kunt doen
 *   policy     — mag dit vanzelf, of moet er een mens bij
 *   execution  — policy → validatie → idempotentie → schrijven → audit
 */

export {
  MoneyError,
  absolute,
  add,
  allocate,
  allocateByWeights,
  applyRate,
  compare,
  equals,
  exponentOf,
  formatMoney,
  formatMoneyHuman,
  fromColumns,
  isNegative,
  isPositive,
  isSupportedCurrency,
  isZero,
  money,
  multiply,
  negate,
  parseMoney,
  parseMoneyRounded,
  subtract,
  sum,
  toColumns,
  withinTolerance,
  zero,
  type CurrencyCode,
  type Money,
  type RoundedMoney,
  type RoundingMode,
} from './money.js';

export {
  CanonicalModelError,
  assertOrderBalances,
  assertPayoutBalances,
  totalOfKind,
  type LedgerSystem,
  type OpenItem,
  type OpenItemKind,
  type Order,
  type OrderLine,
  type OrderStatus,
  type Payment,
  type PaymentProvider,
  type PaymentStatus,
  type Payout,
  type PayoutLine,
  type PayoutLineKind,
  type Refund,
  type SalesChannel,
  type SourceRef,
  type SourceSystem,
} from './canonical.js';

export {
  DEFAULT_MATCH_SETTINGS,
  extractReference,
  matchPaymentToOpenItem,
  matchPaymentToOrder,
  normalizeReference,
  referencesMatch,
  type MatchExplanation,
  type MatchResult,
  type MatchRule,
  type MatchSettings,
  type MatchTier,
} from './matching.js';

export {
  allExceptionCodes,
  defineException,
  evidence,
  moneyEvidence,
  raiseException,
  sortByUrgency,
  type Evidence,
  type ExceptionCode,
  type ExceptionDefinition,
  type ExceptionSeverity,
  type FinancialException,
  type ResolutionKind,
} from './exceptions.js';
export {
  datumInWoorden,
  explainException,
  narratedCodes,
  type ExceptionNarrative,
  type NarrativeInput,
} from './narrative.js';

export {
  CORE_POLICY_RULES,
  DEFAULT_POLICY_CONTEXT,
  PolicyEngine,
  type FinancialAction,
  type FinancialActionKind,
  type PolicyContext,
  type PolicyDecision,
  type PolicyOutcome,
  type PolicyRule,
} from './policy.js';

export {
  ALWAYS_VALID,
  GuardedExecutionEngine,
  OutstandingAmountValidator,
  idempotencyKeyFor,
  isRetryable,
  proposalIdempotencyKey,
  retryDelayMs,
  type ActionValidator,
  type ApprovalGate,
  type AuditSink,
  type ConnectorWriter,
  type ExecutionAttempt,
  type ExecutionOutcome,
  type ExecutionStatus,
  type IdempotencyStore,
  type RevalidationResult,
} from './execution.js';

export {
  BookingError,
  assertBookingBalances,
  bookingAmount,
  bookingCurrency,
  bookingTotal,
  type BankBooking,
  type BookingAccountRole,
  type BookingLine,
  type BookingSide,
  type ProposalNarrative,
} from './booking.js';

export {
  ProposalError,
  buildProposal,
  subjectRefFor,
  type Proposal,
  type ProposalInput,
  type ProposalSnapshot,
  type ProposalTrigger,
  type TenantBookingSettings,
} from './proposals.js';
