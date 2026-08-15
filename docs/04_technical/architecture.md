---
title: Architecture
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Architecture

Describes **what exists on disk today**, then what the wedge requires that does
not exist. Verified against the codebase on 2026-08-11.

---

## Current architecture (built)

```
                    Browser (customer)                Supplier webhooks
                           │                          (Mollie, Moneybird, Stripe)
                           │ HTTPS                              │
                           ▼                                    ▼
                 ┌──────────────────────────────────────────────────┐
                 │  Caddy / nginx  —  TLS termination               │
                 └───────────────┬──────────────────────────────────┘
                                 ▼
       ┌───────────────────────────────────────────────────────────────┐
       │  STROOMLIJN CONTROL PLANE   (Fastify, TypeScript)             │
       │  apps/server — the only customer-facing surface               │
       │                                                                │
       │  auth (JWT, refresh rotation, TOTP)                            │
       │  RBAC · rate limiting · webhook ingress (raw body + HMAC)      │
       │  OAuth manager + credential vault                              │
       │  billing (Stripe) · scheduler · mail · metrics · Sentry        │
       │  WorkflowEngine port ──┬── StroomlijnEngine (in-process)       │
       │                        └── N8nEngine (adapter)                 │
       └────┬───────────────────────────────┬──────────────────┬───────┘
            │                               │                  │
            ▼                               ▼                  ▼
   ┌─────────────────┐            ┌──────────────────┐   ┌───────────┐
   │ PostgreSQL 18.4 │            │  n8n  127.0.0.1  │   │  Redis    │
   │ RLS on every    │            │  main + workers  │   │           │
   │ tenant table    │            │  + webhook procs │   └───────────┘
   │ app role ≠ owner│            │  NOT PUBLIC      │
   └─────────────────┘            └──────────────────┘
                                          │
                          outbound calls go back through the
                          Control Plane so tokens are injected
                          at the last moment  ───────────────┐
                                                             ▼
                                            Moneybird · Exact · Mollie · KVK · VIES
                                            (host allowlist enforced)
```

### The three ideas worth preserving

**1. The customer never touches n8n.** It binds to `127.0.0.1` only. Customers have
no n8n account and never see the editor. Webhooks arrive at the Control Plane,
which verifies the signature and forwards byte-for-byte.

**2. Tokens never enter the engine.** n8n calls
`/internal/connectors/{id}/…` and the Control Plane injects a fresh OAuth token on
the outbound call, against a host allowlist (`apps/server/src/oauth/outbound.ts`).
So: revocation is instant, rotation touches no workflow, compromising n8n yields
no customer credentials, and the proxy is not an open SSRF hole.

**3. Isolation the application cannot bypass.** RLS on all tenant tables, and the
application role `stroomlijn_cp` does not own them, so it cannot disable policies.
`assertRowLevelSecurity()` refuses to boot if the role is superuser or owner.

### Engines

`WorkflowEngine` (`apps/server/src/engine/port.ts`) has two implementations
selected per workflow via `workflows.engine`:

- **`N8nEngine`** — adapter over the existing n8n client. **Default value.**
- **`StroomlijnEngine`** — own engine, in the Control Plane process. A workflow is
  data, not code: no `eval`, no `node:vm`, and the expression language can only
  resolve a path. There is a test proving `1 + 1` raises rather than returning 2.

Migration is row-by-row and reversible (DEC-003). **All new work goes on
`StroomlijnEngine`** — see [CRIT-02](../00_meta/audit.md#crit-02).

### Data model as built (23 tables)

| Migration | Tables |
|---|---|
| `001_control_plane` | tenants, users, sessions, api_keys, workflows, executions, webhook_endpoints, webhook_events, credentials, oauth_connections, oauth_states, approvals, connector_idempotency, audit_log |
| `002_workflow_engine` | execution_steps |
| `003_accounts_and_email` | account_tokens, invitations, recovery_codes, outbound_emails |
| `004_billing` | plans, subscriptions, usage_daily, billing_events |
| `005_templates` | workflow_templates |

---

## Gap analysis {#gap}

What the reconciliation wedge needs, and whether it exists.

| Component | Required by | Exists |
|---|---|---|
| Tenant, users, RBAC | PR-10 | **Yes** |
| RLS isolation | PR-10 | **Yes** |
| OAuth vault, encryption, rotation | PR-1 | **Yes** |
| Webhook ingress, signature, dedupe | PR-2.6 | **Yes** |
| Audit log | PR-8 | **Partly** — exists, but no financial actions to log |
| Billing, metering | — | **Yes** |
| Observability | — | **Yes** |
| Connector HTTP layer (retry, throttle, idempotency) | PR-2 | **Yes** — reusable |
| **Shopify connector** | PR-2.1 | **No** |
| **Mollie settlements / payouts** | PR-2.2 | **Partial** — Mollie connector exists; settlements/payouts not modelled |
| **Exact division mapping + writes** | PR-1.3, PR-6 | **Partial** — connector exists, read-oriented |
| **`Money` type** | PR-3.2 | **No** |
| **`CanonicalTransaction`** | PR-3.1 | **No** |
| **Matching engine** | PR-4 | **No** |
| **Exception engine** | PR-5 | **No** |
| **Policy engine / guarded execution** | PR-6 | **No** |
| **Financial approval with revalidation** | PR-7 | **No** — `approvals` resumes an n8n Wait node |
| **Golden financial test suite** | — | **No** |
| **Job queue / worker / DLQ** | — | **No** — in-process after the 202 (MED-01) |

**Roughly two-thirds of the wedge is genuinely new build. One-third — and it is
the expensive, security-critical third — already exists and is good.**

---

## Target architecture (wedge added)

New components sit **beside** the existing platform, not inside it.

```
   Shopify ──┐
   Mollie  ──┼──→ Ingestion workers ──→ raw event store (immutable)
   Exact   ──┘         │
                       ▼
              Normalisation  →  CanonicalTransaction   (Money = integer minor units)
                       │
                       ▼
              Matching engine (deterministic)  →  Match + confidence + reason code
                       │
              ┌────────┴────────┐
           matched          not matched
              │                  │
              ▼                  ▼
        Policy engine      Exception engine
              │                  │
     ┌────────┴──────┐           ▼
  auto-execute   approval ──→ Approval queue ──→ human ──→ revalidate
     │               │                                        │
     └───────┬───────┴────────────────────────────────────────┘
             ▼
     Guarded execution  →  IdempotencyGuard  →  Exact write  →  verify
             │
             ▼
     Audit event store  →  Metrics / ROI
```

### Non-negotiable boundaries

1. **Domain logic depends on nothing.** Not HTTP, not the UI, not a connector.
2. **No path calls `connector.write()` directly.** Every write goes through the
   policy engine.
3. **Connectors return canonical objects**, never provider shapes, to business logic.
4. **A new connector must not require a new matching engine.** If it does, the
   canonical model is wrong.
5. **An LLM is never in the matching or execution path** (DEC-004).

---

## Environments

| | Development | Staging | Production |
|---|---|---|---|
| Exists | Yes — `npm run dev:start` | **No** | **No** |
| Database | Local Postgres | Managed, separate | Managed, EU region, not publicly reachable |
| Secrets | Auto-generated into `.env` | Secrets manager | Secrets manager |
| n8n | Local, pinned `n8n@2.33.4` | Should not exist | Should not exist for new tenants |
| External APIs | Sandbox where available | Sandbox | Live |
| Data | Fake | Anonymised or fake — **never production data** | Real |

**Deploying straight from a laptop to production is forbidden.** Staging must
exist before the first pilot, because the first time a migration is rehearsed
must not be against a customer's financial records.

## Known architectural debt

| Item | Impact | Reference |
|---|---|---|
| No queue; execution in-process after the 202 | Lost executions on crash; unacceptable for financial writes | MED-01 |
| `workflows.engine` defaults to `n8n` | Licence exposure at first invoice | [CRIT-02](../00_meta/audit.md#crit-02) |
| Host allowlist does not stop DNS rebinding | SSRF via attacker-controlled DNS | MED-02 |
| No PKCE in OAuth2 | Blocks providers that require it | MED-05 |
| No `Money` type | Financial correctness risk before it is written | MED-06 |
| Approvals do not expire | Stale-state execution | MED-04 |
| No retention on `audit_log` | GDPR, unbounded growth | MED-03 |
