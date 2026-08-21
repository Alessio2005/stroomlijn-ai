---
title: Open Questions
status: active
owner: founder
last_updated: 2026-08-20
source_of_truth: true
---

# Open Questions

Priorities: **P0** blocks development or the business · **P1** important ·
**P2** useful · **P3** future. Every question has an action and an owner. A
question without an action is a musing and does not belong here.

---

## P0 — blocking

### ~~OQ-P0-001 — Does the n8n licence permit this architecture once customers pay?~~ — **CLOSED 2026-08-18**
- **Answer: no, and the question no longer applies.** The Sustainable Use Licence
  permits use *"for your own internal business purposes or for non-commercial or
  personal use"* and distribution *"only if you do so free of charge for
  non-commercial purposes"* (verified in the vendor's own `LICENSE.md`). Serving
  paying customers is neither. No legal opinion was needed to read that.
- **What was done instead of asking:** the engine was removed. There is one
  engine, `StroomlijnEngine`, and it is entirely our own code. Migration 011
  makes the old value impossible at the database level.
- **Closed by:** [DEC-008](decisions.md#dec-008) · [ADR-N8N-002](adr_n8n_removal.md)

### OQ-P0-002 — How many Dutch businesses run Shopify AND Mollie AND Exact Online?
- **Why it blocks:** it is the actual market. Every forecast depends on it and nobody has computed it ([CRIT-03](audit.md#crit-03)).
- **Action:** bottom-up estimate — NL Shopify stores (BuiltWith / Shopify store data), × plausible Mollie share, × plausible Exact share, sanity-checked with an e-commerce accountant. Publish the method, not just the number.
- **Owner:** founder · **By:** before any funding conversation

### OQ-P0-003 — Will anyone pay the [DEC-013](decisions.md#dec-013) price for exception resolution?
- ~~*Will anyone pay €750/month for this?*~~ — **restated 2026-08-20.** The
  original wording is kept, struck through, because the history of what was asked
  matters: this question was priced against [DEC-002](decisions.md), which was
  retired on 2026-08-12. For eight days the most important open question in the
  business was stated against a number nobody was selling, in a document carrying
  `source_of_truth: true`.
- **Why it blocks:** zero customers. Everything else is theory.
- **What is actually being asked now:** whether a merchant pays the current
  hypothesis at all, and — the sharper half — whether they pay for *exception
  resolution* ([DEC-015](decisions.md#dec-015)) rather than for a sync. The
  amounts live in [pricing_strategy.md](../02_strategy/pricing_strategy.md) and
  are deliberately not repeated here (AGENTS.md rule 3).
- **Action:** 10 discovery interviews → 5 paid pilot offers, with the pricing test
  from [pricing_strategy.md](../02_strategy/pricing_strategy.md) §7 run inside the
  same calls and its decision rules fixed in advance. Success ≥3 paid pilots;
  failure ≤1 → revisit price or problem (ASM-002). CON-04 in
  [contradictions.md](contradictions.md) is the objection to running the pricing
  test that way and is still OPEN.
- **Owner:** founder · **By:** before building the Shopify connector — a deadline
  that has now passed, since Workstream F built it first. Recorded rather than
  quietly moved: see [CON-02](contradictions.md), which is the standing objection
  to exactly this ordering.

### OQ-P0-004 — Public Shopify app or custom app per merchant?
- **Why it blocks:** determines OAuth flow, review burden, timeline and distribution. Public apps must use GraphQL and pass Shopify review (SRC-003, SRC-004).
- **Action:** for the first 3 pilots a custom app per merchant is almost certainly right — no review, faster. Decide the public-app question only when pilots convert. Record as DEC-009.
- **Owner:** founder · **By:** before the Shopify connector

### OQ-P0-005 — Where does production run, and who is the processor?
- **Why it blocks:** nothing is deployed; no DPA can be signed without it; GDPR Article 30 records need it.
- **Action:** pick a provider with an EU/NL region, sign their DPA, record them as a subprocessor, then deploy.
- **Owner:** founder · **By:** before the first pilot touches real data

### OQ-P0-006 — Which legal entity signs the customer contract?
- **Why it blocks:** "B.V. i.o." cannot sign a DPA. A pilot handling financial data without a valid processor agreement is a GDPR breach on day one.
- **Action:** incorporate, or contract as a sole trader with the liability that implies. Decide deliberately.
- **Owner:** founder · **By:** before the first pilot

---

## P1 — important

### OQ-P1-001 — What is the actual match rate on real data?
- **Action:** obtain one merchant's Shopify order export + Mollie settlement export, run the matching rules offline, measure. This can be done in a spreadsheet before any code (ASM-009).
- **Owner:** engineering

### OQ-P1-002 — Should billing be per execution or per order?
- **Action:** test comprehension in discovery calls (ASM-012). Per-order is likely clearer and revenue-neutral.
- **Owner:** founder

### OQ-P1-003 — How long does a full historical backfill actually take?
- **Action:** compute the call budget against Exact's 5,000/day cap for a real order volume; set the onboarding promise from the answer, not from a marketing target ([HIGH-03](audit.md)).
- **Owner:** engineering

### OQ-P1-004 — Is Stroomlijn high-risk under the EU AI Act?
- **Action:** written Annex III assessment (ASM-008). Note Article 50 transparency duties already apply since 2026-08-02 (SRC-008).
- **Owner:** founder

### OQ-P1-005 — What do the existing Exact App Store competitors actually charge and where do they fail?
- **Action:** install or trial the Mollie reconciliation module and one Shopify→Exact integration. Document precisely what breaks (SRC-014, [HIGH-05](audit.md)).
- **Owner:** founder

### OQ-P1-006 — What are the real infrastructure and AI costs per customer?
- **Action:** measure during pilot one. Until then, unit economics are modelled, not known.
- **Owner:** founder

### OQ-P1-007 — Direct sales or accountant channel first?
- **Action:** run 3 direct pilots first; only then test the channel (ASM-005). Record as DEC-012.
- **Owner:** founder

---

## P2 — useful

- **OQ-P2-001** — Which exception types occur most often in practice? Determines what the approval UI must optimise for. *Action:* categorise everything the first pilot throws.
- **OQ-P2-002** — Do customers want a Slack/email digest instead of a dashboard? *Action:* ask in discovery.
- **OQ-P2-003** — What SLA can realistically be offered by one person? *Action:* define before publishing any SLA. The site already implies a response SLA.
- **OQ-P2-004** — Should the generic connectors (Moneybird, e-Boekhouden, SnelStart, KVK, VIES) be kept, frozen or removed? *Action:* freeze now; decide after 3 pilots.
- **OQ-P2-005** — Is `numeric` acceptable for ROI fields, or should everything move to integer minor units? *Action:* decide when the `Money` type is introduced (MED-06).

## P3 — future

- **OQ-P3-001** — Peppol: build only if a paying customer requires it. No Dutch mandate exists (SRC-010).
- **OQ-P3-002** — Flanders expansion. Not before 20 Dutch customers.
- **OQ-P3-003** — Additional payment providers (Adyen, Stripe as a customer PSP).
- **OQ-P3-004** — WooCommerce as a second commerce platform — it has the larger installed base (SRC-012).
