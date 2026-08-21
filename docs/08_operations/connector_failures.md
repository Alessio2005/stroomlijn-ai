---
title: Runbook — connector failures and stuck financial work
status: active
owner: engineering
last_updated: 2026-08-20
---

# Runbook: when the money chain gets stuck

Start here: `GET /api/reconciliation/operations` (scope `audit:read`). It answers
"what happened" without touching production SQL.

Four counters. Read them in this order.

| Counter | Meaning | Urgency |
|---|---|---|
| `executionsIndeterminate` | **we do not know whether a booking exists** | drop everything |
| `jobsDeadLettered` | work gave up after exhausting attempts | today |
| `exceptionsOpen` | normal product output | it's the product |
| `approvalsPending` | waiting on a human | customer's queue |

---

## 1. Indeterminate executions — highest priority

**What it means.** We sent a booking to Exact and never learned whether it
landed. A timeout after transmission is indistinguishable, from our side, from a
failure to transmit.

**Never retry manually. Never "just book it again".** That is exactly how one
payment gets booked twice.

**Do this:**

1. `GET /api/reconciliation/executions/:id/trace` — read the verification history.
2. If no read-back has run yet, enqueue `finance.verify` with the same
   `idempotencyKey` and action.
3. Read the outcome:

| Outcome | Meaning | Action |
|---|---|---|
| `confirmed` | booking exists, right amount | system marks it succeeded — nothing to do |
| `absent` | provably not there | retry is now safe; the system does it |
| `divergent` | something *else* is there | **stop. human decision.** See below |
| `inconclusive` | read-back itself failed | fix connectivity, then read back again |

**`divergent` means one of two things:** the amount differs (someone edited the
entry in Exact) or *two* entries carry our idempotency key — which is the picture
of a double booking. Open Exact, look at the entries, and correct by hand. The
system will not auto-correct this, deliberately.

---

## 2. Dead-lettered jobs

A job that exhausted `max_attempts`. It stays in the queue on purpose — it is
evidence, not litter.

```sql
SELECT id, kind, attempt, last_error, trace_id
  FROM job_queue WHERE state = 'dead_letter' ORDER BY created_at DESC;
```

Common causes:

- **`finance.execute` repeatedly rejected by Exact.** Read `last_error`. Usually a
  wrong journal code or GL account in the adapter configuration. Fix the config;
  the old job stays dead, a new proposal is needed.
- **`finance.sync` against a revoked token.** Should have become `failed` (not
  dead-lettered) via `PermanentJobError`. If it dead-lettered instead, the health
  check did not classify it as `needsReconnect` — worth a bug report.

To retry after fixing the cause, set `state = 'queued'`, `run_after = now()`.
Safe: every handler is idempotent.

---

## 3. A sync is stuck

### Symptom: state `running`, nothing moving

The process died holding the run. `heartbeat_at` will be stale.

`reapStaleSyncs` closes these as `partial`. The cursor is untouched, so the next
run resumes at the last confirmed point. **Never reset the cursor to force a
re-read** unless you have a specific reason — re-ingestion is safe but pointless,
and it burns Exact's minute budget.

### Symptom: state `failed`, `consecutive_failures` climbing

```sql
SELECT system, resource, cursor, consecutive_failures, last_success_at
  FROM sync_cursors WHERE tenant_id = '...';
```

Above 5 consecutive failures we stop retrying. That is deliberate: hammering a
revoked token produces no data and one blocked account.

Check `sync_runs.error_detail` for the last cause, then run the connector health
check. If it reports `needsReconnect`, the customer must re-authorise — no amount
of retrying fixes it.

### Symptom: records arrive but nothing reconciles

Check `records_rejected` on the sync run. Rejected records are normalisation
failures — an unknown Mollie payment status, an unreadable amount, a missing
date. They are counted, not hidden. The reasons are in the sync run.

---

## 4. A payout will not reconcile

### `PAYOUT_UNBALANCED`

The lines do not sum to the amount paid out. **This is an ingestion fault, not a
bookkeeping exception.** There is nothing for the customer to decide.

Almost always one of:

- a page of refunds or chargebacks was not fetched (check `pages_fetched`);
- a Mollie cost type we do not yet parse (check `settlement.periods` in the
  `raw` column against the fee lines we produced);
- a record was rejected during normalisation.

The adapter deliberately does **not** invent a balancing entry. If it did, this
exception would never fire and a missing page of refunds would be silently booked
as "adjustment". Fix the ingestion, re-sync, re-reconcile.

### `MULTIPLE_CANDIDATES`

Several outstanding items match equally well. The engine refuses to guess. A
human picks. Consider setting a `reference_pattern` in
`reconciliation_settings` so order numbers can be extracted from the payment
description — but keep it strict. A loose pattern creates false links, and a
false link is quieter and worse than no link.

### `PAYMENT_WITHOUT_OPEN_ITEM`

No outstanding item matches. Either the invoice does not exist yet in Exact
(re-sync open items) or the payment carries no recognisable reference. The
latter is the open question OQ-P0-SHOPIFY-MOLLIE-REFERENCE and is expected to be
common until a commerce connector supplies order numbers.

---

## 5. Rate limits

**Exact Online** — hard 60 calls/minute. `WindowThrottle` paces proactively and
reads `X-RateLimit-Minutely-*`. If you see 429s anyway, something is fetching
outside the throttle. Reduce `pagesPerSync`.

**Mollie** — dynamic per-merchant limits, separate read and write buckets. There
is no fixed number and none is hardcoded. `MollieThrottle` reads the `RateLimit`
header (`r`, `t`, `mollie-burst`) and paces from it. When the headers are absent
— Mollie is still rolling this out — it falls back to a conservative fixed rate.
Seeing steady 429s with no headers means the fallback is too fast for that
account; lower `fallbackRequestsPerSecond`.

**Shopify** — a **cost budget**, not a request count, and that difference is the
whole thing. There is no requests-per-second number in the connector and there
must not be one: Shopify prices per field, the bucket refills at a rate that
differs per plan (100/s standard, 2,000/s Commerce Components), and every
response carries the live balance in `extensions.cost.throttleStatus`.
`ShopifyCostThrottle` reads that balance, keeps a 50-point reserve and sleeps
exactly as long as the next query needs.

Two symptoms worth telling apart:

- **`THROTTLED` with HTTP 200.** GraphQL puts errors in the body, so this is not
  a 429. It is translated to a retryable `rate_limit` error and the throttle
  recomputes from the measurement it just took. Seeing it repeatedly means
  something is calling outside the throttle, or the shop runs other apps that
  share the budget — raise the reserve, do not add a fixed delay.
- **A single query refused outright.** The 1,000-point-per-query ceiling is a
  refusal, not a throttle, and waiting does not help. It means a connection asked
  for too many nodes; the connector caps at `first: 100` and a test pins that.

---

## 6. Approvals that will not execute

An approved proposal that never books almost always failed **revalidation**, and
that is the system working correctly.

`GET /api/reconciliation/executions/:id/trace` → status `revalidation_failed`,
with one of:

| Code | Meaning |
|---|---|
| `STATE_CHANGED_REQUIRES_REVIEW` | the outstanding amount changed between proposal and approval |
| `SUBJECT_GONE` | the item was manually settled or deleted |
| `CONNECTION_UNAVAILABLE` | we could not read the current state — so we did not book |

The first two mean the world moved; re-run reconciliation to generate a fresh
proposal against current reality. The third means fix connectivity, then re-run.

Do not "force" an execution past a failed revalidation. Booking a stale proposal
is the specific failure this layer exists to prevent.

---

## 7. Suspected double booking

1. `GET /api/reconciliation/executions/:id/trace`, check for `divergent`.
2. In Exact, search bank entry lines for `SL-<first 16 chars of idempotency key>`.
3. Two lines with the same stamp = confirmed double booking.
4. Correct manually in Exact. Record it in the audit log with a note.
5. **Then find out how.** The unique index on
   `(tenant_id, idempotency_key)` should make this impossible. If it happened,
   either the key differed (different amount — check whether that was legitimate)
   or something wrote outside the guarded path. The latter is a serious bug and
   worth a full trace review.

---

## 8. Escalation

Stop and get a second pair of eyes before:

- manually editing anything in `financial_executions`;
- resetting a sync cursor backwards on a tenant with live bookings;
- retrying anything that read back as `divergent`;
- disabling `supervised_mode` for a customer.

The last one is worth spelling out: supervised mode is the difference between
"a proposal was wrong" and "money moved incorrectly". It defaults to on, and it
should stay on until a measured period shows the proposals are right.
