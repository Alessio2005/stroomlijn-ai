---
title: Assumption Register
status: active
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Assumption Register

Everything the plan depends on that is not yet true. With zero customers and zero
revenue, **most of the business rests on this page, not on the business plan.**

Confidence: `LOW` (no evidence) · `MEDIUM` (indirect evidence) · `HIGH` (strong
external evidence, not yet confirmed for us).

---

## ASM-001 — Dutch Shopify webshops experience reconciliation as a real, painful problem
- **Category:** Market / problem · **Source:** founder intuition; no interviews recorded
- **Confidence:** LOW
- **Validate by:** 10 discovery interviews with shops running Shopify + Mollie + Exact. Ask what they do today, how long it takes, who does it, what breaks.
- **Deadline:** before any Shopify connector code is written
- **Owner:** founder · **Status:** OPEN
- **If false:** the entire wedge is wrong. Stop and re-pick.

## ASM-002 — ~~This segment will pay €750+/month~~ **FALSIFIED 2026-08-12**
- **Category:** Pricing · **Status:** **CLOSED — falsified on evidence, without a customer test**
- **Why:** two independent bounds make €750 unsellable.
  1. **Competitor floor.** ZioSync €9.95/mo, xCore €21–€65/mo, Combidesk comparable — for Mollie→Exact reconciliation, the same headline job (SRC-026, SRC-027). €750 is 11–75×.
  2. **Value ceiling.** The hard, billed bookkeeping cost displaced is €228–€585/month (SRC-033). €750 exceeds the entire monthly bookkeeping bill of most of the ICP.
- **A price above the value it removes cannot be sold by argument.** Superseded by ASM-014.

## ASM-014 — This segment will pay €99–€399/month for exception resolution
- **Category:** Pricing · **Source:** DEC-006; derived from SRC-026/027/033, no customer evidence
- **Confidence:** LOW — the price is derived, not tested
- **Validate by:** pricing arms during G0 discovery. Rules fixed in [pricing_strategy.md](../02_strategy/pricing_strategy.md) §7: ≥3 of 10 accept a paid pilot = viable; 0–1 across two arms = the problem is not the price.
- **Deadline:** before any connector code
- **Owner:** founder · **Status:** OPEN
- **Note:** the premium over a €9.95 coupling has to be carried entirely by exception handling. If merchants do not feel the unmatched remainder, drop to a €49–79 commodity tier or stop.

## ASM-015 — The unmatched remainder is large enough and painful enough to sell
- **Category:** Product / market · **Source:** competitors' own documentation (SRC-027) shows the gap exists; no evidence any merchant cares
- **Confidence:** LOW
- **Validate by:** G0 discovery — ask what happens to items their tool marks "not matched," who clears them, and how long it takes. Then measure it in G2.
- **Owner:** founder · **Status:** OPEN
- **If false:** the entire differentiation collapses and no premium is defensible.

## ASM-003 — Enough businesses run Shopify AND Mollie AND Exact Online
- **Category:** Market size · **Source:** none — the intersection is uncomputed ([CRIT-03](audit.md#crit-03))
- **Confidence:** LOW
- **Validate by:** bottom-up estimate from BuiltWith/Shopify-store data for `.nl`, cross-referenced with Mollie and Exact adoption. Sanity-check with an accountant serving e-commerce clients.
- **Deadline:** before the financial model is used for any funding conversation
- **Owner:** founder · **Status:** OPEN — see OQ-P0-002

## ASM-004 — €1M–€10M revenue is the right size band
- **Category:** ICP · **Confidence:** LOW
- **Reasoning:** below €1M there is not enough volume to justify €750/month; above €10M they likely have staff or an ERP.
- **Validate by:** record revenue band in every discovery interview; check where the pain actually clusters.
- **Owner:** founder · **Status:** OPEN

## ASM-005 — Accountants can become a distribution channel
- **Category:** GTM · **Confidence:** LOW — this is really HYP-002
- **Validate by:** 5 conversations with e-commerce-focused accountancy firms. Do they want to resell, refer, or do nothing?
- **Deadline:** after the first 3 direct pilots, not before
- **Owner:** founder · **Status:** OPEN

## ASM-006 — Exact Online's rate limits are workable for real volumes
- **Category:** Technical feasibility · **Source:** SRC-007 (60/min, 5,000/day per administration)
- **Confidence:** MEDIUM — steady state fits; historical backfill does not ([HIGH-03](audit.md))
- **Validate by:** measure the real call count for one month of one pilot's orders, end to end.
- **Deadline:** during the first pilot
- **Owner:** engineering · **Status:** OPEN

## ASM-007 — The n8n architecture is licence-compliant as built
- **Category:** Legal · **Source:** internal reasoning only, contradicted by a plain reading of SRC-011
- **Confidence:** LOW
- **Validate by:** written legal opinion or written confirmation from n8n.
- **Deadline:** before the first invoice — this is a blocker
- **Owner:** founder + counsel · **Status:** OPEN — see [CRIT-02](audit.md#crit-02)

## ASM-008 — Stroomlijn is not a high-risk AI system under the EU AI Act
- **Category:** Compliance · **Source:** reading of Annex III against the product
- **Confidence:** MEDIUM — reconciliation support is not obviously an Annex III use case, but the analysis is not written down
- **Validate by:** documented Annex III assessment, reviewed by counsel.
- **Deadline:** before claiming compliance in marketing
- **Owner:** founder · **Status:** OPEN — see [eu_ai_act.md](../07_security_compliance/eu_ai_act.md)

## ASM-009 — A deterministic matching engine reaches a high enough match rate to be worth buying
- **Category:** Product · **Confidence:** MEDIUM
- **Reasoning:** Shopify order IDs usually appear in Mollie payment metadata, so exact-ID matching should cover the bulk. Payouts aggregating many payments with fees deducted is the hard part.
- **Validate by:** run the matching rules offline against one real merchant's export before building any UI.
- **Success threshold:** see [CON-01](contradictions.md#con-01) — the three-band rule in [evaluation.md](../06_ai/evaluation.md) is canonical. One number, one place.
- **Owner:** engineering · **Status:** OPEN
- **⚠ Inverted by DEC-008.** Under the exception-resolution positioning, **the exceptions are the product.** A 99% match rate would mean the unmatched remainder is too small to sell and would *falsify* the business, not validate it. G2 must therefore measure two things: match rate **and** unmatched volume × time to clear. A high match rate with a trivial remainder is a genuine negative result and must not be explained away.

## ASM-010 — One founder can deliver pilots and build the product simultaneously
- **Category:** Capacity · **Confidence:** LOW ([HIGH-06](audit.md))
- **Validate by:** track hours per pilot for the first three. If onboarding exceeds ~16 hours per customer, self-service is a prerequisite to growth, not a later phase.
- **Owner:** founder · **Status:** OPEN

## ASM-011 — Customers accept EU/NL hosting as sufficient assurance
- **Category:** Sales · **Confidence:** MEDIUM — plausible for SME, untested
- **Validate by:** note every security/hosting objection in discovery calls.
- **Owner:** founder · **Status:** OPEN

## ASM-012 — Metered execution pricing is understandable to this buyer
- **Category:** Pricing mechanics · **Confidence:** LOW
- **Risk:** "executions" is an internal engineering unit. A webshop owner counts orders. An overage bill they cannot predict damages trust.
- **Validate by:** show the pricing page in discovery calls and ask them to explain it back.
- **Consider:** billing per **order** rather than per execution — same revenue, comprehensible unit.
- **Owner:** founder · **Status:** OPEN

---

## Retired assumptions

| ID | Assumption | Outcome |
|---|---|---|
| ASM-R01 | "Customers do not need to build their own workflows" | **Falsified by the strategy change** to SaaS; the engine and editor were rebuilt (DEC-003). |
| ASM-R02 | "The codebase is not under version control, so nothing is recoverable" (D-04, finding #0) | **Resolved** — git initialised, 14 commits, CI with a secrets gate. |
