---
title: Pricing Decision Memo
status: active
owner: founder
last_updated: 2026-08-18
source_of_truth: true
confidence: MEDIUM
review_date: 2026-11-12
---

# Pricing Decision Memo

Decisions requiring a founder sign-off, the evidence behind each, and the
alternatives that were rejected and why.

---

> **Renumbered 2026-08-12.** The IDs below collided with decisions that already
> existed in [decisions.md](decisions.md). Read them as:
> **DEC-006 → DEC-013** (pricing) · **DEC-007 → DEC-014** (wedge) ·
> **DEC-008 → DEC-015** (positioning). The register in `decisions.md` is authoritative.

## DEC-002 — RETIRED

**Was:** prices are €750 / €1,500 / €2,500 per month.

**Retired because** it fails two of five pricing guardrails on verified evidence,
not on opinion:

- **Market:** products doing the same headline job (Mollie → Exact Online
  reconciliation) sell for **€9.95–€65/month** — ZioSync, xCore, Combidesk. The
  global category tops out around €255–290/month. €750 is 11–75× the local
  incumbent price.
- **Customer:** the hard, cash cost being displaced is **€228–€585/month** of
  billed bookkeeping time. €750 exceeds the entire monthly bookkeeping bill of
  most of the ICP. A price above the value it removes cannot be sold by argument.

The €750 figure was never validated — ASM-002 has always carried LOW confidence
and zero customer evidence. Retiring it costs nothing because no customer has
ever been quoted it.

---

## DEC-006 — Adopt €99 / €199 / €399 as the pricing hypothesis

```text
Start     €99/month     up to 1,000 orders/month
Groei     €199/month    up to 5,000 orders/month
Schaal    €399/month    up to 20,000 orders/month, multi-PSP
Onboard   €250 one-off, OPTIONAL, refunded on 30-day cancellation
Annual    2 months free
Unit      ORDERS — never "executions"
```

**Rationale:** €99 is a premium over the incumbents small enough that the
exception-handling story only has to be plausible, not proven. €199 is 45–85% of
the hard value displaced for the core segment. €399 caps at the global category
ceiling plus a Dutch-stack premium.

**Status: HYPOTHESIS.** Falsification test and decision rules are fixed in
[pricing_strategy.md](../02_strategy/pricing_strategy.md) §7 and must be run
during G0, before any connector code.

**Rejected alternatives:**

| Option | Why rejected |
|---|---|
| Keep €750 | Fails market and customer guardrails |
| €49 entry | Below the point where support cost is covered at 0.5 hr/customer/month |
| Mandatory €750 setup fee | Conversion barrier at the worst moment; rewards slow onboarding. xCore's €100 optional fee is the market-calibrated number |
| Per-execution billing | ASM-012: buyers cannot predict it. Revenue-neutral to fix, so fix it |
| Accountant portfolio pricing now | Requires delegated cross-tenant access that does not exist; ASM-005 unvalidated |

---

## DEC-007 — Restate the wedge as Mollie → Exact Online, Shopify as enrichment

**Requires founder decision. This is the most consequential item in Phase 2.**

**Evidence.** Combidesk's own product page states its Mollie ↔ Exact Online
reconciliation module is **webshop-independent** — it works with Shopify,
WooCommerce, Lightspeed, Mijnwebwinkel, CCV Shop, Plug&Pay or no webshop at all,
"as long as you use Mollie." Payout-to-open-item reconciliation demonstrably does
not require a commerce connector.

**Proposed:**

```text
v1   Mollie → Exact Online       reconciliation + explained exceptions
v2   + Shopify enrichment        line items, VAT per line, refunds, returns
v3   + second PSP or ledger      chosen by customer demand, not by roadmap
```

**Consequences if accepted:**

| | Before | After |
|---|---|---|
| Addressable market | 70–440 (RF-01) | ~3,500–10,600 (est., LOW–MEDIUM confidence) |
| Largest engineering gap | Shopify connector — does not exist | Removed from the critical path |
| €3M ARR at €199 | 3–18× the entire market — impossible | 12–36% share — very hard, not impossible |
| Competitive framing | Novel three-system claim nobody buys yet | The job the market already buys, done better |

**Argument against.** The Shopify wedge was chosen for sharpness — concrete
prospect identification, concrete demo, concrete scope. Mollie+Exact is broader
and therefore vaguer, and it puts Stroomlijn head-on against three incumbents
rather than into white space. That is a real cost.

**Counter-argument.** The white space was illusory. Combidesk, xCore and ZioSync
already occupy it; the only genuine white space is the *unmatched remainder*,
and that exists in Mollie+Exact regardless of the webshop. Sharpness is
preserved by narrowing on the **exception**, not on the **stack**.

**Recommendation: accept**, and re-derive the market sizing properly (OQ-P0-002)
before committing anything downstream to the new numbers.

---

## DEC-008 — Sell exception resolution, not reconciliation

Positioning, per [differentiation.md](../02_strategy/differentiation.md):

> Cheap couplings book the payments that match. Stroomlijn resolves the ones
> that don't — with a reason, a proposed fix, and an approval trail.

**This creates a tension that must be resolved before G2 runs.** ASM-009 treats a
high match rate as success. Under this positioning the exceptions *are* the
product, so a 99% match rate would falsify the business rather than validate it.

**Required change:** G2 must measure two things, not one.

```text
match rate                        — how much reconciles automatically
unmatched volume × time to clear  — the size of the problem being sold
```

A high match rate with a trivial unmatched remainder means **there is no product
here at this price.** That outcome must be treated as a genuine result, not
explained away. Recorded against
[CON-01](contradictions.md#con-01).

---

## Reality check

### What we now believe

- Reconciliation itself is commoditised in the Netherlands at €9.95–€65/month.
- The unmatched remainder is genuinely unserved — verified from three
  competitors' own documentation.
- €750/month was never viable; it sits above the value it displaces.
- The Shopify requirement, not the Exact requirement, is what made the market
  too small.
- 50 customers at €150 is a €90k ARR, €76k profit, one-person business, and that
  is a good outcome rather than a consolation prize.

### What we don't know

- Whether merchants experience the unmatched remainder as painful, or hand it to
  a bookkeeper and never see it. **If the latter, the buyer is the accountant and
  the whole GTM changes.**
- What proportion of transactions actually fail to match (OQ-P1-001).
- Whether a Shopify order ID is machine-readable in Mollie
  (OQ-P0-SHOPIFY-MOLLIE-REFERENCE) — still unanswered from Phase 1.
- Real churn and real support hours per customer. Both decide whether the model
  works.
- Combidesk's actual price. Still gated behind a trial signup.

### What we must test

```text
1  G0 discovery, 10 merchants — is the unmatched remainder painful?      free
2  Pricing arms €99/€199/€399 vs €49/€99/€199                            free
3  Trial ZioSync, xCore, Combidesk — verify the exception gap            <€100
4  Ask A2X directly about Exact Online and Mollie support                free
5  Shopify↔Mollie reference test on a live store                         hours
6  Offline match test on one merchant's real export (G2)                 1-2 days
```

Everything above costs under €100 and about a week. None of it requires a legal
entity, a deployment, or a line of connector code.

### What would kill the thesis

- Merchants shrug at the unmatched remainder → no premium is defensible; drop to
  the €49–79 commodity tier or stop.
- Unmatched rate is trivially small → the problem is too small to sell.
- An incumbent ships explained exceptions → differentiation gone.
- Mollie ships it natively → they already publish *Flexible bank transfer
  reconciliation (Beta)* (PLT-01).
- Support lands above 1 hr/customer/month and cannot be reduced → consultancy
  economics at SaaS prices.
- Churn above 5%/month → LTV/CAC below 3×.

### What we should build next

```text
1  Nothing. Run G0 first.
2  Then: Mollie connector + canonical model + matching engine + exception
   taxonomy with reason codes — in that order
3  Then: self-service onboarding. It is a pricing prerequisite, not a feature
4  Then: approval + policy-gated write-back + audit trail
```

### What we should not build

```text
Shopify connector before v2       — not required for the core value (DEC-007)
More connectors                    — seven exist; none has served a customer
Accountant Control Tower           — ASM-005 unvalidated
Peppol / e-invoicing               — no Dutch mandate; review Q4 2026
Anything on n8n                    — licence exposure (LEG-01)
AI in the matching path            — deterministic core; AI only writes
                                     explanations, ≤€2/customer/month
Workflow editor, ROI dashboard,
chatbot, marketplace               — none of it is why anyone would buy
```

---

## Consistency obligations

Changing the price invalidates numbers elsewhere. Recalculated in
[solo_founder_model.md](../09_finance/solo_founder_model.md):
MRR, ARR, COGS, gross margin, contribution margin, CAC, CAC payback, LTV,
customer counts required, support workload, founder saturation point, hiring
trigger, profit before tax.

**Still carrying stale €750-era figures and pending update:**
`02_strategy/pricing.md` · `02_strategy/positioning.md` ·
`02_strategy/market_analysis.md` · `02_strategy/icp.md` ·
`09_finance/financial_model.md` · `09_finance/revenue_model.md` ·
`09_finance/unit_economics.md` · `09_finance/scenarios.md` ·
`09_finance/cashflow.md` · `01_company/business_model.md` ·
`11_roadmap/master_roadmap.md` · `10_sales_marketing/website.md` ·
`00_meta/current_state.md` · `00_meta/decisions.md` ·
`00_meta/assumptions.md` · `stroomlijn-website/*.html` · `004_billing.sql`

**No document may quote €750 as a current price after this memo is accepted.**
