---
title: Prompts
status: draft
owner: engineering
last_updated: 2026-08-21
---

# Prompts

**No prompts exist.** No LLM is integrated (see
[ai_architecture.md](ai_architecture.md)).

This file is the register for when they do exist. It is deliberately empty rather
than absent, so the first prompt written has an obvious home and does not end up
inline in a route handler.

## Rules for every prompt

1. **Versioned.** Every prompt has an ID and a version, recorded with each inference.
2. **Stored here**, not scattered through the codebase.
3. **Schema-constrained output.** Enums, not free text.
4. **Untrusted input is delimited and labelled as data.**
5. **Never** ask a model for an amount, a ledger account or an approval decision.
6. Evaluated against a labelled set before production ([evaluation.md](evaluation.md)).
7. Written in the language the output is consumed in — Dutch for anything a
   customer reads.

## Register

| ID | Purpose | Version | Model | Eval score | Status |
|---|---|---|---|---|---|
| — | — | — | — | — | none yet |

## The first prompt, when it comes

Most likely: summarise an exception for a human in two sentences of Dutch, given
facts the deterministic engine has already established. It reads structured data
and produces prose. It decides nothing.
