---
title: Reconciliation Engine
status: active
owner: founder
last_updated: 2026-08-12
source_of_truth: true
---

# Reconciliation Engine

The subsystem that closes [CRIT-01](../00_meta/audit.md#crit-01): the product being
sold did not exist in the code. It does now — the domain core does. What it is not
yet connected to is listed honestly in §7.

Code: `packages/finance/` · Schema: `infra/db/migrations/006_reconciliation.sql`

---

## 1. Why it is its own package

`@stroomlijn/finance` depends on **nothing**. No HTTP, no database, no connector,
no Fastify. That is AGENTS.md rule 1, and it buys two things:

- The golden tests run in **milliseconds without a database**. Financial logic that
  is expensive to test gets tested less.
- A connector cannot leak its shape into the matching rules, because the matching
  rules cannot import a connector.

---

## 2. Money

**A monetary amount is an integer count of minor units plus an ISO-4217 code.**
€19.95 is `{ amount: 1995, currency: 'EUR' }`.

| Rule | Why |
|---|---|
| `money(19.95, 'EUR')` throws | A fraction of a minor unit means something upstream already went wrong. Fail at the cause. |
| `parseMoney` takes a **string**, never a number | `parseMoney(19.95)` has already lost precision before the function starts. Mollie returns amounts as strings for this reason. |
| `add(EUR, JPY)` throws | `1000 + 1000` is a valid JavaScript answer to "a thousand euro plus a thousand yen". Silent, and wrong. |
| Currency exponent is a lookup, not `/100` | JPY has 0 decimals, KWD has 3. A hardcoded `/100` is wrong the first time a non-euro order arrives. |
| `multiply` takes integers only; percentages go through `applyRate` | `applyRate(value, 21, 100, 'half-up')` forces the rounding mode to be a visible decision. `0.21` does not exist in binary floating point; `21/100` does. |
| `allocate` never loses a cent | €10.00 over 3 lines is 3 × €3.33 = €9.99. The remaining cent must land on a line, not in an unexplainable rounding difference. Output sums exactly to input, by test, over hundreds of combinations. |

---

## 3. Canonical model — channel-agnostic by construction

**No provider name appears in the core.** There is no `shopifyOrderId`, no
`mollieSettlementId`. There is `channel` + `externalId`.

```
SalesChannel     shopify | amazon | bol | woocommerce | manual
PaymentProvider  mollie | stripe | adyen | paypal
LedgerSystem     exactonline | moneybird | eboekhouden | snelstart
```

Per **DEC-014**, expansion to Amazon and bol.com is expected. If `Order` takes on
Shopify's shape, every later marketplace becomes a rewrite of the matching engine
instead of a new connector. AGENTS.md states the test in reverse: *if adding a
connector would require changing the matching engine, the canonical model is wrong.*

An **`Order` is optional throughout.** The Mollie → Exact path — payment to open item
— works with no commerce connector at all.

**Payouts, not orders, are the unit of reconciliation.** One amount lands on the bank
statement; it is not the sum of that day's orders, because fees, refunds, chargebacks
and a period boundary all sit in between. One bank line that must agree with hundreds
of items is the work being automated.

Two invariants are enforced at both layers, in code and as a database CHECK:

- `total_excl_vat + total_vat = total_incl_vat`
- payout lines sum exactly to the payout amount

Both are **read errors, not accounting exceptions.** There is no sensible booking to
make from data that contradicts itself, so it fails where it enters.

---

## 4. Matching — named rules, no confidence score

This is the load-bearing design decision, and it is deliberately unfashionable.

**There is no confidence score.** A score of 0.87 cannot be explained to a
bookkeeper, defended in an audit, or debugged when it is wrong — it can only be
tuned until the output looks acceptable, which is fitting to your own test set. It
also invites a threshold ("auto-book above 0.9"), and then real money hangs on a
number nobody can define.

Instead: **named rules that fire or do not fire.** A match carries the list of rules
that fired. The tier follows deterministically.

| Rule | Meaning |
|---|---|
| `REF_EXACT` | The payment carries the order number in a structured field |
| `REF_IN_DESCRIPTION` | Recognised in free text via a tenant-configured pattern |
| `AMOUNT_EQUAL` | Amount and currency exactly equal |
| `AMOUNT_WITHIN_TOLERANCE` | Within the configured tolerance (**default zero**) |
| `CUSTOMER_EQUAL` | Customer identifier agrees |
| `TIME_WINDOW` | Payment falls inside the window after the order |
| `SOLE_CANDIDATE` | Exactly one candidate survived |

**Tiers:**

- `exact` — a hard reference **and** an exact amount.
- `high` — a reference without exact amount, or exact amount with customer *and* time.
- `low` — an amount and nothing else.
- `none` — no usable candidate, **or a tie**.

**Evidence does not stack.** Four weak rules never add up to `exact`. Amount +
customer + time is `high`, permanently.

**A tie is never resolved.** Two orders, same amount, same day, no reference is the
classic case where a scoring model performs a coin flip with real money. The engine
returns `none` and raises `MULTIPLE_CANDIDATES` with both candidates attached.

Reference normalisation is deliberately conservative: `#1023`, `1023 ` and `nr. 1023`
are the same order; **`1023` and `01023` are not**, and neither are `1023` and
`1023A`. Anything more aggressive eventually links two different orders, and that
failure is silent.

---

## 5. Exceptions — per DEC-015, the product

21 coded exception types. Each carries: severity, a title in a bookkeeper's language,
an **explanation of why it happens**, the permitted resolutions, and its own evidence.

**Exactly one is auto-resolvable** (`RATE_LIMIT_EXHAUSTED` — Exact Online's daily cap
is not a fault and clears itself). Everything else touches money and gets a human.

An exception that only says "could not match" moves the work rather than reducing it,
and then the customer is better off with a spreadsheet export.

The queue sorts by severity, then financial impact descending, then age — so what is
most expensive to leave sitting is on top, rather than what arrived last.

---

## 6. Guarded execution

Per AGENTS.md, every external write goes:

```
PolicyEngine → ActionValidator → IdempotencyGuard → ExecutionEngine → AuditLogger
```

There is no path that skips a step, including for "safe" actions.

**Policy defaults to `require_approval`, not `auto`.** An action no rule covers goes
to the queue. A new booking type someone forgets to configure becomes annoying rather
than dangerous — the correct direction to fail. `supervised_mode` defaults **on**: a
new tenant has everything reviewed until there is measured evidence the proposals are
right.

**Revalidation happens after approval, not before.** The gap between proposal and the
approver's click is hours to days — a bookkeeper clearing a queue in the evening — and
the ledger is being worked in during that time. Approving what was true yesterday is
precisely the failure roadmap §16 warns about. `OutstandingAmountValidator` refuses
when the outstanding amount moved, or when the item is gone.

**Idempotency keys are derived from the action** — tenant, kind, target, amount,
currency — never from a random value or a timestamp. The same booking offered twice
produces the same key. The amount is *in* the key, deliberately: a corrected amount is
a different booking and must go through.

Enforcement is a **unique index**, not an application check, because an application
check loses to concurrency.

**There is no `unknown` status.** There is `indeterminate`, which means something
specific: *we do not know whether the other side executed it.* Never blindly retry —
read back first. A permanent error (401/403) is never retried at all; that only locks
the account.

---

## 7. What is NOT connected yet — stated plainly

The domain core is complete and tested. It is **not yet wired to anything**:

| Missing | Blocked on |
|---|---|
| Connector → canonical ingestion for Mollie | Not blocked. Next engineering step. |
| Exact Online open-item read + write | Not blocked, but needs live credentials to verify |
| Shopify connector | No Partner account (B3); public-vs-custom app undecided (DEC-009) |
| Repository layer over the new tables | Not blocked |
| HTTP routes and approval-queue UI | Not blocked |
| Job queue / worker | MED-01 — execution still runs in-process |
| Any run against real data | No production environment (B1); no customer (B4) |

**Nothing in this subsystem has processed a real transaction.** Everything above is
verified by tests against a real PostgreSQL, not by use.

---

## 8. Verification

Re-run: `npm run db:prepare && npm test`

| Check | Result (2026-08-12) |
|---|---|
| `packages/finance` unit + golden tests | 113 passed |
| `apps/server/test/reconciliation.test.ts` (real PostgreSQL) | 16 passed |
| Cross-tenant isolation on all financial tables | passed — release gate |
| `FORCE ROW LEVEL SECURITY` on all 11 financial tables | passed |
| Whole monorepo | **581 passed / 581**, typecheck clean |

One schema bug was found *by* these tests and fixed: `CHECK (array_length(rules,1) >= 1)`
does not constrain anything, because `array_length` returns NULL on an empty array and
a CHECK only fails on FALSE. Now `cardinality(rules) >= 1`. A match without a stated
reason was possible until that test existed.
