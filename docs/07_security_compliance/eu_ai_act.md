---
title: EU AI Act
status: research
owner: founder
last_updated: 2026-08-15
source_of_truth: true
---

# EU AI Act

> **Not legal advice.** The archived business plans state an outdated timeline
> ([HIGH-02](../00_meta/audit.md)). This is the corrected position as of
> 2026-08-11.

## Corrected timeline (SRC-008)

The **AI Act Omnibus** — political agreement 2026-05-07 — deferred the high-risk
obligations.

| Obligation | Applies from |
|---|---|
| Prohibited practices, AI literacy | Already in force |
| GPAI model obligations | Already in force |
| **Article 50 transparency** | **2026-08-02 — in force now** |
| Marking of AI-generated content (watermarking) | 2026-12-02 |
| High-risk, standalone Annex III | **2027-12-02** (was 2026-08-02) |
| High-risk, Annex I embedded products | 2028-08-02 |

**Caveat:** the Omnibus takes legal effect on publication in the Official Journal.
Re-verify before relying on the deferral.

The previous documents said "phased 2025–2027" and treated the AI Act as a
near-term sales driver. The high-risk deadline moved **later**, not sooner. Urgency
selling on this basis is not honest.

## Is Stroomlijn high-risk?

**Assessment: probably not** (ASM-008, confidence MEDIUM). Reconciliation support
does not obviously fall into an Annex III category — it is not employment,
education, credit scoring, essential services access, law enforcement, migration
or biometrics.

Arguments it is **not** high-risk:
- It supports bookkeeping, not a decision about a person.
- Financial writes are deterministic, not AI-driven (DEC-004).
- Human approval is mandatory for anything uncertain.

Arguments to check with counsel:
- Does any classification touch creditworthiness? (It must not.)
- Could exception handling ever affect a person's access to a service?

**Action:** write the Annex III assessment down and have it reviewed. An
undocumented conclusion is not a defence.

## Article 50 — applies today

Where a user interacts with AI or sees AI-generated content, they must be
informed. Currently trivial to satisfy because no LLM is integrated. It becomes
real the moment exception summaries ship: label them.

## What compliance-by-design already looks like here

Genuinely good, and worth saying accurately rather than over-claiming:

- Deterministic decisions for anything that matters (DEC-004).
- Every match explainable with a reason code.
- Human in the loop for uncertain or risky actions.
- Full audit trail of who decided what and why.
- No profiling, no automated decisions about individuals.

That is a stronger position than most AI products. It just is not the same as
"EU AI Act: geregeld".

## Claims permitted / not permitted

| Permitted | Not permitted |
|---|---|
| "Financial decisions are deterministic and auditable" | "EU AI Act-proof" |
| "Human approval for anything uncertain" | "AI Act compliant" (until assessed and documented) |
| "Every decision explainable" | "Certified" (no certification exists for this) |
| "No automated decisions about individuals" | Implying an imminent AI Act deadline for customers |
