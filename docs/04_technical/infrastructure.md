---
title: Infrastructure
status: draft
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Infrastructure

> **There is no production infrastructure.** Everything below the "current" line
> is a plan, and OQ-P0-005 is unanswered.

## Current

Development only, on a single Windows desktop. Postgres and Redis on a local
drive. `npm run dev:start` brings up the whole stack, runs migrations, verifies
RLS and opens a browser. n8n runs natively, pinned to `2.33.4`.

`app.stroomlijn.ai` has no DNS record. The marketing site has never been deployed.

## Target for the first pilot

Deliberately small. One VPS with an EU/NL data centre is sufficient and is a
sales argument for customers sharing bookkeeping data.

```
1 VPS (8 vCPU / 32 GB, NL or DE)
  ├── Caddy            TLS, reverse proxy
  ├── Control Plane    container
  ├── Dashboard        container (static, served by nginx)
  ├── PostgreSQL 18       container or managed
  ├── Redis            container
  └── n8n              127.0.0.1 only — until migration completes
Object storage (separate provider) → encrypted backups
Secrets manager or password manager with shared emergency access
```

**Not Kubernetes.** At 10–100 tenants it costs months and returns nothing.
**Not a hyperscaler** yet — three to five times the cost for features not in use.

## Requirements

| # | Requirement |
|---|---|
| INF-1 | Production database is **not** publicly reachable |
| INF-2 | Secrets come from a secrets manager, never a file in the image |
| INF-3 | Backups go to a **different provider** than the host |
| INF-4 | Backup encryption key ≠ `STROOMLIJN_MASTER_KEY` |
| INF-5 | Master key stored in a password manager with shared emergency access **and** on paper |
| INF-6 | Staging exists before the first pilot |
| INF-7 | All data at rest in the EU/EEA |
| INF-8 | Every subprocessor recorded and disclosed |

**INF-5 is not paranoia.** The master key decrypts every customer OAuth token. If
it exists only in one `.env` on one desktop, a disk failure permanently destroys
every customer connection with no recovery path.

## Deployment

Git push → CI (secrets gate, typecheck, tests against real Postgres, RLS check,
image build) → deploy to staging → smoke tests → manual approval → production →
health check → roll back if unhealthy.

Never laptop → production.

## Cost estimate

| Item | €/month |
|---|---|
| VPS | 30–60 |
| Object storage (backups) | ~5 |
| Sentry | 0–26 |
| Postmark or equivalent | ~15 |
| Domain, TLS | ~2 |
| **Total** | **~€55–110** |

Infrastructure is not the constraint. Founder time is
([unit_economics.md](../09_finance/unit_economics.md)).
