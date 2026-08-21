---
title: Mollie Integration
status: research
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Mollie Integration

**Status: BUILT, NOT YET RUN LIVE (updated 2026-08-12).**
`packages/connectors/src/mollie.ts` (payments, payment links, webhook signature)
plus `packages/connectors/src/mollieSettlements.ts` (settlements, settlement
payments/refunds/chargebacks, dynamic rate limiting, error classification).
Canonical mapping in `apps/server/src/finance/adapters/mollie.ts`.
No live call has been made — see [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).

> ## ⚠️ Settlements do not exist in test mode
>
> **VERIFIED** 2026-08-12 against `https://docs.mollie.com/reference/settlements-api`:
>
> > All Business Operations endpoints **do not support** the `testmode`, meaning
> > that they cannot be used in a sandbox environment.
>
> This covers the whole **Settlements API and the Balances API** — every endpoint
> describing what was actually paid out.
>
> The settlement is this product's reconciliation unit. So: **the core of the
> product cannot be exercised end-to-end in a Mollie sandbox.** The first real
> settlement run needs a live account with `settlements.read` *and* money that has
> genuinely settled. Payments and refunds do work in test mode.
>
> Recorded in [ADR-P4-007](../00_meta/adr_phase4.md#adr-p4-007--mollie-settlements-cannot-be-exercised-in-test-mode-the-sandbox-run-uses-recorded-fixtures).

## Rate limiting — dynamic, never hardcoded

**VERIFIED** against `https://docs.mollie.com/reference/rate-limiting`
(page modified 2026-08-05).

Mollie's limits are **calculated per merchant from observed traffic**, with
separate read and write buckets per endpoint policy. There is no fixed number to
build in. Every response carries:

```
RateLimit-Policy: "get-v2-payments";q=20;w=3;mollie-burst=60
RateLimit:        "get-v2-payments";r=15;t=2;mollie-burst=60
Retry-After:      1          (429 only)
```

- `r` — requests remaining · `t` — seconds until the bucket refills
- `mollie-burst` — burst headroom; at `0`, `Retry-After` carries the full back-off

`MollieThrottle` parses these and paces from them. Mollie notes the feature is
"being rolled out gradually", so the headers are often absent — the throttle then
falls back to a conservative fixed rate rather than inventing a limit.

## Endpoints used

| Endpoint | Purpose |
|---|---|
| `GET /v2/settlements` | list, paginated on `?from=<id>` |
| `GET /v2/settlements/{id}` | by id or by bank reference (`1234567.2404.03`) |
| `GET /v2/settlements/{id}/payments` | payment lines |
| `GET /v2/settlements/{id}/refunds` | refund lines |
| `GET /v2/settlements/{id}/chargebacks` | chargeback lines |

Auth: Advanced API key or OAuth with `settlements.read`.

Only settlements with status `paidout` are ingested. An open settlement can still
be added to; recording it now produces a payout that is wrong tomorrow and an
exception that resolves itself — the kind of noise that stops people looking.

## Balancing

Payout lines are built from payments, refunds and chargebacks (using
`settlementAmount`, not `amount` — they diverge on currency conversion) plus fee
lines parsed from `settlement.periods[year][month].costs` at **gross**.

If those do not sum to the settlement amount, **no balancing entry is invented.**
The payout stays unbalanced and raises `PAYOUT_UNBALANCED`. Plugging the gap
would make the invariant always pass and turn a missed page of refunds into a
silent "adjustment".

### Four decimals inside `periods` — the defect that would have hit every settlement

Found 2026-08-21 by checking our assumptions against
[Mollie's own OpenAPI specification](../00_meta/sources.md) (SRC-040).

**Mollie writes the figures inside `periods` with four decimals.** Its own
examples show `amountNet: "2.1000"`, `amountVat: "0.4410"`,
`amountGross: "2.5410"` — six iDEAL transactions at €0.35 with 21 % VAT — while
the settlement `amount` above carries two. That is not an inconsistency on
Mollie's side; per-transaction fees are genuinely fractional, and the payout is
the rounded total.

`extractCostLines` passed those straight to `parseMoney`. That function refuses
more decimals than the currency has — correctly, because truncating makes money
disappear without a trace — and the surrounding `catch` **skipped the cost line**.

The consequence on a real settlement: **every transaction-fee line vanishes**,
and because the fees are then missing from the sum, **every payout fails its
balance check**. Not a rounding error — the whole fee.

Nothing caught it. The corpus generates its amounts with two decimals
(`toMollieAmount(..., exponent = 2)`), so the four-decimal path was never walked.
This is the exact failure mode the corpus warns about in its own output: *it
proves the matching rules are right on input with the documented shape; it does
not prove Mollie's real output has that shape.*

**The fix is the one `parseMoney` had been asking for all along** — its error
message says *"round upstream explicitly"*, and that explicit rounding did not
exist anywhere. It does now: `parseMoneyRounded` in `packages/finance`, rounding
**half away from zero** (what every invoice line and every bookkeeper does; not
banker's rounding, because differing from the supplier costs more than the
statistical bias it avoids), reporting exactly what it discarded. The adapter
writes that into the fee line's description: `[afgerond van 2.5410]`. A rounded
cent nobody can trace is precisely what this product removes for a customer.

The corpus now generates four decimals inside `periods` and two above. Reverting
the adapter fix makes the fee line disappear and `assertPayoutBalances` throw —
which is how we know the defect was real and not a theory.

### `settlementAmount` is a field Mollie does not formally promise

The line above says payout lines use `settlementAmount` rather than `amount`, and
that is right — they diverge on currency conversion, and the settled figure is
what actually arrived.

But Mollie's OpenAPI spec **does not declare `settlementAmount`** on
`entity-payment`, `entity-refund` or `entity-chargeback`. It appears throughout
Mollie's own example responses, so the field exists and is returned; it simply is
not in the schema. We depend on something the vendor does not contractually
state.

`scripts/contract-mollie.ts` reports this as a **warning on every run** rather
than passing quietly. It is not a defect to fix — there is no alternative field —
but it is a dependency without a promise, and that belongs in view.

> **Two different Mollie relationships. Do not confuse them.**
> 1. **Mollie as a customer connector** — the merchant's Mollie account, read to reconcile. *This document.*
> 2. **Mollie/Stripe as Stroomlijn's own biller** — how Stroomlijn charges customers. See [stripe.md](stripe.md).
> Two accounts, two purposes, two sets of credentials.

## The concepts that must be modelled separately (SRC-006)

```
Payment              one customer paying for one order        tr_...
Refund               money returned, may cross settlements
Chargeback           money forcibly returned
Capture              for authorise-then-capture flows
Settlement           MANY payments − fees − refunds − chargebacks, grouped
Payout               the bank transfer of a settlement
Balance transaction  a movement on the Mollie balance
```

**Payment ≠ Settlement ≠ Payout.** Mollie explicitly distinguishes *time-based*
bookkeeping (Balances API) from *settlement-based* bookkeeping (Settlements API).
Conflating them is the most likely source of a reconciliation that is off by the
fee amount and stays off.

**The settlement is the hard part and the reason the product exists.** One bank
transfer of €12,483.19 contains 43 payments, €181.22 of fees, two refunds and
possibly a chargeback from three weeks earlier. Making that balance to the cent is
the whole job (PR-4.6).

## Relevant APIs (SRC-006)

| API | Use |
|---|---|
| Payments | payment records, statuses, metadata (often carries the order ID) |
| Refunds | `list all refunds`, per-payment refunds |
| Chargebacks | `list all chargebacks` |
| **Settlements** | `list`, `get`, `get open`, `get next`, and **settlement payments / captures / refunds / chargebacks** sub-resources |
| **Payouts** | the bank transfers |
| Balances | balance report, balance transactions |
| OAuth (Mollie Connect) | merchant authorisation |
| Webhooks API | registration; next-gen webhooks available |

The settlement sub-resources are the key to reconciliation: they enumerate exactly
what is inside a settlement.

## Rate limits (SRC-005)

Mollie's rate limiting is **dynamic and being rolled out gradually** — not every
account has it yet.

- Measured in requests/second with burst capacity, per endpoint policy.
- **Read and write limits are separate buckets.**
- **All API keys and OAuth apps for the same merchant share one bucket** — so
  Stroomlijn competes with the merchant's other integrations.
- Headers on every response: `RateLimit-Policy`, `RateLimit`; `Retry-After` on 429.
- Test mode has lower limits than live.

**Design consequence:** do not hardcode a number. Read the headers, pace from
them, and slow down as `r` approaches zero rather than sprinting into a 429. When
`mollie-burst` is 0, `Retry-After` carries the full backoff.

## To implement

- OAuth via Mollie Connect (the existing connector may use API keys — verify)
- Payments, refunds, chargebacks ingestion
- **Settlements + all four settlement sub-resources**
- **Payouts**
- Balance transactions
- Webhook handling with deduplication
- Header-driven adaptive throttling
- Native idempotency support on writes
- Normalisation to `CanonicalTransaction`
- Contract tests with realistic settlement fixtures **including** a settlement
  containing a refund from a prior period

## Already built and reusable

Webhook signature verification (`webhookSignature.ts`), the HTTP client with retry
and backoff, the window throttle, and the idempotency helper.

## Open questions

- Does the existing connector use API keys or OAuth? OAuth is required for
  multi-tenant use.
- What metadata does the ICP actually put on Mollie payments? If the Shopify order
  ID is reliably present, matching is largely solved. **If not, the whole matching
  hierarchy changes.** Answer this with one real merchant's data first (ASM-009).
- How are Shopify's own transaction records related to Mollie payments when Mollie
  is the gateway?
