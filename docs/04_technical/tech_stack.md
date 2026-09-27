---
title: Tech Stack
status: active
owner: engineering
last_updated: 2026-09-27
source_of_truth: true
---

# Tech Stack

Verified against `package.json`, lockfiles and source on 2026-08-11.

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript (Node 20+, `.nvmrc`) | Everywhere: API, engine, connectors, web |
| API | Fastify | `apps/server` |
| Frontend | React 18.3 + Vite | `apps/web` — no framework beyond the router |
| Editor | React Flow (`@xyflow/react`, MIT) | Frozen capability |
| Database | PostgreSQL 18.4 | RLS is the isolation boundary |
| Job queue | PostgreSQL `FOR UPDATE SKIP LOCKED` (migration 009) | No message broker. There was a reference to one until Phase 6; it existed only for the external engine and the Control Plane never spoke to it. See DEC-008 |
| Engine | Own `@stroomlijn/engine`, in-process | One engine. The external engine that ran alongside it was removed in Phase 6 because its licence does not permit serving paying customers — see [adr_n8n_removal.md](../00_meta/adr_n8n_removal.md) |
| Auth | JWT + rotating refresh tokens + TOTP 2FA | Reuse detection revokes all sessions |
| Secrets | Envelope encryption, master key outside the DB | Rotation implemented and tested |
| Billing | Stripe Billing | Fixed + metered price per plan |
| Mail | SMTP-based mailer with `outbound_emails` outbox | Transactional only |
| Errors | Sentry | |
| Metrics | Prometheus + Grafana | Dashboard JSON in `infra/observability` |
| Tests | Vitest | 711 server + 17 web, 0 skipped |
| CI/CD | GitHub Actions | Secrets gate (tree and incoming commits), typecheck, tests with real Postgres, RLS check, image and installer builds; tagged releases to GHCR and GitHub Releases. See [ci_cd.md](../08_operations/ci_cd.md) |
| Containers | Docker + Compose | `Dockerfile.server`, `Dockerfile.web` |
| Proxy | Caddy (TLS) / nginx | `infra/deploy` |
| Backups | Custom `pg_dump` + WAL archiving, envelope-encrypted | `infra/backup` |

## Deliberate choices worth keeping

**No ORM.** Hand-written SQL in repositories. With RLS as the security boundary,
an ORM that silently changes connection or transaction behaviour is a liability.

**No `eval`, no `vm` in the engine.** The expression language resolves paths and
nothing else. A workflow is data. This is why customer-authored graphs are safe.

**Money as integer cents** in billing tables. Extend this to a real `Money` type
(integer minor units + ISO-4217) before the reconciliation core (MED-06).

**No dependency carries a restrictive licence.** `node scripts/licence-audit.mjs`
walks the installed tree and fails the build on anything outside a permissive
allowlist; it runs in CI. The current inventory is 291 packages, all permissive —
see [licence_inventory.md](../07_security_compliance/licence_inventory.md).

## Additions needed for the wedge

| Need | Recommendation | Why |
|---|---|---|
| Job queue with retries + DLQ | pg-boss or BullMQ | MED-01. Postgres-backed avoids new infrastructure |
| `Money` type | Small internal library | PR-3.2 |
| GraphQL client for Shopify | `graphql-request` or hand-rolled | Must track `extensions.cost` (SRC-003) |
| Decimal arithmetic for VAT | Integer minor units, or `decimal.js` | Never floats |
| Schema validation of LLM output | Existing validation + JSON schema | [guardrails.md](../06_ai/guardrails.md) |

## Constraints on future choices

- **EU/EEA hosting and subprocessors only** unless a transfer mechanism is documented.
- **No new runtime language.** One person maintains this.
- **No Kubernetes.** At 10–100 tenants it costs months and returns nothing.
- **No new external dependency in the financial path** without reading its source.
