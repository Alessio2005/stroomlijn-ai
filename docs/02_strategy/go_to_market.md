---
title: Go-to-Market
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Go-to-Market

**Status: DRAFT.** No customer has ever been contacted. This is a plan, not a
playbook.

## The strategic reality

The beachhead is plausibly **60–300 businesses**
([market_analysis.md](market_analysis.md)). That is small enough to enumerate.

**Consequence: this is a direct-sales motion, not a marketing motion.** Content,
SEO and ads make sense against tens of thousands of prospects. Against a few
hundred, you build a list and contact them one at a time. The archived plan's
content/SEO/webinar strategy was designed for the wrong market size.

## Phase 0 — Prove the problem exists (now, before any code)

**Goal:** 10 conversations with businesses matching the ICP.
**Cost:** time only. **Deliverable:** ASM-001 answered.

Build the list from BuiltWith-style Shopify detection on `.nl` domains, checking
for Mollie at checkout. Reach the owner directly — this segment answers LinkedIn
and email.

Ask, and do not pitch:
1. Who reconciles Mollie payouts against your orders? How long does it take?
2. When did that last go wrong, and how did you find out?
3. What do you use today? What annoys you about it?
4. What happens at month-end?
5. What would have to be true for you to pay to make this go away?

**Gate:** if fewer than 5 of 10 recognise the problem as painful, **stop and
re-pick the wedge.** Do not build the Shopify connector.

## Phase 1 — Three paid pilots

**Goal:** three businesses paying real money. **Success:** ≥3 paid. **Failure:** ≤1.

Price the pilot at the real price with the implementation fee, possibly at a
discount — but **not free**. Free pilots do not test willingness to pay, and
unpaid customers do not give real feedback.

Deliver manually where necessary. Founder-built, founder-run, founder-supported.
Measure the hours (ASM-010).

**Gate:** if nobody pays, the price or the problem is wrong. Revisit ASM-002
before writing more code.

## Phase 2 — Repeatability

Only after three pilots run for two months without founder intervention:
templates, self-service onboarding, a real website with real case studies and
measured numbers.

## Phase 3 — Channel

Accountants (HYP-002) and the **Exact Online App Store** listing. The App Store is
probably worth more than everything else combined — competitors are there and it
is where Exact users look. Investigate the listing requirements early even if the
build comes later.

## Channels assessed

| Channel | Fit | Verdict |
|---|---|---|
| Direct outbound to an enumerated list | High | **Primary.** The market is small enough to name. |
| Exact Online App Store | High | Investigate now, build later. Where competitors already are. |
| Accountants | Medium–High | Phase 3. High leverage, long cycle, gatekeepers (persona "Peter"). |
| Shopify App Store | Medium | Only if the public-app route is chosen (OQ-P0-004). Crowded, international. |
| Content / SEO | Low | Wrong tool for a few hundred prospects. |
| Paid ads | Very low | Do not. |
| Events / webinars | Low | Not until there are case studies. |

## What must be fixed before any of this

1. Remove unsubstantiated claims from the website ([positioning.md](positioning.md#messaging-that-must-be-removed)).
2. Deploy something — there is currently nothing to show.
3. Resolve the entity question (OQ-P0-006) — a pilot needs a signable DPA.
4. Build a demo with realistic fake data. This segment buys what it can see.
