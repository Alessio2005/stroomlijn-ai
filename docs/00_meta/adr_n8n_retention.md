---
title: ADR (historical) — n8n was retained as an internal adapter
status: superseded
owner: engineering
last_updated: 2026-08-18
superseded_by: adr_n8n_removal.md
source_of_truth: false
---

> ## SUPERSEDED — 2026-08-18
>
> **This document is history. Do not act on it.**
>
> The current decision is **[ADR-N8N-002 — n8n is removed](adr_n8n_removal.md)**,
> recorded as [DEC-008](decisions.md#dec-008). n8n, its adapter, its
> infrastructure and the message broker that existed only to serve it are all
> gone; `StroomlijnEngine` is the only engine.
>
> **The reasoning below was correct on 2026-08-13.** It is kept because it names
> its own expiry condition — *"the first paying customer is signed"* — and that
> condition is precisely what fired. An audit that measures before it acts, and
> then states the circumstance under which its own conclusion stops holding, is
> the kind of record worth keeping intact rather than editing into agreement with
> the present.

# ADR-N8N-001 — n8n stays, behind the port, and is not purged (HISTORICAL)

**Status:** SUPERSEDED by [ADR-N8N-002](adr_n8n_removal.md) · Decided 2026-08-13 · Superseded 2026-08-18 · Constrained [DEC-003](decisions.md#dec-003)

## Context

A repository audit was opened on the premise that n8n had been fully superseded
by the custom TypeScript sync engine and the PostgreSQL job queue, and could
therefore be purged to free licensing and infrastructure overhead.

**The premise does not hold.** The audit measured it rather than assuming it.

## What the audit actually found

### n8n is still load-bearing

| Evidence | Location | Consequence of removal |
|---|---|---|
| `STROOMLIJN_N8N_API_KEY` is a `required()` config value | `apps/server/src/config.ts:360` | **The server does not boot** without it |
| `workflows.engine` defaults to `'n8n'`, with `CHECK (engine IN ('n8n','stroomlijn'))` | `infra/db/migrations/002_workflow_engine.sql:56` | Needs a new migration; 002 is frozen |
| `Engines.for()` falls back to n8n for any workflow without an explicit engine | `apps/server/src/engine/index.ts:56` | Legacy webhook endpoints with a path but no workflow lose their executor |
| Startup probes n8n and logs reachability | `apps/server/src/index.ts:46` | — |
| `/api/health/deep` reports engine health | `apps/server/src/health.ts:113` | Health contract changes |
| 6 test files reference the engine | `engine`, `rls`, `platform`, `billing`, `oauth`, `setup` | Part of the 711 would need rewriting |

A purge would therefore require altering a frozen migration and rewriting tests
that currently pass — both explicitly out of bounds for this audit.

### But its actual footprint is far smaller than the code suggests

| Check | Result |
|---|---|
| n8n as an npm dependency | **None.** Not in any `package.json` or the lockfile |
| n8n in `docker-compose.yml` | **Absent.** The production compose file has postgres, control-plane, dashboard, proxy — no n8n service |
| n8n in the finance path | **Zero references** across `apps/server/src/finance/` and `packages/finance/` |
| Network exposure | `127.0.0.1:5678` only, never routed by the proxy |
| OAuth tokens reaching n8n | None — the Control Plane injects credentials on the outbound call |

n8n is reached over HTTP as an **external process**, through one adapter class
behind the `WorkflowEngine` port. It is a deployment dependency, not a code
dependency.

## Decision

**Retain n8n as an internal adapter. Do not purge it during this audit.**

Record its true scope here so that the next person does not have to re-derive it,
and so that the removal — when it happens — is planned as a migration rather than
attempted as a cleanup.

## Why this is the right call now

The strategically motivated instinct to remove n8n is sound; the *timing* is not.

1. **The removal is a migration, not a deletion.** It needs migration 011 to drop
   the default and widen the CHECK, a backfill for any row still on `'n8n'`, and
   a deprecation window. That is a planned change with its own test plan.
2. **Nothing is currently gained by rushing it.** There is no n8n licence fee
   being paid, no n8n container in production, and no n8n code in the path of the
   first live run. The overhead the purge was meant to free **is not currently
   being spent.**
3. **The live run does not depend on it.** The finance path is entirely
   independent. Removing n8n would not move the first supervised run one day
   earlier.
4. **Doing it under an audit's "cleanup" framing is how load-bearing code gets
   deleted.** The one thing protecting the 711 green tests is that this decision
   was measured before it was executed.

## What this does *not* resolve

**[DEC-008] — the n8n Sustainable Use Licence question remains OPEN**, and this
ADR must not be read as closing it. The licence exposure begins the moment money
changes hands, not now. Retention is safe **only** while n8n remains an internal
tool operating Stroomlijn's own workflows, which is the current architecture and
is asserted by [AGENTS.md rule 7](../../AGENTS.md): new workflows run on
`StroomlijnEngine`, never n8n.

Related open items, unchanged by this ADR:

- **OQ-P0-001** — does the licence permit this architecture once customers pay?
- **Risk B2** — licence unresolved for a paid product.
- **DEC-003** — own engine alongside n8n, behind a port; n8n migrates out over time.

## The one thing worth changing before the live run

`STROOMLIJN_N8N_API_KEY` is `required()`, so **the operator must supply an n8n API
key to boot the server for a live run that never touches n8n.** That is a real,
if minor, friction point in the credential list and a reasonable candidate for a
small follow-up: make the key optional and have health report `not configured`.

Deliberately **not** done in this audit — it is a code change with test impact,
and the audit's mandate was to keep the suite green.

## Revisit when

Any one of these:

- The n8n licence question (DEC-008) is answered by counsel or by n8n.
- The last workflow row with `engine = 'n8n'` is migrated to `'stroomlijn'`.
- The first paying customer is signed — which is when the licence exposure starts.

At that point the removal is: migration 011, delete `engine/n8nEngine.ts`,
`n8n/client.ts`, `infra/n8n/`, `scripts/n8n-apikey.mjs`, the four config values,
and update the 6 test files. Roughly a day, and safe — *because* the port was
built first.
