---
title: Contradictions
status: active
owner: founder
last_updated: 2026-08-20
source_of_truth: true
confidence: HIGH
review_date: 2026-09-12
---

# Contradictions

Places where two canonical documents assert incompatible things, or where a
document asserts something the external evidence does not support.

This file exists because the 2026-08-11 migration produced an internally
consistent *narrative* but left several load-bearing numbers and gates
disagreeing with each other. A contradiction between two source-of-truth
documents is worse than a missing document: it lets you pass a gate you have
not actually passed.

**Rule.** No contradiction may be closed by editing one side to match the other
without recording *why* that side won. Every entry below has a proposed
resolution and an owner.

Severity: **BLOCKING** = a decision will be made wrongly · **HIGH** = wastes
money or months · **MEDIUM** = will cause confusion.

---

## CON-01 — The G2 gate passes at a match rate the assumption register calls failure {#con-01}

**Severity:** BLOCKING · **Owner:** founder + engineering

| Document | Says |
|---|---|
| [master_roadmap.md](../11_roadmap/master_roadmap.md) G2 | gate: **≥70%** deterministic match on one merchant's real export (ASM-009) |
| [product_strategy.md](../03_product/product_strategy.md) Phase 6 | gate: match rate **≥70%** on real data (ASM-009) |
| [assumptions.md](assumptions.md) ASM-009 | **Success threshold: ≥90%** auto-matched on a real month |
| [evaluation.md](../06_ai/evaluation.md) | >90% strong · **70–90% usable but support-heavy** · <70% stop |
| [business_plan.md](../02_strategy/business_plan.md) | under ~70% the product is "a manual queue with extra steps" |

**The problem.** All five cite the same assumption, ASM-009. Three of them let
you proceed at 70%. ASM-009 itself only counts as *validated* at 90%. So a
measurement of, say, 78% would simultaneously pass G2, unblock Phase 6 of the
product roadmap, and leave the assumption that justifies the entire product
unvalidated. Nobody would notice, because each document is individually
consistent.

The 70–90% band is exactly where a real reconciliation engine is most likely to
land, so this is not a theoretical edge case — it is the probable outcome.

**Also wrong:** match rate is being used as a proxy for product value, and it is
not one. A 95% match rate on a merchant with 40 orders a month is worth nothing.
A 72% match rate on a merchant with 4,000 orders a month may be worth a great
deal. The gate should measure *residual manual work removed*, not a percentage.

**Proposed resolution.**

1. Adopt [evaluation.md](../06_ai/evaluation.md)'s three-band framework as the
   single rule; delete the bare "≥70%" from master_roadmap.md and
   product_strategy.md and replace with a pointer.
2. Make G2 a three-outcome gate, not pass/fail:

   ```text
   >90%      PASS       — strong technical signal, proceed
   70–90%    CONDITIONAL — proceed only with a written answer to:
                          what is the residual manual work, who does it,
                          and does the customer still save enough to pay?
   <70%      FAIL       — stop or redesign the matching hierarchy
   ```

3. Add a second, non-negotiable G2 measure alongside match rate:
   **minutes of manual work per 100 orders, before and after.** That is the
   number the customer actually buys.
4. Restate ASM-009's threshold to match. One number, one place.

**Note.** The band boundaries themselves are hypotheses. They were chosen before
any data existed. After the first real measurement, set them from the data and
record the change in `decisions.md`.

---

## CON-02 — G1 puts incorporation and hosting on the critical path of a spreadsheet exercise {#con-02}

**Severity:** BLOCKING · **Owner:** founder

[master_roadmap.md](../11_roadmap/master_roadmap.md) states:

> **Nothing after a gate starts before that gate passes.**

with the ladder `G0 → G1 → G2 → …`, where **G1** = legal entity exists, DPA
signable, production deployed, n8n licence answered — and **G2** = match rate
validated offline on real data.

But [open_questions.md](open_questions.md) OQ-P1-001 says of the same G2 test:

> This can be done in a spreadsheet before any code.

**The problem.** The roadmap forbids starting the cheapest, highest-information
experiment in the whole plan (1–2 days, a spreadsheet, no code) until the
founder has incorporated a company, signed a hosting DPA, deployed a production
environment and obtained a legal opinion on n8n — collectively ~€3–6k and
several weeks, per the roadmap's own gate-cost table.

That is backwards. G2 is the test most likely to invalidate the product, and it
is being sequenced behind the most expensive irreversible commitments. If G2
fails, every euro spent on G1 was spent on a company that should not have been
incorporated for this purpose.

**Proposed resolution.** Replace the single serial ladder with four independent
tracks that have their own gates and only converge before a paying customer
touches real data:

```text
TECHNICAL VALIDATION     G0-interviews → G2-offline match test
                         needs: one merchant's export, a spreadsheet
                         needs NOT: entity, hosting, n8n opinion

BUSINESS READINESS       discovery → pilot offers → paid pilots

LEGAL READINESS          entity · DPA template · processor mapping
                         gate: before any real customer data is processed

PRODUCTION READINESS     hosting · deploy · queue · DR
                         gate: before the first pilot runs in production
```

The convergence rule stays strict: **no real customer data is processed before
LEGAL READINESS and PRODUCTION READINESS have both passed.** What changes is
that the offline match test no longer waits for them.

**Caveat that must be written into the resolution.** The G2 export still
contains personal data (customer names, addresses, amounts). Obtain it
pseudonymised, or under a written one-page agreement with the merchant, and
delete it afterwards. "It's only a spreadsheet" is not a GDPR defence. This
does not require incorporation; a sole trader can sign it.

---

## CON-03 — The matching hierarchy rests on a fact Mollie's documentation does not support {#con-03}

**Severity:** BLOCKING · **Owner:** engineering · **Research item:** OQ-P0-SHOPIFY-MOLLIE-REFERENCE

[assumptions.md](assumptions.md) ASM-009 gives as its reasoning:

> Shopify order IDs **usually appear in Mollie payment metadata**, so exact-ID
> matching should cover the bulk.

**What the vendor documentation actually says.** Mollie's official
*Shopify: Manage orders* page (SRC-015) describes linking a Shopify order to a
Mollie payment as a **manual, human procedure**: open the order in Shopify,
select the Mollie payment notification in the timeline, expand it, copy the
payment code, then search for that code in the Mollie web app.

Mollie's `metadata` field on the Payments API (SRC-016) is real, and a *custom*
integration can write whatever it likes into it. But the prebuilt Mollie for
Shopify app is documented as sending a **payment description**, and no Mollie
documentation found states that a structured, machine-readable Shopify order ID
is written to `metadata` by that app, or that it is retrievable from the
Payments API in a stable format.

**Status: UNVERIFIED, leaning UNRELIABLE.** Not disproven — but the assumption
is currently supported by nothing except intuition, and the one piece of vendor
documentation that addresses it directly describes a manual workaround, which is
weak evidence *against*.

**Why this is the most dangerous entry on this page.** If the order ID is not
reliably machine-readable, the primary tier of the matching hierarchy
disappears, and matching falls back to amount + date + currency heuristics
across a settlement that aggregates dozens of payments with fees deducted. That
is a materially harder problem, it will land lower on the CON-01 band, and it
changes the product from "reconciliation" to "assisted guessing."

**Proposed resolution.** Promote to a P0 open question and answer it
empirically before any matching design is finalised:

```text
OQ-P0-SHOPIFY-MOLLIE-REFERENCE

Question: In the intended customer setup (Mollie's official Shopify app),
          is a Shopify order identifier reliably present in a machine-readable
          field on the Mollie payment object retrieved via the Payments API?

Method:   One live Shopify store + Mollie account. Place test orders across
          payment methods (iDEAL, card, Klarna/BNPL, PayPal). Retrieve each
          payment via the Payments API. Inspect metadata, description and
          every other field. Repeat for a refund and a partial refund.
          Then repeat against 30 days of a real merchant's payments.

Outcomes: VERIFIED            — machine-readable, stable, present >99%
          PARTIALLY VERIFIED  — present but only in free-text description,
                                or absent for some payment methods
          UNRELIABLE          — absent or non-deterministic
          UNKNOWN             — not yet tested

Impact:   Determines tier 1 of the matching hierarchy. If UNRELIABLE,
          re-derive the hierarchy before writing any matching code, and
          re-run the CON-01 band estimate.
```

Cost: a few hours. It should have been the first thing done.

---

## CON-04 — Pricing is recorded as a decision and as an unvalidated assumption at the same time {#con-04}

**Severity:** HIGH · **Owner:** founder

| Document | Says |
|---|---|
| [decisions.md](decisions.md) DEC-002 | Prices **are** €750 / €1,500 / €2,500 |
| [current_state.md](current_state.md) | "Canonical prices are the ones in the database and on the website" *and* "All figures are **ASSUMPTIONS**" |
| [assumptions.md](assumptions.md) ASM-002 | confidence **LOW**, no customer evidence |

A price can be a decision (this is what we will quote) or a validated fact (this
is what people pay). The documents currently blur the two, and the word
"canonical" is doing the blurring — it means "this is the number all documents
must agree on," but reads as "this number is settled."

**New external evidence that sharpens the problem.** A2X — the closest thing to
a global reference product for e-commerce payout reconciliation, and the
comparison any informed buyer or investor will reach for — is priced from
roughly **$29–$79 per month** (SRC-017), with plans tiered by order volume and
integrations into QuickBooks Online, Xero, Sage and NetSuite (SRC-018).

Stroomlijn's entry plan is **€750/month**: roughly **10–25×** A2X's list price.

That gap is not automatically fatal. A2X is not documented as supporting Exact
Online (SRC-018 — *absence of evidence, not evidence of absence; verify with A2X
directly*), it does not handle Dutch VAT posting into a Dutch ledger, and it
does not do exception handling with human approval. There is a real argument
that Stroomlijn sells a different and more valuable thing.

But the argument has to be **made and tested**, not assumed. Right now no
document contains it. And a €750 entry price with a €9,000 annual commitment
sits in the worst possible place: too expensive to sell self-service, too cheap
to justify a long enterprise sales cycle.

**Proposed resolution.**

1. Reclassify DEC-002 as **"the list price we will test"** — a pricing
   hypothesis with an explicit falsification condition, not a settled fact.
2. Add the A2X anchor, the Exact App Store incumbents (~€100 one-off setup,
   SRC-014) and the cost of the manual alternative to
   [pricing.md](../02_strategy/pricing.md), and write the value argument that
   has to hold for a 10–25× premium.
3. Carry ASM-012 (executions vs. orders as the billing unit) into the same test.
   A buyer who cannot predict the bill will not sign.

---

## CON-05 — The revenue ambition is not reachable on the stated ICP {#con-05}

**Severity:** BLOCKING · **Owner:** founder

This is the most consequential finding in this document, and no existing file
states it.

CRIT-03 in [audit.md](audit.md#crit-03) correctly says the market size was never
computed. It was still not computed. Here is a first bottom-up pass, with every
step and every weakness exposed — see
[research_plan.md](research_plan.md#rf-01) for the full derivation and sources.

```text
~89,000   active NL webshops (2026)                          SRC-019
×  ~5-8%  plausibly above €1M annual revenue                 derived, weak
        → ~4,500-7,000 shops in the ICP revenue band
× 20-30%  Shopify share within that band                     derived, weak
        → ~900-2,100 NL Shopify shops above €1M
× 40-60%  using Mollie as PSP                                derived, weak
        → ~360-1,260
× 20-35%  keeping books in Exact Online                      derived, weak
        → ~70-440 businesses match all three criteria
```

**So the ICP defined in [icp.md](../02_strategy/icp.md) plausibly contains a few
hundred businesses, not thousands.**

At the current €750/month entry price, capturing **100%** of a 70–440 business
market produces **€0.6M–€4.0M ARR**. A realistic 10–20% share produces roughly
**€63k–€790k ARR**.

**What this contradicts.** Any €3M ARR / €250k MRR objective on the current
wedge. Not because the ambition is wrong, but because the arithmetic does not
reach it: €3M ARR at €1,250 average would need 200 customers — **45% of the most
optimistic estimate of the entire market, and nearly 3× the pessimistic one.**
No B2B software company has ever captured 45% of its addressable market.

**What this does *not* mean.** It does not mean the wedge is wrong. A wedge is
chosen for sharpness, not size — concrete prospect identification, concrete
demo, concrete integration scope. Shopify + Mollie + Exact is a good wedge for
exactly those reasons.

It means **the wedge cannot also be the company.** One of these must be true:

```text
A  The company is a small, high-margin, few-hundred-customer business.
   Perfectly respectable. Bootstrap economics. No investor story.
   Requires: honest financial model, no hiring plan, no funding round.

B  The architecture becomes provider-agnostic and the wedge is customer
   configuration #1 of many.
   Requires: canonical model + connector abstraction as real engineering
   constraints, and evidence that the pain generalises across combinations.

C  The price is much higher than €750 and the ICP is much larger businesses.
   Requires: a completely different ICP, sales motion and product.
```

**Proposed resolution.** This is a founder decision, not a documentation fix.
Record it in `decisions.md` as DEC-006 with the reasoning visible. Per the
2026-08-12 direction, the working answer is **B with the MVP frozen** — broad
architecture, narrow build, evidence-driven expansion order. That choice must be
justified by the numbers above rather than by preference, and
[growth_strategy.md](../02_strategy/growth_strategy.md) must state what would have
to be true for it to work.

**Confidence warning.** Every multiplier above is *derived, not measured*. The
Shopify-within-band, Mollie-share and Exact-share figures are estimates with no
primary source. The output range spans **6.3×** from bottom to top. This
calculation is good enough to rule out a €3M ARR wedge; it is **not** good
enough for a funding document. See OQ-P0-002.

---

## CON-06 — No vocabulary distinguishes "do not invest" from "worthless" {#con-06}

**Severity:** MEDIUM · **Owner:** founder

[current_state.md](current_state.md) says under **WHAT NOT TO BUILD**:

> More connectors. Seven exist and none has ever been used by a customer.

[open_questions.md](open_questions.md) OQ-P2-004 says: freeze now, decide after
three pilots.

Both are correct as build guidance. Neither gives the existing Moneybird,
e-Boekhouden, SnelStart, KVK and VIES connectors a **status**, so a reader — and
particularly a coding agent — cannot tell whether they are dead code to be
deleted, scope creep to be resisted, or assets that lower the cost of the
expansion path CON-05 says the company probably needs.

Under the revised strategy they are the third thing, and that has to be written
down or it will be lost.

**Proposed resolution.** Introduce an explicit connector status vocabulary and
apply it in [README](../05_integrations/README.md):

```text
ACTIVE           on the validated customer path; invest
EXPANSION ASSET  already built; may enable future expansion; do not
                 invest further, do not delete, keep compiling and tested
FROZEN           built but no expansion thesis; no investment
EXPERIMENTAL     prototype; not production
DEPRECATED       scheduled for removal
UNKNOWN          not yet classified — must not persist
```

Default classification today: Shopify **(missing — must be built)**, Mollie and
Exact Online **ACTIVE**; Moneybird, e-Boekhouden, SnelStart **EXPANSION ASSET**;
KVK and VIES **FROZEN**.

**The rule that makes this safe:** an EXPANSION ASSET is *not* a roadmap
commitment. It confers no priority. It only means the code stays, stays tested,
and is counted as a cost reducer if and when evidence justifies expansion.

---

## CON-07 — The n8n licence question is framed as more open than the licensor states {#con-07}

> **RESOLVED 2026-08-18 — and resolved the way this entry recommended.** The
> "proposed resolution" below says *engine migration comes first and the legal
> opinion confirms rather than unblocks*. What happened is the stronger version
> of that: the engine was removed entirely, so there is nothing left for an
> opinion to confirm. Migration 011 makes the old value impossible at the
> database level and a CI guard fails the build if the name reappears in the
> source tree. No letter was sent to `license@n8n.io` and none is needed.
> See [DEC-008](decisions.md#dec-008), [ADR-N8N-002](adr_n8n_removal.md),
> [audit.md CRIT-02](audit.md#crit-02) and OQ-P0-001, all of which now agree.
>
> Statused on 2026-08-20. It stayed marked OPEN for two days after it was
> resolved — the same defect as F-07, in the same week, in a second register.

**Severity:** HIGH · **Owner:** founder + counsel

[audit.md CRIT-02](audit.md#crit-02) frames this as "a legal question with real
money on it." [assumptions.md](assumptions.md) ASM-007 says the compliance claim
rests on "internal reasoning only, contradicted by a plain reading of SRC-011."

Both understate what the licensor publishes. n8n's own help centre (SRC-020)
states that **hosting and managing clients' workflows and credentials inside
your own internal n8n instance requires an Enterprise licence**, and that
**embedding n8n in a product where those workflows are exposed to clients
requires a white-label Embed licence**.

That is a description of Stroomlijn's architecture, published by the licensor,
not an inference from licence text.

**This does not make it settled.** Help-centre guidance is not the licence, and
Stroomlijn's customers do not author or see n8n workflows — which is genuinely
different from the case n8n describes. There is a real argument. But the
documents should stop describing this as an open question with two balanced
sides. The burden of proof sits on Stroomlijn, and the mitigation the audit
already recommends (put every workflow on `StroomlijnEngine`; make the
reconciliation vertical `StroomlijnEngine`-only) is cheap, greenfield and
removes the exposure entirely.

**Proposed resolution.** Raise ASM-007 to a named risk with a trigger
(see [risk_register.md](risk_register.md) LEG-01), keep OQ-P0-001, and reorder
the mitigation so that *engine migration comes first and the legal opinion
confirms rather than unblocks*. Written confirmation from `license@n8n.io`
(SRC-020) is a cheaper first step than counsel and should be sent this week.

---

## CON-08 — The e-invoicing position is correct but a year out of date on direction {#con-08}

**Severity:** MEDIUM · **Owner:** founder

[peppol.md](../05_integrations/peppol.md) and
[current_state.md](current_state.md) state there is no Dutch B2B e-invoicing
mandate and that ViDA cross-border reporting starts 2030-07-01. **Both remain
correct** (SRC-009, SRC-010) and the refusal to sell urgency on a non-existent
mandate should not change.

What has moved: the EY report to the Tweede Kamer recommends **Peppol as
mandatory infrastructure** with domestic B2B e-invoicing from **2030-01-01**,
phased through 2032, and the draft bill goes to internet consultation in
**Q4 2026** (SRC-021). The direction of travel is now firmer than "the cabinet
is still weighing this."

**Proposed resolution.** Keep Peppol out of the wedge and out of marketing.
Reclassify from "future capability" to **"regulatory monitoring topic with a
dated review"** — review at the Q4 2026 consultation, and again if a paying
customer asks. Nothing gets built.

---

## Resolution status

| ID | Severity | Blocks | Status | Owner |
|---|---|---|---|---|
| CON-01 | BLOCKING | G2 decision validity | OPEN | founder + eng |
| CON-02 | BLOCKING | starting the cheapest experiment | OPEN | founder |
| CON-03 | BLOCKING | matching design | OPEN | engineering |
| CON-04 | HIGH | pricing conversation | OPEN | founder |
| CON-05 | BLOCKING | strategy, financial model, funding | OPEN | founder |
| CON-06 | MEDIUM | agent + roadmap clarity | OPEN | founder |
| CON-07 | HIGH | first invoice | **RESOLVED 2026-08-18** — the engine was removed ([DEC-008](decisions.md#dec-008)) | — |
| CON-08 | MEDIUM | regulatory claims | OPEN | founder |

**Seven of the eight are still open, and four of those are BLOCKING.** Phase 2 of
the migration resolves CON-01, CON-04, CON-06 and CON-08 *in the canonical
documents* — which is not the same as resolving them. CON-02, CON-03 and CON-05
require founder decisions or empirical work that documentation cannot supply.
CON-07 is closed and is the only one that is: it was closed by deleting the thing
it was about, not by answering the question.

**CON-03 is the one that touches code shipped in Phase 11.** The Shopify
connector is built, and it is built so that the reference-extraction strategy is
named, tested and swappable rather than assumed — precisely because this
contradiction is unresolved. See [shopify.md](../05_integrations/shopify.md) and
founder checklist item 9. Building around an open contradiction is not the same
as closing it.
