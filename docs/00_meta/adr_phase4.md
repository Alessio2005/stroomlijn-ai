---
title: Phase 4 Architecture Decision Records
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Phase 4 ADRs — connecting the reconciliation core to the outside world

Phase 3 delivered a dependency-free reconciliation domain. Phase 4 connects it to
real providers. These are the decisions that were expensive to reverse, recorded
with the evidence that produced them.

Every ADR below carries an evidence label:

- **VERIFIED** — confirmed against primary vendor documentation, or by a test that runs.
- **INFERRED** — corroborated by several independent secondary sources, no primary confirmation.
- **ASSUMED** — an engineering judgement, not yet tested against reality.
- **BLOCKED** — cannot be resolved without a credential or account we do not have.

---

## ADR-P4-001 — First end-to-end flow is Mollie settlement → Exact Online open item

**Status:** DECIDED · 2026-08-12 · Supports [DEC-014](decisions.md#dec-014)

### Context

Phase 4's goal is one complete controlled flow through the whole chain. Two
candidates existed:

- **Path A** — Shopify → Mollie → Stroomlijn → Exact
- **Path B** — Mollie → Stroomlijn → Exact

DEC-014 already made the sales channel a pluggable dimension rather than a
dependency, so both paths are supported by the canonical model. The question here
is narrower and purely about sequencing: which one do we make *work first*.

### Options considered

1. Path A first, because Shopify is the strategically important channel.
2. Path B first, adding Shopify as the next integration.
3. Both in parallel.

### Decision

**Option 2 — Path B.**

### Why, with the numbers that decided it

| Criterion | Path A | Path B |
|---|---|---|
| External systems to integrate | 3 | 2 |
| External accounts required before first run | Shopify store + Mollie + Exact | Mollie + Exact |
| Blocked open decisions | DEC-009 (public vs custom app) | none |
| New connector code | Shopify GraphQL Admin + Mollie settlements + Exact | Mollie settlements + Exact |
| Matching difficulty | payment→order→open item (two hops) | payment→open item (one hop) |
| Distribution implication | Shopify App Store review before any merchant install | none |

The decisive item is **DEC-009**. Whether the Shopify connector is a public app
(requiring App Store review) or a custom app per merchant is still an open
founder decision, and it changes the connector's authentication architecture
completely. Building Shopify now means either building it twice or blocking
Phase 4 on a decision that has nothing to do with reconciliation correctness.

The second item is that Path A does not remove any exception class. Order data
enriches matching; it does not enable it. `matchPaymentToOpenItem` is the path
that works without a commerce connector, and it is already implemented and tested.

### Trade-offs

- Matching without order data leans harder on the payment description and
  `channelReference`. OQ-P0-SHOPIFY-MOLLIE-REFERENCE stays unanswered, so we will
  see more `PAYMENT_WITHOUT_OPEN_ITEM` exceptions than the eventual product should.
  That is acceptable — and per [DEC-015](decisions.md#dec-015) exceptions are the
  product, so seeing them early is information rather than failure.
- We learn nothing about Shopify's API this phase.

### Consequences

- `packages/connectors/src/shopify.ts` is **not** written in Phase 4.
- The Mollie connector gains settlements; the Exact connector gains open items
  and one write path.
- Sales-channel ingestion stays an empty seam, not a stub with fake behaviour.

### Revisit if

A pilot shows payout-to-open-item reconciliation is not sellable without order
lines, or DEC-009 is decided and Shopify becomes cheap to add.

---

## ADR-P4-002 — The first external write is a bank entry, because Exact Online's REST API cannot reconcile

**Status:** DECIDED · 2026-08-12

### Context

The obvious first write is "mark this invoice as paid" — reconcile a payment
against an open item. That is the action the domain already models as
`reconcile_payment`.

Research into the current Exact Online API before writing any code produced a
finding that changes the design.

### Evidence

**INFERRED (strongly corroborated, no primary confirmation obtained).**

Three independent secondary sources state that Exact Online's REST API has **no
endpoint to match (reconcile / afletteren) a payment against an outstanding
item**, and that this is only possible through the older XML API using the
`MatchSets` topic:

- `picqer/exact-php-client` issue #127 — "Matching / Reconciling outstanding items"
- Brixxs (a Dutch Exact partner) FAQ, *"Hoe kan ik de openstaande posten matchen
  met de gerelateerde bankgegevens met API's van Exact Online?"*
- Apideck, *The Complete Guide to Exact Online API Integration* — "the XML API
  exists primarily for edge cases not yet supported by REST — like programmatic
  invoice-payment matching (reconciliation), which has no REST endpoint."

Primary confirmation was **not** obtained: Exact's own API resource browser
(`start.exactonline.nl/docs/HlpRestAPIResources.aspx`) and its support knowledge
base are client-rendered and returned no content to a plain fetch. This is
recorded as a known limitation, not as a verified fact.

### Options considered

1. `reconcile_payment` via the XML API (`MatchSets`) as the first write.
2. `book_bank_transaction` via REST `financialtransaction/BankEntries` as the first write.
3. Block Phase 4 until the XML API is proven.

### Decision

**Option 2.** The first external write Stroomlijn performs is a **bank entry**
created through the REST API, representing the Mollie settlement as it lands on
the bank account. `reconcile_payment` is deferred until the XML path is verified
against a real administration.

### Why

- `book_bank_transaction` is already a first-class `FinancialActionKind` in the
  Phase 3 policy engine and in the `financial_executions` CHECK constraint. The
  domain anticipated this; nothing needs redesigning.
- It is REST-only, so it reuses the OAuth, throttling and retry machinery that
  already exists and is tested.
- It is verifiable by read-back, which the execution engine requires in order to
  resolve an `indeterminate` outcome honestly.
- It is genuinely the boekhouder's manual work: the settlement arrives as one
  bank line that has to be entered and then split.
- Building on a second API surface (XML, different auth, different error shapes)
  as the *first* write would put the riskiest unknown on the critical path.

### Trade-offs

- The end-to-end flow stops one step short of full automation: after Stroomlijn
  books the bank entry, matching it to the invoice is still Exact's own
  auto-match or a human. We must not describe this as full reconciliation.
- If the XML `MatchSets` route turns out to be unnecessary — for instance because
  a bank entry line carrying the invoice number auto-matches in Exact — we will
  have deferred work that was never needed. That is the cheaper direction to be
  wrong in.

### Consequences

- `ExactOnlineConnector` gains `createBankEntry` and `getBankEntry` (read-back).
- The exception taxonomy needs no new code: a bank entry that Exact refuses maps
  onto the existing `LEDGER_WRITE_REJECTED`.
- The product docs must state plainly that Phase 4 books, and does not yet
  aflettert.

### Revisit if

Primary Exact documentation, or a test against a real administration, shows a
REST reconcile endpoint exists — or once the XML API is proven safe enough to
carry money.

---

## ADR-P4-003 — Mollie's rate limit is read from response headers, never hardcoded

**Status:** DECIDED · 2026-08-12

### Evidence

**VERIFIED** against `https://docs.mollie.com/reference/rate-limiting`
(page last modified 2026-08-05, i.e. one week before this decision).

Mollie's limits are **dynamic**, calculated per merchant from observed traffic,
and split into separate read and write buckets per endpoint policy. There is no
fixed number to hardcode. Every response carries:

```
RateLimit-Policy: "get-v2-payments";q=20;w=3;mollie-burst=60
RateLimit:        "get-v2-payments";r=15;t=2;mollie-burst=60
Retry-After:      1          (429 responses only)
```

- `q` — sustained quota in requests/second, `w` — drain window in seconds
- `r` — requests remaining now
- `t` — seconds until the bucket is full again (always 0 or 1 per the docs)
- `mollie-burst` — remaining burst headroom; at `0`, `Retry-After` carries the
  full back-off

### Decision

A dedicated `MollieThrottle` parses these structured-field headers and paces
requests from `r` and `mollie-burst`. It starts permissive and *learns* the
limit, rather than assuming one.

### Why

The existing `WindowThrottle` reads `x-ratelimit-*` headers with a fixed limit —
correct for Exact Online (a real fixed 60/minute) and wrong for Mollie. Reusing
it would have meant inventing a Mollie limit, and any invented number is either
too low (needlessly slow) or too high (429 storms during a backfill).

### Trade-offs

The header format is a structured field, not a plain integer, so the parser is
more code than `Number(header)`. Mollie also says the feature "is being rolled
out gradually and may not be available to everyone yet" — so the headers may be
absent. The throttle therefore degrades to a conservative fixed pace when they
are missing, and this fallback is what most accounts will hit today.

### Revisit if

Mollie publishes fixed documented limits, or the headers reach general availability.

---

## ADR-P4-004 — The job queue is PostgreSQL with `FOR UPDATE SKIP LOCKED`

**Status:** DECIDED · 2026-08-12

### Context

Financial execution must move out of the request handler into a durable worker
before any paying tenant. That needs a queue.

### Options considered

1. Redis + BullMQ.
2. PostgreSQL table with `SELECT … FOR UPDATE SKIP LOCKED`.
3. A managed queue (SQS, Cloud Tasks).

### Decision

**Option 2.**

### Why

- **The queue and the financial records must commit together.** Enqueueing an
  execution and recording that we enqueued it is one fact. With Redis those are
  two systems and there is a window where one exists without the other — exactly
  the window that produces a booking with no audit trail, or an audit trail for a
  booking that never happened. In PostgreSQL it is one transaction.
- RLS already isolates tenants at the row level. A Redis queue would need tenant
  isolation reinvented and separately tested.
- Operational cost: no new service to run, back up, monitor or secure. At the
  volumes in the pricing model (per-order, hundreds to low thousands per tenant
  per month), a Postgres queue is nowhere near its limits.
- Option 3 adds a cloud dependency before DEC-010 (hosting and data residency)
  is decided.

### Trade-offs

- Throughput ceiling is far lower than a purpose-built broker. Irrelevant now,
  relevant at maybe 10⁵ jobs/minute — which would be a very good problem.
- Long-polling workers put a steady low query load on the primary.

### Revisit if

Queue depth or job latency becomes a measured bottleneck, or jobs need
cross-region fan-out.

---

## ADR-P4-005 — The sync cursor advances only after the records it covers are committed

**Status:** DECIDED · 2026-08-12

### Context

A sync must survive process death without either losing records or
re-processing everything from page 1.

### Decision

Cursor and records are written **in the same transaction**, and the cursor is
written **last**. A crash therefore either loses the whole page (and the cursor
still points before it, so it is fetched again) or keeps the whole page (and the
cursor points after it). There is no state in which the cursor claims progress
the data does not support.

Re-fetching a page after a crash is safe because ingestion is idempotent on
`(tenant_id, provider, external_id)`.

### Why

The failure mode this prevents is the expensive one: advancing the cursor first
and crashing means those records are *never* ingested and nothing ever notices.
Silent gaps in financial data are worse than duplicated work, because duplicated
work is caught by a unique constraint and a gap is caught by nobody.

### Trade-offs

Up to one page of re-fetching after a crash, and a slightly longer transaction.

### Revisit if

Page sizes grow enough that holding a transaction across a page becomes a lock
problem.

---

## ADR-P4-006 — Connector contract: `health` / `sync` / `getObject` / `execute`, and no business rules

**Status:** DECIDED · 2026-08-12

### Decision

```ts
interface FinancialConnector {
  readonly system: SourceSystem;
  health(): Promise<HealthResult>;
  sync(request: SyncRequest): Promise<SyncPage>;
  getObject(kind: string, id: string): Promise<ExternalObject | null>;
  execute(action: ExternalAction, key: string): Promise<ExecutionAttempt>;
}
```

A connector authenticates, fetches, normalises to canonical types, writes, and
classifies its own errors. It contains **no matching rules, no policy, no
exception logic**.

### Why

The test is the one from AGENTS.md: *if adding a connector means changing the
matching engine, the canonical model is wrong.* The inverse holds too — if a
connector needs to know what an exception is, the boundary has leaked.

`execute` returns `ExecutionAttempt`, the type the Phase 3 execution engine
already consumes, including the `certain` flag that distinguishes a failure from
an unknown. That keeps `indeterminate` a real state rather than an afterthought.

### Trade-offs

`getObject` returning a loose `ExternalObject` is weaker typing than
per-connector methods. It exists for one purpose — reading back after an
indeterminate write — and stronger typing there would need a discriminated union
per provider for very little gain.

### Revisit if

A third connector needs a capability that does not fit these four methods.

---

## ADR-P4-007 — Mollie settlements cannot be exercised in test mode; the sandbox run uses recorded fixtures

**Status:** DECIDED · 2026-08-12 · **BLOCKED on live credentials**

### Evidence

**VERIFIED** against `https://docs.mollie.com/reference/settlements-api`:

> ❗️All Business Operations endpoints **do not support** the `testmode`, meaning
> that they cannot be used in a sandbox environment.

This covers the whole Settlements API *and* the Balances API — that is, every
endpoint that describes what was actually paid out.

### Consequence, stated plainly

**The reconciliation unit of this product cannot be tested end-to-end in a Mollie
sandbox.** Payments and refunds work in test mode; settlements do not exist there
at all. The first genuine settlement-driven run requires a **live** Mollie
account with `settlements.read` and real money that has actually settled.

### Decision

1. Build the settlement path in full against the documented response shapes.
2. Verify it with **recorded fixtures** derived from the published schemas, run
   through the real parser, the real ingestion pipeline and a real PostgreSQL
   database — not mocked at the domain boundary.
3. Verify the *live-capable* portion (payments, refunds) against test mode where
   credentials allow.
4. Do **not** claim a completed live run until one has happened.

### Why not work around it

The alternatives were to synthesise a settlement from test-mode payments and call
that an end-to-end run, or to describe the fixture run as a sandbox run. Both
produce a green tick that means nothing. Phase 4's instruction is explicit: do
not fake a successful live run.

### Revisit when

A live Mollie account with settlement history and `settlements.read` is
available. That single credential unblocks the real milestone.
