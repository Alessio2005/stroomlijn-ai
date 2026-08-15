---
title: Positioning
status: draft
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Positioning

## Statement

> For Dutch webshops on Shopify, Mollie and Exact Online whose payouts never quite
> tie out to their orders, Stroomlijn reconciles automatically and puts every
> exception in one queue with an explanation — so the books are right, and you can
> prove why.

**Status: DRAFT.** Not tested on a single prospect. Rewrite after 10 discovery
calls.

## What we are actually competing against

Not Deloitte. Not Zapier. Not freelancers. Those were the comparisons in the
archived plans and they are wrong for this wedge.

The real alternatives are:

1. **A person doing it by hand** — the true incumbent, and it works well enough
   that many shops never look further.
2. **Existing App Store modules** — the Mollie reconciliation module and Shopify→Exact
   integrations already in the Exact Online App Store (SRC-014).
3. **Their accountant absorbing the mess** and billing for it.
4. **Doing nothing** and discovering the discrepancies at year-end.

## The differentiator, stated narrowly

Existing integrations **sync**. They move orders into Exact and stop. When
something doesn't match — a payout containing 43 orders minus fees minus a
refund, a chargeback, a partial refund, a currency difference — they either fail
silently or dump it on the user with no context.

Stroomlijn's claim is about **the exceptions, not the happy path**:

- Every match states its reason and evidence.
- Every non-match becomes a typed exception with a severity and a proposed resolution.
- Nothing is written to the ledger without policy approval, and risky writes need a human.
- Every action is auditable — who, what, when, why, on what evidence.

That is a narrower and more defensible claim than "we connect Shopify to Exact",
which is already occupied ([HIGH-05](../00_meta/audit.md)).

## Proof required before this can be said publicly

| Claim | Evidence needed | Have it? |
|---|---|---|
| "Reconciles automatically" | Measured match rate on real data | No — ASM-009 |
| "Every exception explained" | Working exception engine | No — not built |
| "Auditable" | Audit trail over financial actions | Partly — audit log exists, financial actions don't |
| "Saves X hours" | Measured baseline at a real customer | **No** — [HIGH-04](../00_meta/audit.md) |

Until the right-hand column changes, the website must not carry quantified claims.

## Messaging that must be removed

| Current copy | Problem |
|---|---|
| "AVG & EU AI Act: geregeld" | Nothing is arranged. No DPIA, no DPA, no entity. |
| "Errors down 90%+" | No measurement, no customer. |
| "5–20 hours per week saved" | Same. |
| Case studies on `cases.html` | Describe customers that do not exist. |
| "Within 30 days your first automation runs" | Cannot be honoured — Exact's daily API cap makes a full historical backfill take weeks ([HIGH-03](../00_meta/audit.md)). |
