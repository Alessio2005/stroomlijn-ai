---
title: Integration Layer — sync engine, job queue, execution engine
status: active
owner: engineering
last_updated: 2026-08-12
---

# Integration layer

Phase 3 built a reconciliation domain that depends on nothing. Phase 4 connects
it to real providers. This document describes the machinery in between:
how data gets in, how work gets scheduled, and how anything ever gets written
back out.

The governing constraint throughout: **`packages/finance` still depends on
nothing.** No HTTP, no database, no connector. Everything below is what makes
that possible while still touching the outside world.

```
Mollie / Exact                    (adapters, apps/server/src/finance/adapters)
      ↓  DTO
canonical mapping                 (normalizeSettlement / normalizeReceivable)
      ↓  PayoutInput, PaymentInput, OpenItemInput
repositories                      (apps/server/src/repositories)
      ↓  SQL, one transaction per page
PostgreSQL
      ↓
reconciliation service            (apps/server/src/finance/services/reconcile.ts)
      ↓  calls packages/finance
exception + approval
      ↓
job queue → worker
      ↓
execution service                 (policy → revalidate → write → verify → audit)
      ↓
Exact Online
```

---

## 1. Connector port

Defined in `apps/server/src/finance/ports.ts`, **not** in
`packages/connectors`. A port belongs to whoever uses it, not to whoever
implements it — so the connector package stays free of any reconciliation
concept.

```ts
interface FinancialConnector {
  readonly system: SourceSystem;
  readonly resources: readonly string[];
  health(): Promise<HealthResult>;
  sync(resource: string, request: SyncRequest): Promise<SyncPage>;
}

interface WritingConnector extends FinancialConnector {
  execute(action: FinancialAction, idempotencyKey: string): Promise<WriteAttempt>;
  readBack(action: FinancialAction, idempotencyKey: string): Promise<ReadBackResult>;
}
```

Reading and writing are separate types on purpose. A read connector can be
switched on freely; a write connector cannot. The type system should know that.

An adapter authenticates, fetches, normalises, writes and classifies its own
errors. It contains **no matching rules, no policy, no exception logic.** The
test from AGENTS.md, applied in reverse: if a connector needs to know what an
exception is, this boundary has leaked.

### Rejected records

`SyncPage.rejected` carries records that could not be normalised. One unreadable
record among a thousand must not stop the other 999 — but it must not silently
vanish either, because then money is missing and nobody knows why. Rejections
are counted per sync run and visible in the operations view.

---

## 2. Sync engine

`apps/server/src/finance/sync.ts`

States: `not_started` · `running` · `paused` · `succeeded` · `failed` · `partial`.

`partial` is not decoration. A sync that fetched 900 of 1000 records and then hit
a rate limit is a different thing from a failed sync, and the follow-up differs:
resume versus investigate.

### The one rule that matters

**The cursor advances in the same transaction as the records it covers, and it
advances last.**

```ts
await db.withTenant(tenantId, async (tx) => {
  const written = await persistBatch(tx, tenantId, result.batch);
  await heartbeatSyncRun(tx, tenantId, runId, next);
  await advanceCursor(tx, ...);   // last
});
```

There is therefore no state in which the cursor claims progress the data does not
support. A crash loses at most one page, which is re-fetched — safe, because
ingestion is idempotent on `(tenant_id, provider, external_id)`.

The failure mode this prevents is the expensive one. Advance the cursor first and
crash, and those records are *never* ingested and nothing ever notices. Duplicate
work is caught by a unique index; a gap is caught by nobody.

### Fetching happens outside the transaction

A network call inside an open transaction holds a connection and locks for as
long as the vendor takes — tens of seconds on a slow API. Fetch, then open a
transaction, then write.

### Heartbeats

A run that claims to be `running` but stopped updating `heartbeat_at` is a dead
process. Without the heartbeat it stays `running` forever and nobody picks it
up: not the scheduler (one is already running) and not a human (it looks busy).
`reapStaleSyncs` closes them as `partial`; the cursor is untouched, so resuming
is safe.

### Failure threshold

`sync_cursors.consecutive_failures` increments on every failure and resets to
zero on success. Above `FAILURE_THRESHOLD` (5) we stop retrying. Hammering a
revoked token produces no data and one blocked account.

---

## 3. Job queue

`infra/db/migrations/008_integration.sql` · `apps/server/src/finance/worker.ts`

PostgreSQL with `FOR UPDATE SKIP LOCKED`. See [ADR-P4-004](../00_meta/adr_phase4.md#adr-p4-004--the-job-queue-is-postgresql-with-for-update-skip-locked)
for why not Redis. The short version: enqueueing an execution and recording that
we enqueued it is **one fact**, and in two systems there is a window where one
exists without the other — which is exactly the window that produces a booking
with no audit trail.

States: `queued` · `running` · `succeeded` · `retrying` · `failed` · `dead_letter`.

- `failed` — judged non-retryable. Will not run again.
- `dead_letter` — attempts exhausted. Stays for investigation, does not disappear.

### Leases and the idempotency requirement

Every claimed job carries `locked_until`. If a worker dies, its lease expires and
`reclaimExpiredJobs` returns the job to the pool.

This means **a job can run twice.** That is not a flaw to be fixed; it is the
price of surviving a crash. It is why every handler must be idempotent, and why
`financial_executions` has a unique index on `(tenant_id, idempotency_key)`.
That index — not an application check — is what actually stops a double booking,
because an application check loses to concurrency.

### Deduplication

`job_queue_dedupe_idx` is a partial unique index over open work only
(`queued`, `running`, `retrying`). Scheduling the same job again next week is
fine; scheduling it twice right now is not. `enqueueJob` uses
`ON CONFLICT DO NOTHING` plus a second read, because a `SELECT` first would lose
to two webhooks arriving simultaneously.

### Job types

| Kind | Does | Idempotent because |
|---|---|---|
| `finance.sync` | fetches one batch, schedules its own follow-up | ingestion collides on `(tenant, provider, external_id)` |
| `finance.reconcile` | matches one payout | open exceptions dedupe on `(code, subject)`; new matches supersede |
| `finance.execute` | **the only path that writes outward** | unique idempotency key, checked before writing |
| `finance.verify` | reads back an indeterminate execution | read-only |
| `finance.webhook` | schedules a sync from an event | event dedupe + sync dedupe |

Small jobs that schedule their own follow-up, deliberately. A long job that dies
at 95% starts again at zero.

---

## 4. Execution engine

`apps/server/src/finance/services/execute.ts`

```
policy → approval → REVALIDATION → idempotency → queue → worker
       → connector → verify → audit
```

No path skips a step, including for "safe" actions.

### Split across the queue

- `proposeAction` runs in the request handler. Policy, idempotency reservation,
  and then either an approval or a job. **Writes nothing outward.** The worst a
  cancelled request leaves behind is a reserved execution with no follow-up —
  visible and recoverable.
- `executeApprovedAction` runs only in the worker. Revalidation, write,
  verification, audit.

An HTTP request ends when the browser disconnects. A booking halfway through
that moment leaves an unknown state at the vendor. A job does not.

### Revalidation comes after approval

The gap between proposal and execution is hours to days in practice — the
approver is a bookkeeper working through a queue in the evening — and the
accounting package is being used the whole time.

Four outcomes, each with a different follow-up:

| Code | Meaning | Follow-up |
|---|---|---|
| `OK` | unchanged | proceed |
| `STATE_CHANGED_REQUIRES_REVIEW` | amount differs | re-present to a human |
| `SUBJECT_GONE` | item no longer exists | nothing to book |
| `CONNECTION_UNAVAILABLE` | could not read | **do not book** |

The last one is the point. Failing to read is not the same as unchanged. Anyone
who books on doubt has a formality, not a revalidation.

### Indeterminate

`WriteAttempt.certain` distinguishes "it failed" from "we don't know whether it
failed". A timeout after transmission looks identical, from our side, to a
failure to transmit — but the booking may have arrived.

| Situation | `certain` | Status |
|---|---|---|
| HTTP 4xx | true | `failed` (Exact processed and refused) |
| HTTP 429 | true | `retrying` |
| HTTP 5xx | **false** | `indeterminate` (may have been created, then crashed) |
| timeout / connection lost | **false** | `indeterminate` |

The only permitted response to `indeterminate` is `readBack`:

| Read-back | Meaning | Follow-up |
|---|---|---|
| `confirmed` | it is there, right amount | mark succeeded |
| `absent` | provably not there | retry is now safe |
| `divergent` | something *else* is there | never auto-correct; human |
| `inconclusive` | still unknown | leave for a human |

Retrying without reading back is how one payment gets booked twice.

### How read-back finds the booking

Exact promises nothing about the `Idempotency-Key` header. The idempotency key is
therefore stamped into the description (`[SL-<16 hex>]`) — the only attribute we
control that Exact stores unchanged. `findBankEntryLinesByDescription` searches
on it. Finding **two** matches is the picture of a double booking and reports
`divergent`.

---

## 5. Observability

Correlation ids threaded end to end: `tenant_id`, `sync_run_id`, `job_id`,
`execution_id`, `external_event_id`, `trace_id`.

`GET /api/reconciliation/operations` answers "what happened" without production
SQL: recent syncs with per-record counters, jobs with state and last error,
executions with policy rule and detail, and four counts that matter:

- `approvalsPending`
- `exceptionsOpen`
- `executionsIndeterminate` — **look here first each morning.** Each one is a
  booking we cannot confirm exists.
- `jobsDeadLettered`

`GET /api/reconciliation/executions/:id/trace` gives the full story of one
execution including every read-back attempt.

---

## 5b. The queue capability — why `withQueueWorker` exists

Added in Phase 5, after a real database found the defect.

`job_queue` carries `FORCE ROW LEVEL SECURITY`, correct for any table holding
tenant data. But `FORCE` binds the **table owner** to the policies too, and a
worker necessarily runs without tenant context — it cannot know which tenant has
work before it looks. Result: `app_current_tenant()` was NULL, the tenant policy
matched nothing, and `claimJob` could never claim anything. Not rarely: never.
The worker would have run silently forever.

Three options were considered:

1. Drop `FORCE` on `job_queue` — works, but grants the owner role silent access
   to every tenant's rows with nothing in the schema saying that is intended.
2. Have the worker iterate tenants — but "which tenant has work" is itself
   cross-tenant, so the problem only moves, and fair scheduling becomes ours to
   invent.
3. An explicit capability that must be switched on per transaction.

Option 3. `app_is_queue_worker()` returns true only when `app.queue_worker` is
`'on'`, set transaction-locally by `Database.withQueueWorker` and nowhere else.
It disappears on commit or rollback and never travels on a pooled connection. A
normal request sets `app.tenant_id` instead, so it never matches this policy.

The scope differs per table, deliberately:

| Table | Policy | Why |
|---|---|---|
| `job_queue` | read + write | the worker claims, completes and fails jobs |
| `sync_schedule` | read + write | the scheduler tracks its own timing |
| `reconciliation_settings` | **SELECT only** | the scheduler must see who needs syncing; it must never be able to change a customer's bank journal or contra account |

That last row is the point of doing it this way. Settings stay writable only
inside `withTenant` — by a logged-in user of that tenant — regardless of what the
scheduler code does.

Two regression tests pin the behaviour: one asserts the system pool sees zero
queue rows while the queue capability sees them; one asserts the worker actually
picks up and completes a job.

## 6. Known limitations

- **Mollie settlements have no test mode.** Business Operations endpoints do not
  support `testmode`. See [ADR-P4-007](../00_meta/adr_phase4.md#adr-p4-007--mollie-settlements-cannot-be-exercised-in-test-mode-the-sandbox-run-uses-recorded-fixtures).
- **Exact REST cannot reconcile.** Phase 4 books a bank entry; it does not match
  it to the invoice. See [ADR-P4-002](../00_meta/adr_phase4.md#adr-p4-002--the-first-external-write-is-a-bank-entry-because-exact-onlines-rest-api-cannot-reconcile).
- **`toExactAmount` accepts EUR only.** Other currency exponents are refused
  rather than guessed; a JPY amount divided by 100 is an error of factor 100 that
  surfaces at the annual accounts.
- **`ReceivablesList` has no cursor.** It is a snapshot of what is outstanding
  now, not an event log — a paid item *disappears*, and that disappearance is
  what we need to see. Full reads in bounded chunks, never a fake cursor.
