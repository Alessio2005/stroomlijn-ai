---
title: ADR — n8n is removed; StroomlijnEngine is the only engine
status: active
owner: engineering
last_updated: 2026-08-18
source_of_truth: true
---

# ADR-N8N-002 — n8n is removed, because its licence does not survive a paying customer

**Status:** DECIDED · 2026-08-18 · **Supersedes [ADR-N8N-001](adr_n8n_retention.md)** · Resolves [DEC-008](decisions.md#dec-008) · Amends [DEC-003](decisions.md)

## The trigger fired

ADR-N8N-001 was correct when it was written, and it named its own expiry date:

> the trigger to migrate is **"the first paying customer is signed"**

That is exactly what this ADR responds to. Nothing about the earlier reasoning
was wrong; the condition it depended on stopped holding.

## The licence, quoted

From n8n's own `LICENSE.md` (Sustainable Use Licence), read directly in the
vendored copy at `vendor/n8n/LICENSE.md:32-34` before deletion:

> You may use or modify the software only for your own internal business purposes
> or for non-commercial or personal use. You may distribute the software or
> provide it to others only if you do so free of charge for non-commercial
> purposes.

Two clauses, both binding:

1. **Use** is limited to *internal business purposes* or *non-commercial* use.
2. **Providing it to others** is permitted *only free of charge, non-commercially.*

While Stroomlijn had no customers, running n8n as an internal tool fell inside
clause 1. The moment a customer pays for a service whose workflows execute on
n8n, that is neither internal use nor free-of-charge provision. **It requires a
commercial licence from the vendor.**

This is not a grey area that better wording resolves. It is the licence working
as designed: n8n sells commercial licences precisely for this case.

## What was measured before deciding

The decision was not made on the licence text alone. A full audit ran first, and
two of its findings changed the shape of the work:

| Question | Measured answer |
|---|---|
| Is any npm dependency non-permissive? | **No.** 291 packages: MIT, ISC, Apache-2.0, BSD-2/3-Clause, MIT-0, CC-BY-4.0. Zero copyleft, zero commercial. The exposure was entirely outside npm. |
| Was the message broker load-bearing? | **No.** It was referenced in exactly one place — a raw RESP ping in the health check. No client library, no queue usage, no service in `docker-compose.yml`. It existed only because n8n needed it. |
| Did the reconciliation product use n8n? | **No.** The financial chain runs on `StroomlijnEngine` and the PostgreSQL `SKIP LOCKED` queue (migration 009). |
| Was the health check measuring anything real? | **No** — and this was the uncomfortable finding. It pinged a broker the Control Plane never spoke to, while the queue that actually carries the money was not measured at all. |

## What was removed

```
apps/server/src/n8n/                 the client
apps/server/src/engine/n8nEngine.ts  the adapter
scripts/n8n-apikey.mjs               the key bootstrapper
infra/n8n/                           Dockerfile, compose, PowerShell stack scripts, load generator
vendor/n8n/                          the vendored source (gitignored; never was in git)
```

Plus, from the application: four config values, the `N8nClient` in `Services`,
the startup probe, the engine fallback in `Engines.for()`, the "link an existing
engine workflow" API path, the execution-sync loop, the engine credential
linking, and the broker ping in the health check.

`infra/dev/docker-compose.yml` is **new**. The local development database used to
come with the n8n stack; it now stands on its own, with only PostgreSQL in it.

## Migration 011

`infra/db/migrations/011_engine_stroomlijn_only.sql` reduces `workflows.engine` to
a single permitted value. Three things about it are worth recording, because each
one nearly went wrong.

**There were two constraints on `engine`, not one.** An inline unnamed
`CHECK (engine IN ('n8n','stroomlijn'))` and a named
`workflows_engine_reference_present`. The named one requires a `graph` for a
`stroomlijn` row — so backfilling *before* dropping it fails on exactly the rows
that have legacy data.

**The first version of the migration silently did nothing.** It searched for the
unnamed constraint with `pg_get_constraintdef(oid) LIKE '%engine%IN%'`. PostgreSQL
does not store source text: `IN ('n8n','stroomlijn')` comes back as
`= ANY (ARRAY['n8n'::text, 'stroomlijn'::text])`. The pattern matched nothing, the
old constraint survived, `engine = 'n8n'` remained accepted, and the migration
reported itself as applied with no error and no warning. It was caught by
checking the outcome in a live database rather than trusting the run.

Two things changed as a result: the search now matches on `'%n8n%'` — the value,
which PostgreSQL does preserve — and the migration **asserts its own result** in a
final `DO` block that raises if any check constraint still mentions the old engine
or any row still sits on it. A migration that can silently do nothing is worse
than one that fails.

**Legacy rows are converted, not dropped.** A row on the old engine has an
`engine_workflow_id` but usually no `graph`. Those rows get an empty-but-valid
graph and are set to `active = false, archived = true`. The empty graph satisfies
the new constraint; the lack of a trigger node means the engine refuses to run it,
so no workflow silently becomes a no-op that a customer believes is working.
`engine_workflow_id` is deliberately **kept** — after this migration it is the only
remaining record of what used to run where. It is dropped in a later migration,
after a deprecation window.

## What replaced the broker

The `queue` health component now reports the PostgreSQL job queue: pending work,
leased work, scheduled work, dead-lettered work, the age of the oldest eligible
job, and when something last completed. It fails when the oldest eligible job is
older than 15 minutes — the worker's idle delay is one second, so that threshold
is roughly a thousand times normal latency. It is not reachable by a busy morning;
it is reachable by a worker that is not running.

The `engine` component now reports on `StroomlijnEngine`: whether the worker and
the scheduler are actually running. "Is the engine reachable" stopped being a
meaningful question once the engine runs inside the same process; "is anything
picking up work" replaced it.

## Keeping it removed

Two CI steps in the `guard` job:

- **`Geen externe motor meer in de broncode`** — fails if the engine's name
  reappears anywhere in `apps/`, `packages/`, `infra/` or `scripts/`.
- **`Geen restrictieve licenties`** — runs `scripts/licence-audit.mjs`, which fails
  on any installed package whose licence is outside a permissive allowlist.

Both were verified by deliberately reintroducing a violation and confirming the
step fails, then reverting.

Three paths are allowlisted from the first guard, and only three:

| Path | Why |
|---|---|
| `infra/db/migrations/**` | Migrations are a historical record. 001, 002 and 005 are frozen and name the old engine in column names and comments. Migration 011 **must** name it — `LIKE '%n8n%'` is how it finds the constraint to drop. |
| `apps/server/test/migrations.test.ts` | It asserts that the old engine value is rejected. A test cannot avoid naming its subject. |
| `docs/**`, `CHANGELOG` | This is where the history belongs. |

> **A note on the original brief.** Phase 6 asked for `grep -ri "n8n" apps/ packages/ infra/ scripts/` to return zero, *and* for migrations 001–010 to stay frozen. Those two requirements contradict each other: migration 001 created columns literally named `n8n_workflow_id`, and 002's rename logic quotes them. The frozen migrations won, because rewriting history to satisfy a grep is the worse failure. The guard is scoped to application code, which is where a dependency could actually return.

## Consequences

- **`AGENTS.md` rule 7 is rewritten.** It said n8n "is **not** removable as a cleanup." That was true on 2026-08-13 and is not true now.
- **`workflows.engine` survives as a column.** One permitted value, but the column remains: it is where a second engine could return without a table rewrite, and it makes the single choice visible in every query.
- **Two API behaviours changed, both deliberately.** `POST /api/workflows` with `engineWorkflowId` returns `410 Gone`; a webhook endpoint without a workflow returns `410 Gone` after signature verification rather than accepting a delivery it cannot process. Both were previously paths to a `500`.
- **Creating an endpoint without a workflow is now rejected at creation time.** Previously you could create one that would be permanently undeliverable; that failure now happens when you make the mistake, not when a customer's payment arrives.

## What this ADR does not claim

It does not claim the reconciliation product is proven. Nothing here has processed
a real transaction; see [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).
This ADR is about one thing only: the product can now be sold without a licence
that forbids selling it.
