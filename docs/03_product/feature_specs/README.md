---
title: Feature Specifications
status: active
owner: product
last_updated: 2026-08-15
---

# Feature Specifications

One file per feature, written **before** implementation. Requirements live in
[product_requirements.md](../product_requirements.md); these are the detailed
designs.

## Template

```markdown
# Feature: <name>

Purpose        Why this exists, in one sentence
User           Which persona, doing what
Problem        What is broken without it
Input          Data in, and where from
Processing     What happens, deterministically
Output         Data out, and where to
Success        How we know it worked
Failure states Every way it breaks, and what happens then
Permissions    Which role, enforced where
Audit          What is recorded
Security       Threats and mitigations
Dependencies   Internal
API deps       External, with rate limits and versions
Metrics        What is measured
Open questions What is not decided
```

## Rules

- Failure states are not optional. A spec without them is a wish.
- Every external dependency names its rate limit and API version.
- If the feature writes to a customer's ledger, it names its idempotency key
  and its policy risk level.

## To be written (in build order)

| Spec | Blocked by |
|---|---|
| `canonical_transaction_model.md` | — |
| `money_type.md` | — |
| `shopify_connector.md` | OQ-P0-004 (public vs custom app) |
| `mollie_connector.md` | — |
| `exact_connector.md` | ledger mapping design |
| `matching_engine.md` | ASM-009 (offline validation on real data) |
| `exception_engine.md` | matching engine |
| `guarded_execution.md` | exception engine |
| `approval_ui.md` | guarded execution |
| `roi_metrics.md` | [roi_engine.md](../roi_engine.md) |

**Do not write these yet.** Phase 0 is 10 discovery interviews
([go_to_market.md](../../02_strategy/go_to_market.md)). Specs written before the
problem is confirmed are specs for the wrong product.
