---
title: Data Retention
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Data Retention

**Status: NOT IMPLEMENTED.** No retention policy exists in code today (MED-03).
`audit_log` grows without bound.

## Proposed policy

| Data | Retention | Reasoning |
|---|---|---|
| Raw webhook payloads | **90 days** | Needed to debug and replay; not needed forever |
| Canonical transactions | **Duration of contract + 7 years** | Dutch fiscal retention obligation |
| Matches and exceptions | Duration of contract + 7 years | Part of the financial record |
| Financial actions and audit trail | Duration of contract + 7 years | The evidence trail is the point |
| Application logs | **30 days** | Operational |
| Error tracking (Sentry) | **90 days** | Provider default; must be scrubbed of personal data |
| Sessions | Expiry + 30 days | Security forensics |
| `audit_log` (security events) | **24 months** | Defensible; needs partitioning or a prune job |
| Outbound email records | 12 months | Deliverability debugging |
| Usage and billing records | 7 years | Fiscal |
| Deleted tenant data | **30 days** then hard delete; backups age out per their own schedule | Recovery window against accidental deletion |

## The unavoidable tension

GDPR erasure versus the Dutch **7-year fiscal retention obligation** on
administration. These genuinely conflict for the same records.

**Resolution:** the customer is the controller and decides. The DPA must state
that financial records are retained for the fiscal period unless the controller
instructs otherwise and accepts responsibility for that instruction. Stroomlijn
must be technically capable of both.

Do not resolve this in code by choosing one. Resolve it in the contract and
implement both paths.

## Implementation required

| # | Task |
|---|---|
| RET-1 | A prune job per data class, running on a schedule |
| RET-2 | Partition `audit_log` by month for efficient pruning |
| RET-3 | Tenant deletion: soft delete → 30 days → hard delete |
| RET-4 | Document backup ageing so "deleted" has an honest definition |
| RET-5 | Retention periods surfaced to the customer in the DPA |
| RET-6 | Verify deletion actually removes data everywhere, including logs and Sentry |

RET-6 matters: most deletion bugs are not in the primary table.

## Before the first pilot

At minimum RET-1 and RET-3. Without tenant deletion, a customer exercising their
rights cannot be served, and an offboarding leaves financial data on the platform
indefinitely.
