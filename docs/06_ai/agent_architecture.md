---
title: Agent Architecture
status: active
owner: engineering
last_updated: 2026-08-21
source_of_truth: true
---

# Agent Architecture

## Position: there are no agents in this product

Despite the company name, Stroomlijn is **not** an agent system and should not
become one. This document exists to make that explicit, because "AI agent" is the
default architecture people reach for in 2026 and it is the wrong one here.

## Why

An agent decides its own next action. In a financial system that is precisely the
property you do not want. The required behaviour is the opposite: a fixed,
auditable pipeline where every step is known in advance and every deviation
becomes an exception.

```
Agent:     goal → the model decides what to do → acts → maybe explains
Stroomlijn: event → fixed pipeline → deterministic decision → policy → human if unsure → act → prove
```

The second is testable, reproducible and defensible to an accountant. The first is
a demo.

## What replaces "agentic" behaviour

| Agentic idea | What Stroomlijn does instead |
|---|---|
| The agent decides how to reconcile | An ordered, deterministic matching hierarchy (PR-4.2) |
| The agent handles the odd case | A typed exception with a proposed resolution |
| The agent calls tools | A policy engine authorises specific actions |
| The agent explains itself | Reason codes and evidence, generated deterministically |
| Multi-agent orchestration | A job queue |

## Where an "agent" framing is legitimate

Internally, for **Stroomlijn's own engineering** — AI coding agents working on
this repository. That is what [/AGENTS.md](../../AGENTS.md) governs. It is a
development practice, not a product architecture.

## If this is ever revisited

Only with: a named customer requirement, a written threat model for autonomous
action, and hard limits (spend caps, action allowlists, mandatory approval for
anything financial). Not because it demos well.
