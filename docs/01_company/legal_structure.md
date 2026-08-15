---
title: Legal Structure
status: draft
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Legal Structure

> **Status: DRAFT / DECISION NEEDED.** Not legal advice. Confirm with an
> accountant and a lawyer before acting.

## Current state

**No legal entity exists.** Documents say "Stroomlijn AI B.V. (i.o.)" —
*in oprichting*, i.e. intended but not incorporated.

## Why this blocks the first pilot

A pilot customer's Shopify orders, Mollie settlements and Exact bookkeeping
contain personal data (customer names, addresses, email, order history). Under
the GDPR, Stroomlijn is the **processor** and the customer the **controller**,
which requires a **data processing agreement** (Art. 28) before processing
begins.

An entity "in oprichting" cannot sign one cleanly. Either the founder signs
personally — accepting unlimited personal liability for a data breach involving
financial records — or the B.V. is incorporated first.

This is OQ-P0-006 and it must be resolved before any real customer data is
touched.

## Options

| Option | For | Against |
|---|---|---|
| **B.V. now** | Limited liability; DPAs signable; credible to business buyers; expected by anyone doing due diligence | ~€800–1,500 to set up; corporate tax; annual filings |
| **Sole trader now, B.V. later** | Cheap, fast, SME tax reliefs (zelfstandigenaftrek, MKB-winstvrijstelling) | **Unlimited personal liability** while processing customers' financial data; conversion later costs time and money |
| **Sole trader for discovery only, B.V. before pilot one** | Interviews cost nothing legally; incorporate when it matters | Two steps |

**Recommendation (not a decision):** option 3. Discovery interviews carry no data
risk. Incorporate before the first pilot connects a real Exact administration.

## What must exist before the first customer

- [ ] Legal entity registered with the KvK
- [ ] Bank account
- [ ] Terms of service (algemene voorwaarden)
- [ ] Data processing agreement template — see [data_processing.md](../07_security_compliance/data_processing.md)
- [ ] Subprocessor list — see [gdpr.md](../07_security_compliance/gdpr.md)
- [ ] Privacy policy on the website
- [ ] Professional/cyber liability insurance — **DECISION NEEDED**: appropriate cover for a processor handling financial records
- [ ] SBI code confirmed (62020 assumed; a SaaS product may fit 62010/63111 better)

## Related

Compliance obligations: [07_security_compliance/](../07_security_compliance/gdpr.md) ·
Blocking question: [OQ-P0-006](../00_meta/open_questions.md)
