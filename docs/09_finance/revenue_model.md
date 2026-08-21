---
title: Revenue Model
status: active
owner: founder
last_updated: 2026-08-18
source_of_truth: true
---

# Revenue Model

Prices: [pricing_strategy.md](../02_strategy/pricing_strategy.md). Projections:
[financial_model.md](financial_model.md).

## Streams

| Stream | Type | Share of a mature business (target) |
|---|---|---|
| Subscription | Recurring | ~80% |
| Metered overage | Recurring, variable | ~10% |
| Implementation fee | One-off | ~10% |
| Workshops | One-off | ~0% — deprecated leftover from the agency model |

## MRR and ARR

```
MRR = Σ (plan price + trailing-month overage)
ARR = MRR × 12
```

Rules that keep the numbers honest:

- Implementation fees are **not** MRR. They are one-off revenue. Mixing them
  flatters growth and is the most common way early SaaS numbers mislead.
- Overage counts toward MRR only on **frozen** usage days
  ([database.md](../04_technical/database.md)).
- A trialling tenant is not MRR.

## Recognition

Subscriptions accrue monthly over the period served, not on invoice. Implementation
fees are recognised on delivery. This matters the first time an accountant looks
at the books — which, given the ICP, will be early.

## Expansion and contraction

Expansion: plan upgrade as order volume grows (the natural path — a growing
webshop grows into the next tier); additional administrations; future additional
system combinations.

Contraction: downgrade; churn. **Net revenue retention is the number to watch**
once there are ten customers. Above 100% means the base grows without new sales;
that is what makes a small market viable.

## The strategic point about a small market

With a beachhead of ~60–300 businesses
([market_analysis.md](../02_strategy/market_analysis.md)), new-logo growth runs out
quickly. Revenue durability then comes from:

1. **Retention** — churn is fatal in a small market; every lost customer is a
   meaningful percentage of the total.
2. **Expansion within the account** — more volume, more administrations, more
   workflows.
3. **New system combinations** — each one is effectively a new market.

That ordering should drive the roadmap once the first pilots land.

## Not doing

Per-transaction revenue share (looks like payment intermediation — a regulatory
conversation to avoid) · hourly consultancy · reselling third-party software ·
freemium.
