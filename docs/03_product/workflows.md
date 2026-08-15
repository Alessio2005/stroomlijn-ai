---
title: Workflows
status: active
owner: product
last_updated: 2026-08-11
source_of_truth: true
---

# Workflows

## Two meanings of the word — do not confuse them

1. **Platform workflow** — a node graph executed by `StroomlijnEngine` or
   `N8nEngine`. Generic, exists today, frozen (DEC-001).
2. **Reconciliation workflow** — the fixed business process of the wedge. Not
   customer-configurable and not built as a graph.

The wedge's reconciliation logic is **application code, not a workflow graph**.
Expressing matching rules as nodes would make them harder to test, harder to
version and impossible to cover with a golden test suite. The engine remains
available for peripheral automation.

## The one workflow that matters

```
Trigger        Shopify order webhook · Mollie payment/settlement webhook · scheduled sync
   ↓
Load context   fetch related records, current cursors, tenant configuration
   ↓
Validate       schema, tenant ownership, duplicate detection
   ↓
Normalise      provider shapes → CanonicalTransaction (Money = integer minor units)
   ↓
Match          deterministic hierarchy → confidence + reason code
   ↓
Policy         risk level → auto-execute / approval required / block
   ↓
Action         guarded write to Exact, idempotency key enforced
   ↓
Verify         read back; an HTTP 200 is not proof of semantic correctness
   ↓
Audit          who, what, when, evidence, policy version, trace id
   ↓
Metric         counts, match rate, exception rate, timings
```

Each step records: input · output · status · duration · error · retry count · trace id.

## Frozen platform capability

Still in the codebase, still working, **not extended and not marketed**:

- Visual editor (React Flow) with node inspector
- Template deployment (`POST /api/templates/:slug/deploy`)
- Seeded templates (Mollie → Moneybird and similar)
- Connectors: Moneybird, Exact Online, e-Boekhouden, SnelStart, Mollie, KVK, VIES
- Two engines behind a port

**Rule for agents:** do not delete this. Do not extend it. If a change touches it,
ask whether it serves one real Shopify→Mollie→Exact reconciliation. If not, stop.

## Engine choice for new work

All reconciliation work runs on `StroomlijnEngine`, or as plain application code.
**Nothing new goes on n8n** — that is the mitigation for
[CRIT-02](../00_meta/audit.md#crit-02) and it costs nothing on greenfield work.
