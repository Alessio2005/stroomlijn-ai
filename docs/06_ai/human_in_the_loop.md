---
title: Human in the Loop
status: active
owner: product
last_updated: 2026-08-21
source_of_truth: true
---

# Human in the Loop

## When the system may act alone

| Risk | Condition | Behaviour |
|---|---|---|
| LOW | Deterministic unique match, amount and currency exact, no anomaly | Auto-execute |
| MEDIUM | Deterministic rule passes with a documented tolerance | Auto-execute, logged and reported |
| HIGH | Any ambiguity, amount mismatch, refund complexity, unbalanced payout | **Human approval required** |
| CRITICAL | Policy violation, closed period, duplicate suspicion, unknown counterparty | **Blocked.** Not even approvable until a human investigates |

Thresholds are configuration, versioned, and recorded on every action
(`policy_version`).

## What "safe" means

An action is safe to automate when **all** hold:

1. The match is deterministic, with a reason code.
2. The amount and currency agree exactly, or within an explicitly configured tolerance.
3. It is idempotent — repeating it changes nothing.
4. It is reversible, or its effect is bounded and small.
5. It does not touch a closed accounting period.
6. The connection is healthy and the data is fresh.

Any one failing → approval.

## Confidence scale

```
100  deterministic unique match
 95  deterministic match within a small time tolerance
 80  strong multi-field match
 60  probable candidate
<60  exception
```

These are **rule outcomes, not model probabilities**. Configurable and testable.
There is no "the AI was 87% sure" anywhere in this product.

## Approval must revalidate

```
Approve → revalidate current state → execute
```

Not:

```
Approve → blindly execute the payload stored three days ago
```

State moves. A refund may have arrived; the period may have closed; the invoice
may already be settled. Revalidation is what makes an approval queue safe rather
than a delayed-action mine field.

## The record for every financial action

```
WHO       actor (user or system) and role
WHAT      action type, target system, amount, currency
WHEN      proposed, approved, executed
WHY       reason code, matching evidence, policy rule
INPUT     hash of the payload
DECISION  approved / rejected / auto, with policy version
OUTPUT    provider response, external IDs
APPROVAL  approval ID and approver
```

Immutable in behaviour. Retained per
[retention.md](../07_security_compliance/retention.md).

## Escalation

Approval waiting >48 h → notify. >7 days → notify the tenant owner. Expiry →
close and re-propose from current state, never silently execute.
