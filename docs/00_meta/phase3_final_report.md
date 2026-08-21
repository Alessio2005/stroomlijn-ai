---
title: Phase 3 — Final Report
status: active
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Phase 3 — Final Report

Every `VERIFIED` below was produced by running something. Everything else says
what it actually is.

**Verification environment:** clean Linux tree, `npm ci` from `package-lock.json`,
PostgreSQL 18.4, CI environment variables from `.github/workflows/ci.yml`.
Reproduce with `npm run db:prepare && npm test`.

---

## 0. The one-paragraph version

The domain core of the product that is being sold now exists and is tested:
money, a channel-agnostic canonical model, a deterministic matching engine with
named rules, a 21-code exception taxonomy, and the full guarded-execution chain.
The test suite went from **452 to 581 passing, with zero regressions**, and three
known defects from `audit.md` are closed. **None of it has processed a real
transaction**, nothing is deployed, there are still zero customers, and the n8n
licence question still blocks the first invoice. Phase 3 is **not** done, and the
remaining work is mostly not engineering.

---

## 1. Status by area

| Area | Status | Evidence | Risk | Next action |
|---|---|---|---|---|
| Money type | **VERIFIED** | 42 golden tests; rejects floats, mixed currency, over-precision; `allocate` sums exactly over hundreds of combinations | LOW | Use it in the ingestion layer |
| Canonical model | **VERIFIED** | 0 provider names in core; `Order` optional; invariants enforced in code *and* as DB CHECK | LOW | Wire connectors to it |
| Matching engine | **VERIFIED** | 30 tests incl. ties, `1023` vs `01023`, cross-currency refusal, evidence-does-not-stack | MED — never run on real data | Offline match test (G2) |
| Exception taxonomy | **VERIFIED** | 21 codes, each with explanation + evidence + permitted resolutions; exactly 1 auto-resolvable | MED — the taxonomy is a guess until a merchant sees it | Validate in G0 |
| Policy engine | **VERIFIED** | Defaults to `require_approval`; `supervised_mode` on by default; every decision carries a reason | LOW | Expose in UI |
| Guarded execution | **VERIFIED** | 20 tests: duplicate suppression (2× and 10×), revalidation after approval, `indeterminate` on timeout, retryable vs permanent | MED | Needs a real connector behind it |
| Idempotency | **VERIFIED** | Deterministic key; enforced by unique index, not application check; two tenants may share a key without blocking each other | LOW | — |
| Multi-tenancy / RLS | **VERIFIED** | 21 platform + 11 financial tables, all with RLS + policy; `FORCE` on all financial tables; cross-tenant tests pass | LOW | — |
| Authentication / authorization | **VERIFIED** | Refresh rotation + reuse detection, TOTP, brute-force lockout, scoped API keys — all under test | LOW | — |
| Token vault | **VERIFIED** | Tokens never reach n8n; host allowlist | MED | MED-02 DNS rebinding still open |
| Webhook ingress | **VERIFIED** | Raw bytes, signature verification, unique-index idempotency, persisted before 202 | LOW | — |
| Database schema | **VERIFIED** | 7 migrations apply cleanly from empty | LOW | — |
| CI/CD | **VERIFIED** | Secrets gate, typecheck, tests against real PostgreSQL, build, image build + smoke start | LOW | — |
| Dashboard build | **VERIFIED** | 270 modules, 515 kB JS (159 kB gzip) | LOW | Over the 500 kB warning; split later |
| Approval expiry (MED-04) | **VERIFIED — fixed** | `expire_stale_approvals()`; tested incl. cross-tenant no-op | LOW | Schedule it |
| Audit retention (MED-03) | **VERIFIED — fixed** | 24-month `retain_until` + `purge_expired_audit_log()`; tested | LOW | Schedule it |
| `FORCE RLS` (§2.1) | **PARTIAL — by design** | On all financial tables. **Not** on platform tables — see §3 | LOW | Documented, not a gap |
| Website claims (HIGH-02) | **VERIFIED — fixed** | "90%+ fewer errors", "5–20 hrs/wk", "AVG & EU AI Act: geregeld", outdated 2025–2027 phasing all removed or qualified across 7 pages | LOW | Legal review before launch |
| Decision register | **VERIFIED — fixed** | `DEC-006` had 3 meanings across 4 source-of-truth docs; renumbered to DEC-013/014/015 | LOW | — |
| Execution durability | **MISSING** | No queue; runs in-process after the 202 (MED-01) | **CRITICAL before a paying tenant** | Queue + worker |
| Connector → canonical ingestion | **MISSING** | Nothing populates the new tables | HIGH | Next engineering step; not blocked |
| Repository + HTTP layer | **MISSING** | No routes over the new schema | HIGH | Not blocked |
| Approval queue UI | **MISSING** | Generic n8n-style approvals only | HIGH | Not blocked |
| Shopify integration | **BLOCKED** | No Partner account (B3); public-vs-custom undecided (DEC-009) | — | Founder, ~1 hour |
| Exact Online write path | **BLOCKED** | Needs live credentials to verify anything | HIGH | Rate limit is the real ceiling (HIGH-03) |
| Production environment | **BLOCKED** | Does not exist (B1) | — | Founder, ~€20–50/mo |
| Backup restore rehearsal | **BLOCKED** | Code tested; **never restored a real dataset** | **HIGH** | A backup that has not been restored is not a backup |
| Observability in production | **BLOCKED** | Sentry/Prometheus configured; nothing to observe | — | Follows B1 |
| n8n licence | **BLOCKED** | CRIT-02 unresolved | **CRITICAL** | Blocks the first invoice |
| Unit economics / COGS | **UNKNOWN** | Not computable without a running system and a paid price | — | Any number today would be invented |
| Pricing | **UNKNOWN** | DEC-013 (€99/€199/€399) is intent; code and site still ship €750/€1,500/€2,500 | HIGH | Deliberate — see §4 |
| Customer evidence | **UNKNOWN** | Zero discovery interviews (B4) | **CRITICAL** | G0, <€100, one week |

---

## 2. What changed this phase

**Added** — `packages/finance/` (6 modules, ~1,600 lines), migrations 006 and 007,
`apps/server/test/reconciliation.test.ts`, `docs/04_technical/reconciliation_engine.md`,
`docs/00_meta/phase3_gap_analysis.md`, this report.

**Fixed** — MED-03 (audit retention), MED-04 (approval expiry), HIGH-02 (website
claims), the DEC identifier collision, three stale numbers in documents an agent is
told to trust first (test count 436→452, CI comment 235→452, LOC ~57,000→38,451).

**Tests:** 452 → **581**, all passing, no regressions.

### Three bugs caught before they reached CI

1. **A CHECK constraint that constrained nothing.**
   `CHECK (array_length(rules, 1) >= 1)` — `array_length` returns NULL on an empty
   array, and a CHECK only fails on FALSE. A match with **no stated reason** would
   have been insertable. Now `cardinality(rules) >= 1`.

2. **`FORCE ROW LEVEL SECURITY` is architecturally incompatible with the platform
   tables.** Applying it dropped 49 tests. The tests were right, and the reason is
   structural: *every inbound webhook is cross-tenant at the moment it arrives.*
   Stripe sends a Stripe customer id, Mollie sends a Mollie id — the tenant is what
   we must look up. Same shape in the OAuth callback, usage reporting and key
   rotation. Recorded in migration 007 rather than rediscovered later.

3. **`npm ci` would have failed in CI.** Adding a workspace package changes
   `package-lock.json`, and `npm ci` refuses to run when the lockfile is out of sync
   — `Missing: @stroomlijn/finance@1.0.0 from lock file`. Local `npm test` passed
   throughout and hid it, because the local tree already had the package linked.
   Only a clean-room run (fresh copy, fresh `npm ci`, empty database) surfaced it.
   Lockfile regenerated and committed.

   **Worth keeping as a habit:** "tests pass on my machine" and "CI will pass" are
   different claims, and the second one is the one that matters.

### Final verification — clean room

Fresh copy of the repository, `npm ci` from the lockfile, empty database, exactly
the sequence `.github/workflows/ci.yml` runs:

| Step | Result |
|---|---|
| `npm ci` | 294 packages, ok |
| `npm run typecheck` | **0 errors** across 5 workspaces |
| `npm run db:prepare` | 7 migrations from empty; RLS assertion passed |
| `npm test` | **581 passed / 581**, 38 files |
| `npm run build:web` | ok |
| CI secrets gate (3 checks) | all pass |

---

## 3. Risks

| # | Risk | Severity | Note |
|---|---|---|---|
| R1 | **Zero customer evidence.** The wedge, the pricing and the exception taxonomy are all unvalidated | **CRITICAL** | Unchanged by this phase. More correct code does not reduce it. |
| R2 | **n8n licence** blocks the first invoice (CRIT-02) | **CRITICAL** | Founder + counsel. Not an engineering problem. |
| R3 | **No queue** — a crash mid-execution loses the run with no record (MED-01) | **CRITICAL before money** | Acceptable at zero customers only. |
| R4 | **Backups never restored** | HIGH | Restore is tested in code, never against a real dataset. |
| R5 | Exact Online's 60/min + 5,000/day cap is the product ceiling (HIGH-03) | HIGH | Backfill of a year of history takes 14+ days at the cap. Onboarding promise must say so. |
| R6 | Matching rules never met real data | MED | The tolerance default of zero and the reference pattern are guesses. G2 will move them. |
| R7 | Code and website still ship the retired price | MED | Deliberate (§4), but it is a live inconsistency with the docs. |
| R8 | DNS rebinding on the outbound allowlist (MED-02) | MED | Needs resolve-then-connect-to-resolved-IP. |

## Technical debt

- No queue/worker (MED-01) · no repository or HTTP layer over the new schema ·
  billing schema cannot express per-order pricing · dashboard bundle over 500 kB ·
  `actor_id` still a raw UUID in the audit API (LOW-02) · workflow update audit
  metadata still logs only `{ active }` (LOW-04).

---

## 4. One thing deliberately not done

**The prices in the database and on the website were not changed.**

`decisions.md` retired €750/€1,500/€2,500 in favour of €99/€199/€399 per *order*.
The seed still ships the old figures, billed per *execution* — a unit the new model
cannot even express.

Changing it now would replace one untested guess with another, and the G0 pricing
test (`pricing_strategy.md` §7) exists precisely to decide this. The billing schema
change and the G0 result should land together. Recorded in DEC-002 and DEC-013 so
the next reader does not assume the code is canonical.

---

## 5. Definition of Done — honest scoring

**Technical:** builds ✅ · typechecks ✅ · tests pass ✅ · migrations ✅ · tenant
isolation ✅ · auth ✅ · authz ✅ · reconciliation core ✅ · policy ✅ · idempotency ✅ ·
retry handling ✅ · audit trail ✅ — but **OAuth against live providers ❌ · Shopify ❌ ·
Mollie ingestion ❌ · Exact write ❌ · approval queue UI ❌ · monitoring in production ❌ ·
deployment ❌**.

**Security:** no known critical vulnerabilities ✅ · secrets gated in CI ✅ · webhooks
verified ✅ · tenant isolation tested ✅ · authorization tested ✅ — **dependency audit
not run this phase ❌ · no external penetration test ❌**.

**Product:** ❌ — the end-to-end workflow does not run, because the connectors are not
wired to the core.

**Business:** ❌ — pricing is a hypothesis, COGS is unknown, no pilot has run.

**Documentation:** ✅ — architecture, reconciliation engine, security, decisions and
changelog updated; known limitations stated.

**Phase 3 is NOT done.** Marking it done would require inventing evidence for the
`UNKNOWN` rows in §1, and that is the one thing `AGENTS.md` calls the worst available
outcome.

---

## 6. Recommended next steps, in order

1. **G0 discovery — 10 merchants.** <€100, one week, no code. Every `UNKNOWN` in §1
   traces back to this. It also validates or destroys the exception taxonomy built
   this phase, which is cheaper to learn now than after the UI is built.
2. **Ask `license@n8n.io` in writing.** Free. Blocks the first invoice (R2).
3. **Mollie → canonical ingestion.** Not blocked, needs no credentials to write, and
   is the next thing the core needs to be useful.
4. **Offline match test (G2)** on one merchant's real export. Measures match rate
   **and** unmatched volume × time to clear — per DEC-015 the second number is the one
   that matters.
5. **Queue + worker** (MED-01) before any paying tenant.
6. **Repository + HTTP + approval-queue UI** over the new schema.
7. **Production environment** (B1) and a **rehearsed restore** (R4).
8. Only then: Shopify, once DEC-009 is answered and a Partner account exists.

Steps 1, 2 and 4 cost under €100 combined and are the highest-value work available.
None of them is engineering.
