---
title: Database
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Database

PostgreSQL 18.4. Schema `stroomlijn_control`. Migrations in `infra/db/migrations`,
applied in filename order, idempotent.

## Principles

1. **Every tenant-owned table has `tenant_id` and an RLS policy.** No exceptions.
   Adding a table without adding it to the RLS block is a silent security hole —
   migration review must check this explicitly.
2. **The application role does not own the tables.** `stroomlijn_cp` cannot
   disable RLS. Boot fails if it is superuser or owner (DEC-005).
3. **Money is integer minor units.** `plans` and `subscriptions` already do this.
4. **Source records are immutable.** Corrections are new rows, never destructive edits.
5. **Tenant context comes from the authenticated session**, set as
   `app.tenant_id`, never from a request body.

## Tables as built

**Identity** — `tenants`, `users`, `sessions`, `api_keys`, `invitations`,
`account_tokens`, `recovery_codes`
**Operations** — `workflows`, `executions`, `execution_steps`,
`webhook_endpoints`, `webhook_events`, `approvals`
**Credentials** — `credentials`, `oauth_connections`, `oauth_states`,
`connector_idempotency`
**Billing** — `plans`, `subscriptions`, `usage_daily`, `billing_events`
**Templates** — `workflow_templates`
**Audit** — `audit_log`

`plans` is platform-wide and correctly has **no** RLS policy. Everything else with
a `tenant_id` does.

## Tables required for the wedge (not yet built)

```
connections            extend oauth_connections with sync state + health
sync_cursors           per connection, per resource
raw_events             immutable provider payloads
canonical_transactions the normalised model (PR-3)
orders / order_lines
payments / refunds / chargebacks
payouts / payout_lines
ledger_entries
matches / match_candidates
exceptions
actions                proposed + executed financial actions
idempotency_keys       UNIQUE(tenant_id, idempotency_key)
jobs                   queue state
policy_versions
```

Every one gets `id`, `tenant_id`, `created_at`, `updated_at` and an RLS policy.

## Migration discipline

- Forward-compatible; backward-compatible where possible.
- Large tables: expand → migrate → backfill → switch → contract. Never a single
  locking migration on a table holding customer financial records.
- Rehearsed against production-like data in staging **before** production.
- Every migration adding a tenant table also adds its RLS policy **in the same
  migration**.

## Billing data integrity

`usage_daily` is the billing source, **not** `executions`. `executions` mutates —
statuses update, rows are claimed. A frozen daily rollup (`frozen_at`) is what an
invoice is defended with. Invoice only on frozen days.

## Backup and recovery

`pg_dump` plus WAL archiving, envelope-encrypted with a key **separate from**
`STROOMLIJN_MASTER_KEY`. Targets: **RPO ≤ 1 hour, RTO ≤ 4 hours** — engineering
targets, not marketing claims, and unproven until a restore has been performed.

> A backup of the database without the master key is worthless; a backup with the
> key inside it is a breach waiting to happen. Keys live in a password manager
> with shared emergency access **and** on paper. See
> [disaster_recovery.md](disaster_recovery.md).

## Query plans, measured — 2026-08-21

`EXPLAIN (ANALYZE, BUFFERS)` on the hot queries, under enough rows for the
planner to have an opinion. `apps/server/test/performance.test.ts` runs it in
every suite and pins the **shape** of each plan — not a millisecond threshold,
because those depend on the machine and a test that goes red on a slow runner
gets switched off.

| Query | Plan | Verdict |
|---|---|---|
| `listUnreconciledPayouts` | Index scan on `canonical_payouts_date_idx`, nested loop anti join | fine |
| Payment by channel reference | `canonical_payments_lookup_idx` | fine |
| **Job-queue claim** | **Seq scan + top-N sort** | **see below** |

### The job-queue claim reads the whole queue

Measured with 100,000 queued jobs: a sequential scan over all of them followed by
a sort, **52 ms per claim**, by every worker, on every round. That is what
`FOR UPDATE SKIP LOCKED` exists to avoid.

Two causes. One is fixed: `job_queue_claim_idx` was `(state, run_after,
priority)` while the claim orders by `priority, run_after, created_at`, so the
index could never satisfy the ordering. Migration 013 adds
`(state, priority, run_after, created_at)`, partial on the claimable states.

The other is not, and it is the binding one. **The RLS policy makes the predicate
unindexable.** `job_queue` carries two permissive policies, OR'd together by
PostgreSQL:

```
(tenant_id = current_setting('app.tenant_id'))
OR (coalesce(current_setting('app.queue_worker'), 'off') = 'on')
```

`current_setting` is `STABLE`, not `IMMUTABLE`, so neither branch folds away at
plan time and the disjunction is evaluated per row. No index changes that.

The fix touches the security boundary — a `SECURITY DEFINER` function permitted
to perform the claim and nothing else — and that is a decision, not a refactor
(`AGENTS.md`). It is [audit.md](../00_meta/audit.md) finding **G-14**, open.

**Not urgent, and the reason matters:** with no customers the queue is empty, and
at 4,000 jobs the claim costs 5.9 ms. It becomes urgent at the first backfill,
which inserts tens of thousands of jobs at once — and a backfill is the first
thing a new customer triggers.

### Migrations that cannot run in a transaction

`CREATE INDEX CONCURRENTLY` is rejected inside a transaction block, and the
runner wrapped every migration in one — so the capability was missing exactly
where `AGENTS.md`'s rule against locking migrations needs it. A migration can now
opt out with `-- @zonder-transactie` on its first line. What that trades away is
the rollback, so such a migration should hold a single statement; the failure
message says so.
