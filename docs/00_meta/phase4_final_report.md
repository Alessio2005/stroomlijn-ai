---
title: Phase 4 Final Report
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Phase 4 Final Report — connecting the reconciliation core to the outside world

Every claim below carries a label:

- **VERIFIED** — a test that runs, or confirmed against primary vendor documentation.
- **VERIFIED (fixture)** — real parser, real mapping, real domain invariants; response bodies built from published schemas rather than received over the wire.
- **INFERRED** — corroborated by several independent secondary sources; no primary confirmation.
- **ASSUMED** — engineering judgement, untested against reality.
- **BLOCKED** — cannot be resolved without a credential or environment we do not have.

**Headline: the chain is built end to end and green in tests. No money has moved.**
The live run did not happen, and the reason is not laziness — one of the two
blockers cannot be cleared by any sandbox.

---

## 1. Completed

| Item | Where | Label |
|---|---|---|
| First-flow decision (Path B: Mollie → Exact) with cost comparison | ADR-P4-001 | VERIFIED |
| Migration 008: sync runs, cursors, job queue, connector events, execution verifications | `infra/db/migrations/008_integration.sql` (306 lines) | VERIFIED (schema written, not applied — no DB) |
| Repository layer over the reconciliation schema | `repositories/finance.ts`, `repositories/integration.ts` | VERIFIED |
| Connector port (`FinancialConnector` / `WritingConnector`) | `finance/ports.ts` | VERIFIED |
| Mollie settlements connector: settlements, payments, refunds, chargebacks, cursor pagination | `connectors/src/mollieSettlements.ts` | VERIFIED (fixture) |
| Mollie dynamic rate limiting from response headers | `MollieThrottle` | VERIFIED (fixture) |
| Mollie error classification (401/403/429/4xx/5xx/timeout/malformed) | `classifyMollieFailure` | VERIFIED |
| Exact Online: `ReceivablesList`, `BankEntries`, read-back via `BankEntryLines` | `connectors/src/exactonline.ts` | VERIFIED (fixture) |
| Canonical ingestion (DTO → validation → canonical → persistence) | `finance/adapters/*.ts` | VERIFIED (fixture) |
| Resumable sync engine, cursor committed last | `finance/sync.ts` | VERIFIED (logic); BLOCKED (DB behaviour) |
| Durable job queue + worker with leases, retries, dead-letter | `finance/worker.ts` | VERIFIED (logic); BLOCKED (DB behaviour) |
| Application services: reconcile, propose, approve, reject, execute, verify | `finance/services/*.ts` | VERIFIED |
| Guarded execution incl. `indeterminate` + read-back resolution | `services/execute.ts` | VERIFIED (fixture) |
| Approval API (`/exceptions`, `/approvals`, approve/reject/defer) | `routes/reconciliation.ts` | VERIFIED (compiles, typed); BLOCKED (no HTTP test without DB) |
| Operations console endpoints (`/operations`, `/executions/:id/trace`) | `routes/reconciliation.ts` | VERIFIED (compiles) |
| Exceptions UI with what/why/evidence/proposal/audit + approve/reject/defer | `apps/web/src/views/Exceptions.tsx` | VERIFIED (builds, 271 modules) |
| ADRs 001–007 | `docs/00_meta/adr_phase4.md` | VERIFIED |
| Integration layer docs, runbook, connector docs, run record | `docs/04_technical`, `08_operations`, `05_integrations`, `04_testing` | VERIFIED |

~6,300 lines of new implementation, tests and migration.

**Explicitly not built (correct per ADR-P4-001):** Shopify connector. Amazon,
bol.com, Moneybird, e-Boekhouden, SnelStart, Peppol, mobile, SSO, analytics.

---

## 2. Tested

**VERIFIED — full suite with the unreachable database correctly skipped:**

```
Test Files  24 passed | 13 skipped (37)
     Tests  422 passed | 218 skipped (640)
     Failed 0
typecheck   clean across all workspaces
web build   succeeds (271 modules transformed)
```

New tests this phase (58, all passing):

| File | Tests | Covers |
|---|---|---|
| `packages/connectors/test/mollieSettlements.test.ts` | 16 | rate-limit header parsing incl. absent/garbage; 401/403 never retried; 429 retried; 4xx vs 5xx; pagination cursor; missing `_embedded` |
| `apps/server/test/ingestion.test.ts` | 19 | settlement→payout balancing with fees/refunds/chargebacks; **no invented balancing entry**; unknown payment status rejected not guessed; one bad record doesn't sink the batch; Exact OData dates; rounding not truncation; non-EUR refused |
| `apps/server/test/execution-safety.test.ts` | 23 | idempotency key determinism; timeout→`indeterminate`; 5xx→`indeterminate`; read-back confirmed/absent/divergent/inconclusive; revalidation blocks on changed amount, gone subject, dead connection; duplicate invoice numbers refused |

Written but **BLOCKED** (no PostgreSQL in the build sandbox) —
`apps/server/test/integration-layer.test.ts`, 20 tests covering concurrent
enqueue dedupe, `SKIP LOCKED` exclusivity, lease reclaim after worker death,
dead-letter transition, cursor not advancing on failure, webhook dedupe under
concurrency, concurrent idempotency-key reservation, and `FORCE ROW LEVEL
SECURITY` on all five new tables.

### Negative paths, as required

| Scenario | Status |
|---|---|
| Duplicated webhook | VERIFIED (logic + written DB test) / BLOCKED (DB run) |
| API timeout | **VERIFIED** — produces `indeterminate`, never a retry |
| Exact rate limit | **VERIFIED** — retryable + certain |
| Expired OAuth | **VERIFIED** — permanent, `needsReconnect`, no retry loop |
| Changed financial value | **VERIFIED** — `STATE_CHANGED_REQUIRES_REVIEW` |
| Failed execution | **VERIFIED** |
| Worker crash | written, BLOCKED (DB) |
| Indeterminate execution | **VERIFIED** — all four read-back outcomes |
| Unauthorized approval | ASSUMED — scope guards in place, untested without DB |
| Cross-tenant access | written, BLOCKED (DB) |

---

## 3. Real external runs

**None. BLOCKED.**

No HTTP request has been made to Mollie or Exact Online. Not one. Everything
labelled "VERIFIED (fixture)" ran the real parser and mapping code against bodies
constructed from published schemas.

---

## 4. Blocked

### 4.1 Mollie settlements have no test mode — **the structural one**

**VERIFIED** against `https://docs.mollie.com/reference/settlements-api`:

> All Business Operations endpoints **do not support** the `testmode`, meaning
> that they cannot be used in a sandbox environment.

This covers the Settlements API *and* the Balances API. The settlement is this
product's reconciliation unit, so **the core of the product cannot be exercised
end-to-end in any Mollie sandbox.** The first real run needs a live account with
`settlements.read` and money that has genuinely settled.

This is not a task anyone can complete by writing code. It should change the
plan: the first "test" is inherently a production event on a real account, and it
should be scheduled and supervised as such.

### 4.2 No Exact Online credentials

Needed: OAuth client id/secret, an authorised administration, division number,
**bank journal code**, **contra GL account**. The last two have no safe default
and `ExactAdapter` refuses to construct without them. Exact offers trial
administrations, so this is the cheaper blocker.

### 4.3 No PostgreSQL in the build sandbox

218 tests skipped. Purely environmental — `apps/server/.env` points at
`127.0.0.1:5433`, which exists on the developer machine. Clears itself the moment
the suite runs locally with the database up.

---

## 5. Known bugs

None found. Two behaviours that look like bugs and are not:

- A payout whose lines don't sum is left **unbalanced** and raises
  `PAYOUT_UNBALANCED` rather than being silently corrected. Deliberate — see §7.
- `finance.execute` returning `indeterminate` does **not** fail the job. Failing
  it would trigger a retry, which is precisely what must never happen there.

---

## 6. Security findings

Integration-specific review, since Phase 3's review predates real connectors.

| Threat | Finding | Label |
|---|---|---|
| **SSRF via vendor pagination** | Mollie's `_links.next.href` is parsed but only the `from` id is kept — never stored or followed as a URL. Exact's `__next` goes through `toRelative()`, which keeps only `pathname + search` and re-appends it to the fixed base URL. A malicious `__next` pointing at another host cannot redirect us. | **VERIFIED** |
| **Token leakage into logs/DB** | Credentials travel in `Authorization` headers only; never in query strings. `ConnectorError.message` embeds the request URL, which therefore contains no secrets. `responseBody` is capped at 512 chars, `error_detail` at 4000. | **VERIFIED** |
| **Webhook spoofing / replay** | `connector_events` stores invalid-signature events rather than discarding them, so an attack leaves a trace. Dedupe key is `(tenant, system, event_id, body_sha256)` — a replay collapses to one row. | VERIFIED (logic); BLOCKED (DB run) |
| **Untrusted external content** | Mollie `description` and `metadata` are attacker-influenceable on some payment methods. Only read and type-checked, never interpreted. Reference extraction uses a fixed key allowlist, not a search. Marked as untrusted in code and schema comments. | **VERIFIED** |
| **Tenant cross-contamination** | All repository functions take `tenantId` and run inside `withTenant` (RLS). The one exception is `claimJob`, which must run as system because a worker cannot know which tenant has work; it returns `tenant_id` and every subsequent operation re-enters `withTenant`. | VERIFIED (code review); BLOCKED (DB proof) |
| **Unauthorized execution** | The only outward-writing path is the `finance.execute` job. No route calls a connector write. Approve returns **202**, not 200 — it schedules, it does not book. | **VERIFIED** (code review) |
| **OAuth scope escalation** | Mollie needs only `settlements.read`; Exact's write is confined to `BankEntries`. | **VERIFIED** |
| **Sensitive data in `raw` jsonb** | Provider responses are stored whole for diagnosis. These contain customer names and payment descriptions — personal data, not credentials. Correct for financial records but relevant to the GDPR record and retention policy. | **VERIFIED** (finding, not a defect) |

**One residual risk, ASSUMED:** if a future connector ever puts a token in a
query string, `ConnectorError.message` would carry it into `sync_runs.error_detail`.
Not exploitable today. Worth a redaction helper before adding connector #3.

---

## 7. Reliability findings

The design decisions that will matter most in production, and why:

**Cursor advances last, in the same transaction as its records.** A crash loses
at most one page, which is re-fetched safely. The alternative — cursor first —
creates silent gaps in financial data. Duplicate work is caught by a unique
index; a gap is caught by nobody.

**Jobs can run twice, by design.** Lease expiry after a worker death returns work
to the pool. That is the price of surviving a crash, and it is why the unique
index on `(tenant_id, idempotency_key)` — not an application check — is what
actually prevents double booking.

**`certain` is the most important flag in the system.** It separates "it failed"
from "we don't know". HTTP 4xx → certain. Timeout or 5xx → not certain →
`indeterminate` → read back, never retry.

**No invented balancing entry.** Plugging a payout gap with an `adjustment` line
would make every payout balance and make `balanced_at` meaningless — turning a
missed page of refunds into a silent correction. The unbalanced payout stays
unbalanced and complains. Hinderlijk, and the right direction to fail in.

**Failing to read ≠ unchanged.** `CONNECTION_UNAVAILABLE` blocks execution.
Anyone who books on doubt has a formality, not a revalidation.

---

## 8. Performance findings

**ASSUMED throughout — nothing has been measured against a real API.**

- One settlement costs ≥4 requests (settlement, payments, refunds, chargebacks),
  more with pagination. `settlementsPerBatch` defaults to 3.
- Exact's 60 calls/minute is the binding constraint on the whole product.
  `pagesPerSync` defaults to 5.
- The Postgres queue is nowhere near its limits at the volumes in the pricing
  model (hundreds to low thousands of orders per tenant per month).
- Web bundle is 521 kB (160 kB gzipped) — above Vite's warning threshold.
  Pre-existing, not introduced here.

---

## 9. Manual work required per customer

**ASSUMED — the real number comes from the first onboarding.**

| Step | Automatable? |
|---|---|
| Mollie API key with `settlements.read` | customer action |
| Exact OAuth authorisation | customer action, UI exists |
| Choose Exact **division** | could be a dropdown from `listDivisions()` — not built |
| Configure **bank journal code** | **manual, no default** |
| Configure **contra GL account** | **manual, no default** |
| Reference pattern for order numbers in descriptions | manual, per webshop |
| Tolerance / auto-approve limit / supervised mode | defaults are safe |

**The two Exact accounting settings are the honest answer to "how much manual
setup".** They cannot be guessed, they need someone who understands the
customer's chart of accounts, and there is currently no UI for them — they are
constructor arguments. That is the biggest onboarding gap.

---

## 10. Current onboarding complexity

**High, and concentrated in Exact.** Mollie is one API key. Exact needs OAuth
plus three pieces of accounting knowledge (division, journal, GL account), two of
which have no UI at all.

**ASSUMED estimate:** 30–60 minutes with someone who knows the customer's
bookkeeping — most of it spent deciding which GL account the settlement should
land on. Not self-service today.

---

## 11. Technical debt

1. **No UI for connector configuration.** Division/journal/GL account are
   constructor arguments. Blocks self-service onboarding. *Highest-value debt.*
2. **`ConnectorFactory` is an interface with no production implementation.** It
   is wired for tests; the real one needs to read `oauth_connections`, decrypt
   tokens, and build adapters. This is the last mile between "built" and
   "runnable" and it is not written.
3. **No scheduler.** Nothing enqueues `finance.sync` periodically. Jobs run when
   something asks; nothing asks yet.
4. **EUR only** in `toExactAmount`. Deliberate (refuse rather than guess) but a
   real limit.
5. **Exception→action bridge is thin.** `proposeAction` exists and is tested, but
   no service turns a specific exception code into a specific proposed
   `FinancialAction`. Today an exception reaches the queue only if something
   constructs the action.
6. **`reconcile_payment` unimplemented** — needs Exact's XML API. See ADR-P4-002.
7. **No metrics emitted.** The correlation ids exist and the operations endpoint
   exists, but the Prometheus counters listed in Phase 4 §23 are not wired.

---

## 12. Remaining production blockers

In order:

1. **A live Mollie account with settled money.** Structural; no sandbox substitutes.
2. **Exact credentials + the two accounting settings.**
3. **`ConnectorFactory` production implementation** — without it nothing runs outside tests.
4. **A scheduler** to trigger syncs.
5. **Run the 218 skipped DB tests** on a machine with PostgreSQL.
6. **The first supervised live run**, per the checklist in `first_end_to_end_run.md`.

Items 3–5 are days of work. Items 1–2 are credentials. Item 6 is a scheduled
event on a real account.

---

## 13. What should be built next

1. **`ConnectorFactory` + scheduler.** Turns a tested library into a running system. Nothing else matters until this exists.
2. **Connector configuration UI** — division dropdown, journal picker, GL account picker. Unblocks onboarding.
3. **Run the DB test suite locally.** Free; clears 218 skipped tests.
4. **The first live run**, supervised, on the founder's own Mollie and a trial Exact administration. Then complete the business checkpoint (Phase 4 §30) — especially *"could customer #2 be onboarded without rewriting anything?"*
5. **Exception→action proposals** for the two most common codes once real data shows which they are.
6. **Metrics.**

---

## 14. What should explicitly NOT be built next

- **Shopify.** DEC-009 (public vs custom app) is still open and changes the
  connector's whole auth architecture. Building now means building twice.
- **Any second ledger** (Moneybird, e-Boekhouden, SnelStart). One accounting
  package is not yet proven to work.
- **Any second sales channel** (Amazon, bol.com). The canonical model makes them
  *possible*; that is not a reason to build them.
- **The XML API for `reconcile_payment`.** Not until the REST bank-entry path has
  actually run.
- **Peppol, Accountant Control Tower, generic AI agents, workflow builder, mobile,
  SSO, analytics.**
- **Auto-approve / disabling supervised mode.** Not until a measured period shows
  the proposals are right.

---

## 15. Evidence

| Claim | Evidence |
|---|---|
| 422 tests pass, 0 fail | `npx vitest run --project server` with unreachable DB skipped |
| 218 tests skipped, not failed | same run; `describe.skipIf(!DATABASE_AVAILABLE)` |
| Earlier 24 failures were environmental | all traced to `ECONNREFUSED 127.0.0.1:5433`; suite goes green when the env vars are unset so the tests skip properly |
| typecheck clean | `npm run typecheck` across all workspaces |
| web builds | `vite build` — 271 modules transformed |
| Mollie settlements have no testmode | `https://docs.mollie.com/reference/settlements-api`, quoted verbatim |
| Mollie rate limits are dynamic | `https://docs.mollie.com/reference/rate-limiting`, modified 2026-08-05 |
| Exact REST cannot reconcile | picqer/exact-php-client #127; Brixxs partner FAQ; Apideck integration guide — **INFERRED**, primary docs are client-rendered and returned nothing |
| Finance package still depends on nothing | `packages/finance/package.json` — devDependencies only |
| No route writes to a connector | code review: only `finance.execute` calls `connector.execute` |

**The environment file `apps/server/.env` was temporarily modified during
verification to prove the failures were environmental, and has been restored to
its original contents.**

---

## Definition of Done — honest scoring

| Section | Status |
|---|---|
| DATA — canonical ingestion, tenant, source ids, resumable, dedupe | ✅ built · ⚠️ DB-level dedupe BLOCKED |
| RECONCILIATION — matching, exceptions, evidence, balance | ✅ built and tested on fixtures · ❌ no *real provider data* |
| APPROVAL — view, approve/reject, authz, revalidation | ✅ built · ⚠️ authz untested without DB |
| EXECUTION — policy, idempotency, queue, worker, verify, audit, indeterminate | ✅ all built · ✅ indeterminate VERIFIED |
| RELIABILITY — retry, failure, restart, duplicate, timeout | ⚠️ timeout/retry/failure VERIFIED; restart and duplicate BLOCKED |
| SECURITY — OAuth, webhook verification, isolation, logs, authz | ⚠️ reviewed and reasoned; isolation proof BLOCKED |
| TESTING — unit, integration, e2e, golden, negative, **real run** | ⚠️ unit/golden/negative ✅ · integration BLOCKED · **real run ❌** |
| DOCUMENTATION — architecture, connectors, runbook, ADRs, limitations | ✅ complete |

**Phase 4 is NOT done.** Success was defined as a controlled real-world workflow
travelling the full chain. That has not happened, and claiming otherwise would be
the exact failure mode this architecture exists to prevent.

What *is* true: the chain is built, the dangerous paths are tested and behave
correctly, the two blockers are named precisely, and one of them is a fact about
Mollie's API rather than anything we can code around.
