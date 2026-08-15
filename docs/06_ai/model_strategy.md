---
title: Model Strategy
status: draft
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Model Strategy

**Nothing is integrated. No provider is chosen.** This records the criteria so the
decision is made deliberately rather than by whichever SDK is installed first.

## Selection criteria, in priority order

1. **EU data processing** or a documented, lawful transfer mechanism. This is
   close to a hard requirement for a product handling Dutch financial records.
2. **No training on customer data**, contractually.
3. **Structured/JSON output support** with schema enforcement.
4. **Availability and latency** appropriate to a queue-based workload (this is not
   an interactive chat product, so latency tolerance is high — an advantage).
5. **Cost per inference** at the volumes implied by exception counts, not order counts.
6. **A signable DPA.**

## Architectural requirement: no lock-in

Model calls sit behind an internal interface. Swapping providers must be a
configuration change, not a refactor. Given the pace of change in this market,
committing to one vendor's SDK deep in the codebase is a foreseeable mistake.

## Sizing

Exception classification is a small, well-specified task on short inputs. A small
or mid-tier model will almost certainly suffice. **Do not default to the largest
model** — cost scales with exception volume, which scales with customers.

## Cost modelling

Cost is driven by **exceptions**, not orders. A 95% match rate on 5,000 orders is
250 classifications a month — trivial. A 60% match rate is 2,000 — still small, but
it signals the deterministic engine needs work rather than a bigger model.

**If AI cost ever becomes significant, that is a symptom of a poor match rate, not
a reason to optimise prompts.**

## Open

- Provider choice (blocked on the EU processing and DPA requirements)
- Self-hosted open-weights as a fallback — worth it only if data residency
  demands it
- Whether any AI is needed for the MVP at all. **Probably not.** Ship the
  deterministic engine first and find out.
