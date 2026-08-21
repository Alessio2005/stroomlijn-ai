---
title: Master Roadmap
status: active
owner: founder
last_updated: 2026-08-20
source_of_truth: true
---

# Master Roadmap

Three roadmaps, one sequence. Business gates product; product gates technical.
**No dates** — there is one person and no validated demand, so dates would be
fiction. Gates instead.

## The critical path

```
G0  10 discovery interviews                          ← 0 of 10 held
     │ gate: ≥5 of 10 recognise the pain as acute (ASM-001)
     │ objection: CON-02 — this is the cheapest gate and it is not started
     ▼
G1  Legal + hosting resolved
     │ gate: entity exists · DPA signable · production deployed
     │ (the fourth condition, "CRIT-02 answered", was met on 2026-08-18 and
     │  removed from this gate on 2026-08-20 — see below)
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

### That rule has been broken, and this document says so — 2026-08-20

G3 is built. G0 has zero of ten interviews. G2 has never been run. The
reconciliation core, the approval queue, the job queue and — since 2026-08-20 —
the Shopify connector all exist, and none of the gates in front of them has been
passed.

This is exactly [CON-02](../00_meta/contradictions.md#con-02), which is **OPEN and
BLOCKING** and reads: *G1 puts incorporation and hosting on the critical path of a
spreadsheet exercise.* [CON-01](../00_meta/contradictions.md#con-01) is the second
objection and is also OPEN: the G2 gate passes at a match rate the assumption
register calls failure, so passing G2 as written would not prove what it claims.

**Neither is resolved here, and neither is quietly reordered.** Both are founder
decisions. What this section does is stop the roadmap from reading as though it
were being followed. A reader meeting the sequence above should meet the objection
to it on the same page.

### G1, restated — what actually remains

The condition *"CRIT-02 answered"* was met on 2026-08-18: the external engine was
removed rather than licensed ([DEC-008](../00_meta/decisions.md#dec-008), with the
architecture decision record linked from there), and
[CON-07](../00_meta/contradictions.md#con-07) closed with it. It stayed listed as
a gate condition for two days after it was met — F-07 in
[audit.md](../00_meta/audit.md). What is left of G1:

| # | Condition | State | Register |
|---|---|---|---|
| 1 | A legal entity exists that can sign | **not started** | DEC-011, OQ-P0-006 |
| 2 | A hosting provider is chosen, its DPA signed, the subprocessor recorded | **not started** | DEC-010, OQ-P0-005 |
| 3 | Production is deployed and `app.stroomlijn.ai` answers | **not started** — no DNS record exists | B1, F-10 |
| ~~4~~ | ~~The engine licence question is answered~~ | **MET 2026-08-18** | DEC-008 |

All three remaining conditions are founder actions with money or a signature
attached. They are items 1, 2 and 3 in
[founder_checklist.md](../08_operations/founder_checklist.md).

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

It is now in one: item 8 of
[founder_checklist.md](../08_operations/founder_checklist.md). Being on a
checklist is not the same as being done, and as of 2026-08-20 it is not done.
Read [CON-01](../00_meta/contradictions.md#con-01) before running it — the ≥70 %
threshold in the gate above is contested by the assumption register, and running
the test against a threshold that is wrong wastes the one merchant export you
managed to get.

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
