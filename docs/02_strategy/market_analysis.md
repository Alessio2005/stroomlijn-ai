---
title: Market Analysis
status: research
owner: founder
last_updated: 2026-08-15
source_of_truth: true
---

# Market Analysis

> **Read this first:** the previous business plans stated market sizes that do not
> survive checking ([CRIT-03](../00_meta/audit.md#crit-03)). This document rebuilds
> them bottom-up and is explicit about what is still unknown. Where a number is a
> guess, it says so.

## What is verified

### AI adoption by Dutch businesses (SRC-001)

| Segment | Used ≥1 of seven AI technologies, 2025 |
|---|---|
| Micro (2–10 staff) | 13.8% |
| SME (10–249 staff) | 29.8% |
| Large (250+) | 66.2% |

Growth is fastest in the 50–250 band: 20% (2023) → 45% (2025).

**How this was previously misused.** Both business plans presented this as
evidence of a large underserved automation market. It is not. CBS measures use of
*seven named AI technologies*. A webshop that has never touched AI may already
have solved reconciliation with an App Store module, and one that uses ChatGPT for
product descriptions counts as an AI user while still reconciling by hand. The
statistic is interesting context. It is not demand.

### Dutch business population (SRC-002)

- ~1.5–1.6 million SMEs.
- **423,655 businesses with 2–250 people** (start of 2025).
- Self-employed share: 70% (2014) → 81% (2025).

**The error to avoid:** "The Netherlands has 1.5 million SMEs" is true and
useless. ~81% are one-person businesses that will not buy €750/month software.
Both archived plans used the headline figure as the top of the funnel.

### E-commerce and Shopify (SRC-012, SRC-013)

- Shopify: ~31% of NL webshops (BuiltWith, Jan 2025); other 2026 measurements put
  WooCommerce at 34% and Shopify at 26%.
- **54% of all new Dutch webshops chose Shopify in 2025** — the highest shift rate
  in Europe.
- NL online retail: ~€35.4bn (2025), ~€38bn expected (2026) — tertiary source,
  replace before external use.

**Caveat:** BuiltWith detects technology on crawled domains. It counts *shops*,
not active businesses and not revenue. Sources disagree by 8 points. Directional only.

## Bottom-up sizing of the actual market

The ICP is a business running **Shopify AND Mollie AND Exact Online**. Nobody has
ever computed that intersection. Here is the method and an honest range.

```
NL webshops (all platforms)                    ~40,000–50,000   [UNVERIFIED]
    × Shopify share                    ~26–31%  [SRC-012, directional]
= NL Shopify shops                             ~10,000–15,000   [ESTIMATE]
    × large enough to matter (≥€1M revenue)    ~10–15%?         [GUESS]
= Shopify shops of relevant size               ~1,000–2,000     [ESTIMATE]
    × uses Mollie as PSP                       ~40–60%?         [GUESS]
    × books in Exact Online                    ~15–25%?         [GUESS]
= SERVICEABLE MARKET                           ~60–300 businesses  [WIDE ESTIMATE]
```

**This is not a market size. It is a research plan.** Three of the multipliers are
guesses with no source. But the order of magnitude is the point:

> The intersection is plausibly in the **hundreds**, not the hundreds of thousands.

If that holds, several things follow immediately:

1. **The €865k year-3 revenue forecast is not reachable from this wedge alone.** At
   €750–2,500/month, 200 addressable businesses at a 20% share is roughly 40
   customers ≈ €360k–720k ARR — and 20% share of a market is a very good outcome.
2. **Direct sales is viable.** You can name a few hundred businesses. That is a
   list, not a market segment — which is an advantage, not a problem.
3. **Expansion is a requirement, not an option.** Either widen the PSP/bookkeeping
   combinations (WooCommerce, Moneybird, e-Boekhouden — connectors that already
   exist), or accept a small, profitable, non-venture-scale business. Both are
   legitimate; they are different companies.

**Action:** OQ-P0-002. Replace the three guesses with evidence before the model is
shown to anyone.

## TAM / SAM / SOM — stated properly

| Level | Definition | Estimate | Basis |
|---|---|---|---|
| **TAM** | NL businesses with 2–250 staff that have a repetitive financial reconciliation problem | ≤423,655 (upper bound; true figure much lower) | SRC-002 |
| **SAM** | NL webshops with enough order volume to justify €750+/month | ~1,000–2,000 | Estimate, unverified |
| **Beachhead** | Shopify + Mollie + Exact, ≥€1M revenue | **~60–300** | Estimate, unverified — OQ-P0-002 |
| **Serviceable customer count** | Reachable by one founder in 12 months | ~50–100 conversations | Capacity, [growth_strategy.md](growth_strategy.md) |
| **Realistically acquirable (24 mo)** | With no brand, no case studies, no channel | **5–20 customers** | Judgement |
| **SOM (Y1)** | | **3–8 customers** | Judgement |

SOM is derived from founder capacity and conversion, **not** as a percentage of
TAM. The archived plans did the opposite, which §7 of the founder brief prohibits.

## Trends that actually matter

**Shopify is winning new Dutch webshops** (54% of new shops, SRC-012). Betting on
Shopify is betting on the growing platform. Real, and load-bearing for the wedge.

**Exact Online's rate limits shape the product** (SRC-007). 60 calls/minute,
5,000/day per administration is a hard technical ceiling that competitors face too
— which is a moat if handled well and a wall if ignored ([HIGH-03](../00_meta/audit.md)).

**Regulation is not the tailwind the old plans claimed.** There is no Dutch B2B
e-invoicing mandate; ViDA cross-border reporting begins 2030-07-01 (SRC-009,
SRC-010). The AI Act's high-risk obligations were *deferred* to 2027-12-02, not
accelerated (SRC-008). Selling on regulatory urgency today would be false.

**Labour scarcity** — plausible driver, no source gathered. Unverified.

## Claims removed from the previous plans

| Claim | Why removed |
|---|---|
| "AI can add €230bn to the Dutch economy by 2030" | No primary source found (SRC register). |
| "NL digital transformation market $35.5bn → $66bn/$74bn" | Two contradictory versions of the same claim, both unsourced. |
| "SAM = 150,000–200,000 businesses" | No derivation. An assertion. |
| "0.05% of SAM is already a healthy business" | Circular reasoning; makes any market look sufficient. |
| "1.1 million NL SMEs" / "1.5 million" | Neither matches the relevant CBS figure, and both count the self-employed. |
