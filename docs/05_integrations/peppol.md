---
title: Peppol / e-invoicing
status: research
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Peppol / e-invoicing

**Status: NOT BUILT. NOT PLANNED. Do not build without a paying customer who
requires it.**

## The regulatory position, verified

This section exists mainly to **correct claims in the archived business plans and
in widely circulated trade articles**, several of which are wrong
([HIGH-02](../00_meta/audit.md)).

| Claim | Reality |
|---|---|
| "E-invoicing became mandatory across the EU for B2B on 1 Jan 2026" | **False.** Appears to describe Belgium, which did mandate B2B e-invoicing from 2026-01-01. |
| "NL: mandatory for >€800k turnover from 2027, everyone from 2028" | **No basis found in Dutch legislation.** Also looks like a foreign regime. |
| "ViDA requires e-invoicing now" | **False.** ViDA was adopted 2025-03-11; transposition deadline **2030-06-30**, effective **2030-07-01**, and only for **intra-EU cross-border** B2B (SRC-009). |
| "The Netherlands has a domestic B2B mandate" | **False as of 2026-08-11.** No such obligation exists (SRC-010). |

### What is actually true

- **ViDA:** cross-border intra-EU B2B digital reporting from **2030-07-01**.
  Member states may choose whether to extend it domestically.
- **Netherlands:** on **2026-03-10** the cabinet responded to an EY study
  commissioned by the Ministry of Finance. EY advised extending the obligation to
  domestic transactions. The cabinet is still weighing it. **Draft bill to
  consultation in Q4 2026**; legislation targeted mid-2028 (SRC-010).
- Peppol is already used for **B2G** (invoicing government bodies) in the Netherlands.

## Consequences

1. **Do not sell urgency on e-invoicing.** There is no deadline for the ICP. Saying
   otherwise is a false statement to a customer.
2. **Do not build Peppol** for the MVP. It is a separate, versioned module if it
   is ever built at all.
3. **Do watch Q4 2026.** If the consultation proposes a domestic mandate, that is a
   genuine future opportunity — and a reason to keep the invoice data model clean.

## If it is ever built

Treat as an independent module. OpenPeppol publishes BIS Billing 3.0 with its own
release cycle, so the implementation must be **versionable** and never hardcoded
to one historical BIS version.

```
Invoice → EN 16931 validation → Peppol BIS transformation → validation
        → access point → delivery status → audit
```

An access point provider would be required — a subprocessor decision, a cost, and
a compliance obligation.

## Review trigger

Re-read this document when the Q4 2026 consultation is published.
