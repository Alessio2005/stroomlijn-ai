---
title: Product Vision
status: active
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# Product Vision

## The product in one sentence

A system that keeps a webshop's orders, payments and bookkeeping in agreement,
tells you the moment they aren't, and never books anything it cannot explain.

## The problem

A Dutch webshop on Shopify takes payments through Mollie and keeps books in Exact
Online. Mollie does not pay per order — it pays a **settlement**: one bank
transfer covering dozens of payments, minus fees, minus refunds, minus
chargebacks, on its own schedule.

Somebody has to work out which orders are in that transfer, whether the amounts
agree, where the fees go in the ledger, and what to do about the refund that
crossed a settlement boundary. Today that somebody is a person with a spreadsheet,
or an integration that syncs the easy cases and goes quiet on the rest.

The pain is concentrated in the exceptions, and the exceptions are where money
goes missing.

## What the product does about it

**Observe** every order, payment, settlement and refund.
**Quantify** what matches and what doesn't, with reasons.
**Propose** a resolution for each exception, with the evidence behind it.
**Ask** a human when it matters.
**Execute** under policy, idempotently, verifiably.
**Prove** what happened, forever.

## Design principles

1. **Deterministic before probabilistic.** Money is arithmetic (DEC-004).
2. **Explain everything.** A match without a reason code is a bug.
3. **The human keeps the last word** on anything uncertain or risky.
4. **Idempotent by construction.** A double booking is worse than no booking.
5. **Auditable before convenient.** If it cannot be reconstructed, it cannot ship.
6. **Narrow before broad.** One workflow that survives real money.
7. **Never hide uncertainty** — not from the user, not in the docs.

## Three-year direction

*Directional only. Everything past the first pilot is a hypothesis.*

| Horizon | Shape |
|---|---|
| Year 1 | One workflow, one system combination, a handful of customers, proof it works |
| Year 2 | More combinations (WooCommerce, Moneybird, e-Boekhouden), accountant channel, self-service |
| Year 3 | The reconciliation layer Dutch webshops assume they have |

## What this product will never be

Not a general workflow builder for end users. Not an AI agent that acts on its own
judgement in a ledger. Not a bookkeeping replacement. Not an ERP.
