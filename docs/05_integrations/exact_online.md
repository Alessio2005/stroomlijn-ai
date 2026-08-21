---
title: Exact Online Integration
status: research
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Exact Online Integration

**Status: BUILT, NOT YET RUN LIVE (updated 2026-08-12).**
`packages/connectors/src/exactonline.ts` now covers OAuth, division selection,
OData pagination, throttling, `ReceivablesList` (outstanding items),
`BankEntries` (the write) and read-back via `BankEntryLines`. Canonical mapping
in `apps/server/src/finance/adapters/exact.ts`. No live call has been made — see
[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).

> ## ⚠️ The REST API cannot reconcile
>
> **INFERRED** (strongly corroborated; primary confirmation not obtained).
>
> Exact Online's REST API has **no endpoint to match (reconcile / afletteren) a
> payment against an outstanding item.** That is only possible through the older
> XML API using the `MatchSets` topic.
>
> Corroborating sources: `picqer/exact-php-client` issue #127; Brixxs (Dutch Exact
> partner) FAQ on matching outstanding items to bank data; Apideck's Exact Online
> integration guide ("the XML API exists primarily for edge cases not yet supported
> by REST — like programmatic invoice-payment matching (reconciliation), which has
> no REST endpoint").
>
> Primary confirmation was **not** obtained: Exact's own API resource browser
> (`start.exactonline.nl/docs/HlpRestAPIResources.aspx`) and support knowledge base
> are client-rendered and returned nothing to a plain fetch. Treat as strong
> evidence, not settled fact.
>
> **Consequence for Phase 4:** the first external write is a **bank entry**, not a
> reconciliation. Stroomlijn books the settlement as a bank line; matching it to
> the invoice is still Exact's own auto-match or a human. The product copy must not
> claim otherwise. See [ADR-P4-002](../00_meta/adr_phase4.md#adr-p4-002--the-first-external-write-is-a-bank-entry-because-exact-onlines-rest-api-cannot-reconcile).

## Outstanding items come from `ReceivablesList`, not from invoices

`GET /api/v1/{division}/read/financial/ReceivablesList`

**The payment status is not on the invoice object.** Fetching an invoice gives
the amount but not what is still outstanding — and the outstanding amount is
exactly what matching works against, because a partially paid invoice should
match against the remainder, not the original total.

`ReceivablesList` is a **snapshot, not an event log.** A paid item *disappears*
from it, and that disappearance is what we need to observe. There is therefore no
cursor: the adapter reads the full list in bounded chunks and reports
`nextCursor: null`. A fake cursor would imply incremental reads are possible.

## The write path

`POST /api/v1/{division}/financialtransaction/BankEntries` with nested
`BankEntryLines`. Requires per-customer configuration with no safe default:

- `bankJournalCode` — the bank journal
- `suspenseGLAccount` — the contra GL account

`ExactAdapter` demands both at construction. Booking to an account we invented is
worse than not booking.

### Idempotency is enforced by read-back, not by a header

Exact promises nothing about `Idempotency-Key`. The key is therefore stamped into
the entry description as `[SL-<16 hex>]` — the only attribute we control that
Exact stores unchanged. After an indeterminate write,
`findBankEntryLinesByDescription` searches on it:

- 0 hits → `absent`, retry is safe
- 1 hit, right amount → `confirmed`
- 1 hit, wrong amount → `divergent`, never auto-corrected
- 2+ hits → `divergent`, the picture of a double booking

### Currency

`toExactAmount` accepts **EUR only**. Other currencies are refused rather than
guessed: a JPY amount (zero decimals) divided by 100 is an error of factor 100
that surfaces at the annual accounts.

## There is no machine-readable contract without login (SRC-042)

Checked 2026-08-21, and worth writing down because the check itself is a trap:

`https://start.exactonline.nl/api/v1/$metadata` redirects to the login screen and
then answers **HTTP 200 with an HTML login page**. A validation step that looked
only at the status code would report success against a login form — green, and
meaningless. That is the exact shape of false assurance this project keeps
finding, so it is recorded rather than quietly worked around.

What *is* public: Exact's **REST resource index**
(`/docs/HlpRestAPIResources.aspx`). It is HTML rather than a schema, but it is
Exact's own document, readable without an account, and it lists every URI path
literally — 362 of them. `scripts/contract-exact.ts` extracts those and asserts
that the five endpoints this connector calls are still among them.

That is less than the Mollie and Shopify checks manage, and deliberately not
more. Deriving field names from HTML would be a regular expression that breaks
when a `<td>` moves, and a check that fails silently on a layout change is worse
than no check at all.

It still matters. **Exact is the only provider this software writes to.** An
endpoint renamed on the write path is the most expensive failure available, and
this is the cheapest way to hear about it early. The script also re-tests
`$metadata` on every run: if Exact ever publishes the schema openly, this check
can graduate from "the path exists" to "every field is right", the way the other
two already have.

## Rate limits — the binding constraint on the whole product (SRC-007)

| Limit | Base editions | Premium |
|---|---|---|
| Per minute | **60 calls per company** | 60 per app per administration |
| Per day | **5,000 calls per company** | 30,000 per administration across apps |

Headers: `X-RateLimit-Minutely-Limit`, `X-RateLimit-Minutely-Remaining`,
`X-RateLimit-Limit`. HTTP 429 on breach.

### Why this shapes the product

A shop doing 1,500 orders/month at ~4 calls per order is ~6,000 calls/month —
comfortable in steady state.

**A 12-month historical backfill of 18,000 orders is ~72,000 calls — over 14 days
at the daily cap**, before any live traffic ([HIGH-03](../00_meta/audit.md)).

Therefore:

1. Backfill must be **resumable, cursor-based and rate-aware**.
2. A **daily budget per administration** must be tracked, with headroom reserved
   for live reconciliation. Backfill yields to live traffic, never the reverse.
3. Onboarding must **say so**: "we import 12 months of history over the next two
   weeks." Any promise of instant value is false.
4. Alert at 80% of the daily budget.
5. Prefer batch/expanded queries over per-record calls wherever the API allows.

## OAuth specifics

- **The refresh token rotates on every refresh.** This is already handled
  (`rotatesRefreshToken: true` in the provider definition) but it is fragile: lose
  a rotation and the connection dies silently. Persist the new token in the same
  transaction as its use.
- **Division / administration** must be selected at connect time and stored
  (`external_account_id`). The API base is `/api/v1/{division}`.
- A customer may have multiple administrations. Rate limits are **per
  administration**, so this affects both architecture and pricing
  ([pricing_strategy.md](../02_strategy/pricing_strategy.md) does not yet reflect it).

## Write discipline

Every write follows:

```
validate → policy check → idempotency check → execute → verify response → persist result → audit
```

**Never assume an HTTP 200 means the financial operation was semantically
correct.** Read back and confirm. Store Exact's external IDs against the canonical
record.

Read-before-write is mandatory: check the ledger state before proposing an entry,
and revalidate at approval time (PR-6.6).

## Entities needed

Divisions · GL accounts · journals · bank entries and lines · sales entries ·
receivables (open items) · VAT codes · payment references.

Exact ledger mapping (revenue, payment fees, VAT, rounding differences, payment
differences) requires **accounting judgement**, not a form. Expect the customer's
accountant to be involved. This is the step that decides whether self-service
onboarding is ever possible ([user_flows.md](../03_product/user_flows.md)).

## Open questions

- Which write operations are actually needed for the MVP? Fewest possible.
- Which entity represents a Mollie settlement most naturally — a bank entry with
  lines?
- How are payment fees booked, and does that differ per customer's chart of accounts?
- How are rounding and payment differences handled?
- Multiple administrations per tenant — supported, priced, rate-budgeted?
