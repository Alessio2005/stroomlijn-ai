---
title: Financial Model
status: draft
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Financial Model

> **Prices in this model are the RETIRED DEC-002 tiers (EUR 750 / 1,500 / 2,500).**
> They are kept so the model's arithmetic stays readable, not because they are
> current. The live figures are in [pricing_strategy.md](../02_strategy/pricing_strategy.md); every
> revenue line below is wrong by that difference until this model is rebuilt.

> **Zero customers. Zero revenue.** Every figure below is a *model*, not a
> forecast. The archived plan's €165k → €865k projection was built from agency
> line items that are no longer the business ([CRIT-04](../00_meta/audit.md)), and
> contained no churn, no CAC derivation and no LTV basis. This rebuilds it from
> the actual pricing with every assumption named and individually falsifiable.

## Inputs

| Input | Value | Basis |
|---|---|---|
| Starter / Groei / Schaal | €750 / €1,500 / €2,500 per month | DEC-002 — **assumption**, never paid |
| Implementation fee | €1,500 one-off | Assumption |
| Plan mix | 50 / 35 / 15 | **Guess** |
| Blended ARPU | **€1,275/month** | Derived: 0.50×750 + 0.35×1,500 + 0.15×2,500. Rounded to €1,300 below |
| Gross margin | ~90% | Infrastructure ≈ €10/tenant/month; excludes founder time |
| Monthly churn | **2%** | **Guess.** No basis. See sensitivity below |
| Sales cycle | 2–3 months | Guess — B2B SME with an accountant gatekeeper |
| Conversion, qualified conversation → customer | 15% | Guess |
| Founder capacity | ~45 h/week | [growth_strategy.md](../02_strategy/growth_strategy.md) |
| Infrastructure | €55–110/month total | [infrastructure.md](../04_technical/infrastructure.md) |

**Six of these eleven are guesses.** That is the honest state of a pre-revenue
company; the error was previously presenting them as forecasts.

## Scenarios

Driven by the only variable that matters at this stage — **how many customers pay** —
rather than by scaling a top line by ±30%.

### Pessimistic — the wedge does not convert

| | Y1 | Y2 |
|---|---|---|
| Customers (end of year) | 2 | 3 |
| ARR | €31k | €47k |
| Cash cost | €30k–50k | €30k–50k |
| Result | Roughly break-even on cash, **not a viable business** | Decision point |

**Trigger:** fewer than 3 paid pilots after 10 discovery calls. **Action:** the
wedge thesis is wrong. Re-pick, or stop.

### Base — the wedge works, growth is manual

| | Y1 | Y2 | Y3 |
|---|---|---|---|
| Customers (end of year) | 6 | 18 | 40 |
| Blended ARPU | €1,300 | €1,300 | €1,400 |
| ARR | €94k | €281k | €672k |
| Implementation revenue | €9k | €18k | €33k |
| Gross margin | ~90% | ~90% | ~88% |
| Headcount | 1 | 1–2 | 2–3 |
| Result before founder salary | ~€60k | ~€150k | ~€300k |

This is the realistic good case: **a solid one-to-three-person business**, not a
venture outcome. Note it approaches the archived plan's year-3 revenue with a
completely different shape — recurring rather than project-based.

### Optimistic — the accountant channel works

| | Y1 | Y2 | Y3 |
|---|---|---|---|
| Customers | 8 | 35 | 90 |
| ARR | €125k | €546k | €1.5M |

**Requires HYP-002 to be true** — one accountancy practice introducing many
clients at once. Currently zero evidence.

### Constraint the optimistic case ignores

[market_analysis.md](../02_strategy/market_analysis.md) estimates the beachhead at
**~60–300 businesses**. Ninety customers would be **30% of the upper estimate and
more than the entire lower estimate** for one system combination. That is not
achievable.

> **The optimistic case is only reachable by widening beyond Shopify+Mollie+Exact.**
> Which means: either accept the base case, or plan a second system combination as
> a strategic requirement rather than a nice-to-have.

That conclusion is the single most useful output of this model.

## Unit economics — the arithmetic that matters

```
ARPU                              €1,300 / month
− infrastructure                  €10
− support (2 h × €75)             €150        ← the real cost
− payment fees (~2.5%)            €33
= contribution margin             €1,107 / month  (85%)
```

CAC is unknown. If acquiring a customer costs 20 founder-hours at a €75 notional
rate, CAC ≈ €1,500, giving a **payback of 1.4 months** — excellent, if the
assumptions hold.

At 2% monthly churn, average lifetime is 50 months and LTV ≈ €55,000. **Do not
quote that number.** With zero customers, churn is unknown, and LTV computed from
a guessed churn rate is arithmetic dressed as insight. At 5% monthly churn the
lifetime is 20 months and LTV ≈ €22,000 — the same model, a very different company.

## Costs

| | Y1 | Y2 | Y3 |
|---|---|---|---|
| Infrastructure | €1.2k | €2.5k | €5k |
| Software and tools | €2.4k | €4k | €6k |
| Legal, accounting, insurance | €4k | €6k | €9k |
| Marketing | €2k | €8k | €20k |
| Personnel (beyond founder) | €0 | €0–45k | €90–140k |
| **Total (excl. founder)** | **~€10k** | **~€20–65k** | **~€130–180k** |

Note €10k of year-1 cost against the archived plan's €151.6k. The difference is
that this model does not assume hires that the roadmap never planned.

## Funding

Cash need in year 1 is **low** — roughly €10k of hard costs plus living expenses.
The archived €25,000 requirement was sized for a services business with marketing
and branding spend.

**Bootstrapping is viable and probably correct.** Raising against a market of a
few hundred businesses would be difficult and would impose growth expectations the
market cannot support.

## What would change this model materially

| Event | Effect |
|---|---|
| First 3 pilots convert at list price | ASM-002 confirmed; the base case becomes credible |
| Discovery reveals the pain is not acute | Model void; re-pick the wedge |
| Beachhead proves to be <100 businesses | Base case caps at ~€300k ARR; expansion becomes mandatory |
| Accountant channel works | Optimistic case becomes reachable — but only with more combinations |
| Match rate below 70% | Support cost per customer rises sharply; contribution margin collapses |
| Onboarding exceeds 20 founder-hours | Growth is capacity-capped; self-service becomes a prerequisite, not a phase |
