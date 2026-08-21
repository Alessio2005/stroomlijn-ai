---
title: Ideal Customer Profile
status: active
owner: founder
last_updated: 2026-08-15
source_of_truth: true
---

# Ideal Customer Profile

**One ICP. Everything else is a future hypothesis.** (DEC-001)

## The profile

| Attribute | Value | Classification |
|---|---|---|
| Country | Netherlands | FOUNDER DECISION |
| Commerce platform | **Shopify** | FOUNDER DECISION |
| Payment provider | **Mollie** | FOUNDER DECISION |
| Bookkeeping | **Exact Online** | FOUNDER DECISION |
| Revenue | €1M–€10M | ASSUMPTION (ASM-004) |
| Order volume | 500–15,000/month | ASSUMPTION — the real qualifier |
| Staff | 5–50 | ASSUMPTION |
| Buyer | Owner-director, or finance/ops lead | ASSUMPTION |
| Influencer | External accountant | ASSUMPTION — often the real decision-maker |

**All three systems must be present.** Two out of three is not a customer; it is a
future connector project. This is the discipline the previous documents lacked.

## Qualifying signals

- Someone reconciles Mollie payouts against Shopify orders **by hand**, monthly.
- Month-end close is late because payouts don't tie out.
- The accountant complains about the webshop's administration.
- Refunds and chargebacks are booked late or wrong.
- They sell into other EU countries (OSS/VAT complexity — where generic
  international integrations are weakest).
- They already tried an App Store integration and it "sort of works".

## Disqualifying signals

- Under ~€500k revenue — the pain does not justify €750/month.
- Over ~€25M — they have in-house finance staff or an ERP; different sale.
- No Exact Online (for now — Moneybird, e-Boekhouden and SnelStart connectors
  exist but are frozen, OQ-P2-004).
- Marketplace-only (bol.com, Amazon) with no own webshop.
- Wants a general-purpose automation tool. That is not what is being sold.

## Personas

### "Sanne" — owner-director, €3M webshop, 12 staff
Runs marketing and buying. Does the administration on Friday afternoons and hates
it. Buys on time saved and on not being surprised by the accountant. Decides
quickly if the demo uses her own numbers. **Wants:** to stop thinking about it.
**Fears:** something books wrong and she finds out in March.

### "Peter" — external accountant, small practice, 40 clients
Not the buyer but the gatekeeper. Will veto anything that writes to Exact without
control. Has seen integrations create a mess he had to clean up. **Wants:** clean
books, an audit trail, no surprises. **Fears:** an automation posting nonsense at
volume. **If Peter is against it, the deal dies** — which is precisely why the
approval queue and audit trail are the product, not features of it.

### "Mo" — ops/finance lead, €8M webshop, 30 staff
The daily user. Lives in exceptions. **Wants:** one queue, sorted by what matters,
with enough context to decide in seconds. **Fears:** another dashboard to check.

## Jobs to be done

1. Make sure every order that was paid is booked, exactly once.
2. Make a Mollie payout tie out to the orders and fees inside it.
3. Find out *today* when something doesn't match, not at month-end.
4. Show the accountant what happened and why, without a phone call.
5. Handle refunds, chargebacks and partial refunds correctly.

## What was rejected, and why

The archived plans targeted "NL SMEs, 5–100 staff, €0.5–25M, in business services,
wholesale/e-commerce, healthcare-adjacent, construction supply and agencies".

That is not an ICP — it is a description of the Dutch economy. It cannot produce a
prospect list, a specific message, a specific integration, or a repeatable demo.
It is **DEPRECATED**.

## Open

- **OQ-P0-002** — how many businesses match all three systems?
- **ASM-004** — is €1M–€10M the right band, or is order volume the better qualifier?
- **ASM-001** — is this actually painful enough to pay for?
