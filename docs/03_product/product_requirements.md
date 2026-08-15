---
title: Product Requirements
status: active
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# Product Requirements

**Scope: the Shopify → Mollie → Exact Online reconciliation MVP** (DEC-001).
Requirements for the existing generic platform are frozen, not extended.

Legend: `MUST` release blocker · `SHOULD` important, not blocking ·
`COULD` later · `WON'T` explicitly out of scope.

---

## The one workflow

Everything below serves exactly this loop. If a requirement does not serve it, it
is out of scope.

```
Shopify order  ─┐
Mollie payment ─┼─→ normalise → match → matched? ──yes──→ policy → write to Exact → verify → audit → metric
Mollie payout  ─┤                          │
Mollie refund  ─┘                          no
Exact ledger   ─────────────────────────→  └─→ exception → approval queue → human → revalidate → write
```

---

## PR-1 — Connect the three systems (MUST)

| # | Requirement |
|---|---|
| PR-1.1 | A tenant can connect Shopify via OAuth; tokens stored encrypted, never returned to the browser |
| PR-1.2 | Same for Mollie (Mollie Connect OAuth, SRC-006) |
| PR-1.3 | Same for Exact Online, including **division/administration selection** |
| PR-1.4 | Connection health is visible: `PENDING → CONNECTED → TOKEN_EXPIRING → REFRESHING → CONNECTED`, and `AUTH_FAILED → REAUTH_REQUIRED` |
| PR-1.5 | Health is checked on a schedule, not only when a customer opens a page |
| PR-1.6 | Disconnecting revokes immediately and stops all syncs for that connection |
| PR-1.7 | OAuth scopes are the minimum needed and documented per provider |

**Failure states:** expired refresh token (Exact rotates on every refresh — fragile);
revoked app; merchant changes Shopify plan; administration deleted in Exact.

## PR-2 — Ingest data (MUST)

| # | Requirement |
|---|---|
| PR-2.1 | Shopify orders, order updates, refunds via GraphQL Admin API and webhooks |
| PR-2.2 | Mollie payments, refunds, chargebacks, **settlements and settlement lines**, payouts |
| PR-2.3 | Exact: read relevant financial entities before any write |
| PR-2.4 | Historical backfill is resumable and cursor-based |
| PR-2.5 | Incremental sync advances the cursor **only after** processing is durably stored |
| PR-2.6 | Webhooks: verify signature → persist raw → deduplicate → enqueue → respond fast |
| PR-2.7 | Raw source records are immutable; corrections are new events |
| PR-2.8 | Rate limits respected per provider: Shopify cost-based (SRC-003), Exact 60/min + 5,000/day per administration (SRC-007), Mollie header-driven (SRC-005) |
| PR-2.9 | Backfill reserves headroom in Exact's daily budget for live traffic |

**PR-2.9 is not optional.** A naive backfill consumes the whole daily quota and
the customer's live reconciliation stops. See [HIGH-03](../00_meta/audit.md).

## PR-3 — Canonical data model (MUST)

| # | Requirement |
|---|---|
| PR-3.1 | All sources normalise to `CanonicalTransaction`; business logic never reads a provider shape |
| PR-3.2 | Money is integer minor units + ISO-4217. **Never a float** |
| PR-3.3 | Payment, settlement, payout and balance transaction are distinct concepts |
| PR-3.4 | Every canonical record keeps its external references and source system |
| PR-3.5 | VAT is a structured breakdown, not a single number |
| PR-3.6 | Every tenant-owned table has `tenant_id` and RLS |

## PR-4 — Matching engine (MUST)

| # | Requirement |
|---|---|
| PR-4.1 | Deterministic only. No LLM in the matching path (DEC-004) |
| PR-4.2 | Ordered hierarchy: exact external ID → payout/payment reference → order ID + amount + currency → order ID + amount + date tolerance → amount + currency + time window → amount + customer evidence → fuzzy candidates → human |
| PR-4.3 | Every match carries a confidence score **and a reason code** |
| PR-4.4 | Every match is explainable in plain language with its evidence |
| PR-4.5 | Thresholds are configuration, not constants in code |
| PR-4.6 | A payout containing many payments, fees and refunds must balance to the cent |
| PR-4.7 | Matching is idempotent and re-runnable without creating duplicates |

**PR-4.6 is the hard one.** A Mollie settlement aggregates dozens of payments
minus fees minus refunds minus chargebacks. Getting it to reconcile exactly is the
product. See [roi_engine.md](roi_engine.md) for why partial credit is worthless
here.

## PR-5 — Exception engine (MUST)

Types: `UNKNOWN_PAYMENT` · `MISSING_ORDER` · `AMOUNT_MISMATCH` ·
`CURRENCY_MISMATCH` · `DUPLICATE_TRANSACTION` · `REFUND_MISMATCH` ·
`PAYOUT_UNBALANCED` · `TAX_MISMATCH` · `CUSTOMER_MISMATCH` ·
`MISSING_REFERENCE` · `CONNECTOR_ERROR` · `POLICY_BLOCK`

Severity: `INFO` · `LOW` · `MEDIUM` · `HIGH` · `CRITICAL`

| # | Requirement |
|---|---|
| PR-5.1 | Every unmatched or unsafe item becomes a typed exception |
| PR-5.2 | Exceptions deduplicate — one issue, one exception, not one per sync |
| PR-5.3 | Lifecycle: `OPEN → IN_REVIEW → RESOLVED / DISMISSED / ESCALATED` |
| PR-5.4 | Each exception carries evidence, a proposed resolution and an impact statement |
| PR-5.5 | Resolution is recorded with actor and reason |

## PR-6 — Guarded execution (MUST)

| # | Requirement |
|---|---|
| PR-6.1 | No code path may call `connector.write()` directly |
| PR-6.2 | Every write: PolicyEngine → ActionValidator → IdempotencyGuard → ExecutionEngine → AuditLogger |
| PR-6.3 | Every action has a deterministic idempotency key; `UNIQUE(tenant_id, idempotency_key)` |
| PR-6.4 | Risk policy: LOW auto · MEDIUM auto only if a deterministic rule passes · HIGH human approval · CRITICAL blocked |
| PR-6.5 | States: `PROPOSED → APPROVAL_REQUIRED → APPROVED → EXECUTING → SUCCEEDED`, plus `REJECTED / FAILED / CANCELLED / EXPIRED` |
| PR-6.6 | **Approval revalidates current state before executing** — never replay a stale payload |
| PR-6.7 | An HTTP 200 is not proof the financial operation was semantically correct; verify after write |
| PR-6.8 | Policy version is recorded on every action |

## PR-7 — Approval queue (MUST)

The approval UI resolves exceptions. It is not a workflow builder.

Each item answers, in this order: What happened? Why is it unusual? What does
Stroomlijn propose? What evidence supports that? What changes if I approve? What
is the risk?

Actions: `APPROVE` · `REJECT` · `EDIT` · `DEFER` · `RETRY`

| # | Requirement |
|---|---|
| PR-7.1 | Filter by type, severity, age, amount |
| PR-7.2 | Full audit history per item |
| PR-7.3 | Approvals expire, and something actually expires them (MED-04 today) |
| PR-7.4 | Bulk approval only for identical low-risk items, never for HIGH or CRITICAL |
| PR-7.5 | Permission `approvals.execute` enforced server-side |

## PR-8 — Audit trail (MUST)

Every financial action records WHO · WHAT · WHEN · TENANT · SOURCE · TARGET ·
INPUT HASH · RESULT · POLICY VERSION · APPROVAL ID · TRACE ID.

Append-only in behaviour. No tokens, no secrets, no full card/bank data. Readable
by the customer in the UI — an audit log only Stroomlijn can read does not serve
its purpose. Retention defined in [retention.md](../07_security_compliance/retention.md).

## PR-9 — ROI metrics (SHOULD)

Every figure must be traceable to source data with a visible formula. Estimated
inputs must be **labelled as estimates in the UI** — currently they are not
([HIGH-04](../00_meta/audit.md)). See [roi_engine.md](roi_engine.md).

## PR-10 — Multi-tenancy and access (MUST — already built)

RLS on every tenant table; tenant context derived server-side from the
authenticated identity, never from the request body; roles `OWNER / ADMIN /
ACCOUNTANT / OPERATOR / VIEWER`; authorisation enforced in the backend.
**Release gate: cross-tenant tests must pass.**

Note the `ACCOUNTANT` role matters commercially — persona "Peter" in
[icp.md](../02_strategy/icp.md) is a gatekeeper who needs read + approve without
the ability to change connections.

---

## WON'T build in MVP

Generic AI agents · arbitrary workflow building for customers · more connectors ·
chatbot · full accountant portal · Peppol · autonomous bookkeeping · multi-agent
architectures · mobile app · elaborate analytics · enterprise SSO ·
internationalisation · Flanders.

Every one of these needs a named paying customer to move.

---

## Acceptance criteria for the MVP

The MVP is done when, for **one real tenant**:

```
1 complete Shopify → Mollie → Exact flow
0 duplicate writes
0 cross-tenant leakage
100% audit coverage of financial actions
repeatable sync · repeatable retry
1 deliberate failure handled correctly
1 human approval executed correctly
final state verifiably correct in Exact
```

Anything less is not production. Do not compensate with marketing language.
