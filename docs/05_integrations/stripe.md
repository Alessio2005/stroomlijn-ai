---
title: Stripe (Stroomlijn's own billing)
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Stripe — Stroomlijn's own billing

> **This is how Stroomlijn charges its customers.** It is not a customer-facing
> connector. Do not confuse it with [mollie.md](mollie.md), which is a merchant's
> payment data being read for reconciliation.

**Status: BUILT.** `apps/server/src/billing/stripe.ts`, `scheduler.ts`, routes,
migration `004_billing.sql`, tests.

## Why Stripe rather than Mollie for our own billing

Mollie is stronger on Dutch SEPA and iDEAL and cheaper per transaction. Stripe
Billing provides subscriptions, proration, trials, **metered usage** and dunning
out of the box. Building metered billing with dunning would cost two to three
months this company does not have; Stripe's extra cost at a €750–2,500 average
ticket is a few euros a month, less than one support email.

**Caveat:** Dutch SMEs are used to iDEAL and direct debit, and some will want to
pay on invoice with a payment term. Support invoice payment for larger customers.

## Model

Two Stripe prices per plan: fixed monthly + metered overage
(`plans.stripe_price_id`, `plans.stripe_metered_price_id`).

```
executions → usage_daily (daily rollup, frozen via frozen_at)
                ↓
          reported to Stripe as usage records
                ↓
          invoice = fixed + metered overage
```

## The two rules that keep invoices defensible

**1. Never bill from `executions`.** That table mutates — statuses update, rows are
claimed. Roll up to `usage_daily`, freeze the day, and invoice only frozen days.
Otherwise "why did my March invoice change?" has no answer.

**2. Stripe delivers webhooks more than once, guaranteed.** `billing_events` keys
on `stripe_event_id` for idempotency. Always.

## Enforcement

At **ingress**, not at rollup. A quota check before a webhook is accepted, with a
Redis counter reconciled hourly against Postgres.

- Soft limit → allow, warn at 80%
- Hard limit → 429 with a clear message **and** an email

Never fail silently. A customer whose reconciliation stops without explanation
concludes the platform is broken.

## Operational requirements

- The Stripe webhook endpoint must be registered manually per environment.
- Test with Stripe test mode end to end before the first real subscription.
- Handle: payment failure, subscription cancellation, plan change mid-period,
  proration, trial expiry.
- **Billing must never influence reconciliation correctness.** A failed payment
  suspends the account; it never alters a booking.

## Open

- Trial mechanics (`status = 'trialing'` exists; the flow does not).
- Invoice payment terms for larger customers.
- VAT handling — Stripe Tax, or invoice VAT manually? Reverse charge for EU B2B?
- Dunning tone and timing in Dutch.
