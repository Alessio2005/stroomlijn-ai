---
title: Research Plan and Findings
status: ACTIVE
owner: research
last_updated: 2026-08-12
source_of_truth: true
confidence: MEDIUM
review_date: 2026-09-12
---

# Research Plan and Findings

What was verified on 2026-08-12, what it changed, and what is still unknown.

Evidence grades, used consistently across this knowledge base:

```text
VERIFIED      a primary source states it directly
INFERRED      derived from verified facts by stated arithmetic
HYPOTHESIZED  a reasoned guess with no supporting source
UNKNOWN       not researched, or researched and not found
```

**Rule:** never write "competitor X cannot do Y." Write "no evidence found in
X's official documentation that X supports Y." The difference matters when the
claim reaches a customer or an investor.

---

## Part 1 — Findings

### RF-01 — Bottom-up ICP sizing: the wedge is a few hundred businesses {#rf-01}

**Grade: INFERRED.** This is the number CRIT-03 said nobody had computed.

Inputs, all cited:

| Input | Value | Grade | Source |
|---|---|---|---|
| Active NL webshops, 2026 | ~89,000 | VERIFIED | SRC-019 |
| Share with revenue < €100k | 62% | VERIFIED | SRC-019 |
| Median NL webshop revenue | €68,000/yr | VERIFIED | SRC-019 |
| Top 1% (~890 shops) share of online revenue | >60% | VERIFIED | SRC-019 |
| Shopify share of all NL webshops | 26% | VERIFIED | SRC-019 |
| Shopify share of *new* NL webshops, 2025 | 54% | VERIFIED | SRC-012 |
| WooCommerce share | 34% | VERIFIED | SRC-019 |
| Magento share of shops / of revenue | 9% / 31% | VERIFIED | SRC-019 |
| Mollie active businesses (all types, NL+intl) | 130,000+ | VERIFIED | SRC-022 |
| Exact customers (all products, all countries) | 580,000+ | VERIFIED | SRC-023 |

Derivation:

```text
89,000 NL webshops
  × ~5-8%   above €1M revenue            HYPOTHESIZED — see weakness (a)
= 4,500-7,000
  × 20-30%  on Shopify within that band  HYPOTHESIZED — see weakness (b)
= 900-2,100
  × 40-60%  using Mollie                 HYPOTHESIZED — see weakness (c)
= 360-1,260
  × 20-35%  on Exact Online              HYPOTHESIZED — see weakness (d)
= 70-440 businesses matching all three
```

**Revenue ceiling at the current price:**

| Share captured | Customers | MRR @ €750 | ARR |
|---|---|---|---|
| 100% (impossible) | 70–440 | €53k–€330k | €0.6M–€4.0M |
| 20% (very strong) | 14–88 | €10.5k–€66k | €126k–€792k |
| 10% (good) | 7–44 | €5.3k–€33k | €63k–€396k |
| 5% (early) | 4–22 | €2.6k–€16.5k | €32k–€198k |

**Known weaknesses — read these before quoting the number:**

(a) **The revenue-band share is a guess.** SRC-019 gives 62% below €100k and a
median of €68k, but no published distribution above €1M. 5–8% is inferred from
the shape of a heavily skewed distribution. It could plausibly be 3% or 12%.

(b) **Shopify's share among larger shops is probably lower than its overall
26%.** SRC-019 shows Magento at 9% of shops but 31% of revenue, and describes
Magento as dominant above €1M. Shopify's 26% is inflated by small and new shops.
20–30% is a deliberately wide guess.

(c) **Mollie's share among larger shops is probably lower than its overall
position.** Mollie is described as the largest NL PSP for webshops and SMBs
(SRC-022), but shops above €1M are exactly the segment Adyen, Buckaroo and
Stripe compete for hardest.

(d) **Exact Online's share among e-commerce specifically is unknown.** The
580,000+ figure (SRC-023) is all Exact customers across all products and
countries and must not be used as an NL SME denominator. E-commerce businesses
in this size band commonly use Moneybird, e-Boekhouden or Yuki instead.

(e) **The three probabilities are treated as independent and they are not.**
Shops that pick Shopify may systematically differ in accounting-software choice.
The correlation could push the answer either way.

**Confidence: LOW–MEDIUM.** The range spans **6.3×** from bottom to top
(70 → 440). This is sufficient to
establish that the wedge is in the hundreds rather than the thousands, and
therefore sufficient to rule out a €3M ARR objective on this wedge alone
([CON-05](contradictions.md#con-05)). It is **not** sufficient for a funding
document, a hiring plan, or any external communication.

**How to harden it (OQ-P0-002):** a BuiltWith or Storeleads query for `.nl`
Shopify domains filtered by traffic or estimated revenue gives (a) and (b)
directly. Mollie and Exact shares can be sampled by inspecting checkout pages
and asking an e-commerce-focused accountancy firm about their client base.
Estimated cost: one paid data subscription and two conversations.

---

### RF-02 — A2X is the price anchor and it is 10–25× below Stroomlijn {#rf-02}

**Grade: VERIFIED (pricing) / UNKNOWN (Exact Online support).**

| Attribute | Finding | Grade |
|---|---|---|
| Category | E-commerce payout reconciliation → accounting ledger | VERIFIED |
| Commerce platforms | Amazon, Shopify, Etsy, eBay, Walmart, PayPal | VERIFIED (SRC-017) |
| Accounting platforms | QuickBooks Online, Xero, Sage, NetSuite | VERIFIED (SRC-018) |
| **Exact Online support** | **No evidence found in A2X's published integration pages** | UNKNOWN — verify directly |
| **Mollie support** | **No evidence found** | UNKNOWN — verify directly |
| Entry pricing | ~$29/month (Amazon, Shopify, Etsy, eBay plans) | VERIFIED (SRC-017) |
| Range | ~$19/month (<100 orders) to ~$79/month (>10,000 orders); Walmart from $79 | VERIFIED (SRC-017) |
| Core function | Matches sales and fees against payouts in the bank account; produces summarised journal entries | VERIFIED (SRC-017) |
| Positioning 2026 | Payout reconciliation, multi-channel, COGS, sales tax/VAT workflows | VERIFIED (SRC-017) |

**What this means for Stroomlijn.**

The mechanism A2X sells — decompose a payout into sales, fees and taxes, then
post a reconciled summary to the ledger — is the same mechanism at the core of
Stroomlijn's wedge. A2X does it for the largest e-commerce accounting market in
the world, at $29–79/month, and has done so for over a decade.

Stroomlijn's entry price is €750/month. The premium must be earned by things
A2X does not appear to do:

1. **Exact Online.** If A2X genuinely does not support it, the Dutch mid-market
   is not addressable by A2X at all. This single fact carries a large share of
   the differentiation argument and is currently **UNKNOWN**. Verify it before
   building any positioning on it.
2. **Mollie.** Same reasoning. A2X integrates with commerce platforms and
   PayPal; a Dutch iDEAL/Mollie settlement is a different object.
3. **Exception handling with explanation and human approval.** A2X produces
   journal entries. Stroomlijn's claimed difference is what happens to the
   transactions that *don't* reconcile. No evidence found either way about A2X's
   exception workflow — that gap needs closing before the claim is made.
4. **Dutch VAT and ledger semantics.** Posting correctly into a Dutch
   administration is not the same problem as posting into Xero.

**What must not happen.** The €750 price cannot be defended by saying A2X is
cheap because it is worse. It is cheap because it is self-service, high-volume
and horizontally distributed. Stroomlijn is expensive because it is
hand-onboarded and vertical. That is a *business model* difference, and it is
the thing that has to be tested — see [CON-04](contradictions.md#con-04).

---

### RF-03 — The Shopify→Mollie order reference is not documented as machine-readable {#rf-03}

**Grade: UNVERIFIED, leaning UNRELIABLE.** Full detail in
[CON-03](contradictions.md#con-03). Summary:

- Mollie's *Shopify: Manage orders* page describes linking a Shopify order to a
  Mollie payment as a **manual human lookup** via a payment code copied out of
  the Shopify order timeline (SRC-015).
- The Mollie Payments API exposes a `metadata` field that a *custom* integration
  can populate (SRC-016). No documentation found states the prebuilt Mollie for
  Shopify app populates it with a structured order ID.
- Mollie's documentation is explicit that payment ≠ settlement ≠ payout ≠
  balance transaction (SRC-006), so even a perfect payment-level match still
  leaves the settlement decomposition problem.

This is the load-bearing technical assumption of the entire product and it has
never been tested. It is now **OQ-P0-SHOPIFY-MOLLIE-REFERENCE** and is the
single highest-value experiment available, at a cost of a few hours.

**Adjacent finding, unprompted but important:** Mollie's own documentation index
lists *Flexible bank transfer reconciliation (Beta)*, a *Settlement Report*, a
*Balance Report*, a **Mollie for Pennylane** accounting integration and a
**Mollie Settlement Sync module for Odoo** (SRC-016). Mollie is building
reconciliation and accounting-integration capability itself. That is a platform
dependency risk, not merely a competitive one — see
[risk_register.md](risk_register.md) PLT-01.

---

### RF-04 — n8n's own help centre describes Stroomlijn's architecture as requiring a paid licence {#rf-04}

**Grade: VERIFIED.**

n8n's Sustainable Use License permits use "for your own internal business
purposes or for non-commercial or personal use" (SRC-011). n8n's help centre
adds, in plain language (SRC-020):

- hosting and managing **clients'** workflows and credentials inside your own
  internal n8n instance → **Enterprise licence required**;
- embedding n8n into your product such that those workflows are exposed to
  clients → **white-label Embed licence required**;
- using n8n to automate your own business, or to build workflows *for* clients
  → no restriction.

Stroomlijn hosts n8n, stores customer credentials (in its own vault, not n8n's),
runs customer workflows on it, and charges a monthly fee. `workflows.engine`
still defaults to `'n8n'`.

**Assessment.** The strongest counter-argument — customers never author, see or
access n8n, so it is infrastructure like Postgres — is real but untested, and
n8n's published guidance points the other way. Treat exposure as
**probable, not speculative**, until written confirmation says otherwise.

**Cheapest resolution path, in order:** (1) email `license@n8n.io` describing
the architecture and asking for written confirmation — days, free; (2) migrate
every workflow to `StroomlijnEngine` and make the reconciliation vertical
`StroomlijnEngine`-only — greenfield, costs nothing; (3) Dutch IT/IP counsel if
(1) is unfavourable or ambiguous. The current documents put (3) first; (1) and
(2) should come first.

---

### RF-05 — Regulatory position is accurate; one item needs a dated review {#rf-05}

**EU AI Act — Grade: VERIFIED, repo is correct and now more precisely dated.**
The Digital Omnibus was signed 2026-07-08, published, and **entered into force
2026-07-27** (SRC-024). Annex III high-risk obligations move from 2026-08-02 to
**2027-12-02**; Annex I to **2028-08-02**. **Article 50 transparency obligations
were not amended and apply from 2026-08-02**, with the Article 50(2)
watermarking deadline unchanged at **2026-12-02**.

Consequence: the deferral does not help Stroomlijn, because Stroomlijn's
exposure was never Annex III. Article 50 — telling users they are interacting
with AI and marking AI-generated output — applies now, and the watermarking
deadline is under four months away. ASM-008 remains OPEN and the written Annex
III assessment is still owed.

**Dutch e-invoicing — Grade: VERIFIED, repo correct, direction firmer.**
No Dutch B2B mandate exists (SRC-010). ViDA cross-border reporting from
2030-07-01 (SRC-009). New: the EY report recommends **Peppol as mandatory
infrastructure** with domestic B2B from **2030-01-01**, phased to 2032, and the
draft bill goes to internet consultation in **Q4 2026** (SRC-021). Trade-press
claims of a 2026/2027 Dutch obligation remain wrong; they describe Belgium.

Consequence: nothing changes. Peppol stays out of the wedge and out of
marketing. Set a review at the Q4 2026 consultation. See
[CON-08](contradictions.md#con-08).

---

### RF-06 — Exact Online rate limits confirmed; they remain the binding constraint {#rf-06}

**Grade: VERIFIED.** 60 calls per company per minute, 5,000 per company per day
on base editions; HTTP 429 with `X-RateLimit-Minutely-*` headers (SRC-007,
SRC-025). Premium editions raise the daily ceiling to 30,000 per administration.

HIGH-03 in [audit.md](audit.md) is correct and its arithmetic stands: a
12-month backfill for a 1,500-orders/month merchant is ~72,000 calls, which is
14+ days at the base daily cap before any live traffic. The onboarding promise
must be set from this number.

**Newly relevant given RF-01:** if the addressable market is a few hundred
larger merchants, more of them will be on Exact Premium than the base edition,
and the 30,000/day ceiling changes the backfill maths materially. Worth
confirming which edition the ICP actually runs before designing the backfill
scheduler.

---

## Part 2 — What is still unknown

Ordered by decision value, not by effort.

| ID | Question | Grade | Cost to answer | Blocks |
|---|---|---|---|---|
| OQ-P0-SHOPIFY-MOLLIE-REFERENCE | Is a Shopify order ID machine-readable on the Mollie payment object? | UNVERIFIED | hours | matching design, G2 |
| OQ-P0-002 | How many NL businesses run all three systems? | INFERRED, 6.3× range | one data subscription + 2 calls | strategy, financial model |
| RF-02 open | Does A2X support Exact Online and Mollie? | UNKNOWN | one email / trial signup | positioning, pricing |
| OQ-P0-003 | Will anyone pay €750/month? | UNKNOWN | 10 interviews | everything |
| OQ-P0-001 | Does the n8n licence permit this? | Probable exposure | one email, then counsel | first invoice |
| — | What do xCore, ZioSync, Combidesk and iWebDevelopment actually charge, and where do they fail? | UNKNOWN | trial each, ~€100 setup | differentiation claim |
| — | Which Exact edition does the ICP run (base vs. Premium)? | UNKNOWN | ask in discovery | backfill design |
| — | Does the pain generalise to WooCommerce / Lightspeed / Moneybird / e-Boekhouden combinations? | UNKNOWN | include in discovery | provider-agnostic thesis |
| — | Do accountants want to resell, refer, or do nothing? | UNKNOWN | 5 conversations | distribution strategy |
| — | What is Mollie's own roadmap for reconciliation and accounting integrations? | UNKNOWN | read changelog, ask partner team | platform dependency |

### Research not yet done, deliberately

- **Competitor deep-dive** (xCore, ZioSync, Combidesk, iWebDevelopment, Make,
  n8n, Zapier, relevant Shopify apps, European finance-automation startups).
  Deferred to Phase 2, where it becomes
  [competitive_analysis.md](../02_strategy/competitive_analysis.md). The A2X
  anchor was pulled forward because it changes the pricing conversation.
- **Accountant economics.** Deferred to
  [accountant_strategy.md](../10_sales_marketing/accountant_strategy.md).
  Nothing should be built for accountants before RF-01 and OQ-P0-003 resolve.
- **Shopify app-model decision** (public vs. custom). OQ-P0-004 is unchanged;
  custom app per merchant remains almost certainly right for the first three
  pilots.

---

## Part 3 — Method notes

**Sources added on 2026-08-12:** SRC-015 through SRC-025. See
[sources.md](sources.md).

**Reliability caution.** SRC-019 (Searchlab) is a **tertiary aggregator**. It is
the single largest input to RF-01 and it is the weakest link in this document.
It cites Thuiswinkel.org, CBS, KvK, BuiltWith and Datanyze as its own sources;
those primaries should replace it before RF-01 is used externally. It is used
here because the alternative was to leave CRIT-03 uncomputed for another month,
and a sourced estimate with visible weaknesses beats no estimate.

**What was searched and not found.** No primary CBS or Thuiswinkel.org table
giving the revenue distribution of NL webshops above €1M. No A2X page listing
Exact Online or Mollie. No Mollie page documenting automated order-ID
propagation from the Shopify app. Absence of evidence is recorded as UNKNOWN,
never as a negative claim.
