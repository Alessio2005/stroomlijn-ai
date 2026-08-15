---
title: Pricing (SUPERSEDED)
status: SUPERSEDED
owner: founder
last_updated: 2026-08-12
source_of_truth: false
superseded_by: pricing_strategy.md
confidence: UNVALIDATED
---

# Pricing — SUPERSEDED 2026-08-12

> ## ⚠ DO NOT QUOTE THE PRICES BELOW
>
> **Canonical pricing is now
> [pricing_strategy.md](pricing_strategy.md): €99 / €199 / €399 per month,
> priced per order.**
>
> DEC-002 (€750 / €1,500 / €2,500) was **retired on 2026-08-12** — see
> [pricing_decisions.md](../00_meta/pricing_decisions.md). It failed two of five
> pricing guardrails on verified evidence:
>
> - **Market:** ZioSync charges €9.95/month and xCore €21–€65/month for
>   Mollie→Exact Online reconciliation — the same headline job (SRC-026,
>   SRC-027). €750 was 11–75× the incumbent price.
> - **Customer:** the hard, billed bookkeeping cost displaced is €228–€585/month
>   (SRC-033). €750 sat *above the value it removed*, which no positioning can fix.
>
> The billing unit also changed from **executions** to **orders** (ASM-012 — a
> merchant cannot predict "executions").
>
> **Still to change in code and on the site:**
> `infra/db/migrations/004_billing.sql` and `stroomlijn-website/*.html` still
> contain the retired prices. Until they are updated, the code and this
> knowledge base disagree — and per the repository's own rule, that is a
> defect, not a difference of opinion.

---

## Retained below for history only

The prices in this section are **not current** and must not be published,
quoted, or used in any financial model.

## Retired prices (DEC-002, retired 2026-08-12)

All excluding VAT. Implemented in `infra/db/migrations/004_billing.sql` and
published on the marketing site.

| | Starter | Groei | Schaal |
|---|---|---|---|
| Per month | ~~€750~~ | ~~€1,500~~ | ~~€2,500~~ |
| Included executions | 2,000 | 10,000 | 40,000 |
| Overage per execution | €0.05 | €0.04 | €0.03 |
| Max workflows | 5 | 25 | unlimited |
| Max users | 3 | 10 | unlimited |
| Connections | 1 | unlimited | unlimited |
| 2FA enforcement | — | ✓ | ✓ |
| Support | email | email + phone | priority + quarterly review |

**Also sold:** implementation fee €1,500 (one-off) · workshop €1,200 per half-day.

## Status of these numbers

**ASSUMPTION (ASM-002), not a validated price.** Zero customers have paid
anything. €750/month is €9,000/year, against an Exact App Store module at roughly
€100 one-off (SRC-014). That gap has to be justified by exception handling and
auditability, and that justification is untested.

## How we got here

| Source | Proposed | Outcome |
|---|---|---|
| Business plan (Jul 2026) | Projects €3,500–15,000; subscription €750–2,500/mo | Agency model — superseded by DEC-001 |
| Go-to-market audit (Aug 6) | €249 / €649 / €1,499 | **Rejected** |
| Shipped (Aug 9) | €750 / €1,500 / €2,500 | **Canonical** |

Note that what shipped is roughly **3× the recommendation**. Deliberate or not,
it is now the tested hypothesis.

## Design rationale

**Why not under €200/month.** One 15-minute support email per month at €99 is 10%
of revenue. The ICP is a business with real money moving, not a price shopper.

**Why an implementation fee.** Onboarding is genuinely expensive — connector
setup, ledger mapping, historical backfill that runs for days against Exact's
rate limits. It also filters out people who will never adopt.

**Why overage instead of a hard cap.** Cutting off reconciliation mid-month means
the customer's books stop. Warn at 80%, let it run, invoice the difference.

**Why not per-order pricing — and why that may be wrong.** Executions are what the
platform meters today. But a webshop owner counts *orders*, not executions, and an
overage line they cannot predict damages trust. Switching the meter to orders
would be revenue-neutral and far more comprehensible. **Open: ASM-012, OQ-P1-002.**

## Billing mechanics

Stripe Billing. Two Stripe prices per plan: fixed + metered.

Usage is **not** billed from the `executions` table — that table mutates. A daily
rollup writes to `usage_daily`, which is frozen (`frozen_at`) before invoicing.
This is the difference between an invoice you can defend and one you cannot.

Enforcement happens at ingress, not at rollup: a Redis counter checked before a
webhook is accepted. Soft limits warn; hard limits return 429 with a clear message
and an email. Never fail silently — the customer will think the platform is broken.

## Things not yet decided

- **Trial.** 14 days without a card is the obvious default; not implemented, not decided.
- **Annual prepay discount.** Would help cash flow. Not offered.
- **Accountant/partner pricing.** Blocked on DEC-012.
- **Price for a second administration** under one tenant. Exact's rate limits are
  per administration, so cost scales — pricing does not reflect this yet.

## Revisit triggers

- Five discovery calls object to €750 → the price is wrong or the value is unclear.
- The first three deals close only with a discount → list price is fiction.
- Overage exceeds ~30% of a customer's bill → the plan ladder is mis-shaped.
