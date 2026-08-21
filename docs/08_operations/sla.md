---
title: Service Level Agreement
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# SLA

> **Nothing here may be published until it can be delivered and measured.** The
> marketing site already implies a response SLA; with one person and no production
> environment, no availability commitment can currently be honoured.

## What can honestly be committed today

| Commitment | Value | Deliverable? |
|---|---|---|
| Support response, P1 | 4 business hours | Yes |
| Support response, P2 | 1 business day | Yes |
| Support response, P3 | 2 business days | Yes |
| Availability target | 99.5% monthly | **Internal target only** — unproven |
| RPO | ≤ 1 hour | **Unproven** — no restore performed |
| RTO | ≤ 4 hours | **Unproven** |
| Data residency | EU/EEA | Yes, once hosting is chosen (OQ-P0-005) |
| Breach notification to the controller | Without undue delay | Yes — contractual |

## What must not be committed yet

24/7 support · a 99.9% availability guarantee · financial penalties for downtime ·
a guaranteed match rate · guaranteed processing times (Exact's rate limits are
outside our control).

## Before publishing any SLA

1. Deploy to production and measure real availability for 30 days.
2. Perform a restore and record the actual RTO.
3. Decide whether service credits apply, and cap the liability.
4. Have the terms reviewed by a lawyer.

## Exclusions to state explicitly

Upstream provider outages (Shopify, Mollie, Exact) · upstream rate limiting ·
customer-caused issues such as revoked OAuth or a deleted administration ·
scheduled maintenance with notice.

**Exact's 5,000 calls/day per administration is a third-party constraint** and must
be named as an exclusion — a backfill that takes two weeks is not a service failure
if it was disclosed.

## Internal objectives (not customer promises)

```
API availability                 ≥ 99.9%
Webhook ingestion success        ≥ 99.9%
Critical job success after retry ≥ 99.9%
Cross-tenant leakage             none, absolutely
Duplicate financial execution    zero, absolutely
```

The last two are release gates, not targets.
