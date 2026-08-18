# AGENTS.md — operating manual for AI coding agents

You are working on **Stroomlijn AI**. Read this before touching anything.

---

## READ FIRST, IN THIS ORDER

```
1. /docs/00_meta/current_state.md          where the project actually is  (2 min)
2. /docs/00_meta/decisions.md              what is settled and why
3. /docs/00_meta/audit.md                  what is broken, wrong or unverified
4. /docs/03_product/product_requirements.md what we are building
5. /docs/04_technical/architecture.md       what exists, and the gap
6. The integration doc for whatever you touch (/docs/05_integrations/)
```

If those five contradict this file, they win — **except** for the rules in
"NEVER" below, which are absolute.

---

## PROJECT CONTEXT IN 60 SECONDS

Dutch B2B SaaS. Reconciles **Shopify orders ↔ Mollie settlements ↔ Exact Online
bookkeeping**, routing anything that does not match to a human approval queue.

**Zero customers. Zero revenue. Nothing deployed.** ~57,000 lines of code,
tests passing with 0 skipped against a real PostgreSQL 18.4 on a non-superuser
role, and no business yet. (For the exact test count, run `npm test` — it is
deliberately not restated here, because it has been wrong four times.) Act accordingly: correctness
and reversibility matter more than speed, and unvalidated features are waste, not
progress.

Three things exist that are not the same:

- **Built:** a generic multi-tenant workflow platform with 7 connectors. Good
  security foundations. **Frozen** — do not extend.
- **Built 2026-08-12:** the reconciliation **domain core** — `packages/finance/`
  (money, canonical model, matching, exceptions, policy, guarded execution) and
  migrations 006/007. Tested, isolated, depends on nothing. **Use it; do not
  reinvent it.** If you need money arithmetic, a match, or an external write, it
  is already there.
- **Built 2026-08-13 (Phase 5 + 5.2):** the wiring. Mollie→canonical ingestion,
  the repository layer, the routes, the approval-queue UI, a PostgreSQL
  `SKIP LOCKED` job queue with lease reclaim (migrations 008–010), and the
  **Exception → Action bridge**. Reached via `withQueueWorker` — read
  [multi_tenancy.md](docs/04_technical/multi_tenancy.md) §Access modes before
  touching the worker or scheduler.
- **Still missing:** the **Shopify connector**, and a **live run**.
  **Nothing has processed a real transaction.** Only credentials block the first
  supervised run — see
  [first_end_to_end_run.md](docs/04_testing/first_end_to_end_run.md).

DEC-001: the platform is the foundation, the reconciliation wedge is the product.
DEC-014: the sales channel is a pluggable dimension — Amazon and bol.com are
coming, so **no provider name belongs in the canonical core**, and an `Order` is
optional throughout.

---

## SOURCE OF TRUTH

1. **Code is truth about what exists.** Documentation may lag. If they disagree,
   trust the code and fix the document.
2. **`decisions.md` is truth about intent.** Never silently contradict a `DEC-`.
   Add a superseding decision instead.
3. **One canonical document per topic.** Prices live only in
   `/docs/02_strategy/pricing_strategy.md`. Never restate a price elsewhere —
   link to it. (`pricing.md` is **superseded**; it named the retired DEC-002
   tiers. This rule pointed at it until 2026-08-18, which sent every reader to
   a document that opens by saying it should not be used.)
4. **`sources.md` is truth about the outside world.** A claim about an external
   API, a law or a market figure needs an `SRC-` reference or an explicit
   "unverified" label.

---

## ARCHITECTURE RULES

1. **Domain logic depends on nothing** — not HTTP, not the UI, not a connector.
2. **No code path calls `connector.write()` directly.** Every external write goes
   PolicyEngine → ActionValidator → IdempotencyGuard → ExecutionEngine → AuditLogger.
3. **Connectors return canonical objects.** A provider shape must never reach
   business logic. If adding a connector would require changing the matching
   engine, the canonical model is wrong — fix the model.
4. **Money is integer minor units + ISO-4217.** Never a float. €19.95 EUR is `1995`.
5. **Source records are immutable.** Corrections are new events, never destructive
   edits.
6. **Every tenant-owned table gets `tenant_id` and an RLS policy in the same
   migration.** Forgetting is a silent security hole.
7. **There is one engine: `StroomlijnEngine`.** There is no second engine and no
   engine choice. The external engine that used to run alongside it was removed
   in Phase 6 because its licence permits use only "for your own internal
   business purposes or for non-commercial or personal use" — which stops being
   true the moment a customer pays ([DEC-008](docs/00_meta/decisions.md#dec-008),
   [ADR-N8N-002](docs/00_meta/adr_n8n_removal.md)).

   `workflows.engine` accepts exactly one value under a CHECK constraint in
   migration 011, and a CI guard fails the build if the old engine's name
   reappears in `apps/`, `packages/`, `infra/` or `scripts/`. **Do not add a
   dependency that brings it back**, and do not add a second engine without a
   superseding `DEC-`. If a customer needs something the engine cannot express,
   extend `packages/engine` — that is our code and nobody's licence limits what
   we may sell.

   The same rule covers dependencies generally: `node scripts/licence-audit.mjs`
   fails on any package whose licence falls outside a permissive allowlist. A
   licence that restricts selling the software is a blocker on the business
   model, not a review comment.

---

## SECURITY RULES

Non-negotiable. A violation is a release blocker, not a review comment.

- Tenant context comes from the authenticated session. **Never** from a request body.
- Authorise on the backend. Hiding a UI control is not access control.
- Never return an access or refresh token to a client.
- Never log a token, secret, password or TOTP seed.
- Never disable RLS, not even "temporarily" for a test.
- Never commit a `.env` or a filled-in key. CI will fail the build; do not work
  around it.
- Every side effect gets a deterministic idempotency key.
- Parameterised queries only.
- New external host? Add it to the outbound allowlist deliberately, and say why.

---

## AI / LLM RULES (DEC-004)

**Deterministic code owns money. An LLM never decides a financial fact.**

Permitted: classify unstructured text, summarise an exception, extract fields,
propose a resolution, explain in natural language.

Forbidden: final amounts, accounting truth, VAT without deterministic validation,
permission checks, tenant isolation, security decisions, idempotency, any direct
financial write.

Every model output is schema-validated. Invalid output is rejected and raises an
exception — never parsed loosely. Untrusted text (order notes, customer names,
email bodies) is delimited and labelled as data, never concatenated into
instructions.

---

## DATABASE RULES

- Migrations are forward-compatible and rehearsed on staging with production-like
  data first.
- Large tables: expand → migrate → backfill → switch → contract. Never a single
  locking migration on financial records.
- Bill from `usage_daily` (frozen), never from `executions` (mutates).
- No ORM. Hand-written SQL in repositories — deliberate, because RLS is the
  security boundary.

---

## API INTEGRATION RULES

- **Official vendor documentation only.** Never build from a blog post when the
  vendor documents the behaviour.
- Record the rate limit and API version in `/docs/05_integrations/<provider>.md`.
- Minimum OAuth scopes, each justified in writing.
- Retry with exponential backoff. **Never retry a permanent error** (invalid
  credentials) without first changing the connection state.
- Advance a sync cursor **only after** processing is durably stored.
- An HTTP 200 is not proof the financial operation was semantically correct. Read
  back and verify.

Verified limits (see `sources.md`):

| Provider | Limit |
|---|---|
| Shopify GraphQL | Calculated query cost. 100 pts/s standard, bucket 1,000. Single query ≤1,000 pts. Mutations cost 10. **Use bulk operations for backfill** — they bypass limits |
| Exact Online | **60 calls/min and 5,000/day per administration.** The binding constraint on the product |
| Mollie | Dynamic, per-endpoint, header-driven. Read/write are separate buckets, shared across all of a merchant's integrations. Read `RateLimit` headers; do not hardcode |

---

## TESTING RULES

- Financial logic needs a **golden test**: input → expected match → expected
  exception → expected action → expected ledger effect.
- Cross-tenant isolation tests are a release gate.
- Never skip or weaken a test to make CI green. If a test is wrong, fix the test
  deliberately and say so in the commit.
- New connector → contract tests with realistic fixtures, **including the ugly
  cases**: partial refunds, cross-period settlements, chargebacks, duplicate
  webhooks.

---

## WORKFLOW FOR EVERY CHANGE

```
1. Read the relevant canonical docs
2. Define the domain behaviour
3. Define the security implications
4. Define the failure modes
5. Implement
6. Unit tests
7. Integration tests
8. Logging and metrics
9. Update the canonical document
10. Add a line to /docs/00_meta/changelog.md
11. Run the tests
12. Report exactly what changed
```

Steps 3, 4 and 9 are the ones that get skipped. Do not skip them.

---

## SCOPE DISCIPLINE

Before writing code, ask: **does this make one real Shopify → Mollie → Exact
reconciliation work better?**

If not, stop and ask the founder.

**Do not build** without a named paying customer requesting it: more connectors ·
generic AI agents · a chatbot · Peppol · autonomous bookkeeping · a mobile app ·
enterprise SSO · internationalisation · analytics dashboards · improvements to the
frozen visual workflow editor.

The codebase contains a working editor, a template system and seven connectors.
**That is the trap.** Polishing them produces visible progress that does not move
the business.

---

## NEVER

- Hardcode a secret
- Skip tests to make CI green
- Disable RLS
- Bypass the policy engine
- Call a financial write from the UI layer
- Trust a client-supplied tenant ID
- Use a float for money
- Swallow an exception
- Retry a permanent error forever
- Log an OAuth token
- Let an LLM decide a financial fact
- Delete working code because it is not in the current plan (freeze it instead)
- Claim production-readiness without evidence
- State a market figure, price or legal deadline without a source

---

## WHEN TO STOP AND ASK

- A change would contradict a `DEC-`
- A requirement conflicts with a security rule
- An external API behaves differently from its documentation
- You are about to delete something that works
- A financial calculation is ambiguous
- The task implies scope beyond the wedge
- You would have to invent a number to complete the task

**Inventing a plausible number to make something look finished is the worst
available outcome.** Say "unknown" instead.

---

## HONESTY REQUIREMENTS

This project is pre-revenue with zero customers. The documentation reflects that
honestly and must continue to.

- Mark assumptions as assumptions.
- Mark unverified claims as unverified.
- Do not present an estimate as a measurement.
- Do not describe something as done when it is partly done.
- If you could not verify something, say so.

An incomplete but honest knowledge base is worth more than a complete-looking one
with invented certainty.
