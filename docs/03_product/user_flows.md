---
title: User Flows
status: draft
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# User Flows

## Flow 1 — Onboarding (target state; today this is manual)

```
Register  →  verify email  →  create tenant
   ↓
Connect Shopify (OAuth)  →  Connect Mollie (OAuth)  →  Connect Exact (OAuth + choose administration)
   ↓
Map ledger accounts (revenue, fees, VAT, rounding)     ← requires the accountant
   ↓
Start historical backfill  →  progress shown, runs for days
   ↓
First reconciliation report: "N matched, M exceptions"
```

**Honesty about time-to-value.** The marketing promise of "within 30 days" and any
"under ten minutes" onboarding target cannot both be true. Exact allows 5,000 API
calls per administration per day (SRC-007), so a year of history for a busy shop
takes **days to weeks**. The onboarding UX must state this plainly and show
progress, rather than implying instant results and then appearing broken.

**Ledger mapping is the hidden hard step.** It requires accounting judgement, not
a form. Expect it to need the accountant (persona "Peter") in the room. This is
the step that determines whether self-service is ever possible.

## Flow 2 — Daily reconciliation (no human involved)

```
Shopify webhook / Mollie webhook  →  verify signature  →  persist raw  →  dedupe  →  enqueue  →  202
                                                                                        ↓
                       normalise → match → matched & low risk → policy → write to Exact → verify → audit → metric
                                        └→ not matched or risky → exception → approval queue → notify
```

## Flow 3 — Resolving an exception (the core daily interaction)

```
Mo opens the queue
   ↓
Sees: "Payout #12842 does not balance — €47.31 unaccounted"
   ↓
Reads: what happened · why it is unusual · what Stroomlijn proposes ·
       the evidence · what changes on approval · the risk
   ↓
APPROVE ─→ revalidate current state ─→ execute ─→ verify ─→ audit
REJECT  ─→ record reason ─→ close
EDIT    ─→ adjust proposal ─→ re-validate ─→ approve
DEFER   ─→ snooze with a reason
RETRY   ─→ re-run after a connector error
```

**Never** approve → blind execution of a stored payload. State moves between
proposal and approval (PR-6.6).

## Flow 4 — Month-end (the accountant's flow)

```
Peter logs in with the ACCOUNTANT role
   ↓
Period overview: matched / exceptions / manual interventions
   ↓
Opens the audit trail, filters by period
   ↓
Exports evidence for the file
```

This flow is what makes the product acceptable to the person who can veto it.

## Flow 5 — Something breaks

```
Connector health check fails  →  connection state → AUTH_FAILED
   ↓
Email to the tenant admin: what broke, what it means, what to do
   ↓
Syncs pause (they do not silently fail)
   ↓
Reconnect via OAuth  →  resume from the stored cursor  →  no gap, no duplicates
```

**Resume-from-cursor without duplication is a hard requirement**, not a nicety.
It is the difference between a trustworthy system and one the accountant bans.
