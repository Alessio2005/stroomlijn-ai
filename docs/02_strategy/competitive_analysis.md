---
title: Competitive Analysis
status: research
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Competitive Analysis

> The archived plans compared Stroomlijn to Deloitte, freelancers and Zapier.
> For the Shopify→Mollie→Exact wedge, **none of those is the competitor.**
> The real ones already exist in the Exact Online App Store and were not
> mentioned in any prior document ([HIGH-05](../00_meta/audit.md)).

## Direct competitors — same job, same systems

### Mollie reconciliation module (Combidesk) — Exact Online App Store
- **Product:** retrieves Mollie payments and matches them against Exact open items (SRC-014).
- **ICP:** any Exact user taking Mollie payments.
- **Pricing:** monthly App Store fee, not published — **verify (OQ-P1-005)**.
- **Strengths:** listed in the Exact App Store — enormous distribution advantage; established; cheap.
- **Weaknesses (hypothesised, must be verified):** matches or it doesn't; no exception taxonomy, no approval workflow, no explanation of *why* a match failed; no Shopify order context.
- **Threat: HIGH.** This is the incumbent for half the wedge.

### xCore — Shopify ↔ Exact Online, Mollie afletteren
- **Pricing:** ~€100 one-off implementation (SRC-014).
- **Strengths:** Dutch, both halves of the workflow, very cheap.
- **Weaknesses:** unknown — must be trialled.
- **Threat: HIGH.** Directly occupies the positioning.

### ZioSync — Mollie → Exact automation
- **Pricing:** 2 months free trial; ongoing price unpublished.
- **Threat: MEDIUM–HIGH.**

### iWebDevelopment — Shopify integration, Exact App Store
- Transfers Shopify orders into Exact as orders, invoices or sales entries. 30-day trial.
- **Threat: MEDIUM.** Sync only; the reconciliation half is missing.

> **Action (OQ-P1-005):** trial at least the Mollie module and one Shopify
> integration on a real Exact administration. Document exactly what happens to a
> payout containing 40 orders, a refund and a chargeback. **That specific failure
> is either the business or the end of the wedge thesis.** Until then, every
> "weakness" above is a guess.

## Indirect competitors

| Category | Examples | Threat | Note |
|---|---|---|---|
| **Doing it by hand** | A person, a spreadsheet | **HIGHEST** | The true incumbent. Free, familiar, "works". Every deal is won or lost against this. |
| Accountant absorbs it | Small practices | HIGH | Often invisible to the buyer — it shows as an accountancy bill, not a problem. |
| Generic iPaaS | Zapier, Make, n8n | LOW | Can move data; cannot reconcile. No exception model, no audit trail, no VAT logic. |
| Bookkeeping automation | TriFact365, Basecone | LOW | Purchase-invoice OCR, different problem. |
| Shopify accounting apps | Webgility, A2X-style tools | MEDIUM | Strong on Shopify↔ledger, weak on Dutch VAT/OSS and Exact specifics. |
| Exact/Mollie building it themselves | | MEDIUM | Platform risk. Exact could ship native Mollie reconciliation and remove the wedge. Not controllable; monitor. |
| ERP | Afas, Odoo | LOW | Different buyer, different budget. |

## Honest self-assessment

**Advantages**

- Exception handling as the product, not an afterthought — if it works.
- Auditability by design: audit log, approval queue, reason codes.
- Dutch VAT/OSS handling done properly is a real gap in international tools.
- Security foundations (RLS, token vault) that are unusually strong for this stage.

**Disadvantages, stated plainly**

- **Zero customers, zero case studies, zero brand.** Competitors have all three.
- **No App Store distribution.** Being listed in the Exact App Store is worth more
  than any marketing this company can afford. Getting listed should be
  investigated early.
- **10–50× the price** of a €100 setup fee. The value gap must be dramatic and demonstrable.
- **Solo founder** vs. established vendors with support teams.
- **The differentiating product does not exist yet** ([CRIT-01](../00_meta/audit.md#crit-01)).

## Where this leaves the strategy

The wedge is **not** an empty market — it is a market where existing products
solve the easy 80% cheaply. The bet is that the remaining 20% (exceptions,
payouts, refunds, VAT, chargebacks) causes disproportionate pain and that someone
will pay 10× more to have it handled properly.

**That bet is currently unsupported by any evidence** (ASM-001). Trialling the
incumbents and watching them fail on a real payout is the cheapest possible test —
days of work, not months.
