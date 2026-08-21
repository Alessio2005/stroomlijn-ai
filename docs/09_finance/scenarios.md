---
title: Scenarios
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Scenarios

Numbers: [financial_model.md](financial_model.md). This is about **what each
outcome means and what to do about it** — which the archived ±30% table did not
address.

The scenarios are driven by the answer to one question: **does the reconciliation
wedge convert?**

## A — The wedge fails (probability: real, unquantified)

**Signal:** fewer than 3 of 10 discovery conversations recognise the problem as
painful, or fewer than 2 of 5 pilot offers are accepted.

**Meaning:** either the pain is absorbed elsewhere (the accountant handles it and
nobody notices), or existing App Store modules are good enough (SRC-014).

**Action:** stop building. Options — re-pick the wedge using what has been learned
from real conversations; pivot to the segment where pain does show up; or wind
down cleanly. **The platform retains value in any of these** because it is
vertical-agnostic.

**Cost of finding out: two weeks and no code.** This is why discovery precedes the
Shopify connector.

## B — The wedge works, market is small (most likely good case)

**Signal:** pilots convert; the beachhead proves to be a few hundred businesses.

**Meaning:** a real business of €300k–700k ARR with one to three people. Highly
profitable, not venture-scale.

**Action:** accept it deliberately rather than by drift. Optimise for retention and
expansion over new-logo acquisition
([revenue_model.md](revenue_model.md)). Bootstrap. Do not raise — the growth
expectations would not be satisfiable.

## C — The wedge works and expands

**Signal:** the reconciliation core proves portable, and a second combination
(WooCommerce+Mollie+Exact, or Shopify+Mollie+Moneybird) works with modest effort.

**Meaning:** each combination multiplies the addressable market. Existing frozen
connectors become assets rather than debt.

**Action:** build the second combination only after the first is boring. Prove the
canonical model really is provider-agnostic — if adding a combination requires
touching the matching engine, the abstraction is wrong and expansion will not scale.

## D — The accountant channel works

**Signal:** an accountancy practice actively introduces clients (HYP-002).

**Meaning:** distribution solved; the constraint moves to onboarding capacity.

**Action:** self-service onboarding and multi-tenant accountant views become the
top priority, ahead of features. Note this needs delegated cross-tenant access,
which does not exist ([authorization.md](../04_technical/authorization.md)).

## E — A platform removes the problem

**Signal:** Exact ships native Mollie reconciliation, or Shopify ships Dutch
bookkeeping integration.

**Meaning:** the wedge closes. Not controllable.

**Action:** monitor quarterly. Mitigation is depth (exceptions, audit, VAT
correctness) rather than breadth — the thing a platform vendor is least likely to
build well. This is a real risk and is not currently on any risk register but
this one.

## What to watch

| Indicator | Tells you |
|---|---|
| Discovery recognition rate | Scenario A vs. the rest |
| Pilot conversion | ASM-002 |
| Beachhead size (OQ-P0-002) | B vs. C |
| Match rate on real data | Whether the product works at all |
| Onboarding hours | Whether growth is capacity-capped |
| Exact/Shopify roadmap announcements | Scenario E |
