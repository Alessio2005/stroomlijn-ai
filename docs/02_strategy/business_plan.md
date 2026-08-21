---
title: Business Plan — summary
status: active
owner: founder
last_updated: 2026-08-18
source_of_truth: false
---

# Business Plan

> **Not a source of truth.** A one-page synthesis with links to the canonical
> documents. This exists so a reader can orient quickly; every number lives
> elsewhere. The previous 25-page plan is deleted (recoverable in git) because it
> described a different company ([document_inventory.md](../00_meta/document_inventory.md)).

## In one paragraph

Stroomlijn AI sells automated financial reconciliation to Dutch webshops running
Shopify, Mollie and Exact Online. Orders, payments, payouts and refunds are
normalised and matched deterministically; whatever doesn't match becomes an
explained exception in an approval queue; approved actions are written to the
ledger under policy control with a full audit trail. Sold as a subscription from
€750/month. Currently: no customers, no revenue, nothing deployed.

| Topic | Canonical document |
|---|---|
| What we sell and to whom | [icp.md](icp.md), [positioning.md](positioning.md) |
| Market size and its uncertainty | [market_analysis.md](market_analysis.md) |
| Who else does this | [competitive_analysis.md](competitive_analysis.md) |
| Prices | [pricing_strategy.md](pricing_strategy.md) |
| How we reach customers | [go_to_market.md](go_to_market.md) |
| Numbers | [09_finance/financial_model.md](../09_finance/financial_model.md) |
| What we build, in what order | [11_roadmap/master_roadmap.md](../11_roadmap/master_roadmap.md) |
| What has to be true | [00_meta/assumptions.md](../00_meta/assumptions.md) |
| What is wrong or unknown | [00_meta/audit.md](../00_meta/audit.md) |

## The three things that decide whether this works

1. **Does anyone pay?** Zero evidence either way (ASM-002, OQ-P0-003). Everything
   else is downstream of this.
2. **Is the market big enough?** Plausibly hundreds of businesses, not thousands
   ([market_analysis.md](market_analysis.md)). If so, this is a good small
   business, not a venture-scale one — a fine outcome, but it should be chosen
   deliberately.
3. **Can the exceptions actually be solved automatically?** If the deterministic
   match rate is under ~70%, the product is a manual queue with extra steps
   (ASM-009).

## What changed versus the archived plan

| Then | Now | Why |
|---|---|---|
| AI implementation agency for all NL SMEs | SaaS for Shopify+Mollie+Exact webshops | DEC-001 |
| Quickscans, projects, workshops | Subscription + usage | DEC-002 |
| €165k → €865k over 3 years | Rebuilt from the SaaS model, all figures marked as assumptions | [CRIT-04](../00_meta/audit.md) |
| TAM 1.1–1.5M businesses | Beachhead ~60–300 businesses, bottom-up, unverified | [CRIT-03](../00_meta/audit.md#crit-03) |
| Break-even month 9 | No break-even date claimed — there is no revenue evidence to date one from | Honesty |
