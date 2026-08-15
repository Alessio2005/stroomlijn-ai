---
title: ROI Engine
status: active
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# ROI Engine

## What exists today

`workflows.minutes_saved_per_run` and `workflows.hourly_rate_eur` are static,
tenant-configured numbers. The daily rollup computes:

```
minutes_saved = Σ (successful executions × minutes_saved_per_run)
value         = minutes_saved / 60 × hourly_rate_eur
```

This is stored in `usage_daily.minutes_saved` and surfaced in the dashboard.

## The problem

The formula is transparent and correctly implemented. **The inputs are guesses,
and the UI does not say so** ([HIGH-04](../00_meta/audit.md)).

If a tenant enters "8 minutes saved per run" and the workflow runs 4,000 times,
the dashboard reports 533 hours saved — a number with three significant figures
built on a number someone typed into a form. Show that to an accountant once and
credibility is gone.

The archived engineering roadmap is explicit: a baseline must be **measured or
explicitly marked as an estimate**. It is currently neither.

## Required changes

| # | Change |
|---|---|
| ROI-1 | Every ROI figure in the UI is labelled with its basis: `estimated` or `measured` |
| ROI-2 | The formula and its inputs are visible on hover/click — no unexplained euro figures |
| ROI-3 | Default `minutes_saved_per_run` to **0**, not a flattering guess. A zero that becomes real is better than a fiction that shrinks |
| ROI-4 | Offer a baseline measurement during onboarding: "how long does reconciling one payout take you today?" — recorded with a date and who said it |
| ROI-5 | Report measurable facts prominently and estimates quietly |

## What can be measured honestly, with no guessing

These are facts the system observes, and they are more persuasive than a
derived euro figure:

| Metric | Source |
|---|---|
| Transactions processed | count |
| Automatically matched | count and % |
| Exceptions created / resolved | count |
| Approvals required | count |
| Average time to resolve an exception | timestamps |
| Discrepancies found before month-end | count |
| Duplicate bookings prevented | idempotency hits |
| Days between transaction and booking | timestamps |

**"We found 3 discrepancies totalling €412 that you would have discovered in
March"** is worth more than **"we saved you 31.5 hours"**, because the first is
verifiable and the second is arithmetic on an assumption.

## The formula, when used

```
hours_saved       = automated_items × baseline_minutes_per_item / 60
labour_value      = hours_saved × loaded_hourly_cost
net_monthly_value = labour_value + avoided_error_cost + avoided_delay_cost − Stroomlijn_fee
ROI %             = net_monthly_value / Stroomlijn_fee × 100
```

Every term must have a stated source. `avoided_error_cost` and
`avoided_delay_cost` are **not** to be populated with guesses — leave them at zero
until real incidents are recorded.

## Marketing consequence

The website currently claims "errors down 90%+" and "5–20 hours per week saved"
with zero customers. Those claims must be removed or qualified until a pilot
produces measured figures ([positioning.md](../02_strategy/positioning.md#messaging-that-must-be-removed)).
