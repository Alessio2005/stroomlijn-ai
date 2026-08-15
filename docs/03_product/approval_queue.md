---
title: Approval Queue
status: draft
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# Approval Queue

The approval queue is not a feature of the product. For persona "Peter" (the
accountant who can veto the purchase) **it is the product**. It is the reason a
financial automation is allowed to touch a ledger at all.

## Current state vs. required state

| | Today | Required |
|---|---|---|
| Table | `approvals` exists (migration 001) | Same, extended |
| Content | `title`, `description`, free-form `payload` | Typed action, amount, risk level, policy version, evidence |
| Trigger | An n8n `Wait` node pauses and stores a `resume_url` | An `Action` in state `APPROVAL_REQUIRED` |
| On approve | HTTP GET the stored resume URL | Revalidate current state → execute → verify → audit |
| Expiry | `expires_at` column, **nothing sets it** (MED-04) | A job expires them and notifies |
| Financial context | None — no amount, no currency, no target | Required |

**Consequence:** the existing approvals table cannot carry a financial approval.
It resumes a paused workflow. That is a different thing, and it must not be
retrofitted by adding fields to a free-form JSON payload.

## What each item must show

In this order, because it is the order a human decides in:

1. **What happened** — "Mollie payout `stl_8Fj2` of €12,483.19 does not balance."
2. **Why it is unusual** — "€47.31 unaccounted after 43 payments, €181.22 fees and 2 refunds."
3. **What Stroomlijn proposes** — "Book €47.31 to 4810 Payment differences."
4. **The evidence** — the settlement lines, matched orders, fee lines, the arithmetic.
5. **What changes if approved** — the exact ledger entry that will be created in Exact.
6. **The risk** — amount, reversibility, whether it affects a closed period.

If a screen cannot answer all six, the exception is not ready to be shown.

## Actions

| Action | Behaviour |
|---|---|
| `APPROVE` | Revalidate → execute → verify → audit. **Never replay a stale payload** |
| `REJECT` | Record actor + reason. No write. Exception closes as `DISMISSED` |
| `EDIT` | Adjust the proposal (e.g. a different ledger account) → revalidate → approve |
| `DEFER` | Snooze with a reason and a date |
| `RETRY` | Re-run after a transient connector error |

## Rules

- Permission `approvals.execute`, enforced server-side. Hiding a button is not security.
- **Bulk approval only for identical, low-risk items.** Never HIGH or CRITICAL — bulk
  approval of financial writes is how large mistakes happen quickly.
- Approvals expire (default 14 days, configurable), and expiry is enforced by a job.
- Every decision is audited with actor, timestamp, reason and policy version.
- An expired or revalidation-failed approval must be re-proposed, never silently executed.

## Notifications

Email on: a new HIGH/CRITICAL exception; anything waiting more than 48 hours; a
connection failure blocking reconciliation.

Not on every exception — a queue that emails constantly gets filtered, and then the
important one is missed too.

## Open questions

- Should the accountant be able to approve on the customer's behalf, or only advise? (Affects the `ACCOUNTANT` role.)
- Is a daily digest better than a dashboard for this buyer? (OQ-P2-002)
- What is the right expiry period? 14 days is a guess.
