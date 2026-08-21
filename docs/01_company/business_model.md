---
title: Business Model
status: active
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Business Model

Canonical prices live in [pricing_strategy.md](../02_strategy/pricing_strategy.md). This document
explains the *shape* of the model, not the numbers.

## How money is made

**Recurring subscription + metered usage**, sold direct, with a one-off
implementation fee.

```
Implementation fee (one-off)   →  covers onboarding labour, filters tyre-kickers
+ Monthly subscription          →  the business
+ Metered overage               →  scales with the customer's growth
```

## Why this shape

- **Subscription** — the work is continuous. Reconciliation happens every day, so
  a project fee would misprice it.
- **Implementation fee** — onboarding requires real hours (connector setup,
  historical backfill, ledger mapping). Free onboarding at €750/month means the
  first three months are unprofitable, and customers who pay nothing up front do
  not adopt.
- **Metered** — a shop doing 300 orders/month and one doing 15,000 impose very
  different costs (Exact's per-administration daily cap is the binding
  constraint, SRC-007). Flat pricing would misprice both ends.

## Cost structure

| Cost | Behaviour | Notes |
|---|---|---|
| Hosting | Near-fixed, low | One VPS covers early tenants |
| PostgreSQL / Redis | Near-fixed | Grows with data, not customers |
| Exact/Shopify/Mollie API | Free | The cost is rate limits, not euros |
| LLM inference | Variable | Only exception classification and summaries; small |
| Stripe fees | ~2–3% of revenue + Billing | |
| Postmark / mail | Negligible | |
| Sentry, monitoring | Fixed, low | |
| **Founder time** | **The real cost** | Onboarding and support dominate. Unmeasured (ASM-010) |

The marginal infrastructure cost of one more tenant is cents. The marginal *time*
cost is hours. Until that is measured, unit economics are modelled, not known
([unit_economics.md](../09_finance/unit_economics.md)).

## What is deliberately excluded

- **Hourly consultancy.** Sells the founder's time, does not compound.
- **Revenue share on transaction volume.** Attractive but makes Stroomlijn look
  like a payment intermediary — a regulatory conversation we do not want.
- **Free tier.** Support cost per free user is not zero, and the ICP is a
  business with real money at stake, not a hobbyist.

## Model risks

1. **€750 may be far above what this segment pays** for something adjacent to a
   €100 App Store module (ASM-002, [HIGH-05](../00_meta/audit.md)).
2. **"Executions" may be an incomprehensible billing unit** for a webshop owner
   who counts orders (ASM-012).
3. **Implementation fees are agency revenue in SaaS clothing.** Useful early;
   watch that they do not become the actual business by accident.
