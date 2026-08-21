---
title: Disaster Recovery
status: draft
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Disaster Recovery

## Targets

```
RPO ≤ 1 hour     maximum acceptable data loss
RTO ≤ 4 hours    maximum acceptable downtime
```

**These are engineering targets, not contractual promises, and they are
unproven.** No restore has ever been performed. Do not put them in an SLA until a
rehearsal has produced a measured number.

## What is built

`infra/backup/` implements `pg_dump`, WAL archiving for point-in-time recovery,
envelope encryption with a keypair separate from the master key, key generation
and a restore path. Tested in `apps/server/test/backup.test.ts`.

## The failure mode specific to this architecture

`STROOMLIJN_MASTER_KEY` encrypts every OAuth token, webhook secret and credential.
There is no second key: the platform holds all secrets in its own vault.

> A database backup **without** those keys is worthless.
> A backup **containing** those keys is a breach in waiting.

Therefore:

1. Backups are encrypted with a **different** key than the master key.
2. The master key lives in a password manager with shared emergency access **and**
   on paper in a physical safe.
3. Restore rehearsals must include **decrypting a customer's OAuth token**, not
   just loading rows. A restore that yields unreadable credentials is a failed
   restore that looks like a success.

## Retention

7 days hourly · 30 days daily · 12 months monthly.

## Rehearsal

Quarterly. Restore into an empty database, reconstruct one tenant completely
including decrypting its tokens, and **record the elapsed time** — that number is
the real RTO, not the target above.

## Scenarios

| Scenario | Response |
|---|---|
| Database corruption | PITR to just before the event; verify one tenant end to end |
| Host loss | Rebuild from images; restore latest backup; rotate all secrets |
| Master key loss | **Unrecoverable for credentials.** All tenants must reconnect every OAuth connection. Communicate immediately and honestly |
| Master key compromise | Rotate via `CredentialVault.rotate()`; force re-auth; audit all access; notify per GDPR if personal data was exposed |
| Accidental tenant deletion | Restore that tenant's rows from backup; requires per-tenant extraction — **verify this works before it is needed** |
| Incorrect financial execution at scale | Stop automation first. See [incident_response.md](../07_security_compliance/incident_response.md) |

## Gaps

- Restore never actually performed → RPO/RTO are theoretical.
- No documented per-tenant restore procedure.
- No off-site copy of the paper key.
- No tested runbook for master-key rotation under pressure.
