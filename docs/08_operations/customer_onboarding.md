---
title: Customer Onboarding
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Customer Onboarding

**No customer has ever been onboarded.** This is a plan and a measurement
instrument. The most important output of pilot 1 is **how many hours this
actually takes** (ASM-010).

## Reality check on time-to-value

The archived plan promised "your first automation running within 30 days" and the
go-to-market audit targeted "under ten minutes, no human".

**Neither is achievable for this product.** Exact Online allows 5,000 API calls
per administration per day (SRC-007), so importing a year of history for a busy
shop takes **days to weeks** ([HIGH-03](../00_meta/audit.md)).

Say so plainly. A customer told "two weeks for full history, first live
reconciliation tomorrow" is satisfied. A customer promised ten minutes concludes
the product is broken on day two.

## Stages

### 1. Qualification (30 min)
Confirm Shopify **and** Mollie **and** Exact Online. Confirm order volume. Identify
who the accountant is — they will be involved whether or not they are invited.

### 2. Kick-off (60 min)
Set expectations on timeline. Agree what "correct" means for this customer's
books. Identify the ledger accounts. **Sign the DPA** (OQ-P0-006).

### 3. Connect (30 min)
Three OAuth flows. Select the Exact administration. Verify all three report healthy.

### 4. Ledger mapping (60–120 min, with the accountant)
Revenue accounts, payment fees, VAT codes, rounding differences, payment
differences.

**This is the hard step.** It requires accounting judgement, not a form, and it is
the single biggest obstacle to self-service. Build a library of mappings by chart
of accounts — after three customers, patterns will be obvious.

### 5. Historical backfill (days to weeks, unattended)
Rate-aware, resumable, with visible progress. Reserve daily API headroom for live
traffic.

### 6. First reconciliation review (60 min)
Go through the exceptions together. **This is the moment of truth** — it either
demonstrates the product finds real problems, or it reveals the matching rules are
wrong. Expect to change rules after this session.

### 7. Handover (30 min)
Train the daily user (persona "Mo") on the approval queue. Show the accountant
(persona "Peter") the audit trail. Agree escalation.

### 8. Two-week check-in
Review match rate, exception volume, unresolved items. Record the baseline for ROI
honestly ([roi_engine.md](../03_product/roi_engine.md)).

## Estimated founder time

| Stage | Hours |
|---|---|
| Qualification, kick-off | 1.5 |
| Connect | 0.5 |
| Ledger mapping | 2 |
| Backfill supervision | 2 |
| First review | 1 |
| Handover | 0.5 |
| Check-in | 1 |
| **Total** | **~8.5 h** |

**Estimate. Measure the real figure.** If it turns out to be 20 hours, growth is
capped at one customer per fortnight and self-service becomes a prerequisite
rather than a later phase ([unit_economics.md](../09_finance/unit_economics.md)).

## What makes onboarding fail

Missing one of the three systems · the accountant not involved in ledger mapping ·
unrealistic timeline expectations · backfill starving live traffic · a match rate
so low the first review is embarrassing.
