---
title: Support
status: draft
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Support

## Honest position

One person. **There is no 24/7 support and it should not be implied.** The
marketing site already suggests a response SLA; that must match what can actually
be delivered ([sla.md](sla.md)).

## Channels and hours

Email, business hours (Mon–Fri, 09:00–17:00 CET). Phone for Groei and Schaal, same
hours. Response targets in [sla.md](sla.md).

## Priorities

| Priority | Example | Target response |
|---|---|---|
| P1 | Reconciliation stopped; incorrect booking made | 4 business hours |
| P2 | Connector down; exceptions not generating | 1 business day |
| P3 | Question, minor issue | 2 business days |
| P4 | Feature request | Acknowledge, no commitment |

## The support load is the business model

At €750/month, one hour of support per month is ~10% of revenue at a €75 notional
rate. At eight hours it is a service business with a software wrapper.

**Support volume is a product metric, not an operations metric.** Every recurring
ticket is a product defect:

| Recurring ticket | Underlying defect |
|---|---|
| "Why didn't this match?" | Explanations are not clear enough in the UI |
| "What does this exception mean?" | Exception copy is written for engineers |
| "My connection broke again" | Token refresh or health monitoring is inadequate |
| "The numbers don't agree with Exact" | Matching or ledger mapping is wrong |
| "How do I…" | Onboarding or UI is unclear |

Track ticket **categories** from the first customer and fix the top category
before adding features.

## Escalation

P1 involving money → treat as an incident
([incident_response.md](../07_security_compliance/incident_response.md)). Stop
automation first, investigate second.

## Not doing yet

Live chat · a help centre · a community forum · a ticketing system. At fewer than
ten customers, email and a spreadsheet are sufficient and far less work. Revisit
at ten.
