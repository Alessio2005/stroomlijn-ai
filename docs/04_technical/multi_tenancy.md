---
title: Multi-Tenancy
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Multi-Tenancy

The strongest part of the platform. Treat it as settled and do not weaken it.

## Model

One `tenant` per customer organisation. Isolation is enforced at the **database**,
not in application code.

```sql
ALTER TABLE <table> ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON <table>
  USING (tenant_id = current_setting('app.tenant_id')::uuid);
```

## Why this is trustworthy

The application role `stroomlijn_cp` **does not own the tables**. In PostgreSQL,
table owners bypass RLS. Because the app role is not the owner and is not
superuser, a bug in application code cannot leak across tenants — the database
refuses.

`assertRowLevelSecurity()` runs at boot and refuses to start if the role is
superuser or owner. A misconfigured deployment fails loudly instead of silently
serving everyone's data.

## Rules

1. Tenant context is derived from the authenticated identity and set as
   `app.tenant_id`. **Never** accept a tenant ID from a request body.
2. Every new tenant-owned table gets a policy in the same migration.
3. Background jobs and workers must declare how they reach the database. There
   are exactly **three** ways, and no fourth (see §Access modes below).
4. Exports, reports and logs respect isolation. Logs must not contain another
   tenant's data.
5. Cross-tenant tests are a **release gate**. Failing = no deploy.

## Access modes

Three, deliberately distinguishable in a policy. Added in Phase 5 after a real
PostgreSQL found a defect that fixtures could not.

| Mode | Sets | Reaches | Use for |
|---|---|---|---|
| `withTenant` | `app.tenant_id` | one tenant's rows | every authenticated request |
| `withQueueWorker` | `app.queue_worker = 'on'` | `job_queue`, `sync_schedule` (r/w) and `reconciliation_settings` (**SELECT only**) | claiming and finishing queued work |
| `withSystem` | nothing, runs as owner | everything | login (email → tenant) and tenant provisioning **only** |

`withQueueWorker` exists because `job_queue` carries `FORCE ROW LEVEL SECURITY`,
and `FORCE` binds the owner to the policies too. A worker cannot know which
tenant has work before it looks, so it has no tenant context — which meant
`app_current_tenant()` was NULL, the tenant policy matched nothing, and
`claimJob` could never claim anything. Not rarely: never. The worker would have
run silently forever, looking healthy.

`app_is_queue_worker()` returns true only when `app.queue_worker` is `'on'`, set
transaction-locally by `Database.withQueueWorker` and nowhere else. It disappears
on commit or rollback and never travels on a pooled connection. A normal request
sets `app.tenant_id` instead, so it can never match the queue-worker policy — the
two modes are mutually exclusive by construction, and which one you are is visible
in the policy rather than implied by convention.

**The capability grants claiming, not reading customer data.** Anything done with
one tenant's records after a job is claimed happens inside `withTenant`. That is
why `reconciliation_settings` is SELECT-only for the worker: the scheduler must
see who needs syncing, and must never be able to change a customer's bank journal
or contra account.

Full rationale and the options rejected: [integration_layer.md §5b](integration_layer.md),
[ADR-P4-004](../00_meta/adr_phase4.md), migrations 009 and 010.

## Tests that must keep passing

```
Tenant A reads its own rows
Tenant A cannot read Tenant B's rows
Tenant A cannot mutate Tenant B's row IDs
Tenant A's admin cannot reach Tenant B
A background worker preserves tenant context
The queue worker can claim without tenant context
The queue worker cannot write reconciliation_settings
Exports respect isolation
Logs leak no tenant data
```

Present in `apps/server/test/rls.test.ts`, `oauth.test.ts`, `connectors.test.ts`,
`integration-layer.test.ts`, `runtime.test.ts`.

These run against a **real PostgreSQL 18.4** with the application on a
non-superuser role. That is not a detail: an earlier attempt used a WASM Postgres
that only ever connects as `postgres`, where `rolsuper, rolbypassrls` are both
true — every RLS assertion in the suite was being asked a question the engine
could not answer. A green suite on the wrong engine is worse than a red one.

## Open

- **Per-tenant encryption keys** — currently one master key for all tenants.
  Acceptable now; revisit if a customer requires key separation.
- **Noisy-neighbour limits** — no per-tenant resource caps beyond plan quotas. One
  tenant's backfill could starve others once a queue exists.
