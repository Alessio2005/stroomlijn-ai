---
title: First end-to-end run
status: active
owner: engineering
last_updated: 2026-08-21
blocked_on: credentials for Mollie and Exact Online
---

# First end-to-end run

> **Status: the live run has NOT happened.**
>
> *(Front-matter note, 2026-08-18: this document's `status` field used to read
> "BLOCKED on credentials only — the chain is complete and tested end to end".
> That is not a status, and worse, it was rendered verbatim into the generated
> `document_inventory.md`, where a reader saw "complete and tested end to end"
> with none of the qualification below it. The phrase "tested end to end" is
> true only of fixtures and a real database schema — never of a real
> transaction. The claim now lives in the body, where its caveats live too.)*
>
> This document exists because Phase 4 requires it, and it records the truth:
> the chain is built and tested against recorded fixtures and a real database
> schema, but **no controlled transaction has been run against a real Mollie or
> Exact Online account.** Two credentials are missing, and one of them cannot be
> substituted by a sandbox because the sandbox does not support the endpoint.
>
> Nothing below should be read as a passed live test. When the run happens, this
> document gets a second section with real timestamps and execution ids.
>
> **What changed on 2026-08-13 (Phase 5.1 / 5.2).** The last structural gap is
> closed. Until now the chain stopped one step short of being usable: the
> reconciliation engine raised exceptions correctly, but nothing turned them into
> a proposal, so the approval queue was empty and the exception screen showed a
> problem with no button next to it. The **Exception → Action bridge** now exists,
> is wired into `runReconciliation`, and is covered by 52 new tests.
>
> The remaining blockers are **credentials only**. There is no known missing code
> between "a settlement arrives" and "a human sees a proposal they can approve".

---

## What was supposed to happen

```
Mollie settlement → canonical Payout → PostgreSQL → matching engine
  → exception → proposal → approval → revalidation → guarded execution
  → Exact Online bank entry → read-back verification → audit
```

The `proposal` step is the one added in Phase 5.1. It was implicit in every
earlier version of this diagram and implemented in none of them.

### The bridge, in one paragraph

`runReconciliation` now collects the outcome of each payment and hands it to
`generateProposals`, which asks the pure domain (`packages/finance/proposals.ts`)
to build a `FinancialAction` and then runs it through the existing chain
(policy → idempotency → approval). Two reconciliation outcomes produce a
proposal, and only two:

| Outcome | Action kind | Booking | Revalidates against |
|---|---|---|---|
| `EXACT_MATCH` | `book_bank_transaction` | debit bank journal, credit suspense GL, carrying the matched invoice | the open item's outstanding amount |
| `PAYMENT_WITHOUT_OPEN_ITEM` | `book_bank_transaction` | debit bank journal, credit suspense GL, no invoice | nothing — there is no open item to check |

Outcomes that deliberately produce **no** proposal, because each would require
guessing with real money: `MULTIPLE_CANDIDATES` (choosing would be a coin flip),
`PARTIAL_PAYMENT` / `OVERPAYMENT` (what happens to the difference is the
owner's decision), and `CURRENCY_MISMATCH` (converting needs a rate, and which
rate applies when is an accounting decision).

Two things are worth knowing before the live run:

- **The bank journal and suspense GL account have no default.** Without them the
  bridge records a counted, explained *skip* rather than inventing an account.
  The exception still appears in the queue; only the proposal is withheld.
- **Neither proposal actually clears the invoice.** Exact Online's REST API can
  create bank entries but cannot reconcile (afletteren) — that needs the XML API,
  per ADR-P4-002. The proposal text says so in as many words, because a user who
  clicks "akkoord" expecting the invoice to close would be wrong, and would find
  out a month later.

## Why it has not happened

### Blocker 1 — Mollie settlements do not exist in test mode

**VERIFIED** against `https://docs.mollie.com/reference/settlements-api`:

> ❗️All Business Operations endpoints **do not support** the `testmode`, meaning
> that they cannot be used in a sandbox environment.

This covers the entire Settlements API *and* the Balances API — every endpoint
that describes what was actually paid out.

The consequence is uncomfortable and worth stating plainly: **the reconciliation
unit of this product cannot be exercised end-to-end in a Mollie sandbox at all.**
Payments and refunds work in test mode. Settlements do not exist there.

A settlement-driven run therefore requires:

- a **live** Mollie account,
- with `settlements.read` (Advanced API key or OAuth scope),
- that has **actually settled money** — a settlement only appears after a real
  payout to a real bank account.

There is no way to manufacture this. Waiting for a real payout is part of the
cost of the first run.

### Blocker 2 — no Exact Online administration

Needed:

- OAuth client (client id + secret) registered with Exact,
- an authorised connection to a real or trial administration,
- a **division number**,
- a **bank journal code** (`bankJournalCode`),
- a **general ledger account** for the contra entry (`suspenseGLAccount`).

The last two have no sensible default. They differ per customer, and booking to
an account we invented is worse than not booking. `ExactAdapter` requires both at
construction; there is no fallback.

Exact offers trial administrations, so this blocker is cheaper to clear than
blocker 1.

### Blocker 3 — no PostgreSQL in the build sandbox — **CLEARED 2026-08-13**

~~The database-backed integration tests skipped.~~

Resolved in Phase 5. A portable PostgreSQL was installed via the
`embedded-postgres` npm package on port 5433 — the same port `apps/server/.env`
already expects — migrations 006–010 were applied, and the full suite ran.

Running them was not a formality. It found **two real defects** that fixtures
could not see: under `FORCE ROW LEVEL SECURITY`, neither the worker nor the
scheduler could read its own tables without tenant context, so both would have
run in production doing nothing while appearing healthy. Fixed by migrations 009
and 010; see [phase5_final_report.md](../00_meta/phase5_final_report.md) §1.

Re-run after Phase 5.2, against PostgreSQL 18.4 with the application connecting
as the non-superuser role `stroomlijn_cp` (so RLS is genuinely enforced, not
merely present):

```
server project   Test Files  40 passed (40)    Tests  711 passed (711)
web project      Test Files   5 passed  (5)    Tests   17 passed  (17)
                             0 failed          0 skipped
typecheck        clean across all 5 workspaces
web build        272 modules transformed, built in 3.69s
```

711 = the 659 baseline plus the 52 tests added for the bridge (32 golden, 20
integration).

> **A note on how that number was reached, because it matters.** An earlier
> attempt used PGlite (Postgres compiled to WASM) as the engine. It ran the
> migrations fine and 18 of the 20 new bridge tests passed — but ~50 tests across
> the suite failed, every one of them an isolation test. The cause was measurable
> rather than mysterious: PGlite only ever connects as `postgres`, and
> `SELECT rolsuper, rolbypassrls` returns `true, true`. A superuser bypasses row
> level security by definition, so every RLS assertion in the suite was being
> asked a question the engine could not answer. Swapping to a real PostgreSQL
> binary with a genuine non-superuser application role turned all of them green
> without a single production-code change. **A green suite on the wrong engine
> would have been worse than a red one.**

---

## The simulated run — 2026-08-21

**This is not the live run.** It is the closest thing that can exist before one,
and it exists because of a fact worth stating plainly one more time:

> `GET /v2/settlements` has no test mode. Mollie: *"all API endpoints which are
> related to business operations, do not support test mode."* **Nobody can
> sandbox this path** — a fully verified account with a KvK number cannot either.
> The missing company is not what blocks it. There is no sandbox.

So the settlement path is exercised against `tools/simulator/`
([DEC-027](../00_meta/decisions.md#dec-027)): a real HTTP server speaking the
shapes Mollie documents, with the real `HttpClient`, the real pagination loop,
the real `MollieAdapter`, the real `runSync`, and a real PostgreSQL 18.4 with RLS
enforced on the non-superuser role. Nothing is stubbed except the other end of
the socket.

### What runs

`apps/server/test/simulation.test.ts`, in every suite. `npm run simulate` adds
the report.

| # | Scenario | Why it is in the deck |
|---|---|---|
| 1 | Clean settlement | The happy path has to be provably boring |
| 2 | Partial refund in the same period | Nets against revenue; the classic off-by-one |
| 3 | Refund of a payment from an earlier settlement | Crosses a period boundary |
| 4 | Chargeback plus its fee | Two lines, one event |
| 5 | Settlement across a month boundary | `periods` is keyed year-then-month |
| 6 | The same payment listed twice | Duplicate handling, measured rather than assumed |
| 7 | Currency conversion (`amount` ≠ `settlementAmount`) | Must not balance, and must not be plugged |
| 8 | Settlement still `open` | Rejected with a reason, not silently skipped |
| 9 | A month with costs and no revenue | A negative payout is a valid outcome |
| 10 | Rounding: one cent across three fee lines | Where four decimals meet two |

### What the run asserts

- Every settlement that is final is ingested; the `open` one is **rejected with a
  reason**, not dropped.
- Every settlement with costs produces a **fee line that is not zero**. This is
  the assertion that would have caught G-5c, where every fee line vanished.
- Payouts balance exactly where they should, and **do not balance** where a
  balancing entry would be an invention (scenario 7).
- **Idempotent:** re-running the whole sync produces zero new lines.
- **Tenant isolation:** a second tenant sees nothing, including when it does not
  filter — the RLS policy, not the query, is what stops it.
- The API key never appears in a path or query string, checked across every
  request that crossed the socket.

### What the first run found

Two things, and both are the reason a real socket beats an injected `fetch`:

1. **The simulator returned relative `_links.next` URLs.** Mollie returns
   absolute ones, and the connector parses them with `new URL(href)`, which
   throws on a relative path. Pagination silently stopped after one page and
   delivered two of three payments. The only symptom was an unbalanced payout.
2. **A payment listed twice in one settlement produces two payout lines but one
   canonical payment.** Deduplication happens at payment level, not at line
   level. The payout still balances, because Mollie's own amount counted the
   duplicate too — and the extra line stays visible in reconciliation rather than
   being absorbed. That behaviour is now pinned by an assertion, so nobody
   "fixes" it later with a balancing entry.

### What it still does not prove

Written out rather than implied, because a green simulation is exactly the kind
of result that gets read as more than it is:

- **That Mollie sends what Mollie documents.** The simulator is built to the same
  specification the code was built from, so it cannot contradict it. Only a real
  settlement can.
- **The Shopify side of the chain.** Covered by 46 contract tests and
  `scripts/contract-shopify.ts`, which validates every document against
  Shopify's real schema — but never against a real store.
- **The write path into Exact Online.** The only place this software actually
  books. It runs behind policy, approval and read-back verification, and is
  covered in `execution-safety.test.ts` against real database rules.
- **[CON-03](../00_meta/contradictions.md#con-03)** — which field ties a Shopify
  order to a Mollie payment. Open and blocking. No simulator can answer it; one
  real store with one real payment can. Founder checklist item 4.

**Everything above the line in this document still stands.** No customer has
logged in, no real transaction has been processed, nothing is deployed.

---

## What *was* verified, and how

Labelled honestly. "Fixture" means real parser, real mapping code, real domain
invariants — but response bodies constructed from the published API schemas
rather than received over the wire.

| Step | Verified how | Label |
|---|---|---|
| Mollie settlement pagination + cursor extraction | fixture, 16 tests | VERIFIED (fixture) |
| Mollie rate-limit header parsing | fixture against documented format | VERIFIED (fixture) |
| Error classification 401/403/429/4xx/5xx/timeout | fixture, 6 tests | VERIFIED (fixture) |
| Settlement → canonical `Payout` incl. fees, refunds, chargebacks | fixture, 19 tests | VERIFIED (fixture) |
| Payout balance invariant (and that no plug entry is invented) | fixture | VERIFIED (fixture) |
| Exact `ReceivablesList` → canonical `OpenItem` | fixture | VERIFIED (fixture) |
| Bank entry write, idempotency key stamped in description | fixture | VERIFIED (fixture) |
| Timeout → `indeterminate`, never a retry | fixture, 23 tests | VERIFIED (fixture) |
| Read-back confirmed / absent / divergent / inconclusive | fixture | VERIFIED (fixture) |
| Revalidation blocks on changed amount, missing item, dead connection | fixture | VERIFIED (fixture) |
| Idempotency key determinism (amount changes it, wording does not) | unit | VERIFIED |
| Matching engine, money arithmetic, exception taxonomy | Phase 3 suite, unchanged | VERIFIED |
| Queue concurrency, `SKIP LOCKED`, lease reclaim, dead-letter | real PostgreSQL | VERIFIED |
| Cursor does not advance on failure | real PostgreSQL | VERIFIED |
| Webhook deduplication under concurrency | real PostgreSQL | VERIFIED |
| RLS + `FORCE ROW LEVEL SECURITY` on the five new tables | real PostgreSQL, non-superuser role | VERIFIED |
| `EXACT_MATCH` → proposal, booking balances, lands as `awaiting_approval` | real PostgreSQL, 20 tests | VERIFIED |
| `PAYMENT_WITHOUT_OPEN_ITEM` → proposal to suspense GL, linked to its exception | real PostgreSQL | VERIFIED |
| Re-running the bridge suppresses the duplicate (one execution, one approval) | real PostgreSQL | VERIFIED |
| Proposal payload reaches `/exceptions/:id` and `/approvals` with booking + narrative | real PostgreSQL, via HTTP inject | VERIFIED |
| Approving returns 202 and queues execution rather than booking inline | real PostgreSQL, via HTTP inject | VERIFIED |
| Missing bank journal / suspense GL withholds the proposal without failing the run | real PostgreSQL | VERIFIED |
| Any real API call to Mollie or Exact | — | **BLOCKED** (no credentials) |
| That an Exact bank entry is actually created and reads back `confirmed` | — | **BLOCKED** (no credentials) |

The only rows still blocked are the ones that require someone else's production
system. Everything on our side of the wire is exercised.

---

## Exactly what is needed to unblock

Set in `apps/server/.env`:

```bash
# Mollie — LIVE key. Test keys cannot see settlements.
STROOMLIJN_MOLLIE_API_KEY=live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Exact Online
STROOMLIJN_EXACT_CLIENT_ID=...
STROOMLIJN_EXACT_CLIENT_SECRET=...
STROOMLIJN_EXACT_DIVISION=1234567
STROOMLIJN_EXACT_BANK_JOURNAL=90        # bank journal code
STROOMLIJN_EXACT_SUSPENSE_GL=1000       # contra GL account
```

Plus: a Mollie account with at least one **settled** settlement.

## The run, when it happens

### The command sequence

After entering credentials in the setup screen (Reconciliatie instellen), the
whole automated part is **two commands**:

```bash
# 1. Readiness only. No vendor data is fetched. Run this first, always.
npm run finance:preflight -- --tenant <uuid>

# 2. Fetch, reconcile, and generate proposals. Reads from Mollie and Exact;
#    writes only to our own database. Nothing is booked.
npm run finance:preflight -- --tenant <uuid> --sync
```

Everything after that happens in the UI, by a human, on purpose.

### What `--sync` does and does not write

This distinction is worth stating precisely, because Phase 5.1 changed it.

**Nothing is written to Mollie or Exact.** Both connectors are used read-only:
settlements are fetched, open items are fetched, health endpoints are called.
There is no code path from preflight to `connector.execute()`.

**Locally, it does write** — and it now writes more than it used to. It stores
the fetched source records, raises exceptions, and (new) creates
`financial_executions` rows with status `awaiting_approval` plus their
`approvals`. A proposal is a question, not a booking.

That distinction rests on one setting, so preflight no longer assumes it:
**`supervised_mode` is now a blocking check.** With it on, every proposal stops
at a human. With it off, policy could route a proposal straight to the execution
queue — preflight itself runs no worker and would still book nothing, but it
would leave executable work behind for a running worker to pick up seconds later.
A guarantee that depends on a default value is not a guarantee, so it is measured.

Against a fresh tenant with no credentials, preflight correctly reports five
blockers and refuses to fetch:

```
✗ Mollie-sleutel opgeslagen        Nog geen sleutel opgeslagen onder 'mollie_api_key'.
✗ Exact volledig ingesteld         ontbreekt: exactConnection, exactDivision,
                                   exactBankJournalCode, exactSuspenseGlAccount
✓ Begeleide modus staat aan        Elk voorstel wordt eerst aan een mens voorgelegd.
✗ Mollie bereikbaar                notConnected: ...
✗ Exact Online bereikbaar          notConnected: ...
✗ Gegevens ophalen                 Overgeslagen: niet beide koppelingen werken.
```

Note the last line: a disconnected vendor makes `--sync` skip cleanly rather than
throw. Exact's OData model is never parsed on a dead connection.

### Assertion checklist for the live run

Tick these in order. Steps 1–3 are already done and are listed so the sequence
stays honest.

1. ~~Bring up the local database, run `npm run migrate`~~ — done; migrations 006–010 applied.
2. ~~`npm test` — confirm the database-backed tests pass~~ — done; 711/711 server + 17/17 web, 0 skipped.
3. ~~Health-check both connectors~~ — now `finance:preflight`.
4. **Preflight is clean.** Zero blockers, including `Mollie-sleutel is een live-sleutel`.
   A `test_` key makes everything below unreachable: settlements do not exist in
   Mollie test mode.
5. **Sync one settlement.** `sync_runs` shows records ingested; `sync_cursors` advanced.
6. **Sync Exact open items.** Confirm the count is non-zero — matching against an
   empty ledger produces only `PAYMENT_WITHOUT_OPEN_ITEM` and proves little.
7. **Reconcile the payout.** Record matched count and exceptions **by code**.
8. **A proposal exists.** Preflight's `Voorstellen aangemaakt` line shows
   `n wacht op goedkeuring`. If it shows `n overgeslagen`, read the reason — the
   likeliest is a missing bank journal or suspense GL account.
9. **`supervised_mode` held.** Every new row in `financial_executions` has status
   `awaiting_approval`, none has `pending`. Preflight fails the run if any
   proposal reached the execution queue without a human.
10. **The UI shows a complete proposal.** Open Uitzonderingen → an exception →
    confirm `proposedAction` is non-null and carries: the booking (bank journal,
    suspense GL, debit and credit lines that balance), and all five narrative
    fields — `whatHappened`, `why`, `evidence`, `proposedAction`, `risk`.
    An "Akkoord" button is present.
11. **Approve one proposal.** Expect HTTP **202**, not 200 — accepted, not
    executed. The execution flips to `pending` with a `job_id`.
12. **The worker revalidated before writing.** Check the audit trail for the
    revalidation entry *preceding* the write. If the outstanding amount changed
    in the meantime, expect `revalidation_failed` and **no booking** — that is a
    pass, not a failure.
13. **The bank entry exists in Exact** and read-back returned `confirmed`.
14. **Capture:** execution id, idempotency key, trace id, latency per step.
15. **Re-run the identical dataset.** **Expected: no second booking.** The
    execution count is unchanged, the approval count is unchanged, and the
    reconciliation result reports `duplicateSuppressed ≥ 1` with
    `awaitingApproval = 0`.

    **This is the single most important assertion of the whole run.** It is
    covered by three tests against real PostgreSQL, but a test proves the key is
    deterministic — only the live run proves the *whole loop* is, including
    Mollie returning the same settlement identifiers on the second fetch.

### One known deviation from the original spec, and why

The Phase 5.1 spec asked for the idempotency key to be
`hash(tenant_id, exception_id, action_kind, amount, target_id)`. It is
implemented as `hash(tenant_id, subject_ref, action_kind, amount, target_id)`,
where `subject_ref` is `payment:<provider>:<external_id>`.

The reason is `canonical_payments`: every revision of a payment is a **new row
with a new id**, and an exception is identified by `(code, subject_type,
subject_id)` pointing at that row. So a payment whose description merely changed
would get a new id, a new exception, a new key — and a second approvable proposal
for the same money. The external payment id survives revisions; the row id does
not. The exception id is still recorded on `financial_executions.exception_id`
and on the approval, so provenance is intact — it just is not what establishes
identity.

## Business checkpoint to complete afterwards

Per Phase 4 §30, and none of it is answerable from code:

manual setup time · customer-specific code written · exceptions raised · how
many were deterministic · how many needed a human · connector reliability ·
Exact integration difficulty · reconciliation duration · what the operator had
to fix by hand · **could customer #2 be onboarded without rewriting anything?**

The last question is the one that decides whether this is a product.
