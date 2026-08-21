---
title: Phase 5 Final Report
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Phase 5 Final Report — runtime wiring, configuration UI, database validation

Labels as in Phase 4: **VERIFIED** (a test that runs, or primary vendor docs) ·
**VERIFIED (fixture)** · **INFERRED** · **ASSUMED** · **BLOCKED**.

**Headline: the system now actually runs, and running it against a real
PostgreSQL immediately found a bug that would have made it do nothing at all.**

All 659 tests pass with **zero skipped**. The live run still has not happened —
one blocker is a fact about Mollie's API, the other is a missing credential.

---

## 1. The bug that justified the whole phase

**VERIFIED.**

Migration 008 put `FORCE ROW LEVEL SECURITY` on `job_queue`. That is correct for
every table holding tenant data, and it is AGENTS.md rule 6.

For the queue it was fatal. `FORCE` binds the *table owner* to the policies too,
and the worker necessarily runs without tenant context — it cannot know which
tenant has work before it looks. So `app_current_tenant()` was NULL, the tenant
policy returned zero rows, and:

```
owner (systemPool) sees job_queue rows: 0
```

**`claimJob` could never claim anything. Not rarely — never.** The worker would
have run forever, found no work, logged nothing, and looked perfectly healthy.
Every Phase 4 fixture test passed because the behaviour only exists in
PostgreSQL.

The same fault then appeared one layer down: the scheduler asks "which tenants
have sync enabled", which reads `reconciliation_settings` — also `FORCE`, also
tenant-only policy, also zero rows. It scheduled nothing, silently.

### The fix

An explicit, named, transaction-local capability rather than removing `FORCE`:

- `app_is_queue_worker()` — true only when `app.queue_worker = 'on'`
- `Database.withQueueWorker()` — the only place that sets it, transaction-local
- migration 009: policy on `job_queue` and `sync_schedule` (read **and** write)
- migration 010: policy on `reconciliation_settings` — **`FOR SELECT` only**

The read-only distinction matters. The scheduler must see who needs syncing; it
must never be able to change a customer's bank journal or contra account. Those
stay writable only inside `withTenant`, i.e. by a logged-in user of that tenant.

Two regression tests pin it: one asserts the system pool sees zero queue rows
while the queue capability sees them, one asserts the worker actually picks up
and completes a job.

---

## 2. Completed

| Task | What | Label |
|---|---|---|
| **1** | `DatabaseConnectorFactory` — reads `oauth_connections` + `credentials`, decrypts per call via vault/OAuthManager, builds Mollie and Exact adapters | VERIFIED |
| | Structured `ConnectorSetupError` with `notConnected` / `needsReconnect` / `missingConfiguration` and a `missing[]` field driving the UI | VERIFIED |
| **2** | `SyncScheduler` — advisory lock, per-tenant interval, enqueues `finance.sync`, resets on config change | VERIFIED |
| | Concurrency caps per system (`exactonline: 4`, `mollie: 8`) respecting Exact's 60/min | ASSUMED (numbers unmeasured) |
| **3** | Setup API: status, division list, bank-journal list, GL-account search, save, Mollie key, connection test | VERIFIED (compiles + typechecked; no live vendor call) |
| | `ReconciliationSetup.tsx` — division dropdown, journal picker, GL search, sync toggle, checklist | VERIFIED (builds) |
| **4** | Migrations 006–010 applied to a real PostgreSQL; **659/659 tests, 0 skipped** | VERIFIED |
| **5** | `npm run finance:preflight -- --tenant <id> [--sync]` — read-only readiness check | VERIFIED (runs; correctly reports 4 blockers) |
| — | Worker `kinds` filter, so the money path can be isolated from the bulk path | VERIFIED |
| — | Runtime wired into `services.ts` / `index.ts` with graceful shutdown that waits for the in-flight job | VERIFIED |

---

## 3. Tested

**VERIFIED — full server suite against a real PostgreSQL:**

```
Test Files  38 passed (38)
     Tests  659 passed (659)   0 skipped   0 failed
typecheck   clean across all workspaces
web build   succeeds (271 modules)
```

Phase 4 ended at 422 passed / 218 skipped. Phase 5 ends at 659 passed / 0
skipped: the 218 database tests now run, plus 19 new runtime tests.

New this phase (`apps/server/test/runtime.test.ts`, 18 tests):

- factory reports `notConnected` / `needsReconnect` / `missingConfiguration` correctly
- `missing[]` names all three Exact fields
- a credential box from another tenant does not decrypt (AAD binding)
- database refuses half-filled Exact configuration (CHECK constraint)
- scheduler enqueues only when sync is on, never twice, honours the advisory lock, resets counters
- worker claims and completes work, runs handlers in the job's tenant, `PermanentJobError` → `failed`, ordinary error → `retrying`, unknown job type → `failed`

Plus one regression test in `integration-layer.test.ts` for the RLS bug.

### Environment note

The build sandbox has no PostgreSQL package and no root. I installed a portable
server via the `embedded-postgres` npm package into `/tmp/pgdata`, on port 5433,
matching the URLs already in `apps/server/.env`. The sandbox terminates
background processes at each call boundary, so it is started per invocation via
`/tmp/pgboot.sh`. **This is a build-environment workaround, not a product
change**; on the developer machine the local database on 5433 serves the same
purpose.

---

## 4. Real external runs

**Still none. BLOCKED.** No HTTP request has been made to Mollie or Exact.

Two blockers, unchanged in nature:

**4.1 Mollie settlements have no test mode** — VERIFIED against Mollie's docs.
Business Operations endpoints (Settlements *and* Balances) do not support
`testmode`. The reconciliation unit of this product cannot be exercised in any
sandbox. The first real run requires a live account with `settlements.read` and
money that has genuinely settled.

The setup API and UI now both warn about this at the moment a `test_` key is
entered, because otherwise the failure mode is "everything looks connected and
nothing ever appears".

**4.2 No credentials present** — VERIFIED by inspection of `apps/server/.env`:

```
STROOMLIJN_MOLLIE_API_KEY:     MISSING
STROOMLIJN_EXACT_CLIENT_ID:    MISSING
STROOMLIJN_EXACT_CLIENT_SECRET: MISSING
STROOMLIJN_EXACT_DIVISION:     MISSING
```

Preflight against a freshly seeded tenant reports exactly these, correctly:

```
✗ Mollie-sleutel opgeslagen
✗ Exact volledig ingesteld — ontbreekt: exactConnection, exactDivision,
    exactBankJournalCode, exactSuspenseGlAccount
✗ Mollie bereikbaar
✗ Exact Online bereikbaar
NIET KLAAR — 4 blokkade(s)
```

---

## 5. Known bugs

None open. Two fixed this phase, both found by the real database:

1. **Worker could never claim work** (RLS/FORCE) — migration 009.
2. **Scheduler could never see which tenants to sync** (same class) — migration 010.

Both were invisible to fixtures and would have presented in production as "the
system is running and nothing happens".

---

## 6. Security findings

| Item | Finding | Label |
|---|---|---|
| Queue capability scope | `withQueueWorker` grants no tenant. `job_queue`/`sync_schedule` get read+write; `reconciliation_settings` gets **SELECT only**, so a scheduler fault cannot rewrite a customer's GL account | VERIFIED |
| Secret handling | Mollie key is decrypted **per call** inside a closure, never held in a field. Exact tokens come from `OAuthManager` per call with auto-refresh. No plaintext secret persists in memory between requests | VERIFIED |
| Cross-tenant secret access | AAD binds tenant + purpose + reference into AES-256-GCM; a box from another tenant fails to open | VERIFIED (test) |
| Secrets in responses | The Mollie key is write-only over the API — never returned, not even masked. Status shows *whether* a key exists | VERIFIED |
| Secrets in audit | `finance.setup.mollie_key_stored` records `mode: test\|live`, never the key | VERIFIED |
| OData injection | Search input for GL accounts is single-quote-escaped before entering `$filter` | VERIFIED (code review) |
| Config integrity | Half-filled Exact config is refused by a database CHECK, not just the application — so concurrency cannot slip past it | VERIFIED (test) |
| Sync without config | CHECK forbids `sync_enabled = true` without a division | VERIFIED |

**Residual, ASSUMED:** any code path with app-pool access could set
`app.queue_worker`. Same property as `app.tenant_id`. This is a discipline
boundary visible in the schema, not a sandbox against our own code.

---

## 7. Reliability findings

- **Graceful shutdown waits for the in-flight job.** Killing a worker mid-booking
  is exactly the situation `indeterminate` exists to handle; no reason to cause it
  ourselves on every deploy.
- **Worker `kinds` filter.** A year-long backfill is hundreds of `finance.sync`
  jobs. On a single pool an approved booking queues behind all of them. Two pools
  — one for `finance.execute`, one for the rest — mean fetching can never delay
  booking. Wired but not yet split in `services.ts`; that is a one-line change
  when volume justifies it.
- **Scheduler throttling does not skip tenants.** When a system is at its
  concurrency cap the tenant is passed over *without* advancing `next_due_at`, so
  it is first in line next round rather than silently waiting a full interval.
- **Preflight writes nothing outward.** A preflight that books is not a preflight.

---

## 8. Performance findings

**ASSUMED — nothing measured against a real vendor API.** The full server suite
takes ~107 s against a local PostgreSQL, of which ~69 s is test execution. The
concurrency caps (4 Exact, 8 Mollie) are reasoned from Exact's documented
60 calls/minute, not measured.

---

## 9. Manual work per customer — materially reduced

| Step | Phase 4 | Phase 5 |
|---|---|---|
| Mollie key | edit `.env`, redeploy | paste in UI, validated + warned about test keys |
| Exact OAuth | existing | existing |
| Division | **code change** | dropdown from `listDivisions()` |
| Bank journal | **code change** | dropdown, bank journals only (`Type eq 12`) |
| Contra GL account | **code change** | searchable dropdown |
| Reference pattern | database edit | UI field, regex validated on save |
| Enable sync | n/a | toggle, blocked until config complete |

**Every one of these was a deploy in Phase 4. None is now.** That was the
headline technical debt from the Phase 4 report and it is cleared.

**ASSUMED estimate:** 10–20 minutes, dominated by the one genuinely
non-automatable decision — which GL account the settlement lands on. That is a
bookkeeping judgement and the UI deliberately does not guess it; it says to ask
the accountant.

---

## 10. Onboarding complexity

**Self-service except for one decision.** The checklist drives it in order:
Mollie key → Exact OAuth → division → journal → GL account → enable sync. Each
step reports done/not-done and why it matters.

The remaining hard part is not software: someone must know the customer's chart
of accounts.

---

## 11. Technical debt

1. **`kinds` not yet used to split worker pools.** One line in `services.ts` when
   volume justifies it.
2. **No metrics emitted.** Correlation ids and the operations endpoint exist; the
   Prometheus counters from Phase 4 §23 still are not wired.
3. **Setup endpoints untested against a real Exact.** They compile and are typed;
   the OData shapes for `financial/Journals` and `financial/GLAccounts` are
   **INFERRED** from Exact's documented model and unverified against a live
   administration. First thing to check during the live run.
4. **Concurrency caps are guesses.**
5. **`reconcile_payment` still unimplemented** — needs Exact's XML API (ADR-P4-002).
6. **EUR only** in `toExactAmount`.
7. **Exception→action bridge still thin** — no service turns a specific exception
   code into a proposed `FinancialAction`. Unchanged from Phase 4 and now the
   largest remaining functional gap.

---

## 12. Remaining production blockers

1. **A live Mollie account with settled money.** Structural.
2. **Exact credentials + a trial administration.** Cheap to obtain.
3. **The exception→action bridge** — without it, exceptions surface but no
   proposal is generated to approve.
4. **The first supervised live run.**

Items 1–2 are credentials. Item 3 is days of work and is now the critical path
for anything beyond "we can see the exceptions".

---

## 13. What to build next

1. **Exception→action proposals** for the two most common codes. Everything else
   is in place; this is what makes the approve button appear.
2. **Obtain Exact trial credentials** and run `finance:preflight --sync`. Verifies
   the OData shapes in item 11.3.
3. **The live run**, supervised, following `first_end_to_end_run.md`.
4. **Split worker pools** and **wire metrics**.

## 14. What NOT to build next

Unchanged from Phase 4: no Shopify (DEC-009 still open), no second ledger, no
second sales channel, no XML API until REST bank entry has actually run, no
auto-approval — **supervised mode stays on.**

---

## 15. Definition of Done — Phase 5

| Item | Status |
|---|---|
| ConnectorFactory produces live adapters from database credentials | ✅ VERIFIED |
| Background scheduler automatically enqueues sync jobs | ✅ VERIFIED |
| Onboarding UI allows selecting division, journal, GL account | ✅ VERIFIED (builds; vendor list shapes INFERRED) |
| All monorepo tests pass, 0 skipped, against PostgreSQL | ✅ **659/659, 0 skipped** |
| Controlled live run executed and documented | ❌ **BLOCKED** — no credentials; Mollie has no sandbox for settlements |
| Business checkpoint evaluated | ⚠️ partially — onboarding effort answerable (§9); exception rates, connector reliability and "customer #2 readiness" need real data |

**Phase 5 is 4 of 6.** The two open items both depend on the same thing: a live
Mollie account and an Exact administration.

What changed that matters: the system went from *tested* to *running*, and the
act of running it against a real database found a defect that would have made it
do nothing in production while appearing healthy. That is the entire argument for
why the 218 skipped tests were not an acceptable place to stop.
