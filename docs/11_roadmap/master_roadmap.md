---
title: Master Roadmap
status: active
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Master Roadmap

Three roadmaps, one sequence. Business gates product; product gates technical.
**No dates** — there is one person and no validated demand, so dates would be
fiction. Gates instead.

## The critical path

```
G0  10 discovery interviews
     │ gate: ≥5 of 10 recognise the pain as acute (ASM-001)
     ▼
G1  Legal + hosting resolved (engine licence: done 2026-08-18)
     │ gate: entity exists, DPA signable, production deployed, CRIT-02 answered
     ▼
G2  Match rate validated offline on real data
     │ gate: ≥70% deterministic match on one merchant's real export (ASM-009)
     ▼
G3  Reconciliation core built
     │ gate: golden test suite passes; one flow end to end in staging
     ▼
G4  Pilot 1
     │ gate: one real reconciliation, correct, audited, with one handled failure
     ▼
G5  Three paid pilots
     │ gate: ≥3 paying at list price (ASM-002)
     ▼
G6  Repeatability
     │ gate: onboarding <8 h, support <2 h/customer/month
     ▼
G7  Growth
```

**Nothing after a gate starts before that gate passes.** The most expensive
possible mistake is building G3 before G0 answers whether anyone wants it.

## Gate detail

| Gate | Question it answers | Cost of the gate | Cost of skipping it |
|---|---|---|---|
| G0 | Does the problem exist? | 2 weeks, no code | Months building the wrong product |
| G1 | Can we legally operate? | ~€3–6k, 2 weeks | Licence breach; GDPR breach on day one |
| G2 | Can it actually be matched? | 1–2 days with a spreadsheet | Discovering after G3 that the product doesn't work |
| G3 | Does it work? | The bulk of engineering | — |
| G4 | Does it work on real money? | 1 customer, weeks | Scaling a broken process |
| G5 | Will people pay? | 3 customers | Building a business on a price nobody accepts |
| G6 | Can it scale past the founder? | Measurement | Capacity collapse at ~20 customers |

**G2 deserves emphasis.** One merchant's Shopify and Mollie exports, a spreadsheet,
and a day of work will tell you whether the whole thesis holds. It is the highest
information-per-hour activity available and it is currently nowhere in any plan.

## Dependencies across tracks

| Business need | Requires (product) | Requires (technical) |
|---|---|---|
| Sign a pilot | — | Legal entity, DPA, production environment |
| Onboard pilot 1 | Connectors, matching, exceptions, approvals | Queue, backfill, monitoring |
| Invoice pilot 1 | Billing (exists) | ~~Engine licence~~ **resolved 2026-08-18** (DEC-008) |
| Accountant channel | Accountant views | Delegated cross-tenant access (does not exist) |
| Self-service | Templates, onboarding flow | Ledger-mapping library |
| Second combination | Provider-agnostic canonical model | Proof the abstraction holds |

## What is explicitly not on the roadmap

More connectors · the visual editor · a generic workflow product · Peppol · AI
features · mobile · SSO · internationalisation · Flanders.

Each needs a named paying customer to enter.

## Review

Re-read after every gate. If a gate fails, the roadmap below it is void — do not
carry on because the plan said so.
