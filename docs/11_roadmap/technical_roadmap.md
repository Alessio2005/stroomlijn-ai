---
title: Technical Roadmap
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Technical Roadmap

Infrastructure, security and reliability work. Ordered by what blocks what, not by
interest.

## Blocking the first customer

| # | Item | Why | Reference |
|---|---|---|---|
| ~~T-1~~ | ~~**Resolve the engine licence**~~ | **DONE 2026-08-18** — removed, not licensed | [DEC-008](../00_meta/decisions.md#dec-008) |
| T-2 | Move all new workflows to `StroomlijnEngine` | Mitigates T-1 at zero cost on greenfield | DEC-003 |
| T-3 | Deploy production (host, DNS, TLS, secrets) | Nothing is live | OQ-P0-005 |
| T-4 | **Perform a restore** | RPO/RTO are unproven claims | [disaster_recovery.md](../04_technical/disaster_recovery.md) |
| T-5 | Master key into a password manager + paper | Single point of total failure | INF-5, T14 |
| T-6 | Staging environment | Never rehearse a migration on customer data | [architecture.md](../04_technical/architecture.md#environments) |

**T-4 and T-5 are each under a day of work and each prevents an unrecoverable
outcome.** They are the best value on this page.

## Blocking the reconciliation core

| # | Item | Why |
|---|---|---|
| T-7 | `Money` type (integer minor units + ISO-4217) | Financial correctness before any code depends on it (MED-06) |
| T-8 | Job queue with retries and DLQ | In-process execution loses work on crash (MED-01) |
| T-9 | Canonical data layer | Connectors must not drive business logic |
| T-10 | Idempotency table and guard | Duplicate financial writes are unacceptable |
| T-11 | Rate-limit budgeting per provider | Exact's daily cap is the binding constraint (SRC-007) |

## Security hardening

| # | Item | Severity |
|---|---|---|
| T-12 | Dependency scanning in CI (`npm audit`, Dependabot) | **Highest value per hour on this page.** T9 |
| T-13 | Log scrubber + a test that no token is logged | T12 |
| T-14 | Egress proxy with IP checks (DNS rebinding) | MED-02 |
| T-15 | PKCE in the OAuth2 layer | MED-05 |
| T-16 | Enforce 2FA for OWNER/ADMIN regardless of plan | T3 — security is not a paid feature |
| T-17 | Container image scanning | — |
| T-18 | Session management UI | Users cannot revoke a stolen session |

## Compliance and data

| # | Item |
|---|---|
| T-19 | Retention jobs per data class (RET-1) |
| T-20 | `audit_log` partitioning (RET-2, MED-03) |
| T-21 | Tenant export and hard delete (RET-3) |
| T-22 | Approval expiry job (MED-04) |

## Later

Distributed tracing · read replicas · per-tenant resource limits · multi-region ·
per-tenant encryption keys.

**None of these before 100 customers.** Each is a real need at scale and pure cost
before it.

## Explicitly not doing

Kubernetes · microservices · a second language in the stack · rewriting anything
that currently works.
