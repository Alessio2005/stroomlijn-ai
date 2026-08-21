---
title: Unit Economics
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Unit Economics

**Modelled, not measured.** No customer has ever been served. Every number here is
replaced by a real one after pilot 1.

## Per customer, per month

```
Revenue (blended ARPU)                    €1,300
− infrastructure share                    €10
− support (assumed 2 h × €75)             €150
− payment processing (~2.5%)              €33
− AI inference                            €0      (none integrated)
− customer-specific costs                 €0
= contribution margin                     €1,107     (85%)
```

The dominant cost is **founder time**, and it is the one number nobody has.

## Scaling — where the architecture breaks

| Customers | Infra €/mo | Support h/wk | Onboarding h/mo | Breaks? |
|---|---|---|---|---|
| 1 | 55 | 1 | 16 | No |
| 10 | 80 | 5 | 16 | **Founder time.** Onboarding one customer/month consumes half a week |
| 50 | 150 | 25 | 16 | **Support.** 25 h/week is more than half the founder's capacity. Needs a hire or self-service |
| 100 | 300 | 50 | — | **In-process execution (MED-01).** No queue, no workers. Also needs 1–2 support staff |
| 500 | 800 | — | — | **Exact rate limits per administration**; needs a real queue and worker fleet |
| 1,000 | 1,500 | — | — | Single-node Postgres; needs read replicas and partitioning |

### The honest reading

**The architecture does not break first — the founder does, at roughly 20–30
customers.** Infrastructure is trivial to €1,000+/month of revenue per €100 of
cost. Every scaling conversation should be about support and onboarding hours,
not servers.

## The two numbers to measure in pilot 1

1. **Onboarding hours per customer.** If >16 h, growth is capped at one customer
   per fortnight and self-service moves from "phase 2" to "prerequisite".
2. **Support hours per customer per month.** If >2 h, the 85% contribution margin
   is fiction. At 8 h/month the contribution margin is roughly €700 and the
   business is a service company.

Track both from day one. A simple hours field per tenant is enough.

## Cost per execution

At €0.03–0.05 overage, an execution must cost well under a cent. Today it costs
approximately nothing — the work is a database write and an HTTP call.

**The real constraint is not cost, it is rate limits.** Exact allows 5,000 calls
per administration per day (SRC-007). That is a hard ceiling on volume per
customer regardless of what they pay, and pricing does not currently reflect it
([pricing_strategy.md](../02_strategy/pricing_strategy.md) — a customer with three administrations
costs three times as much to serve and pays the same).

## CAC

Unknown. Modelled at ~20 founder-hours per customer (≈€1,500 notional). Payback
would be 1.4 months — excellent if true.

**Measure it:** hours from first contact to signed, for every one of the first ten.

## What makes these economics good or bad

| Lever | Effect |
|---|---|
| **Match rate** | Highest leverage. Every point reduces exceptions, support and onboarding friction |
| Onboarding automation | Removes the growth cap |
| Ledger-mapping templates per chart of accounts | Cuts the hardest onboarding step |
| Plan mix | Moving customers from Starter to Groei nearly doubles ARPU at almost no extra cost |
| Multiple administrations | Currently free to the customer, costly to serve — a pricing gap |
