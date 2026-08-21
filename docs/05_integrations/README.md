---
title: Integrations Overview
status: active
owner: engineering
last_updated: 2026-08-21
---

# Integrations

## For the wedge

| Integration | Status | Doc |
|---|---|---|
| Shopify | **Not built** | [shopify.md](shopify.md) |
| Mollie (merchant data) | Partial — settlements/payouts missing | [mollie.md](mollie.md) |
| Exact Online | Partial — division mapping and writes missing | [exact_online.md](exact_online.md) |
| Stripe (our billing) | Built | [stripe.md](stripe.md) |
| Peppol | Not built, not planned | [peppol.md](peppol.md) |

## Built but frozen (DEC-001)

Moneybird (OAuth2, 399 lines) · e-Boekhouden (REST, 457) · SnelStart (402) ·
KVK (203) · VIES (162).

Working, tested, and **not used by any customer**. Do not extend. Do not delete.
Their value is optionality: each is a future market combination
([growth_strategy.md](../02_strategy/growth_strategy.md)). Decision on their
future: OQ-P2-004.

## The connector contract

Every connector implements the same interface, so a new integration never
requires a new matching engine:

```ts
interface Connector {
  connect(): Promise<ConnectionResult>;
  health(): Promise<HealthResult>;
  sync(cursor?: string): Promise<SyncResult>;
  get(id: string): Promise<CanonicalObject>;
  execute(action: Action): Promise<ActionResult>;
}
```

Provider quirks stay inside the connector. If a quirk leaks into business logic,
the canonical model is wrong.

## Rules

1. **Official API documentation only.** Never build from a blog post when vendor
   docs exist.
2. **Record the rate limit and the API version** in the integration document.
3. **Minimum OAuth scopes**, each one justified in writing.
4. Every provider host goes on the outbound allowlist deliberately.
5. Every connector gets contract tests against realistic fixtures, including the
   ugly cases — partial refunds, cross-period settlements, chargebacks.
6. Retry with exponential backoff; never retry a permanent error such as invalid
   credentials without first changing the connection state.

## Verified rate limits at a glance

| Provider | Limit | Source |
|---|---|---|
| Shopify GraphQL | Calculated query cost — 100 pts/s standard, bucket 1,000; single query ≤1,000; **bulk operations exempt** | SRC-003 |
| Exact Online | **60/min and 5,000/day per administration** | SRC-007 |
| Mollie | Dynamic, per-endpoint, header-driven; read/write separate; shared per merchant | SRC-005 |

Exact Online is the binding constraint on the whole product.
