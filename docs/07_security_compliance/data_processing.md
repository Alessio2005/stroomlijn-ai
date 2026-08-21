---
title: Data Processing
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Data Processing

Companion to [gdpr.md](gdpr.md). What flows where, and under what basis.

## Roles

| Data | Controller | Processor |
|---|---|---|
| Merchant's order, payment and ledger data | The customer | **Stroomlijn** |
| Stroomlijn user accounts and audit logs | **Stroomlijn** | — |
| Billing contact data | **Stroomlijn** | Stripe |

## Flows

```
Shopify ─┐
Mollie  ─┼─→ Control Plane ─→ PostgreSQL (EU) ─→ encrypted backup (EU, separate provider)
Exact   ─┘         │
                   ├─→ Sentry (errors — must not contain personal data)
                   ├─→ email provider (notifications: address + content)
                   └─→ LLM provider (exception context) — NOT YET, and only under AI-5/AI-6
```

## Rules

1. **Minimum data.** Fetch only what matching requires. A full customer profile is
   not needed to reconcile a payment.
2. **Data stays in the EU/EEA** unless a transfer mechanism is documented.
3. **No personal data in error tracking.** Scrub before sending to Sentry.
4. **No customer data in LLM prompts** beyond the minimum, and never tokens or
   full addresses ([guardrails.md](../06_ai/guardrails.md)).
5. **Raw provider payloads are stored** for auditability — they contain personal
   data and are therefore in scope for retention and deletion.
6. **Logs are data too.** Anything logged is processed and must be retained and
   deleted accordingly.

## Legal basis

Stroomlijn processes on the customer's documented instructions under a DPA
(Art. 28). The customer's own basis for processing their buyers' data is theirs to
establish — but the DPA should record that they have one.

## Retention and deletion

See [retention.md](retention.md). Deletion must be genuine: primary tables,
backups (as they age out), logs and error tracking. A tenant deleted from the
database but still present in backups is deleted "eventually" — that must be
stated in the DPA, with the backup retention window.

## To produce before the first pilot

- [ ] DPA template (lawyer-reviewed)
- [ ] Article 30 record of processing
- [ ] Subprocessor list, published, with a change-notification commitment
- [ ] Data flow diagram for the customer's own compliance file
- [ ] Tenant export and deletion procedures, tested
