---
title: Mission, Vision & Values
status: active
owner: founder
last_updated: 2026-08-15
source_of_truth: true
---

# Mission, Vision & Values

## Mission

Give Dutch SMEs financial back-office automation they can actually trust:
correct, explainable, and always under human control.

## Vision

By 2029, the default way a Dutch webshop's orders, payments and bookkeeping stay
in agreement — without anyone reconciling a spreadsheet.

*Note:* the archived plans said "the most trusted AI automation partner for the
Dutch SME by 2028". That was written for a services business with a much wider
scope. Narrowed here to match the actual product (DEC-001), and dated later
because there are currently zero customers.

## Values, as engineering constraints

Values only matter if they cost something. Each of these does.

**Correct before clever.** Deterministic code owns money (DEC-004). We will ship
fewer AI-branded features than competitors because a probabilistic booking is an
unauditable booking.

**Explainable by default.** Every match states its reason code and evidence.
"The model thought so" is not an acceptable output anywhere in the product.

**The human keeps the last word.** Anything uncertain or risky goes to an
approval queue. We will automate less than is technically possible.

**Say what is unproven.** Internally and to customers. ROI figures are labelled
as estimates when they are estimates ([HIGH-04](../00_meta/audit.md)). We will
not put a "90% fewer errors" claim on a website with zero customers.

**Narrow on purpose.** One workflow that survives real money beats ten demos.

## What we are not

- Not an AI agent platform.
- Not a generic workflow builder for end users — that capability exists in the
  codebase and is frozen, not marketed (DEC-001).
- Not a consultancy. The archived plans described an implementation agency; that
  is no longer the direction.
- Not a bookkeeping replacement. We reconcile and propose; the accountant and the
  owner decide.
