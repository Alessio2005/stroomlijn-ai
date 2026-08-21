---
title: Phase 3 — Gap Analysis & Architecture Health Report
status: active
owner: founder
last_updated: 2026-08-15
source_of_truth: true
supersedes: nothing — this is evidence, not intent
---

# Phase 3.1 / 3.2 — Gap Analysis & Architecture Health Report

Everything below was **executed**, not read. Where a claim could not be executed
it is labelled `ASSUMED`, `UNKNOWN` or `BLOCKED` and says why.

**Evidence environment:** clean Linux tree, `npm ci` from `package-lock.json`,
PostgreSQL 18.4, CI environment variables from `.github/workflows/ci.yml`.
Run date 2026-08-12.

---

## 0. Headline

The engineering is in better shape than the documentation claims, and the
**business is in exactly the shape the documentation claims: zero.**

Three findings change what should happen next:

1. **Every technical claim in `current_state.md` that I could execute, passed.**
   Typecheck, 452/452 tests, RLS on 21/21 tenant tables, web build, 5 migrations.
   No caveats. This is real.
2. **CRIT-01 is confirmed by the code, not just asserted.** The reconciliation
   product does not exist. Zero files match `shopify`, `reconcil`, `canonical`,
   `payout`, `settlement`, `minor_unit`. Zero occurrences of `PolicyEngine`,
   `ActionValidator`, `ExecutionEngine`, `IdempotencyGuard` — the four names
   `AGENTS.md` declares mandatory for every external write.
3. **A new contradiction the audit did not catch: the shipped prices are the
   retired ones.** `decisions.md` retired DEC-002 (€750/€1.500/€2.500) and
   replaced it with DEC-006 (€99/€199/€399, per *order*). The database seed and
   all seven website pages still ship DEC-002, billed per *execution*.

---

## 1. Verification results

| Check | Command | Result | Status |
|---|---|---|---|
| Typecheck, 4 workspaces | `npm run typecheck` | clean, 0 errors | **VERIFIED** |
| Test suite | `npm test` | **452 passed / 452**, 0 failed, 0 skipped, 85.5 s | **VERIFIED** |
| Migrations | `npm run db:prepare` | 5 applied, RLS assertion passed | **VERIFIED** |
| Cross-tenant isolation | `vitest rls.test.ts` | 10/10 passed | **VERIFIED** |
| RLS coverage | live `pg_class` / `pg_policies` query | 21/21 tenant tables: RLS on + ≥1 policy | **VERIFIED** |
| Dashboard build | `npm run build:web` | 270 modules, 515.85 kB JS (159 kB gzip) | **VERIFIED** |
| Docker images build | — | not run; no Docker in this environment | **UNKNOWN** |
| Anything in production | — | no production environment exists | **BLOCKED (B1)** |

### 1.1 Corrections to the documentation

| Document claim | Measured | Action |
|---|---|---|
| "436 test cases" (`current_state.md`) | **452** | update |
| "de 235 tests" (`ci.yml` header comment) | **452** | update |
| "~57,000 LOC" (`current_state.md`, `AGENTS.md`) | **38,451** lines of `.ts/.tsx/.sql/.mjs/.css`, 141 TS files | update, or state what the 57k counted |

Not serious individually. Serious as a pattern: three numbers that nobody had
re-measured, in the two documents an agent is instructed to trust first.

### 1.2 One false alarm, recorded so it is not rediscovered

Running `npm run typecheck` **directly against the Windows-mounted working copy
fails** with ~30 `TS2307: Cannot find module '@stroomlijn/engine'` errors. This
is not a code defect: the npm workspace symlinks in `node_modules/@stroomlijn/`
are unreadable across the mount (`Input/output error`). After `npm ci` in a
native Linux tree the same commit typechecks clean. Anyone auditing this repo
from a container mount will hit this and should not file a bug.

---

## 2. Architecture health report

| Area | Status | Evidence | Risk | Next action |
|---|---|---|---|---|
| **Multi-tenancy / RLS** | VERIFIED | 21/21 tenant tables RLS+policy; app role is non-owner; boot assertion refuses superuser/owner; 10 isolation tests | LOW | Consider `FORCE ROW LEVEL SECURITY` as belt-and-braces (§2.1) |
| **Authentication** | VERIFIED | refresh rotation + reuse detection revokes all sessions; TOTP; brute-force lockout; API keys scoped — all under test | LOW | none |
| **Authorization** | VERIFIED | every route behind `requireAuth(scope)`; tenant from token, never body | LOW | none |
| **Token vault** | VERIFIED | tokens never reach n8n; Control Plane injects on outbound; host allowlist | LOW–MED | MED-02 DNS rebinding still open |
| **Webhook ingress** | VERIFIED | raw bytes preserved, per-source signature verification, unique-index idempotency, persisted before 202 | LOW | none |
| **Database schema** | VERIFIED | 24 tables, 5 migrations apply cleanly from empty | LOW | no `Money` type yet (MED-06) |
| **Backups** | PARTIAL | encrypted backup/restore code exists and is tested (11 tests, incl. multi-MB dump) | **HIGH** | **Never rehearsed against a real production dataset — a restore that has not been run is not a backup** |
| **Observability** | PARTIAL | Sentry + Prometheus + Grafana dashboard + `alerts.yml` in repo | MED | Nothing emits: no environment to emit from |
| **Execution durability** | **MISSING** | `StroomlijnEngine` runs in-process after the 202; no queue, no worker | **CRITICAL for financial writes** | MED-01: queue before first paying tenant |
| **Guarded execution** | **MISSING** | 0 occurrences of PolicyEngine/ActionValidator/ExecutionEngine/IdempotencyGuard | **CRITICAL** | Core Phase 3 work |
| **Financial approval** | **MISSING** | `approvals` is a generic n8n Wait-node resume: `title`, `description`, `payload`, `resume_url`. No amount, no policy, no pre-execution revalidation | **CRITICAL** | Rebuild for money |
| **Approval expiry** | **MISSING** | `expires_at` column exists; nothing sets `status='expired'` | HIGH | MED-04 — small job, real bug |
| **Shopify integration** | **MISSING** | 0 files | — | BLOCKED — see §4 |
| **Mollie (as customer PSP)** | PARTIAL | connector + webhook signature tested; **no settlement/payout concept at all** | HIGH | payouts are the reconciliation unit |
| **Exact Online** | PARTIAL | OAuth + connector tested; no financial-mutation path | HIGH | rate limit is the product ceiling (HIGH-03) |
| **Canonical model** | **MISSING** | 0 files | **CRITICAL** | §5 — this is the unblocked work |
| **Matching engine** | **MISSING** | 0 files | **CRITICAL** | §5 |
| **CI/CD** | VERIFIED | secrets gate, typecheck, tests-against-real-Postgres, build, image build + smoke start | LOW | update stale test count in comment |
| **Deployment** | PARTIAL | Dockerfiles, compose, Caddyfile with TLS all exist and are coherent | — | **BLOCKED (B1)** — never executed anywhere |
| **audit_log retention** | **MISSING** | grows unbounded, contains actor/IP/user-agent | MED (GDPR) | MED-03 — 24 months |
| **Money type** | **MISSING** | `numeric(8,2)` for ROI fields, integer cents in billing, no `Money` type | HIGH | `AGENTS.md` rule 4 unimplementable without it |

### 2.1 One new security observation

`relforcerowsecurity` is `false` on every table. RLS therefore does **not** apply
to the table owner (`stroomlijn`). The architecture's answer is that the
application connects as a separate non-owner role (`stroomlijn_cp`) and
`assertRowLevelSecurity()` refuses to boot otherwise — which I verified works.

That is a sound design and it is defended at boot. But it means the entire
isolation guarantee rests on one runtime check rather than on the schema itself.
`ALTER TABLE ... FORCE ROW LEVEL SECURITY` would make the guarantee hold even if
someone one day points the app at the owner DSN — including migration scripts and
one-off maintenance consoles, which do run as owner today.

Severity: **LOW today, HIGH the day someone debugs production with the owner DSN.**
Cost: one migration. Recommended.

---

## 3. The contradiction that costs money: pricing

**Documented intent** (`current_state.md`, `decisions.md`, `pricing_strategy.md`):

> DEC-002 (€750/€1.500/€2.500) is **RETIRED 2026-08-12**.
> DEC-006: €99 / €199 / €399 per month, priced **per order**.

**Shipped reality** (`infra/db/migrations/004_billing.sql`, lines 185–199):

| code | `monthly_price_cents` | = | `included_executions` |
|---|---|---|---|
| `starter` | 75000 | **€750** | 2 000 |
| `groei` | 150000 | **€1.500** | 10 000 |
| `schaal` | 250000 | **€2.500** | 40 000 |

**Website** (`stroomlijn-website/*.html`): €750 ×6, €1.500 ×8, €2.500 ×4.

Three defects, not one:

1. **The price is 7.6× the current decision.** Code and site ship the retired number.
2. **The billing unit is the rejected one.** `included_executions` bills per
   execution; ASM-012 and DEC-006 say per **order**. These are not the same
   quantity and one webshop order can be several executions — so the retired
   schema does not merely have wrong prices, it cannot express the new model.
3. **The plan codes differ** — `starter` in the DB, "Start" in the docs.

This is the highest-value cheap fix in the repository, but it is **not mine to
make**: which of the two prices is real is exactly what the G0 pricing test is
supposed to answer (`pricing_strategy.md` §7). Changing the seed now would
hard-code a second untested guess.

**Recommendation:** do not touch the seed until G0 runs. Do add a
`known_contradictions` entry so the next reader does not assume the code is
canonical — the audit's HIGH-01 currently tells them exactly that, and HIGH-01
is now out of date.

---

## 4. What is BLOCKED, and precisely on what

| Item | Blocked on | Who can unblock | Cost |
|---|---|---|---|
| Shopify connector | **DEC-007 is pending.** If the wedge becomes Mollie→Exact with Shopify as v2, this work is deleted | founder decision | €0 |
| Shopify app model | OQ-P0-004 (public vs custom) — determines OAuth flow, review burden, distribution | founder decision | €0 |
| Shopify credentials | No Partner account (B3) | founder, ~1 hour | €0 |
| Any live integration test | No production environment, no DNS (B1) | founder | ~€20–50/mo |
| First invoice | **n8n licence (CRIT-02)** | founder + counsel, or written answer from `license@n8n.io` | €0–low thousands |
| Signing a DPA | Entity not incorporated (B5) | founder + KvK | ~€75 |
| Restore rehearsal | Needs a real dataset and a real environment (B1) | founder | included in B1 |
| Every pricing/ROI number | Zero discovery interviews (B4) | founder, ~1 week, <€100 | <€100 |

Note the shape: **seven of eight blockers are founder decisions or founder
admin, not engineering.** None is unblocked by writing code.

---

## 5. What is genuinely unblocked

Work that needs no credentials, no environment, no legal answer, and survives
**both** outcomes of DEC-007 (Mollie→Exact, or Shopify→Mollie→Exact):

1. **`Money` type** — integer minor units + ISO-4217, with arithmetic that
   refuses to add unlike currencies. `AGENTS.md` rule 4 cannot be obeyed without
   it, and every later line of financial code depends on it. ~200 lines + golden tests.
2. **Canonical transaction model** — `Order`, `Payment`, `Refund`, `Payout`,
   `PayoutLine`, `Invoice`, `Transaction`. Provider-agnostic by construction.
   The Mollie connector already returns provider shapes; nothing normalises them.
3. **Matching engine with explicit rules** — deterministic tiers (exact / high /
   low / none) with named reason codes. No confidence scores pulled from the air.
4. **Exception taxonomy** — the actual product per DEC-008. Reason codes first,
   resolution logic second.
5. **Approval expiry job** (MED-04) — an hour's work, closes a real defect.
6. **`audit_log` retention** (MED-03) — GDPR, one migration + one job.
7. **`FORCE ROW LEVEL SECURITY`** (§2.1) — one migration.
8. **Doc corrections** (§1.1, §3) — free, and stops the next reader inheriting
   three wrong numbers.

Items 5–8 are unambiguous and I should just do them. Items 1–4 are the
reconciliation core and are worth building **only if** the founder confirms the
sequencing question in §6.

---

## 6. The open question this report exists to raise

The Phase 3 brief asks for a production-ready MVP across 28 dimensions.
`current_state.md` §CURRENT PRIORITIES asks for something else first:

> 1. G0 discovery — 10 merchants. **2.** Run the pricing test. **3.** Trial the
> three incumbents. **4.** Test the Shopify↔Mollie order reference on a live
> store. **5.** Offline match test on one merchant's real export.
> *Then, and only then:* 6. n8n licence. 7. **Build the reconciliation core.**

`AGENTS.md` is blunter:

> Before writing code, ask: does this make one real Shopify → Mollie → Exact
> reconciliation work better? If not, stop and ask the founder.
> …unvalidated features are waste, not progress.

Both cannot be first. Specifically:

- **Phase 3.5 (Shopify) is blocked on DEC-007**, which is *pending founder
  decision* and would delete that work entirely.
- **Phase 3.14 (production infrastructure) has no customer to serve**, and the
  n8n licence question (CRIT-02) blocks the first invoice regardless of how good
  the infrastructure is.
- **Phase 3.16 (unit economics) cannot be computed** — COGS per customer needs a
  running system with real API call volumes; ARPA needs a price someone has paid.
  Producing those numbers now would mean inventing them, which `AGENTS.md`
  calls "the worst available outcome".

Proceeding through 3.4 → 3.18 as written would produce a large amount of correct
code aimed at a wedge that is one pending decision away from changing, and a
production environment for zero customers.

**This is a founder decision, and it is being asked rather than assumed.**

---

## 7. Status summary

| Phase 3 step | State |
|---|---|
| 3.1 Repository & documentation audit | **DONE** — this document |
| 3.2 Architecture audit | **DONE** — §2 |
| 3.3 Security + multi-tenancy | **DONE (audit)** — VERIFIED; one improvement proposed (§2.1) |
| 3.4 Data model | **READY** — unblocked, awaiting §6 |
| 3.5–3.7 Integrations | **BLOCKED** — §4 |
| 3.8–3.10 Reconciliation / approval / execution | **READY** — unblocked, awaiting §6 |
| 3.11 Observability | PARTIAL — code exists, nothing to observe (B1) |
| 3.12 Testing | VERIFIED for what exists; golden financial suite awaits 3.4 |
| 3.13 CI/CD | **VERIFIED** |
| 3.14 Production infrastructure | **BLOCKED (B1)** + CRIT-02 |
| 3.15 Compliance | PARTIAL — see HIGH-02; website claims still uncorrected |
| 3.16 Cost / unit economics | **UNKNOWN — not computable without a running system** |
| 3.17 Documentation | IN PROGRESS — §1.1 and §3 corrections pending |
| 3.18 Final production-readiness audit | Not started — premature |

**Phase 3 is not DONE and cannot honestly be marked DONE today.** The blocker is
not effort. It is that half the checklist depends on decisions and access that
only the founder can supply, and the other half depends on a wedge decision
(DEC-007) that is still open.
