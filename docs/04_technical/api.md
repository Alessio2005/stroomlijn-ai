---
title: API
status: active
owner: engineering
last_updated: 2026-08-15
source_of_truth: true
---

# API

Fastify, JSON, all under `/api`. The Control Plane is the **only** externally
reachable service.

## Surface as built

| Area | Routes |
|---|---|
| Auth | register, login, logout, refresh, password reset/change, email verification, TOTP enrol/verify, recovery codes, users, invitations |
| Accounts | tenant settings, profile, team, roles, sessions |
| Workflows | list, link, update, graph read/write, activate |
| Executions | list, detail, steps, sync |
| Approvals | list, detail, approve, reject |
| Connectors | providers, connections, OAuth start/callback, test, disconnect |
| Secrets | credential CRUD (write-only from the client) |
| Templates | list, detail, deploy |
| Billing | plans, subscription, usage, portal, Stripe webhook |
| Webhooks | inbound per-source ingress |
| Internal | `/internal/connectors/:id/*` — **engine-only** outbound proxy |
| Health | `/api/health`, `/api/health/deep` |

## Conventions

- **Auth:** short-lived access JWT; refresh token rotates on every use; reuse of a
  retired token revokes every session for that user.
- **Errors:** typed `ApiError` → consistent JSON. Never leak internals.
- **Validation:** schema-validated at the boundary. Reject unknown fields.
- **Raw body preserved** on webhook routes — required for HMAC verification.
- **Idempotency** on anything with a side effect.
- **Tenant scope** from the session, never the payload.

## The internal proxy is a security boundary

`/internal/connectors/:id/*` is how the engine reaches external APIs. The Control
Plane injects the OAuth token on the outbound call and enforces a **host
allowlist** (`PROVIDER_HOSTS`). Tokens never reach the engine or the browser.

Consequences:
- Adding a provider means adding its host to the allowlist, deliberately.
- The allowlist is hostname-based and therefore does not stop DNS rebinding (MED-02).
- Every external call passes one function — which makes it the natural place to
  meter per-tenant API usage.

## Rules for new endpoints

1. Authorise server-side. Hiding a UI control is not access control.
2. Never return access or refresh tokens to a client.
3. Side effects need an idempotency key.
4. Financial writes do not get an endpoint — they go through the policy engine.
5. Audit anything that changes state.
6. Rate-limit anything unauthenticated.

## Not built

No public customer API, no API versioning strategy, no OpenAPI spec. All fine at
zero customers; the versioning decision must be made before the first integration
partner.
