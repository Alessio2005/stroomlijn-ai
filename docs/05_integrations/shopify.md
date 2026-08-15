---
title: Shopify Integration
status: research
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Shopify Integration

**Status: NOT BUILT.** No Shopify code exists anywhere in the repository. This is
the design brief.

## Decision required first

**OQ-P0-004 / DEC-009 — public app or custom app?**

| | Custom app (per merchant) | Public app (App Store) |
|---|---|---|
| Shopify review | No | **Yes** |
| Distribution | Manual install | App Store listing |
| Time to first pilot | Days | Weeks–months |
| GraphQL required | Recommended | **Mandatory** for new submissions (SRC-004) |
| Right for | First 3 pilots | Only after pilots convert |

**Recommendation:** custom apps for the first three pilots. Decide the public-app
question only once someone has paid.

## API — verified constraints (SRC-003)

**Use the GraphQL Admin API.** REST is legacy, receives no new features, and new
public App Store submissions must be GraphQL (SRC-004). Do not port a REST design.

### Rate limiting is by calculated query cost, not request count

| Plan | Restore rate | Bucket |
|---|---|---|
| Standard | 100 points/s | 1,000 |
| Advanced | 200 points/s | — |
| Plus | 1,000 points/s | — |
| Commerce Components | 2,000 points/s | — |

- Leaky bucket. Cost is checked **before** execution; the difference between
  requested and actual cost is refunded after.
- **A single query may not exceed 1,000 points.**
- Field costs: scalar/enum 0 · object 1 · connection sized by `first`/`last` ·
  **mutation 10**.
- Input arrays max **250** items. Pagination capped at **25,000** objects; counts
  saturate at 25,001.
- Every response carries `extensions.cost.throttleStatus`
  (`maximumAvailable`, `currentlyAvailable`, `restoreRate`).
  `Shopify-GraphQL-Cost-Debug: 1` gives a per-field breakdown.

### Design consequences

1. **Read `extensions.cost` on every response and pace from it.** Do not hardcode a
   request-per-second limit — it is the wrong model.
2. **Use bulk operations for backfill.** They bypass cost and rate limits entirely
   and are the correct tool for importing order history. Not using them for
   backfill is a design error.
3. Rate limits are per **app + store** pair, so one merchant's backfill does not
   affect another's.
4. Keep queries narrow. Request only the fields the canonical model needs.

## To implement

- OAuth / app installation with **minimum scopes** — document each scope and why
- GraphQL client with cost-aware throttling and backoff
- Cursor persistence per resource
- Bulk-operation backfill for order history
- Incremental sync
- Webhook registration and **HMAC verification**
- Webhook deduplication (`UNIQUE(source, tenant_id, external_event_id)`)
- Ingestion: orders, order updates, refunds, customer references, transaction and
  payment references, fulfilment references if needed
- Normalisation to `CanonicalTransaction`
- Contract tests against realistic fixtures

## Webhook flow

```
receive → verify HMAC → persist raw → deduplicate → enqueue → 200 fast → process async
```

Never do heavy work before responding.

## Scopes — to be minimised and justified

Likely: `read_orders`, `read_all_orders` (needs Shopify approval for orders older
than 60 days — **verify**), `read_customers`, `read_refunds`.
**Never** request write scopes. Stroomlijn does not write to Shopify.

## Open questions

- Public or custom app? (DEC-009)
- Does the wedge need `read_all_orders`, and does that require Shopify approval?
- How do Shopify's own `transactions` reconcile against Mollie payments when
  Mollie is the gateway? **This is the crux of the matching design and must be
  answered with real data before building.**
- Shopify Payments vs. Mollie as gateway — does the ICP ever use both?
