---
title: Monitoring (operational)
status: draft
owner: engineering
last_updated: 2026-08-11
---

# Monitoring — operational

Technical detail: [observability.md](../04_technical/observability.md). This is
what a human looks at, and when.

## Daily (5 minutes)

- Failed executions overnight
- Connector health across all tenants
- Approvals older than 48 hours
- Any P1 alert

## Weekly

- Match rate per tenant — **the trend matters more than the value**
- Exception volume by type — a new type appearing means an upstream API changed
- Support tickets by category ([support.md](support.md))
- Exact daily API budget usage per administration
- Backup success, every day of the week

## Monthly

- Usage vs. plan per tenant (upgrade conversations and billing surprises)
- Restore rehearsal, quarterly at minimum
- Dependency and security advisories
- Review this list

## Alerts that page a human

Only these, or the rest get ignored:

- Cross-tenant anomaly
- Financial write failure
- All reconciliation stopped for any tenant
- Backup failure two days running
- Production down

Everything else is email.

## The one number to watch

**Match rate.** It predicts support load, customer satisfaction, contribution
margin and churn. A drop of a few points means something upstream changed —
usually a provider API — and it will show up as support tickets a week later.
