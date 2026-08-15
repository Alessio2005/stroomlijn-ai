---
title: Observability
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Observability

## In place

Structured logging · Sentry error tracking · Prometheus metrics · a Grafana
dashboard (`infra/observability/grafana-dashboard.json`) · alert rules
(`alerts.yml`) · `/api/health` and `/api/health/deep`.

## Metrics

**Platform**
`request_count` · `request_latency` · `error_rate` · `job_success_rate` ·
`job_retry_rate` · `queue_depth` · `webhook_latency` · `connector_error_rate`

**Business** *(to build with the wedge)*
`transactions_processed` · `transactions_matched` · `match_rate` ·
`exceptions_created` · `exceptions_resolved` · `auto_execution_rate` ·
`approval_rate` · `execution_failure_rate` · `estimated_hours_saved`

Business metrics are the ones that tell you whether the product works.
`match_rate` is the single most important number in the company
([growth_strategy.md](../02_strategy/growth_strategy.md)).

## Service level objectives

Internal targets, not customer promises:

```
API availability                       ≥ 99.9%
Webhook ingestion success              ≥ 99.9%
Critical job success after retry       ≥ 99.9%
Known cross-tenant data leakage        100% none
Duplicate financial execution          0
```

The last two are absolute. They are release objectives, not aspirations.

## Alerts that must exist before the first pilot

| Condition | Why |
|---|---|
| Connector auth failure | The customer's reconciliation has stopped |
| Sync stalled > 2 hours | Silent failure is the worst failure |
| Exact daily API budget > 80% | Backfill is about to starve live traffic (SRC-007) |
| Approval waiting > 48 h | Money is sitting unbooked |
| Any execution failure on a financial write | Investigate immediately |
| Backup job failure | The backup you find out about during a restore is not a backup |

## Gaps

- **No distributed tracing.** Trace IDs are planned; a request cannot yet be
  followed end to end.
- **No per-tenant dashboards** for support.
- **Alert routing undefined** — who gets paged, on what channel, at what hour. With
  one person, define the answer honestly (probably: email, business hours) rather
  than implying 24/7.
