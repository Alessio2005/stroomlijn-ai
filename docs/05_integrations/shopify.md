---
title: Shopify Integration
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Shopify Integration

**Status: BUILT, never run against a real store.** Both halves of that sentence
matter. The code exists, is covered by 57 contract and chain tests, and produces
canonical orders that the matching engine consumes without knowing what Shopify
is. **No Shopify store has ever been connected**, no OAuth flow has ever been
completed against a real shop, and the one question this whole design hangs on —
[CON-03](../00_meta/contradictions.md#con-03) — is still open.

Until 2026-08-20 this document read *"No Shopify code exists anywhere in the
repository"* and carried `status: research`. What follows is what was built,
what was decided, and what is still unknown.

## What exists

| File | What it does |
|---|---|
| `packages/connectors/src/shopify.ts` | GraphQL Admin API client, cost-aware throttle, order/refund parsing, webhook verification spec, bulk operations |
| `packages/connectors/src/oauth2.ts` | `SHOPIFY_OAUTH` provider definition, shop-domain validation, **PKCE** (closes [MED-05](../00_meta/audit.md)) |
| `apps/server/src/finance/adapters/shopify.ts` | Normalisation to the canonical `Order` and `Refund` |
| `apps/server/src/repositories/finance.ts` | `upsertOrder` — `canonical_orders` existed since migration 006 and had no write path until now |
| `packages/connectors/test/shopify.test.ts` | 38 contract tests, including every ugly case |
| `apps/server/test/shopify-chain.test.ts` | 19 chain tests: Shopify order → Mollie payment → named exception. Runs inside `npm run test:corpus` |

## The app model — custom app, and why that was safe to decide

**[DEC-009](../00_meta/decisions.md) is still OPEN**: public app or custom app per
merchant. The connector is built for the **custom-app path**, and says so in its
own docblock.

That was not a guess. What differs between the two models is the **installation
flow only** — the `?shop=` parameter, the HMAC on the install callback, and the
code exchange. What does not differ: the GraphQL client, the cost throttle,
cursor handling, the bulk backfill, webhook verification, and every line of
normalisation. Deciding late therefore costs an afternoon, not a rewrite.

| | Custom app (per merchant) | Public app (App Store) |
|---|---|---|
| Shopify review | No | **Yes** |
| Distribution | Manual install | App Store listing |
| Time to first pilot | Days | Weeks–months |
| GraphQL required | Recommended | **Mandatory** for new submissions (SRC-004) |
| Right for | The first 3 pilots | Only after pilots convert |

**Recommendation stands:** custom apps for the first three pilots. Founder
checklist item 10.

## API — verified constraints (SRC-003)

**GraphQL Admin API.** REST is legacy, receives no new features, and new public
submissions must be GraphQL (SRC-004). `SHOPIFY_API_VERSION` is pinned in the
code: Shopify ships quarterly and supports twelve months, and sending no version
means getting the oldest supported one and breaking without warning.

### Rate limiting is by calculated query cost, not request count

| Plan | Restore rate | Bucket |
|---|---|---|
| Standard | 100 points/s | 1,000 |
| Advanced | 200 points/s | — |
| Plus | 1,000 points/s | — |
| Commerce Components | 2,000 points/s | — |

- Leaky bucket. Cost is checked **before** execution; the difference between
  requested and actual is refunded after.
- **A single query may not exceed 1,000 points.** That is a refusal, not a
  throttle — which is why `orders(first: 100)` and not 250.
- Field costs: scalar/enum 0 · object 1 · connection sized by `first`/`last` ·
  **mutation 10**.
- Every response carries `extensions.cost.throttleStatus`.

**How this is implemented.** `ShopifyCostThrottle` reads the budget from every
response body — not from a header, because GraphQL puts it in the body — tracks
`currentlyAvailable` and `restoreRate`, and sleeps exactly as long as the next
query needs. It paces on `actualQueryCost`, not `requestedQueryCost`: on a
connection asking `first: 100` that returns 3 rows, the difference is most of the
bill, and pacing on the requested figure would be thirty times too slow.

There is **no requests-per-second constant anywhere in the connector**, and a
test asserts the throttle does not sleep before it has ever seen a measurement.

### Errors arrive with HTTP 200

The most dangerous property of this API. `response.ok` is `true` for an expired
token, a missing scope and an exhausted budget. Without `assertNoGraphqlErrors`
the sync would happily process empty pages and advance the cursor — and then data
is gone with nothing having turned red. There are three places an error can hide:
the HTTP status, `errors` (protocol level), and `userErrors` inside a mutation
result.

## Scopes — minimised and justified

**Requested:** `read_orders`, `read_refunds`, `read_customers`. A test asserts
every scope starts with `read_`.

| Scope | Why |
|---|---|
| `read_orders` | The orders themselves. This *is* the wedge |
| `read_refunds` | A refund changes what is left of an order and therefore what is in the payout. Without it every refunded order becomes an exception that is not one |
| `read_customers` | Only for the customer reference on an order, used as a weak matching hint. **First scope to be dropped** if it proves to add nothing — it is personal data |

**Never a write scope.** Stroomlijn does not write to Shopify; there is no
product action that would. A write scope we never use is a liability nobody can
explain to a customer.

### `read_all_orders` — still unverified, deliberately not requested

Under `read_orders`, Shopify returns only the **last 60 days**. A full historical
backfill needs `read_all_orders`, and the previous version of this document
flagged that it *may* require Shopify approval. **That is still unverified**, and
`AGENTS.md` §API INTEGRATION RULES does not permit building on an unverified
assumption. So it is not requested, and `ShopifyAdapterOptions.initialSince` is
explicit rather than "everything" — a sync that silently stops at an invisible
boundary would look exactly like a complete backfill.

**Action:** verify against vendor documentation when the Partner account exists.
Founder checklist item 10.

## Backfill — bulk operations, not pagination

Not using bulk operations for a backfill is a design error, and here is the
arithmetic. A shop doing 1,500 orders/month has ~18,000 orders in a year. At a
page cost in the hundreds of points and 100 points/second restore, paginated
backfill runs for hours to days — competing with the daily sync for the same
budget the whole time. Bulk operations **bypass cost and rate limits entirely**:
submit one query, Shopify writes JSONL, you fetch the file.

Two properties of bulk that the code encodes and a test pins down:

1. **No `first:` argument is allowed anywhere in a bulk query.** Shopify rejects
   the mutation otherwise — bulk returns everything by definition.
2. **Bulk does not return `transactions`.** That is a real limitation, not an
   omission: after a backfill, transactions must be fetched per order before
   anything can be matched on `paymentId`. `collectBulkOrders` returns an empty
   `transactions` array and a test asserts it, so nobody builds on the assumption.

## Webhooks

```
receive → verify HMAC → persist raw → deduplicate → enqueue → 200 fast → process async
```

`SHOPIFY_WEBHOOK_SPEC` is registered in `WEBHOOK_SPECS`, so the existing ingress
in `routes/webhooks.ts` handles Shopify the same way it already handles Mollie —
followed, not reinvented.

- **HMAC-SHA256 over the raw bytes**, base64, in `X-Shopify-Hmac-Sha256`. "Raw"
  is the whole point: parsing and re-serialising changes whitespace and key
  order, and then the signature no longer matches. There is a test that signs the
  original bytes and verifies against the re-serialised ones, and expects it to
  **fail**.
- **Deduplication on `X-Shopify-Webhook-Id`**, not on the order id. Shopify
  guarantees at-least-once; the same delivery arriving twice is one event, while
  the same order updated twice is two. The key is `{shop}:{deliveryId}` and goes
  into `UNIQUE(source, tenant_id, external_event_id)`.
- No timestamp tolerance: Shopify does not sign a timestamp the way Stripe does.
  Replay is caught by the unique index, not by a window.

## Normalisation — three conversions that are not trivial

1. **Amounts.** Shopify sends `"19.95"` as a string plus a currency code. It goes
   straight through `parseMoney` to minor units, never via `Number`.
   `parseFloat("19.95") * 100` is `1994.9999999999998`.
2. **Excluding VAT is derived, not taken.** Shopify gives total (incl.) and tax;
   the canonical model wants all three and the database `CHECK` requires
   excl. + VAT = incl. Subtracting in minor units is exact. An order where that
   does not work out is a read error, not an exception, and comes back as a
   counted `RejectedRecord`.
3. **Status.** Shopify has two statuses plus `cancelledAt`; the canonical model
   has one. The merge order is by hardness: cancelled beats everything, then the
   money side, then fulfilment. Unknown values fall back to `open` — Shopify adds
   statuses without a major version, and an unknown status must never make an
   order disappear.

**What the adapter deliberately does not do:** write Shopify's `transactions` as
canonical `Payment`s. Those are the *reflection* of a payment in the webshop, not
the payment. Writing them would put every payment into reconciliation twice — once
from Mollie, once from Shopify — and every payout would appear to have twice its
value explained.

## Reference extraction — CON-03, and what is actually known

> **How do Shopify's own `transactions` reconcile against Mollie payments when
> Mollie is the gateway?**

**Nobody has looked at real data. The answer is "unknown".** That is written here
rather than resolved, because resolving it requires one live store and one live
Mollie account, and neither exists. It is
[CON-03](../00_meta/contradictions.md#con-03), **OPEN and BLOCKING**, and founder
checklist item 4.

**What the connector does instead of guessing.** `orderReferenceCandidates()`
returns every field that could carry a reference, named, ordered by strength,
uninterpreted:

| Source | Strength | What is known |
|---|---|---|
| `transaction.paymentId` | deterministic | What the gateway reported back. If this is Mollie's `tr_` id, matching is deterministic. **Unverified that it is.** |
| `order.name` (`#1042`) | heuristic | What the customer sees and what lands in a payment description. Soft: a customer can sometimes edit a description |
| `order.id` | heuristic | Shopify's own id. Hard inside Shopify, probably useless on the Mollie side |

`referenceHint()` picks the strongest available. **That function is the entire
strategy**, and it is one function: if real data shows the deterministic
candidate is always empty at Mollie, one function changes — not the matcher, not
the model, not the database.

All candidates are also stored in the order's `raw` column, so a later
re-weighting needs no new sync. A test asserts that.

**One consequence that is easy to miss.** `RefundInput.paymentExternalId` must be
a PSP payment id. When no deterministic candidate exists, the adapter falls back
to `order:{id}` rather than to the order number — a reference that is *visibly*
not a payment raises a named `REFUND_WITHOUT_PAYMENT` for a human, while an order
number passing as a payment id fails silently. With money, the loud failure is
the cheaper one.

## Open questions

| Question | State |
|---|---|
| Public or custom app? | **OPEN** — [DEC-009](../00_meta/decisions.md). Built for custom; the difference is the install flow only |
| Does the wedge need `read_all_orders`, and does it require Shopify approval? | **OPEN and unverified.** Not requested. Verify against vendor documentation |
| How do Shopify `transactions` reconcile against Mollie payments? | **OPEN and BLOCKING** — [CON-03](../00_meta/contradictions.md#con-03). Built as a swappable strategy so the answer is configuration |
| Shopify Payments vs. Mollie as gateway — does the ICP ever use both? | **OPEN.** The connector reads `transaction.gateway` and stores it, but nothing branches on it yet |

## What would prove this works

Not a green test suite. One real store, one real order, one real Mollie payment,
followed end to end — [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).
Everything above is verified against hand-built fixtures in the documented shape,
and that is worth exactly what it says on the tin.
