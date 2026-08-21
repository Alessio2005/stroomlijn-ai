---
title: Threat Model
status: draft
owner: engineering
last_updated: 2026-08-15
source_of_truth: true
---

# Threat Model

Scope: the Control Plane, dashboard, engines, connectors and data stores.
Likelihood and impact are judgements, not measurements.

## Why Stroomlijn is a high-value target

A Stroomlijn account aggregates OAuth access to a merchant's Shopify, Mollie and
Exact Online. **Compromising Stroomlijn is more valuable than compromising any one
of them**, because it bypasses each system's own login and 2FA. Threat modelling
must start from that, not from "we're a small SaaS".

| # | Threat | Likelihood | Impact | Risk | Mitigation | Detection | Recovery | Owner |
|---|---|---|---|---|---|---|---|---|
| T1 | Cross-tenant data access | Low | Critical | **High** | RLS; app role not owner; boot assertion; tests as release gate | Isolation tests; anomalous query monitoring | Revoke, assess scope, notify per GDPR | eng |
| T2 | OAuth token theft from the database | Low | Critical | **High** | Envelope encryption; master key outside the DB; tokens never leave the Control Plane | Access logs; unusual outbound patterns | Rotate master key; force reconnection; notify | eng |
| T3 | Account takeover of a tenant admin | **Medium** | Critical | **High** | TOTP; refresh rotation with reuse detection; login rate limiting | Reuse detection; new-device signals | Revoke all sessions; force reset; audit | eng |
| T4 | Webhook forgery | Medium | High | **High** | Per-source HMAC on raw bytes; idempotency | Signature failure rate | Reject; rotate the webhook secret | eng |
| T5 | Replay attack | Medium | High | Medium | Unique index on external event ID; idempotency keys | Duplicate detection counters | Idempotency makes it a no-op | eng |
| T6 | SSRF via the outbound proxy | Low | High | Medium | Host allowlist — **does not stop DNS rebinding** (MED-02) | Outbound destination monitoring | Block; add an egress proxy | eng |
| T7 | Prompt injection | Medium (once AI ships) | Low | Low | LLM is out of the execution path (DEC-004); constrained outputs | Anomalous classification rates | Ignore output; deterministic result stands | eng |
| T8 | Secret leakage into git | Low | Critical | Medium | CI secrets gate; `.env` gitignored; `vendor/` excluded | CI failure | Rotate everything; rewrite history | eng |
| T9 | Malicious or compromised dependency | Medium | Critical | **High** | Pinned versions; lockfile | **No scanning today** — gap | Pin, patch, rebuild | eng |
| T10 | Incorrect financial execution at scale | Medium | Critical | **High** | Policy engine; idempotency; approval; golden tests | Execution failure and anomaly alerts | Stop automation first ([incident_response.md](incident_response.md)) | eng |
| T11 | Insider / founder-laptop compromise | Low | Critical | Medium | Disk encryption; key in a password manager; no prod creds locally | — | Rotate all secrets | founder |
| T12 | Sensitive data in logs | Medium | High | **High** | Rules against logging tokens | **No automated check** — gap | Purge logs; assess exposure | eng |
| T13 | Compromised upstream provider | Low | High | Medium | Least-privilege scopes; read-only where possible | Provider advisories | Revoke connections; reconnect | founder |
| T14 | Master key loss | Low | Critical | **High** | Password manager with shared emergency access **plus** paper copy | — | **Unrecoverable for credentials** — all tenants reconnect | founder |
| T15 | Denial of service / webhook storm | Medium | Medium | Medium | Rate limiting; quota enforcement at ingress | Queue depth; 429 rates | Shed load; scale workers | eng |
| T16 | SQL injection | Very low | Critical | Low | Parameterised queries throughout | — | — | eng |
| T17 | XSS / CSRF | Low | Medium | Low | React escaping; token-based auth | — | — | eng |

## Highest-priority gaps

1. **T9** — no dependency scanning in CI. Cheapest fix on this page: add
   `npm audit` and Dependabot today.
2. **T12** — no automated check that tokens never reach logs. Add a log scrubber
   and a test.
3. **T6** — DNS rebinding. Needs an egress proxy or resolve-then-connect-to-IP.
4. **T3** — 2FA exists but is not enforced by default. Enforce it for `OWNER` and
   `ADMIN` regardless of plan; it is a security control, not a paid feature.

## Review

Re-run this model when: a new connector is added, the AI subsystem ships, a queue
is introduced, or the hosting model changes.
