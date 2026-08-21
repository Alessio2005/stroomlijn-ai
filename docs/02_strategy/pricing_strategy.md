---
title: Pricing Strategy
status: active
owner: founder
last_updated: 2026-08-18
source_of_truth: true
confidence: MEDIUM
review_date: 2026-11-12
---

# Pricing Strategy

Supersedes DEC-002 (€750 / €1,500 / €2,500). Evidence in
[pricing_research.md](pricing_research.md) and
[competitive_pricing.md](competitive_pricing.md). Decision memo in
[pricing_decisions.md](../00_meta/pricing_decisions.md).

---

## 1. Customer value — what is actually being displaced

Reconciliation work for a merchant doing 1,000–5,000 orders/month, estimated
from the incumbents' own claim to remove "hours of bookkeeping work":

| | Hours/month | At €65/hr | Type |
|---|---:|---:|---|
| Matching payments to invoices | 2–4 | €130–260 | **Hard** if billed by a bookkeeper |
| Chasing unmatched items | 1–3 | €65–195 | **Hard** if billed |
| Month-end close delay | — | — | **Operational** |
| Correcting mis-bookings later | 0.5–2 | €33–130 | **Hard**, and irregular |
| **Total** | **3.5–9** | **€228–585** | |

**Hard vs. soft — this distinction must survive into the marketing.**

- **Hard savings** exist only when the work is *billed by an external
  bookkeeper*. Then removing 4 hours removes €260 from a real invoice.
- **Soft savings** are the owner's own evenings. Real, valuable, and **not
  cash**. A merchant will not pay €200/month from cash flow to recover time they
  were not paying for.
- **Operational value** — faster close, fewer errors, better visibility — is
  real but nobody buys it as a line item.

**Consequence for targeting.** The customer with genuine *hard* savings is the
one who pays a bookkeeper by the hour for reconciliation. That is a sharper ICP
signal than revenue band or order count, and it should be the first
qualification question in every discovery call:

> "Who does your Mollie reconciliation today, and are they billing you for it?"

**Consequence for pricing.** Price at **20–40% of hard value displaced**. At
€228–585 of hard value, that is **€46–€234/month.** A price above the hard value
displaced cannot be sold to a rational buyer regardless of how good the product
is — which is precisely why €750 has never been sellable.

---

## 2. Price-to-value matrix

| Customer type | Orders/mo | Manual pain | Hard value/mo | Plausible price | Verdict |
|---|---:|---|---:|---:|---|
| Micro shop | <200 | Low | €0–65 | €0–20 | **Concede.** ZioSync is right for them |
| Small shop | 200–1,000 | Low–med | €65–195 | €49–79 | Marginal. Only if bookkeeper-billed |
| **Growing shop** | **1,000–5,000** | **Med–high** | **€230–450** | **€99–199** | **Core target** |
| **High-volume shop** | **5,000–20,000** | **High** | **€450–900** | **€199–399** | **Best economics** |
| Multi-PSP / multi-channel | any | Very high | €600–1,200 | €399–799 | Best margin, smallest count |
| Accountant portfolio | 10–50 clients | Very high | €2,000+ | per-client €25–49 | Unvalidated — highest leverage |

The only band where Stroomlijn is clearly the right answer is **1,000–20,000
orders/month with a billed bookkeeper.** Everything above and below is served
better by someone else today.

---

## 3. Four pricing models

Assumptions used throughout: non-labour COGS ≈ **€10/customer/month**
(infrastructure €4, payment processing €3, LLM ≤€2, misc €1) — derived in
[solo_founder_model.md](../09_finance/solo_founder_model.md). Support is costed
separately as founder hours because it is the real constraint.

### Model A — Simple self-service SaaS

```text
Start    €99/mo    up to 1,000 orders    Mollie + Exact
Groei    €199/mo   up to 5,000 orders
Schaal   €399/mo   up to 20,000 orders   multi-PSP
Setup    €0        self-install
```

| | 10 cust. | 50 | 100 | 250 | 500 |
|---|---:|---:|---:|---:|---:|
| MRR @ €150 ARPA | €1,500 | €7,500 | €15,000 | €37,500 | €75,000 |
| ARR | €18k | €90k | €180k | €450k | €900k |
| Gross margin (ex-support) | 93% | 93% | 93% | 93% | 93% |
| Founder support hrs/mo @0.5 | 5 | 25 | 50 | 125 | 250 |

**Conversion:** best. No committee, no procurement, credit card.
**Risk:** requires genuine self-install. Stroomlijn cannot do this today.

### Model B — Low monthly + implementation

```text
€79–€149/mo  +  €250–€750 one-off setup
```

Cash flow is better early (€500 setup × 10 customers = €5,000 up front). But
the setup fee is a conversion barrier at exactly the moment the buyer is least
convinced, and it **rewards the founder for onboarding being slow** — the wrong
incentive for a solo operator. xCore charges €100 and makes it optional; that is
the market-calibrated number, not €750.

**Verdict:** use €250 as an *optional* assisted-onboarding fee, never mandatory.

### Model C — Higher-value managed

```text
€249–€499/mo  including onboarding and monthly review
```

Better margin per customer, far fewer customers. Only defensible for
multi-PSP/multi-channel merchants where hard value exceeds €900/month. **This is
a legitimate future tier, not an entry price.**

### Model D — Accountant portfolio

```text
€25–€49 per active client per month, minimum 10 clients
→ €250–€490/mo per firm
```

Highest leverage: one sale, 40 customers. Also entirely unvalidated (ASM-005),
requires delegated cross-tenant access that **does not exist in the product**,
and accountants are notoriously slow buyers. **Do not build for this before
three direct pilots convert.**

### Recommendation

**Model A as the entry product, with Model B's setup fee optional, and Models C
and D as later expansion.**

---

## 4. Recommended price — and the test that decides it

```text
Start     €99/month     up to 1,000 orders/month
Groei     €199/month    up to 5,000 orders/month
Schaal    €399/month    up to 20,000 orders/month, multi-PSP
Onboard   €250 one-off, optional, refunded if the customer cancels in 30 days
Annual    2 months free (17% discount)
```

**Why these numbers.**

- €99 is ~1.5–10× the incumbent couplings — a premium a buyer can absorb without
  approval, and small enough that the exception-handling story only has to be
  *plausible*, not *proven*.
- €199 sits at roughly 45–85% of the hard bookkeeping cost it removes for the
  core segment. Defensible without exaggeration.
- €399 caps at the top of the global category (Synder Pro ≈ €255, Link My Books
  Enterprise ≈ €290) plus a premium for the Dutch stack nobody else serves.
- **Unit is orders, not "executions."** ASM-012 flagged that "executions" is an
  engineering unit a merchant cannot predict. Orders are countable, predictable
  and already known to the buyer.

**These are hypotheses, not decisions.** The falsification test is defined in
§7. Do not treat any of these numbers as settled until it has run.

---

## 5. The €3M ARR revisit

€3M ARR = €250k MRR. Customers required:

| ARPA | Customers needed | vs. Shopify+Mollie+Exact wedge (70–440) | vs. Mollie+Exact market (3,500–10,600) |
|---:|---:|---|---|
| €99 | 2,525 | **6–36× the entire market** | 24–72% share |
| €150 | 1,667 | **4–24× the entire market** | 16–48% share |
| €199 | 1,256 | **3–18× the entire market** | 12–36% share |
| €399 | 627 | **1.4–9× the entire market** | 6–18% share |
| €750 | 333 | 76–476% of the market | 3–10% share |

**Two conclusions, and the second is the important one.**

1. **€3M ARR is arithmetically impossible on the Shopify+Mollie+Exact wedge at
   any price.** Even at €750 it needs 76% of every business that matches the ICP.
   Lowering the price makes this worse, not better.

2. **€3M ARR becomes merely very hard — not impossible — if the wedge is
   restated as Mollie + Exact Online without the Shopify requirement.** At €199
   it needs 12–36% market share. That is still an aggressive number, but it is
   the kind of number a company can pursue rather than one arithmetic forbids.

**This is the central strategic finding of Phase 2.** Combidesk demonstrates —
on its own product page — that payout-to-open-item reconciliation works without
any webshop connector at all. The Shopify requirement is the expensive
constraint, not the Exact requirement. Removing it:

- deletes the largest engineering gap from the critical path (CRIT-01);
- multiplies the addressable market by an estimated 10–50×;
- matches what the market already buys and understands;
- makes Shopify an *upsell* (order-level VAT and line-item enrichment) rather
  than a prerequisite.

**Recommended wedge revision, for founder decision:**

```text
v1   Mollie → Exact Online          reconciliation + explained exceptions
v2   + Shopify order enrichment     line items, VAT, refunds, returns
v3   + second PSP or accounting system, chosen by customer demand
```

Record as DEC-007 if accepted. It does not contradict the provider-agnostic
direction — it is the same principle applied one level earlier.

---

## 6. Business shapes

| | Customers | ARPA | MRR | ARR | Founder hrs/wk | Verdict |
|---|---:|---:|---:|---:|---:|---|
| **A — Small profitable SaaS** | 50 | €150 | €7.5k | €90k | ~20 | **Easiest. Achievable in 18 months. Genuinely good outcome for a solo founder** |
| **B — Strong bootstrap** | 100 | €175 | €17.5k | €210k | ~32 | **Most realistic 3-year target.** Near founder saturation — first hire required |
| **C — Vertical SaaS** | 250 | €200 | €50k | €600k | needs 2–3 people | Requires the Mollie+Exact wedge and working self-service |
| **D — Platform** | 500+ | €250 | €125k+ | €1.5M+ | needs a team | Requires multi-PSP, multi-ERP, and accountant distribution to work |

**Shape A is not a failure mode.** €90k ARR at ~93% gross margin, run by one
person, is a better personal outcome than most funded startups deliver. It
should be documented as a legitimate success case, not a waypoint.

**Do not optimise for D.** Everything required for D is downstream of proving A.

---

## 7. The pricing experiment — success criteria defined *before* the test

Run during G0 discovery, before any connector code.

```text
Test A   €99 / €199 / €399
Test B   €149 / €299 / €599
Test C   €49 / €99 / €199

Sample   10 qualified merchants per arm, minimum
Method   show the pricing page in the call; ask them to explain it back
```

**Measure:** demo→pilot-offer conversion · pilot-offer→paid conversion · the
*first* objection raised · whether they can restate the pricing unit correctly ·
which alternative they name unprompted.

**Decision rules, fixed now:**

```text
≥3 of 10 accept a paid pilot at the tested price   →  price is viable
1-2 of 10                                          →  price too high OR
                                                      differentiation too weak;
                                                      run the next arm down
0-1 of 10 across two arms                          →  the problem is not the
                                                      price. Re-examine the wedge
≥2 of 10 cannot restate the pricing unit           →  change the unit
"I'd just use ZioSync" as first objection ≥4 of 10 →  differentiation has failed;
                                                      lower to €49-79 commodity
                                                      tier or change the product
```

**Interview questions — never ask "would you pay €150?"**

- What does this problem cost you today, in hours and in euros?
- Who does it, and are they billing you for it?
- What do you currently pay for tools and for bookkeeping?
- Which alternative would you compare us against?
- At what price would this feel suspiciously cheap?
- At what price would you need someone else's approval?
- Would you rather pay more for full automation, or less for exception handling?
- If this disappeared tomorrow, what would you pay to keep it?

---

## 8. Guardrails — a price is only acceptable if all five hold

| Guardrail | Test | €99 | €199 | €399 | €750 |
|---|---|:--:|:--:|:--:|:--:|
| **Customer** | clearly below hard value displaced | ✓ | ✓ | ✓ (high-vol only) | ✗ |
| **Product** | covers infra + support cost | ✓ | ✓ | ✓ | ✓ |
| **Founder** | does not force unsustainable support | ✓ if self-service | ✓ | ✓ | ✓ |
| **Market** | not wildly disconnected from comparables | ✓ | ✓ | borderline | ✗ |
| **Scale** | permits a plausible path to meaningful ARR | ✓ on Mollie+Exact | ✓ | ✓ | ✗ on any wedge |

**€750 fails two guardrails outright.** It is not a stretch price; it is
outside the space of viable prices. DEC-002 should be formally retired.
