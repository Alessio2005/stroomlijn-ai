---
title: Repository audit and readiness sign-off — 2026-08-13
status: active
owner: engineering
last_updated: 2026-08-15
source_of_truth: true
---

# Repository audit & readiness sign-off

Scope: n8n audit, documentation synchronisation, script and tooling cleanup, dead
code sweep, and a readiness statement for the first supervised live run.

**Constraint honoured throughout:** no core domain logic in `packages/finance/`
was touched, no migration 001–010 was altered, and the test suite is green before
and after.

---

## 1. Verification — measured, not asserted

The claimed baseline was re-executed rather than taken on trust. A real
PostgreSQL **18.4** was provisioned, all ten migrations applied, and the
application connected as the non-superuser role `stroomlijn_cp` so that RLS is
genuinely enforced.

```
db prepare       10 migrations applied · row level security active on the app role
server project   Test Files  40 passed (40)    Tests  711 passed (711)   0 skipped
web project      Test Files   5 passed  (5)    Tests   17 passed  (17)   0 skipped
typecheck        clean across all 5 workspaces
web build        built in 4.10s
```

**The claimed 711 is accurate.** Verified twice: once before any change, once
after every change in this audit.

> One caveat, recorded honestly. The web project was verified in two parts
> (4 files, then the 5th) because jsdom costs ~21 s of environment setup per file
> in the audit sandbox and a single run exceeded the shell timeout. Every test
> passed; nothing was skipped or inferred.

> A reproducibility gap worth closing: the portable PostgreSQL used for this
> verification (`embedded-postgres`) is **not** in `package.json` or the lockfile.
> It has to be installed ad hoc each time, so "how the suite was verified" is not
> reproducible from the repository alone. Consider adding it as a devDependency.

---

## 2. n8n audit — the premise did not hold

The audit was opened on the assumption that n8n had been superseded and could be
purged. **It has not been, and it cannot be purged as a cleanup.**

### Still load-bearing

| Evidence | Location |
|---|---|
| `STROOMLIJN_N8N_API_KEY` is `required()` — **the server will not boot without it** | `config.ts:360` |
| `workflows.engine` defaults to `'n8n'` under `CHECK (engine IN ('n8n','stroomlijn'))` | migration `002` — **frozen** |
| `Engines.for()` falls back to n8n for any workflow without an explicit engine | `engine/index.ts:56` |
| Startup probe and `/api/health/deep` report engine health | `index.ts:46`, `health.ts:113` |
| 6 test files depend on it | `engine`, `rls`, `platform`, `billing`, `oauth`, `setup` |

A purge would have required altering frozen migration 002 and rewriting passing
tests — both explicitly out of bounds.

### But the footprint is far smaller than the code implies

| Check | Result |
|---|---|
| npm dependency | **None**, in any manifest or the lockfile |
| `docker-compose.yml` service | **Absent** — postgres, control-plane, dashboard, proxy only |
| References in the finance path | **Zero**, across `packages/finance/` and `apps/server/src/finance/` |
| Network exposure | `127.0.0.1:5678`, never routed by the proxy |
| `vendor/n8n` (~321 MB) | Correctly gitignored, with the exact clone command recorded in `.gitignore` |

**Decision: retain and document, do not purge.** Recorded in
[adr_n8n_retention.md](adr_n8n_retention.md), with the removal specified as a
future migration (migration 011 + six test files, roughly a day) rather than a
deletion.

**The licence question ([DEC-008] / OQ-P0-001 / risk B2) remains OPEN.** This
audit does not close it. Retention is safe only while n8n is an internal tool
running Stroomlijn's own workflows — which is the current architecture, and is
enforced by AGENTS.md rule 7.

**No licensing or infrastructure overhead was being spent**, so the purge would
have freed nothing and would not have moved the live run a day earlier.

---

## 3. Documentation synchronised

| File | What was wrong | Now |
|---|---|---|
| `00_meta/current_state.md` | "452 test cases"; PostgreSQL 16; React 19; **and a "still missing" list naming six things that Phase 5 had already built** | 711 + 17, PostgreSQL 18.4, React 18.3; missing list reduced to what is actually missing: the Shopify connector and a live run |
| `00_meta/audit.md` | "436 test cases" | 711 + 17, with the RLS-engine caveat |
| `01_company/company_overview.md` | "436 tests" | 711 + 17 |
| `04_technical/tech_stack.md` | PostgreSQL 16, React 19, "436 test cases", "Redis… not yet a job queue" | Corrected; the job queue is PostgreSQL `SKIP LOCKED`, not Redis |
| `04_technical/architecture.md` | PostgreSQL 16 in the diagram | 18.4 |
| `04_technical/database.md` | PostgreSQL 16 | 18.4 |
| `04_technical/infrastructure.md` | PostgreSQL 16 | 18 |
| `04_technical/multi_tenancy.md` | **Rule 3 contradicted the implementation** — it required workers to set tenant context, which the queue worker deliberately does not do | New §Access modes documenting all three modes, the SELECT-only scope on `reconciliation_settings`, and why |
| `AGENTS.md` | Same stale "still missing" list; no test count; rule 7 lacked the removal constraint | Phase 5/5.2 recorded; 711 + 17 stated; rule 7 now warns that n8n is not removable as a cleanup |
| `.github/workflows/ci.yml` | Header comment claimed 452 tests | 711 + 17, plus the WASM-Postgres warning |
| `stroomlijn-platform/README.md` | **Deleted**, leaving the repo with no entry point | Rewritten and current, with a full script inventory |
| `00_meta/adr_n8n_retention.md` | Did not exist | **New** |

**Deliberately left alone:** `phase3_gap_analysis.md`, `phase4_final_report.md`,
`phase5_final_report.md` and `changelog.md` still say 422 / 452 / 659. These are
point-in-time records. A phase-4 report that claims 711 is a falsified record, not
a synchronised one. History stays; only present-tense claims were corrected.

### RLS mechanism — now properly documented

`withQueueWorker` / `app_is_queue_worker()` was already well covered in
`integration_layer.md` §5b. The gap was that `multi_tenancy.md` — the document an
auditor actually opens for isolation questions — both omitted it and contained a
rule that contradicted it. Fixed, with the three access modes tabulated and the
mutual exclusivity explained.

### Preflight and first-run docs

`04_testing/first_end_to_end_run.md` was already accurate: 711 tests,
PostgreSQL 18.4, the Exception → Action bridge complete, steps 1–3 struck through,
and the assertion checklist intact. **No change needed.**

---

## 4. Scripts and tooling

Every script in the root `package.json` was resolved to a file that exists. Every
workspace script (`typecheck` in three packages, `dev`/`build`/`preview` in web,
`dev`/`start`/`migrate`/`seed-tenant` in server) is live.

**Nothing was removed, because nothing was dead.** Removing a working script to
satisfy a cleanup brief would be a regression dressed as tidiness.

What was done instead: all scripts are now **documented** in the new README,
grouped by purpose, with the two non-obvious ones explained —

- `db:prepare` assumes the **owner** role already exists and only creates the
  application role. That tripped up this very audit and is now written down.
- `scripts/clean-test-tenants.mjs` is intentionally **not** in `package.json`: it
  deletes data and should stay a deliberate, typed-out command.

`start-platform.sh` / `.cmd` are thin shortcuts to `npm run dev:start`, not
duplicates — retained.

---

## 5. Dead code and working tree

- **Removed:** `apps/server/test/.fuse_hidden0000001000000001` — a 385-line stale
  copy of `integration-layer.test.ts` left behind by an editor. Not collected by
  vitest (no `.test.ts` suffix), so it affected nothing, but it was untracked junk.
- **No other artifacts:** no `.orig`, `.rej`, `.bak`, `~`, `.DS_Store` anywhere
  outside `node_modules`.
- **No orphan modules found.** Every file under `src/finance/`, `repositories/`,
  `routes/` and `packages/finance/` is reachable and covered.

### ⚠ The one finding that outranks everything else in this section

**All of Phase 5 is uncommitted.** `git status` shows as *untracked*:

```
packages/finance/                    migrations 006–010
apps/server/src/finance/             repositories/finance.ts, integration.ts
routes/reconciliation.ts             routes/reconciliationSetup.ts
6 new server test files              views/Exceptions.tsx, ReconciliationSetup.tsx
connectors/mollieSettlements.ts      docs/  AGENTS.md
```

The last commit (`b798708`) predates the entire reconciliation runtime. **The
verified, 711-test-green system exists only in the working directory.** A disk
failure or an careless `git clean` loses Phase 4, 5 and 5.2.

Separately, `MIGRATION_REPORT.md`, `NAAR_PRODUCTIE.md`,
`docs/CONNECTOREN_ONDERZOEK.md` and `docs/WORKFLOW_ENGINE.md` are deleted but
still tracked — consistent with the consolidation into `/docs/`, and the new
README no longer references them. Those deletions should be staged.

**Recommended before anything else: commit.** This is the highest-value action
available and it takes minutes.

---

## 6. Readiness sign-off

### What is ready

- 711 server + 17 web tests, **0 skipped**, verified against real PostgreSQL 18.4
  on a non-superuser role — twice, before and after this audit's changes.
- Typecheck clean across all five workspaces; dashboard builds.
- Migrations 001–010 apply cleanly from empty; RLS verified active.
- Supervised mode, the policy engine, idempotency guard and audit logging are in
  place and tested; `finance:preflight` fails the run if any proposal reaches the
  execution queue without a human.
- Documentation now matches the code.

### Is *only* credentials required? — Almost, with two caveats

**The substantive answer is yes.** No code, schema or configuration work stands
between the current state and a supervised live run. The blockers are:

1. A **live** Mollie API key with `settlements.read`. A `test_` key makes the run
   meaningless — settlements do not exist in Mollie test mode, and preflight
   correctly refuses.
2. Exact Online OAuth credentials with a division containing open items.
3. A configured bank journal and suspense GL account, or proposals will be
   skipped rather than created.

**Caveat A — an unrelated credential is required to boot.**
`STROOMLIJN_N8N_API_KEY` is `required()`, so an n8n API key must be supplied to
start a server for a run that never touches n8n. Minor, but it belongs on the
credential checklist. Making it optional is a small, contained follow-up,
deliberately not done here to keep the suite green.

**Caveat B — CI now runs PostgreSQL 18, and that has not been proven yet.**
Per this audit's decision, `docker-compose.yml` and `ci.yml` were moved from
`postgres:16` to `postgres:18` so the pins match the version the suite is actually
validated against. The suite passes on 18.4 locally, **but the CI job has not run
since the change.** Confirm one green CI run before treating this as settled.

### Not blocking the live run, but still open

- The **Shopify connector** does not exist. The first run is Mollie → Exact only.
- **DEC-008**, the n8n licence question, is unresolved and becomes material at the
  first invoice — not at the first live run.
- Phase 5 is uncommitted (§5).

---

## Sign-off

The repository is **ready for a supervised live run**, conditional on:
committing the work, one green CI run on PostgreSQL 18, and the credentials listed
above — including the n8n API key needed for boot.

No test was weakened, skipped or removed to reach this conclusion. The 711 remain
green.
