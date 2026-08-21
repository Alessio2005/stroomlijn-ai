---
title: Product Roadmap
status: active
owner: product
last_updated: 2026-08-15
source_of_truth: true
---

# Product Roadmap

Every item states a reason, an expected impact, its dependency, rough effort and
validation status. Nothing enters this list without all five
([master_roadmap.md](master_roadmap.md) §rules).

## Now — before any product work

| Item | Reason | Impact | Depends on | Effort | Validated |
|---|---|---|---|---|---|
| 10 discovery interviews | ASM-001 is unvalidated | Determines whether anything else is worth building | — | 2 weeks | — |
| Offline match-rate test on real data | ASM-009 | Could invalidate the entire product | One merchant's export | 1–2 days | — |
| Trial the incumbent App Store modules | OQ-P1-005 | Tells us what the real gap is | — | 2 days | — |

## Next — the reconciliation core (gated on G0–G2)

| Item | Reason | Impact | Depends on | Effort | Validated |
|---|---|---|---|---|---|
| Canonical transaction model + `Money` type | Foundation for everything | Enables all matching | — | M | — |
| Shopify connector (GraphQL, bulk backfill, webhooks) | No connector exists | Required | DEC-009 | L | — |
| Mollie settlements, payouts, refunds, chargebacks | Settlements are the product | Required | — | M | — |
| Exact division mapping + read entities | Required for writes | Required | Ledger mapping design | M | — |
| Deterministic matching engine | The core value | Determines the whole product | Canonical model | L | ASM-009 |
| Golden financial test suite | Release gate | Prevents financial errors | Matching | M | — |
| Exception engine (taxonomy, severity, lifecycle) | Exceptions are the differentiator | Core UX | Matching | M | — |
| Guarded execution + policy engine + idempotency | No unguarded financial writes | Safety | Exceptions | L | — |
| Approval UI with revalidation | Persona "Peter" approves the purchase | Deal-critical | Guarded execution | M | — |
| Job queue with retries and DLQ | MED-01 — in-process execution loses work | Reliability | — | M | — |

## Later — after pilot 1

Connector health monitoring and alerting · ROI metrics with honest labelling
([roi_engine.md](../03_product/roi_engine.md)) · resumable backfill with progress
UI · notification preferences · ledger-mapping templates by chart of accounts ·
tenant export and deletion (RET-3).

## Much later — after G5

LLM exception summaries ([ai_architecture.md](../06_ai/ai_architecture.md)) ·
self-service onboarding · accountant multi-tenant views · a second system
combination · trial flow.

## Frozen — built, not extended (DEC-001)

Visual workflow editor · template deployment · Moneybird, e-Boekhouden, SnelStart,
KVK, VIES connectors · the generic workflow product.

**Do not delete. Do not extend.** They are optionality for a second market
combination.

## Never (without a named paying customer)

Generic AI agents · agent marketplace · chatbot · Peppol · autonomous bookkeeping ·
mobile app · enterprise SSO · internationalisation · 30 connectors.
