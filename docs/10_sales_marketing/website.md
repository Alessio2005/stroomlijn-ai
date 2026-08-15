---
title: Website
status: draft
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Website

**Built, never deployed.** Seven Dutch pages in `stroomlijn-website/`:
`index`, `diensten`, `aanpak`, `hoe-het-werkt`, `cases`, `over-ons`, `contact`.

## Must be corrected before deployment

These are not stylistic notes. Several are claims that cannot be substantiated
([HIGH-02](../00_meta/audit.md), [HIGH-04](../00_meta/audit.md)).

| Page | Problem | Action |
|---|---|---|
| `aanpak.html` | "AVG & EU AI Act: geregeld" | **Remove.** No DPIA, no DPA, no privacy policy, no legal entity |
| `index.html` | "Errors down 90%+" | **Remove.** Zero customers, no measurement |
| `index.html` | "5–20 hours per week saved" | **Remove or qualify** as an illustrative estimate |
| `cases.html` | Three "cases" with hours and euros | **Relabel as illustrative examples.** They describe customers that do not exist |
| all | "First automation running within 30 days" | **Qualify.** Full historical reconciliation takes weeks (SRC-007) |
| all | Positioning is generic SME automation | **Rewrite** for the Shopify+Mollie+Exact wedge (DEC-001) |
| — | No privacy policy | **Add** — legally required |
| — | No terms | **Add** |
| — | No subprocessor list | **Add** |

## Structure for the wedge

The current site sells a generic automation service. It should sell one thing.

```
Home            The problem: your Mollie payouts don't tie out to your Shopify orders
How it works    Connect three systems → match → exceptions → approve → booked
Exceptions      The differentiator, shown concretely with a real payout example
Pricing         Three plans, honest about the implementation fee and timeline
Security        RLS, encryption, EU hosting, audit trail — this buyer cares
About           Who is behind it
Contact         Book a conversation
```

Drop: `cases` (until real ones exist) and `diensten` (agency framing).

## What sells to this buyer

A **screenshot of a real exception**. "Payout #12842 does not balance — €47.31
unaccounted across 43 payments, €181.22 fees and 2 refunds. Here is what we think
happened."

That is more persuasive than any claim, because the buyer recognises it
immediately as the thing that ruins their Friday afternoon.

## Priority

**Low, until there is something to sell.** The site is a landing page for
conversations the founder starts, not a lead engine — the market is a few hundred
businesses ([go_to_market.md](../02_strategy/go_to_market.md)). Fix the false
claims, publish something honest and minimal, then go and talk to people.
