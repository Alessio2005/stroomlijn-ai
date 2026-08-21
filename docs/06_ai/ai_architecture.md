---
title: AI Architecture
status: active
owner: engineering
last_updated: 2026-08-15
source_of_truth: true
---

# AI Architecture

## The governing rule (DEC-004)

> **Deterministic code owns money. An LLM never decides a financial fact.**

The company is called Stroomlijn **AI**, which creates a standing temptation to
put a model where an algorithm belongs. Resist it. A probabilistic booking is an
unauditable booking, and the buyer who can veto the purchase — the accountant — is
specifically afraid of exactly that.

## The split

### Deterministic code — always

Amounts · matching · VAT · currency conversion · reconciliation ·
state transitions · permissions · idempotency · financial calculations ·
policy decisions · tenant isolation · anything with a right answer.

### LLM — permitted, bounded

| Use | Boundary |
|---|---|
| Classify unstructured email or notes | Output schema-validated; never triggers a write directly |
| Summarise an exception for a human | Presentation only |
| Extract fields from free text | Extraction is a proposal, validated deterministically |
| Propose an exception resolution | A **proposal**. A human or a deterministic rule decides |
| Explain a match in natural language | Explains an existing deterministic result; never produces it |
| Support / knowledge assistant | No access to financial write paths |

### LLM — never

Final amounts · accounting truth · VAT without deterministic validation ·
permission checks · tenant isolation · security decisions · idempotency ·
any direct financial write.

## Current state

**No LLM is integrated.** There is no model call anywhere in the codebase. This is
the correct starting point: the deterministic core must work first, because the
match rate determines how much there is for a model to help with at all.

## Where AI will earn its place

Only after the deterministic engine runs. The best candidate is **exception
triage**: when a payout does not balance, summarise what the system found, in
Dutch, in two sentences, so a human decides in ten seconds instead of ninety.

That is a real time saving and it is safe — the model summarises facts the
deterministic engine already established, and the human still approves.

## Structured output, always

```json
{
  "classification": "REFUND_MISMATCH",
  "confidence": 0.91,
  "evidence": ["customer mentions partial refund", "refund amount differs from order amount"],
  "recommendedAction": "REVIEW"
}
```

Invalid JSON or a schema violation → reject the output and raise an exception.
Never parse loosely. Never accept a "best effort" parse of a financial field.

## Requirements before any model call ships

| # | Requirement |
|---|---|
| AI-1 | Every output schema-validated before use |
| AI-2 | Prompt and model version recorded with every inference |
| AI-3 | Fallback path when the provider is unavailable — the product must degrade, not stop |
| AI-4 | Cost per inference measured and attributed per tenant |
| AI-5 | Documented: what data goes to which model, why, for how long, and whether it trains |
| AI-6 | Provider listed as a **subprocessor**, with EU processing or a documented transfer mechanism |
| AI-7 | Prompt-injection defences ([guardrails.md](guardrails.md)) |
| AI-8 | Article 50 transparency where a user interacts with AI output (SRC-008) |

AI-5 and AI-6 are GDPR obligations, not nice-to-haves. Customer order data
contains personal data.
