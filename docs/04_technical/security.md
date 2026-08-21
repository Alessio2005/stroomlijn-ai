---
title: Security
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Security

Threat model in [threat_model.md](../07_security_compliance/threat_model.md).
This document is the control inventory.

## Controls in place

| Control | Implementation |
|---|---|
| Tenant isolation | PostgreSQL RLS; app role is not owner; boot assertion |
| Credential encryption | Envelope encryption; master key outside the database; rotation implemented and tested |
| Token isolation | Customer OAuth tokens never enter the engine; injected on the outbound call |
| SSRF containment | Host allowlist on the outbound proxy |
| Webhook authenticity | Raw bytes preserved; per-source HMAC; unique index for idempotency |
| Session security | Refresh rotation with reuse detection → full revocation |
| 2FA | TOTP with encrypted secrets and recovery codes |
| Secret hygiene in CI | Build fails on committed `.env` or filled-in keys |
| Code execution | Engine has no `eval`/`vm`; expressions cannot compute |
| SQL injection | Parameterised queries throughout; no ORM string building |
| Transport | TLS terminated at Caddy/nginx |
| Audit | 24+ `writeAudit` call sites |

## Gaps, ranked

| # | Gap | Severity | Note |
|---|---|---|---|
| 1 | Host allowlist does not stop DNS rebinding | **High** | Needs an egress proxy or resolve-then-connect-to-IP (MED-02) |
| 2 | No PKCE in OAuth2 | Medium | Build once in the declarative layer (MED-05) |
| 3 | No session-management UI | Medium | Users cannot revoke a stolen session themselves |
| 4 | No dependency scanning in CI | Medium | Add `npm audit` / Dependabot — cheap |
| 5 | No container image scanning | Medium | Images are built in CI; add a scan step |
| 6 | Prompt injection unaddressed | Medium | Applies once LLM classification ships ([guardrails.md](../06_ai/guardrails.md)) |
| 7 | No security headers audit | Low | CSP, HSTS, frame options — verify |
| 8 | No rate limit on some authenticated endpoints | Low | Present on auth, verify coverage |
| 9 | Single master key for all tenants | Low | Acceptable now |

## Release gates

Deployment is **blocked** if any of these fail:

```
RLS tests fail
an OAuth token can leak
an idempotency test fails
a financial golden test fails
an unresolved critical dependency vulnerability exists
backup restore fails
the audit trail is missing for a financial action
approval can be bypassed
a production secret is exposed
```

## Rules for engineers and agents

Never: hardcode a secret · disable RLS "temporarily" · bypass the policy engine ·
call a financial write from the UI layer · trust a client-supplied tenant ID · use
a float for money · swallow an exception · retry a permanent error forever · log
an OAuth token · let an LLM decide a financial fact · claim production-readiness
without evidence.
