---
title: Partnerships
status: research
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Partnerships

## HYP-002 — accountants as a distribution channel

**Hypothesis.** One accountancy practice with 30 e-commerce clients is 30
introductions from one relationship.

**Why it matters:** it is the only path to the optimistic scenario
([scenarios.md](../09_finance/scenarios.md)).

**Evidence:** none. Zero conversations held.

**Test:** 5 conversations with accountancy practices serving e-commerce clients.
Do they want to resell, refer, or nothing? What would they need?

**Success:** ≥2 willing to introduce a client. **Failure:** 0 interested → direct
sales only.

**When:** after 3 direct pilots, not before. Selling through a channel a product
you have never sold directly means learning two things at once and understanding
neither.

**Blocked by:** delegated cross-tenant access does not exist
([authorization.md](../04_technical/authorization.md)). An accountant cannot
manage multiple client tenants today. Design that before testing the channel.

## Exact Online App Store — probably the highest-value partnership

Competitors are already listed there (SRC-014). It is where the ICP looks for
solutions, and it converts intent that outbound has to manufacture.

**Action:** investigate listing requirements early, even though the build comes
later. Requirements may constrain architecture, and finding that out after
building is expensive.

Unknown: review process, revenue share, technical requirements, timeline.
**Research this before the Shopify connector is finished.**

## Shopify App Store

Only relevant if the public-app route is chosen (OQ-P0-004). Crowded and
international; a Dutch-bookkeeping niche app is unlikely to be discovered
organically. **Lower priority than the Exact store**, which is counter-intuitive
but follows from where the buyer looks.

## Mollie

Mollie maintains a partner ecosystem. Worth investigating — but note the awkward
overlap: Stroomlijn reads merchants' Mollie data while potentially using Stripe for
its own billing ([stripe.md](../05_integrations/stripe.md)). Not a blocker, but be
prepared for the question.

## Not pursuing

Reseller agreements with IT firms (no product to resell reliably yet) ·
white-label (dilutes the brand before it exists) · integration partnerships with
other SaaS (nothing to integrate with yet).

## Order of investigation

1. Exact Online App Store requirements — **now**, cheap, may constrain design
2. Accountant conversations — after 3 pilots
3. Mollie partner programme — opportunistic
4. Shopify App Store — only if the public-app route is chosen
