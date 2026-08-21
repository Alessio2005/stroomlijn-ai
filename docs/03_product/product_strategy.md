---
title: Product Strategy & MVP Discipline
status: active
owner: product
last_updated: 2026-08-15
source_of_truth: true
---

# Product Strategy

## The strategic position

Two assets exist and one is missing.

| Asset | State |
|---|---|
| Multi-tenant platform: auth, RLS, token vault, webhooks, billing, engine, observability | **Built, tested, good** |
| Generic workflow builder, editor, 7 connectors, templates | **Built. Frozen.** Not marketed, not extended |
| Reconciliation core: canonical model, matching, exceptions, guarded execution | **Does not exist** |

Strategy: build the third on the first, and leave the second alone (DEC-001).

## MVP discipline

### MUST HAVE — without these the wedge does not work
Shopify connector · Mollie connector (payments, refunds, settlements, payouts) ·
Exact connector with division mapping · canonical transaction model · Money type ·
deterministic matching · exception taxonomy · approval queue · guarded execution
with idempotency · audit trail · golden financial test suite.

### SHOULD HAVE
ROI dashboard with visible formulas · connector health monitoring · alerting on
failed syncs · resumable backfill with progress · email notifications.

### COULD HAVE — later
LLM exception classification · bulk approval · exception analytics ·
accountant-specific views · Slack/email digests.

### NOT NOW — deliberately deferred
Self-service onboarding (needs proof that onboarding is repeatable first) ·
templates for the reconciliation vertical · additional system combinations ·
public Shopify App Store listing · trial flow.

### NEVER / strategically avoid
Generic AI agent marketplace · arbitrary workflow building as a marketed feature ·
30 connectors · generic chatbot · autonomous bookkeeping · custom LLM ·
multi-agent orchestration · mobile app · enterprise SSO without an enterprise
customer · internationalisation · Flanders.

## The scope-creep risk, named

The codebase contains a visual workflow editor, a template deployment system and
seven connectors. All of it works. **That is the danger.** It is far easier to
polish an existing editor than to build a matching engine, and it produces
demo-able progress that does not move the business.

**Rule:** if a change does not make one real Shopify→Mollie→Exact reconciliation
work better, it is not on the roadmap. No exceptions without a named paying
customer.

## Build order

Each phase is only worth starting if the previous one produced evidence.

| Phase | Build | Gate before starting |
|---|---|---|
| 0 | Nothing — 10 discovery interviews | — |
| 1 | Canonical model, Money type, domain foundations | ASM-001 confirmed |
| 2 | Shopify connector | OQ-P0-004 answered |
| 3 | Mollie connector (settlements are the point) | Phase 2 |
| 4 | Exact connector, read-only first | Phase 3 |
| 5 | Matching engine + golden tests | Phase 4 |
| 6 | Exception engine | Match rate ≥70% on real data (ASM-009) |
| 7 | Guarded execution + Exact writes | Phase 6 |
| 8 | Approval UI | Phase 7 |
| 9 | ROI metrics | Phase 8 |
| 10 | Queue, hardening, pilot | Phase 9 |

**Phases 5 and 6 can be validated in a spreadsheet before any code** — take one
merchant's Shopify and Mollie exports and run the rules by hand. Days of work
that can invalidate months of it.

## Definition of production-ready

Not negotiable, from the archived engineering roadmap and retained deliberately:

```
all critical tests pass
AND tenant isolation verified
AND financial golden suite passes
AND idempotency verified
AND OAuth/token security verified
AND backup restore verified
AND monitoring active
AND incident runbooks exist
AND staging mirrors production
AND one real workflow has survived controlled pilot usage
```

If any condition fails: **NOT PRODUCTION READY.** Do not compensate with
marketing language.
