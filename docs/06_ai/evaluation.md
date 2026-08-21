---
title: Evaluation
status: draft
owner: engineering
last_updated: 2026-08-15
source_of_truth: true
---

# Evaluation

## What actually needs evaluating

Not the LLM. **The matching engine.** That is where correctness lives and where
the product's value is decided (ASM-009).

## Golden financial test suite — the release gate

Fixed inputs with known-correct outputs. **No production release without this
suite passing.**

Each case specifies:

```
INPUT             the source records
EXPECTED MATCH    or explicitly none
EXPECTED EXCEPTION type and severity
EXPECTED ACTION   including "no action"
EXPECTED LEDGER   the exact resulting entry
```

### Cases that must exist

| Case | Why it matters |
|---|---|
| Exact order/payment match | The happy path |
| Duplicate webhook for the same payment | Must produce **no** second action |
| Partial refund | Common and frequently mishandled |
| Full refund | |
| Multiple refunds on one order | |
| Refund crossing a settlement boundary | **The classic reconciliation break** |
| Payout containing many orders | The core case (PR-4.6) |
| Payout with fees deducted | Must balance to the cent |
| Chargeback | |
| Currency conversion | |
| Cancelled order with a completed payment | |
| Duplicate payment | |
| Payment with no order | `UNKNOWN_PAYMENT` |
| Order with no payment | `MISSING_ORDER` |
| Amount mismatch | |
| VAT discrepancy | |
| Rounding difference of one cent | Must not become an exception storm |

## Match-rate measurement

Before building any UI, run the rules **offline** against one real merchant's
Shopify and Mollie exports.

```
match_rate = deterministically matched / total transactions
```

| Result | Meaning |
|---|---|
| ≥95% | The product works; exceptions are a genuine minority |
| 90–95% | Viable |
| 70–90% | Usable but support-heavy; investigate before scaling |
| <70% | **The product is a manual queue with extra steps.** Stop and rethink |

This measurement is cheap — a spreadsheet and a day — and can invalidate months of
work. Do it first (OQ-P1-001).

## LLM evaluation, when applicable

Labelled set of at least 100 real exceptions. Measure classification accuracy,
hallucination rate (facts not present in the input), schema-validity rate,
escalation rate and cost per inference. Re-run on every prompt or model change.

No prompt reaches production without a baseline. "It looked good in testing" is
not an evaluation.

## Continuous

Track in production: match rate by tenant, exception rate by type, auto-execution
rate, approval rate, execution failure rate, time to resolve an exception. A
sudden move in any of these means an upstream API changed.
