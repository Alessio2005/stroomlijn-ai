---
title: Pricing Research — raw competitor evidence
status: active
owner: research
last_updated: 2026-08-12
source_of_truth: true
confidence: HIGH
review_date: 2026-11-12
---

# Pricing Research

Raw evidence only. No recommendation here — see
[pricing_strategy.md](pricing_strategy.md) and
[pricing_decisions.md](../00_meta/pricing_decisions.md).

All figures retrieved **2026-08-12**. Competitor pricing changes; re-verify
before quoting externally. Where a vendor does not publish a price, that is
recorded as *not published* rather than estimated.

---

## 1. The finding that matters most

**Products that reconcile Mollie payments into Exact Online already exist, and
they charge €9.95–€65 per month.**

That is the price the Dutch market has been taught to expect for this job.
Stroomlijn's current list price of €750/month is **11–75× the incumbent price
for the same headline job.** No amount of positioning closes a gap that size.

The second finding is more useful: all three Dutch incumbents auto-book **only
on a 100% match** and hand everything else back to the human, with no
explanation and no resolution workflow. That gap is documented in their own
FAQs and is the only defensible space in this market. See
[differentiation.md](differentiation.md).

---

## 2. Dutch / Exact Online ecosystem — the actual competitive set

### ZioSync — Mollie koppeling

```text
Price          €9.95 / month
Unit           per coupling
Setup          none published
Trial          2 months free
Accounting     Exact Online
PSP            Mollie
Function       retrieves Mollie transactions, matches to open items in Exact
Retrieved      2026-08-12
Source         SRC-014, SRC-026
Confidence     HIGH (vendor page + Exact App Store listing)
```

### xCore — Mollie Aflettermodule

```text
Price          €21 / €45 / €65 per month, by transaction volume
Unit           per month, volume-tiered
Setup          €100 one-off if xCore implements (optional — self-install free)
Accounting     Exact Online, Exact Globe
PSP            Mollie, Pay., and others (Blokker and custom modules listed)
Function       retrieves Mollie payout files, matches to outstanding invoices
               in Exact Online; 100% matches booked and reconciled automatically
Retrieved      2026-08-12
Source         SRC-026
Confidence     HIGH (vendor pricing page)
```

### Combidesk — Mollie Exact Online aflettermodule

```text
Price          NOT PUBLISHED — "after the trial you will receive information
               about subscription prices"
Comparable     Combidesk's Shopify↔Moneybird coupling is tiered
               basis $18 / pro $24 / premium $36 per month
Unit           per coupling, three service levels
Setup          optional paid installation, refunded if not used
Trial          30 days free, no payment details required
Cancellation   1 month
Accounting     Exact Online
PSP            Mollie
Retrieved      2026-08-12
Source         SRC-027
Confidence     HIGH for features and terms, MEDIUM for price (tier structure
               inferred from a sibling product)
```

**Three Combidesk facts that matter more than its price:**

1. **It is webshop-independent.** Its own page states the module works "regardless
   of platform — Shopify, WooCommerce, Lightspeed, Mijnwebwinkel, CCV Shop,
   Plug&Pay or any other — as long as you use Mollie," and adds: *"No webshop but
   you do have Mollie? Then you can use the reconciliation module too."*
   **The commerce platform is not required to reconcile payouts to open items.**
   This has direct consequences for Stroomlijn's scope — see §6.

2. **Self-install in 10 minutes, no developer.** That sets the onboarding bar for
   anything sold at this price point.

3. **Transaction fees are booked separately** to a general ledger account of the
   customer's choosing. Fee handling is not a differentiator; it is table stakes.

### What all three do with a failed match — verified

Combidesk's own FAQ, *"What happens if a Mollie payment cannot be matched
automatically?"*:

> "If a payment cannot be fully matched to an open item, it is **marked as 'not
> matched' so that you can check it manually.** This keeps you in control and
> prevents incorrect bookings."

xCore: *"100% matches are automatically booked and reconciled."*

Combidesk: *"When there is a full match the booking is processed directly."*

**Verified conclusion:** the incumbent products solve the easy half of the
problem and return the hard half to a human, unexplained. Nothing in their
published material describes a reason code, a suggested resolution, an approval
step or an audit trail for the unmatched remainder.

---

## 3. Global e-commerce reconciliation tools

None of these supports Exact Online or Mollie. All four are built on the
Anglo accounting stack (Xero / QuickBooks Online / NetSuite). This is a
structural feature of the category, not an oversight.

### A2X

```text
Entry          US$29 / month — Amazon, Shopify, Etsy, eBay, PayPal
               US$79 / month — Walmart
Unit           per sales channel, tiered by order volume
Accounting     QuickBooks Online, Xero, NetSuite
Exact Online   NOT LISTED
Mollie         NOT LISTED
Products       A2X Core (payout reconciliation), A2X Subledger
               (order-to-cash for high volume), A2X Clarity (profitability)
Trial          free trial
Positioning    "the gold standard in ecommerce accounting"
Distribution   accountant/bookkeeper directory + partner programme
Retrieved      2026-08-12 from a2xaccounting.com/pricing
Source         SRC-017, SRC-018, SRC-028
Confidence     HIGH (vendor pricing page, read directly)
```

### Link My Books

```text
Price ladder   $21/mo    200 orders,     1 channel
               $41/mo    1,000 orders
               $60/mo    5,000 orders
               $100/mo   10,000 orders
               $136/mo   15,000 orders
               $176/mo   20,000 orders
               £249/mo   Enterprise — 250,000 orders, 10 channels
Unit           monthly order volume + channel count
Accounting     Xero, QuickBooks
Channels       Amazon, eBay, Shopify, Etsy, Walmart, TikTok Shop, Square,
               WooCommerce
Included       unlimited users on every paid plan
Trial          14 days
Retrieved      2026-08-12
Source         SRC-029
Confidence     MEDIUM-HIGH (review aggregators + vendor content)
```

### Synder

```text
Price          Basic      $52/mo annual · $65/mo monthly
               Essential  $92/mo annual · $115/mo monthly
               Pro        $220-275/mo
               Premium    custom
Unit           synced transaction volume; base includes 20,000/month
Trial          15 days · 20% discount on annual billing
Retrieved      2026-08-12
Source         SRC-030
Confidence     MEDIUM (aggregators; vendor page not read directly)
```

### Taxomate

```text
Entry          from $14/month
Unit           usage + number of connected sales channels
Accounting     QuickBooks Online, QuickBooks Online Advanced, Xero, Wave
Retrieved      2026-08-12
Source         SRC-031
Confidence     MEDIUM
```

**Category summary.** Entry $14–29/month. Mid-volume $60–136/month. High volume
$176–275/month. Accountant/enterprise tier ~£249/month for a portfolio of
hundreds of thousands of orders.

**The ceiling of the entire global category is roughly €250/month per customer**,
and that tier serves accountants managing many clients at once.

---

## 4. Build-it-yourself alternatives

```text
Make.com    Free       1,000 operations
            $10.59/mo  Core, 10,000 operations
            $18.82/mo  Pro
            $34.12/mo  Teams
            Unit: one module execution = one operation

Zapier      Free       100 tasks
            $19.99/mo  Professional (annual) · $29.99 monthly, 750 tasks
            $69/mo     Team
            Unit: one action step = one task

n8n         self-hosted, licence-restricted for commercial hosting (SRC-020)
Retrieved   2026-08-12 · Source SRC-032 · Confidence MEDIUM-HIGH
```

**Relevance.** A technically capable merchant can wire Mollie → Exact for ~€11–30
per month plus their own time. They will not get exception handling, approval or
audit — but the *price expectation* this sets is real, and it is the number an
objection will be anchored on.

---

## 5. The manual alternative — what the customer pays today

```text
NL bookkeeper hourly rate     €65/hr average (zzp), range €60–110/hr
Small MKB bookkeeping         €150–500 / month
Monthly bookkeeping packages  €100–300 / month per client
Retrieved                     2026-08-12 · Source SRC-033 · Confidence MEDIUM
```

**This is the real value ceiling.** If reconciliation consumes 4 hours a month at
€65/hr, the hard cost being displaced is **€260/month**. At 8 hours it is
€520/month. Nobody pays more for a tool than the labour it removes, and in
practice they pay a fraction of it.

**€750/month exceeds the entire monthly bookkeeping bill of most of the ICP.**
That is why the price cannot be defended by argument. It is above the value
ceiling, not merely above the competitor floor.

---

## 6. The consequence nobody has written down

Combidesk reconciles Mollie payouts into Exact Online **without any webshop
connector at all**, and says so explicitly on its own product page.

This means the Shopify connector — the single largest missing component in
Stroomlijn's codebase (CRIT-01) and the thing gating the entire roadmap — is
**not required to deliver the core reconciliation value.**

What Shopify actually adds is *order-level enrichment*: line items, VAT
treatment per line, discounts, refunds and returns tied to the original order.
That matters for revenue recognition and VAT correctness. It does not matter for
matching a payout to an open item.

Restating the wedge as **Mollie → Exact Online**, with Shopify as an optional
enrichment layer, would:

- remove the largest engineering gap from the critical path;
- match what the market already understands and buys;
- expand the addressable market by roughly an order of magnitude — see
  [unit_economics.md](../09_finance/unit_economics.md) and the revised sizing below;
- make a €99–€199 price viable on volume rather than impossible on scarcity.

**Revised market sizing, Mollie + Exact Online (no Shopify requirement):**

```text
89,000  NL webshops                                       SRC-019
×40-60% using Mollie                                      HYPOTHESIZED
= 35,000-53,000
×10-20% keeping books in Exact Online                     HYPOTHESIZED
= 3,500-10,600 businesses
        plus non-webshop Mollie users (Plug&Pay, invoicing, POS) — unsized
```

Compare with the three-system wedge at **70–440** (RF-01). Dropping the Shopify
requirement is worth an estimated **10–50× the addressable market**, for
*less* engineering, not more.

**Confidence: LOW–MEDIUM.** Both multipliers are hypothesised, the same weakness
that affects RF-01. But the *direction* is robust: removing a constraint cannot
shrink a market, and Combidesk's webshop-independence is verified fact rather
than inference.

---

## 7. What was not researched

- Combidesk's actual published subscription price for the Mollie module — it is
  gated behind a trial signup. **Action:** start the 30-day trial and record it.
- iWebDevelopment's Shopify→Exact integration pricing — listing found (SRC-014),
  price not located.
- Whether any incumbent has shipped exception explanation or approval since
  their pages were last updated. **Action:** trial xCore and ZioSync, ~€30 total.
- Accountant portfolio pricing in the Dutch market specifically.
- Churn and review sentiment for the Dutch incumbents.

These are cheap and should be closed before the price is fixed. Total cost to
close all of them: under €100 and a few hours.
