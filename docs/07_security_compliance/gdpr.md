---
title: GDPR / AVG
status: draft
owner: founder
last_updated: 2026-08-15
source_of_truth: true
---

# GDPR / AVG

> **Not legal advice.** An engineering and operational reading. Have a lawyer
> review before making any compliance claim to a customer.

## Position

Stroomlijn is a **processor**. The customer (the webshop) is the **controller**.
Stroomlijn processes personal data only on the customer's documented instructions.

## Personal data processed

| Data | Source | Purpose | Category |
|---|---|---|---|
| Order customer name, email, address | Shopify | Reconciliation and booking | Ordinary |
| Order history and amounts | Shopify | Matching | Ordinary |
| Payment references and payer details | Mollie | Matching | Ordinary — **payment data, sensitive in practice** |
| Ledger entries and counterparties | Exact | Booking | Ordinary |
| Tenant user accounts (name, email, IP, user agent) | Stroomlijn | Access control, security | Ordinary — **here Stroomlijn is the controller** |
| Audit log entries | Stroomlijn | Security, accountability | Ordinary |

**No special-category data.** Keep it that way — it is a reason not to build the
HR/payroll connectors an earlier document suggested (BSN, salary, sickness data
would require a DPIA and much stricter handling).

## Dual role

For **customer data** Stroomlijn is the processor. For **its own user accounts and
audit logs** Stroomlijn is the controller. Two roles, two sets of obligations, and
the privacy policy must distinguish them.

## Status of obligations

| Obligation | Status |
|---|---|
| Data processing agreement (Art. 28) | **Missing.** No template exists, and no entity can sign one (OQ-P0-006) |
| Record of processing (Art. 30) | **Missing** |
| Subprocessor list | **Missing** |
| Privacy policy | **Missing** on the website |
| Security measures (Art. 32) | **Strong** — RLS, encryption, audit, 2FA. Not documented for customers |
| Breach procedure (Arts. 33–34) | **Missing** — see [incident_response.md](incident_response.md) |
| Data subject requests | **Missing** — no export or deletion workflow |
| Retention policy | **Missing** — see [retention.md](retention.md) |
| DPIA | Probably not required (no special categories, no large-scale profiling) — **assess and document** |
| Data residency | **Undecided** (OQ-P0-005) |

**The site claims "AVG & EU AI Act: geregeld".** Against the table above, that
claim cannot currently be supported and must be removed before the site is
deployed ([HIGH-02](../00_meta/audit.md)).

## Subprocessors — to be recorded before the first pilot

Hosting provider · managed database (if separate) · object storage for backups ·
email provider · Sentry · any LLM provider · Stripe (Stroomlijn's own billing —
a controller relationship for Stroomlijn's customer contact data).

Each needs: name, purpose, location, DPA in place, transfer mechanism if outside
the EEA. Customers must be able to see the list and be notified of changes.

## Data subject rights — what must be buildable

| Right | Implementation |
|---|---|
| Access / portability | Export all data for one tenant, machine-readable |
| Erasure | Delete a tenant and everything belonging to it — **but** financial records may be subject to a 7-year Dutch retention obligation. The controller decides; the processor must be able to do both |
| Rectification | Corrections are new events, never destructive edits — explain this to the controller |
| Restriction | Pause processing for a tenant without deleting |

The tension between GDPR erasure and the Dutch fiscal retention requirement is
real and must be handled in the DPA, not in code.

## Before the first pilot

- [ ] Legal entity that can sign (OQ-P0-006)
- [ ] DPA template reviewed by a lawyer
- [ ] Record of processing
- [ ] Subprocessor list, published
- [ ] Privacy policy on the site
- [ ] Retention policy implemented
- [ ] Breach procedure written and rehearsed
- [ ] Remove unsupported compliance claims from the site
