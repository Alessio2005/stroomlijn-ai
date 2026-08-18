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

## Measured performance (Phase 6, 2026-08-18)

Nothing here is an estimate. Each number was measured, changed, and measured
again, on the same machine in the same session.

### Web bundle

| | Before | After |
|---|---|---|
| Initial chunk | 528.33 kB | **244.79 kB** |
| Initial chunk, gzipped | 162.30 kB | **74.89 kB** |
| Chunks | 1 | 15 |
| Vite size warning | yes (>500 kB) | none |

**What changed.** Twelve views moved behind `React.lazy` in `apps/web/src/App.tsx`,
inside one `Suspense` boundary. The workflow editor alone is 219.99 kB
(71.95 kB gzipped) and is now a separate chunk fetched when someone opens it.

**What deliberately did not change.** Login, the overview and the workflow list
stay in the initial chunk. That is where a session begins; deferring them trades
bundle size for a blank screen at the most visible moment. The rule applied was
"large *and* rarely the first screen opened", not "split everything".

Target was <200 kB gzipped for the initial chunk. Result: 74.89 kB.

### Test suite

| | Before | After |
|---|---|---|
| Duration | 96.04 s | **78.28 s** |
| Tests | 733 | 906 |
| Files | 45 | 51 |

**Target of <60 s was not met, and the reason is a deliberate trade-off rather
than an oversight.** Two things dominate and neither should be changed casually:

1. **`auth.test.ts` takes 10.8 s** for 26 tests. It hashes passwords with scrypt
   at `N=2^17`, the OWASP-recommended cost (`DEFAULT_SCRYPT_PARAMETERS`). Lowering
   the cost in tests would buy roughly 10 seconds and would mean the suite no
   longer exercises the parameters production uses.
2. **The suite runs `singleFork: true`.** Integration tests share one PostgreSQL
   database, so running them in parallel makes them interfere. Two concurrent
   `npm test` runs were observed failing four tests during this phase for exactly
   that reason — worth knowing before anyone tries to parallelise.

Getting under 60 s means either accepting (1) or giving each worker its own
database in (2). The second is the real fix and is a change worth making
deliberately, not as a footnote to a performance target.

### Not measured

**Database query plans.** `EXPLAIN (ANALYZE, BUFFERS)` on `listUnreconciledPayouts`,
`listExceptions` and the `SKIP LOCKED` claim has **not** been run, and no indexes
were added. On a database with no production data, a plan tells you which access
path PostgreSQL picks on empty tables, not which one it picks on a year of
settlements — and adding an index on that basis is guessing with extra steps.
This stays open until there is realistic data volume. See `AGENTS.md`: do not
present an estimate as a measurement.

**Query counts per reconciliation run.** Not instrumented. A run whose query
count scales with payment count is a defect, and there is currently nothing that
would catch it.

---

## Gaps

- **No distributed tracing.** Trace IDs are planned; a request cannot yet be
  followed end to end.
- **No per-tenant dashboards** for support.
- **Alert routing undefined** — who gets paged, on what channel, at what hour. With
  one person, define the answer honestly (probably: email, business hours) rather
  than implying 24/7.
