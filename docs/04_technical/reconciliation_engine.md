---
title: Reconciliation Engine
status: active
owner: founder
last_updated: 2026-08-22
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

**Rewritten 2026-08-20.** This table listed five subsystems as missing that had
shipped in Phase 5 and 5.2 — with file names recorded in
[current_state.md](../00_meta/current_state.md) at the time. Anyone reading this
section between 2026-08-13 and 2026-08-20 was told to build things that already
existed. Recorded as F-08 in [audit.md](../00_meta/audit.md).

### What is connected — check it rather than believe it

| Was listed as missing | Where it actually is |
|---|---|
| Connector → canonical ingestion for Mollie | `packages/connectors/src/mollieSettlements.ts` + `apps/server/src/finance/sync.ts` |
| Exact Online open-item read + write | `packages/connectors/src/exactonline.ts`, reached through `finance/adapters/` and `finance/ports.ts` |
| Repository layer over the new tables | `apps/server/src/repositories/finance.ts`, `repositories/integration.ts` |
| HTTP routes and approval-queue UI | `routes/reconciliation.ts`, `routes/reconciliationSetup.ts`; `views/Approvals.tsx`, `views/Exceptions.tsx`, `views/ReconciliationSetup.tsx` |
| Job queue / worker | migrations 009/010, `finance/worker.ts`, `finance/scheduler.ts` — PostgreSQL `FOR UPDATE SKIP LOCKED` with lease reclaim. This also closes [MED-01](../00_meta/audit.md) |
| Shopify connector | `packages/connectors/src/shopify*.ts` since 2026-08-20 — see [shopify.md](../05_integrations/shopify.md) |

The Exact Online path needs **live credentials** to be verified against the real
API; the code exists and is covered by contract tests against fixtures. That is a
different statement from "connected", and the difference is the whole of §7.

### What is genuinely not connected

| Missing | Blocked on |
|---|---|
| **Any run against real data** | No production environment (B1), no customer (B4), no live credentials for any provider |
| **Which reference field ties a Shopify order to a Mollie payment** | [CON-03](../00_meta/contradictions.md#con-03) — OPEN and BLOCKING. The connector is built so this is a swappable strategy rather than an assumption in the matcher, but nobody has looked at a real payment |

**Nothing in this subsystem has processed a real transaction.** Everything above
is verified by tests against a real PostgreSQL and against recorded fixtures, not
by use. A green suite proves the code does what it was written to do; it proves
nothing about what a real Shopify store sends.

---

## 8. The validation corpus — and why it had to be invented

Until Phase 6 this engine was tested against fixtures written by the same person
who wrote the engine. That proves internal consistency, not correctness: a rule
the author misunderstood is misunderstood identically in both, and they agree.

The obvious remedy — rehearse against a Mollie sandbox — **does not exist.**
Mollie's own documentation states it plainly (SRC-034):

> Please note that all API endpoints which are related to business operations, do
> not support test mode.

Settlements is such an endpoint. There is no sandbox in which the reconciliation
unit of this product can be exercised end to end. Not partially, not with reduced
fidelity.

### What replaces it

`packages/finance/test/corpus/generator.ts` generates settlements in the
**documented Mollie shape** (SRC-035), from a seed. No `Math.random`, no
`Date.now`, no `randomUUID` — a failing case is reproducible from its seed alone.

Two properties of that shape matter and were both got wrong first:

- **Mollie amounts are string decimals**, `{"currency":"EUR","value":"39.75"}`,
  not integer minor units. §2 of this document governs *our* model; the
  conversion happens at the boundary in `finance/adapters/mollie.ts`. A corpus
  using minor units on the wire would test a schema Mollie does not have and skip
  the string→integer conversion, which is exactly where a rounding bug enters.
- **`periods` is an object keyed by year then month**, not a list.

### The nine scenarios

| Scenario | Expected | Proposal? |
|---|---|---|
| `EXACT_MATCH` | exact match | yes |
| `PAYMENT_WITHOUT_OPEN_ITEM` | exception | yes — book to suspense |
| `MULTIPLE_CANDIDATES` | exception | **no** — choosing is a coin flip |
| `PARTIAL_PAYMENT` | exception | **no** — the owner decides |
| `OVERPAYMENT` | exception | **no** — the excess is a debt, not revenue |
| `CURRENCY_MISMATCH` | no match | **no** — needs a rate decision |
| `SETTLEMENT_FEES` | exact match, fee booked separately | yes |
| `ROUNDING_TRAP` | 3 × €33,33 vs €100,00 — no silent match | exception |
| `CENT_DIFFERENCE` | one cent short — no silent match | **no** |

`CENT_DIFFERENCE` exists because of a failure the corpus itself exposed. A
deliberate one-cent tolerance introduced into `matchPaymentToOpenItem` changed
**no** golden file: every other scenario differed by far more than a cent. That
is the realistic case — VAT rounded per line rather than over the total — and
without it the corpus was blind to the most dangerous change anyone could make
to the matching rules. With it, the same change fails five tests.

### The invariant

For every case and over the whole corpus:

```
matched + unmatched + fees = settlement total
```

exactly, in integer minor units, with no tolerance and no balancing entry.
`npm run test:corpus` runs it and prints the report; **unexplained is exactly
€0,00** and any other value fails the build. Money the engine cannot account for
is the single most dangerous defect this product can have — more dangerous than a
wrong match, because a wrong match eventually surfaces.

### Golden files

Outcomes are snapshotted per case in `__golden__/`. They are **never**
auto-updated and CI cannot write them: changing a matching rule produces a diff
that has to be read and committed deliberately. A rule can change behaviour on a
hundred cases while staying entirely within its stated description, and without
this that change is invisible.

### What the corpus does not prove

It proves the matching rules behave as specified on input matching Mollie's
*documented* shape. It does **not** prove that Mollie's actual output matches
that documentation, that a real Exact Online administration responds as expected,
that period boundaries behave as modelled on real settlements, or that no field
exists which Mollie sends and the documentation omits.

Two further sources were recorded during this work and deliberately **not** used:
the Dutch Payments Association CAMT.053 guideline (SRC-036) — bank statement
parsing is not in the reconciliation path, Mollie settlements are the input — and
the OpenPEPPOL BIS Billing examples (SRC-037), because the engine matches a
payment against an open item and never parses UBL. Adding either would have
produced fixtures no code path reads.

All of the above requires one supervised run with real credentials. See
[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).

## 8b. Throughput, measured — 2026-08-21

The corpus proves the *rules* are right. It says nothing about whether the chain
is fast enough to be a product. That question had never been answered:
[audit.md](../00_meta/audit.md) HIGH-03 has carried the sentence *"nobody has run
a real backfill, so the 14-day arithmetic is still arithmetic"* since 2026-08-11.

`apps/server/test/simulation-volume.test.ts` answers the read half of it. A full
Schaal-tier month — the plan promises 20,000 orders — runs through the whole real
chain: real sockets against `tools/simulator/`, the real `HttpClient` with its
retries, the real pagination loop, the real `MollieAdapter`, the real `runSync`,
into a real PostgreSQL 18.4 with RLS on the non-superuser role.

| | Measured |
|---|---|
| Orders | 20,000 |
| Wall clock | **70.7 s** |
| Throughput | **283 payments/s** |
| HTTP requests | 265 |
| Payouts written | 22 (one per working day) |
| Payout lines | 20,042 |
| Canonical payments | 20,020 |

**A month of ingestion is just over a minute.** That is the number; it was never
a concern, and now it is not a guess either. The default run size is 500 (about
15 s) so the suite stays fast. Either of these reproduces the table above:

```bash
npm run simulate -- --volume 20000
```

```bash
STROOMLIJN_SIMULATIE_VOLUME=20000 npm test -- --project server apps/server/test/simulation-volume.test.ts
```

The first form did nothing at all until 2026-08-22 — `simulate.mjs` received the
flag as a reporter and ignored it, so the command ran the default 500 orders and
exited 0. It now drives the run itself and rejects a flag it does not know;
`test/simulate-flags.test.ts` keeps it that way.

**What this does not measure, and HIGH-03 stays open because of it.** The ceiling
that finding is really about — Exact Online's 60 calls/minute and 5,000/day per
administration — governs the **write** side, which runs behind PolicyEngine →
ActionValidator → IdempotencyGuard → ExecutionEngine → AuditLogger and requires a
human approval per action. A simulator that grants itself approval would be
measuring the wrong chain and producing a reassuring number. HIGH-03's status is
now *read side measured, write side not*, which is smaller than *unknown* and
still not *closed*.

## 9. Verification

Re-run: `npm run db:prepare && npm test && npm run test:corpus`

| Check | Result (2026-08-12) | Result (2026-08-18) |
|---|---|---|
| `packages/finance` unit, corpus and golden tests | 113 passed | **344 passed** |
| `apps/server/test/reconciliation.test.ts` (real PostgreSQL) | 16 passed | 16 passed |
| Cross-tenant isolation on all financial tables | passed — release gate | passed |
| `FORCE ROW LEVEL SECURITY` on all 11 financial tables | passed | passed |
| Corpus: unexplained money | — | **exactly €0,00** |
| Whole monorepo | 581 passed | **985 passed**, typecheck clean |

The 2026-08-12 column is kept deliberately: a verification table with one column
cannot show whether coverage grew or a test quietly disappeared.

One schema bug was found *by* these tests and fixed: `CHECK (array_length(rules,1) >= 1)`
does not constrain anything, because `array_length` returns NULL on an empty array and
a CHECK only fails on FALSE. Now `cardinality(rules) >= 1`. A match without a stated
reason was possible until that test existed.
