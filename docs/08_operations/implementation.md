---
title: Implementation / Deployment Runbook
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Implementation — getting to production

**Nothing is deployed.** This is the ordered path from an empty server to a
running platform. Steps that only the founder can do are marked **[FOUNDER]**.

## 0. Prerequisites

- A server (see [infrastructure.md](../04_technical/infrastructure.md))
- Domain control at the registrar **[FOUNDER]**
- Stripe account **[FOUNDER]**
- OAuth client credentials from each provider **[FOUNDER]**
- A password manager with emergency access configured **[FOUNDER]**

## 1. DNS — first, and only the founder can do it

`app.stroomlijn.ai` → A/AAAA record to the server.
`stroomlijn.ai` → the marketing site.
Verify propagation before continuing; TLS issuance depends on it.

## 2. Code on the server

Clone, checkout a tagged release, build images. Do not deploy from `main` — deploy
a tag, so a rollback target exists.

## 3. Generate secrets

`STROOMLIJN_MASTER_KEY` · JWT signing key · database password · webhook secrets ·
backup keypair.

> **Immediately** store the master key in the password manager **and** print it.
> Everything encrypted with it is unrecoverable without it (T14,
> [disaster_recovery.md](../04_technical/disaster_recovery.md)).

Generate with a CSPRNG. Never reuse a development key.

## 4. Database

Create the owner role and the application role `stroomlijn_cp` **separately**. The
application role must not own the tables — that is what makes RLS unbypassable
(DEC-005).

Run migrations, then verify RLS. The startup assertion will refuse to boot if the
role is wrong; that is intended behaviour, not a bug.

## 5. Backup keypair

Generate, store the private key **outside** the server, and confirm the encryption
key differs from the master key.

## 6. Start

Bring up the stack. Confirm `/api/health/deep` returns 200 and `/api/ready`
returns 200. Confirm the database is
reachable **only** on `127.0.0.1` — verify from outside, do not assume.

## 7. Stripe webhook **[FOUNDER]**

Register the endpoint in the Stripe dashboard, store the signing secret, and send
a test event. Confirm `billing_events` deduplicates a replayed event.

## 8. Verification before any customer

- [ ] `https://app.stroomlijn.ai` serves the dashboard over valid TLS
- [ ] Registration, login, 2FA enrolment all work
- [ ] PostgreSQL is unreachable from the internet
- [ ] Database is unreachable from the internet
- [ ] A backup has run **and a restore has been performed**
- [ ] Sentry receives a test error
- [ ] Prometheus is scraping; Grafana renders
- [ ] Alerts fire (trigger one deliberately)
- [ ] No secret appears in any log
- [ ] RLS tests pass against the production schema

## 9. Updates

Tag → CI → staging → smoke test → approve → production → health check → roll back
if unhealthy. Migrations rehearsed on staging with production-like data first.

## What this runbook does not cover

Customer onboarding ([customer_onboarding.md](customer_onboarding.md)) · incident
handling ([incident_response.md](../07_security_compliance/incident_response.md)) ·
scaling. None is needed before the first customer.
