---
title: Decision Log
status: active
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Decision Log

Architectural and product decisions that are expensive to reverse. Never change
one of these silently: add a superseding entry instead.

Status values: `DECIDED` · `OPEN` · `SUPERSEDED`

> **This file is the register. If another document assigns a different meaning to
> a `DEC-` number, that document is wrong.**
>
> That warning is here because it happened. On 2026-08-12 `pricing_decisions.md`
> introduced new decisions under IDs that were **already taken** in this file, and
> `current_state.md`, `assumptions.md` and `document_inventory.md` then referenced
> them. The result: `DEC-006` meant three different things depending on which
> source-of-truth document you opened, and `DEC-008` was simultaneously an OPEN
> question and a DECIDED positioning statement.
>
> A wrong ID is worse than a wrong sentence, because every cross-reference in the
> knowledge base silently points somewhere else. Resolved 2026-08-12 by renumbering
> the newcomers to DEC-013…DEC-015; see the collision table below.

### Identifier collision, resolved 2026-08-12

| ID | Meaning in this register | Was ALSO used for | Now |
|---|---|---|---|
| DEC-002 | Pricing €750/€1,500/€2,500 | — | **SUPERSEDED by DEC-013** |
| DEC-006 | Docs/UI language (Dutch/English) | Pricing €99/€199/€399 · "provider-agnostic architecture" | Language decision keeps DEC-006; pricing → **DEC-013** |
| DEC-007 | This knowledge base replaces the old docs | Wedge restatement to Mollie → Exact | Docs decision keeps DEC-007; wedge → **DEC-014** |
| DEC-008 | n8n licence question (**now DECIDED**, 2026-08-18) | "Sell exception resolution" | Licence question keeps DEC-008; positioning → **DEC-015** |

---

## DEC-001 — Platform is the foundation; Shopify reconciliation is the first vertical
- **Date:** 2026-08-11 · **Status:** DECIDED · **Decided by:** founder
- **Context:** The codebase implements a generic automation platform. The current
  roadmap and brief describe a Shopify → Mollie → Exact reconciliation product.
  Nothing recorded which was the real product ([CRIT-01](audit.md#crit-01)).
- **Options considered:**
  1. Shopify wedge canonical; archive the platform as a hypothesis.
  2. Platform canonical; treat Shopify as one future connector.
  3. Platform as infrastructure, Shopify reconciliation as the first go-to-market vertical.
  4. Leave open.
- **Chosen:** Option 3.
- **Why:** The platform's genuinely hard parts — multi-tenancy with RLS, the OAuth
  token vault, webhook ingress, billing, observability — are vertical-agnostic and
  would take months to rebuild. The wedge's value is commercial focus, not a
  different substrate. Option 1 discards working infrastructure; option 2 keeps
  the company unfocused.
- **Trade-offs:** Carrying a generic platform while selling one narrow use case
  invites scope creep. Mitigated by an explicit "what not to build" list in
  [current_state.md](current_state.md) and MVP discipline in
  [product_strategy.md](../03_product/product_strategy.md).
- **Evidence:** codebase scan; roadmap D-03; founder decision 2026-08-11.
- **Impact:** Reconciliation core is new build. Generic editor and extra connectors
  are frozen — not deleted, not extended.
- **Revisit if:** three pilots say the reconciliation wedge is not the pain, or a
  paying customer demands generic workflow building.

## DEC-002 — Pricing is €750 / €1,500 / €2,500 per month
- **Date:** ~2026-08-09 (commit *"Marketingsite en product noemen dezelfde prijzen"*) · **Status:** **SUPERSEDED by [DEC-013](#dec-013)** on 2026-08-12
- **Note (2026-08-12):** superseded in intent only. **The code and the website still
  ship these prices** — `004_billing.sql` seeds 75000/150000/250000 cents billed per
  *execution*. Deliberately not changed: which price is real is what the G0 test
  must answer, and editing the seed now would hard-code a second untested guess.
  See [phase3_gap_analysis.md](phase3_gap_analysis.md) §3.
- **Context:** Three price levels existed across documents ([HIGH-01](audit.md)).
- **Options:** agency project pricing (€3,500–15,000); D-04's €249/€649/€1,499; the shipped €750/€1,500/€2,500.
- **Chosen:** €750 / €1,500 / €2,500 excl. VAT, with metered overage at €0.05 / €0.04 / €0.03 per execution.
- **Why:** Shipped in `004_billing.sql` and on the website; the two agree. Under
  ~€200/month a single support email destroys the margin.
- **Trade-offs:** 3× the price D-04 recommended, with no customer evidence either
  way. High price demands high proven value; there is none yet.
- **Evidence:** `infra/db/migrations/004_billing.sql`; `stroomlijn-website/diensten.html`.
- **Impact:** Financial model, positioning, target customer size.
- **Revisit if:** five discovery calls price-object at €750, or the first three
  deals close only after a discount.

## DEC-003 — Own workflow engine alongside n8n, behind a port
- **Date:** 2026-08-08 · **Status:** DECIDED
- **Context:** n8n's Sustainable Use Licence forbids reselling or embedding n8n as
  a product (SRC-011). A prior decision had removed an in-house engine on the
  grounds that only Stroomlijn would build workflows; the move toward SaaS
  invalidated that premise.
- **Chosen:** `WorkflowEngine` port with two implementations. `workflows.engine`
  selects per workflow. Migration is row-by-row and reversible.
- **Why:** Removes the licence dependency gradually and without a big-bang cutover.
- **Trade-offs:** Two engines to maintain. `engine` still defaults to `'n8n'`,
  which is the live licence exposure ([CRIT-02](audit.md#crit-02)).
- **Impact:** All new workflows — including the whole Shopify vertical — must be
  `StroomlijnEngine`.
- **Revisit if:** a written n8n commercial agreement is obtained.

## DEC-004 — Deterministic code owns money; an LLM never decides a financial fact
- **Date:** 2026-08-11 · **Status:** DECIDED
- **Chosen:** Amounts, matching, VAT, currency, reconciliation, state transitions,
  permissions and idempotency are code. LLMs may classify unstructured text,
  summarise an exception, propose a resolution and explain in natural language —
  always behind schema validation and always subject to human approval for writes.
- **Why:** A probabilistic booking is an unauditable booking. Accountants and the
  Belastingdienst require reproducibility.
- **Trade-offs:** Slower to build than "ask the model". Fewer demo-friendly features.
- **Impact:** [ai_architecture.md](../06_ai/ai_architecture.md), [guardrails.md](../06_ai/guardrails.md).

## DEC-005 — Tenant isolation via PostgreSQL RLS with a non-owner application role
- **Date:** ~2026-08 (migration 001) · **Status:** DECIDED
- **Chosen:** RLS on every tenant-owned table; application role `stroomlijn_cp`
  does not own the tables and is not superuser; boot fails if it is.
- **Why:** Isolation that application code cannot accidentally bypass.
- **Trade-offs:** Every new table must be added to the RLS block, and forgetting is
  silent. Migration review must check it explicitly.
- **Impact:** Release gate — RLS tests failing blocks deployment.

## DEC-006 — Customer-facing docs and UI in Dutch; engineering docs in English
- **Date:** 2026-08-11 · **Status:** DECIDED
- **Why:** The ICP is Dutch SME; the dashboard and site are already Dutch. Technical
  vocabulary (idempotency, RLS, settlement) is English and translating it invites
  ambiguity for future engineers and AI agents.
- **Impact:** This knowledge base is English; UI strings and marketing stay Dutch.

## DEC-007 — This knowledge base replaces the previous documentation
- **Date:** 2026-08-11 · **Status:** DECIDED
- **Chosen:** `/docs` is replaced by the canonical structure. Prior documents are
  deleted, recoverable from git at `b798708`. Two files never committed to git —
  `Managementsamenvatting.pdf` and `stroomlijn_ai_production_ready_agent_roadmap.md`
  — are preserved in `99_archive/` instead, because deleting them would be
  irreversible.
- **Why:** One source of truth per topic. Two documentation trees drift.

## DEC-013 — Pricing hypothesis is €99 / €199 / €399 per month, priced per order {#dec-013}
- **Date:** 2026-08-12 · **Status:** DECIDED (as a *hypothesis*) · **Supersedes:** DEC-002
- **Was numbered DEC-006** in `pricing_decisions.md`; renumbered because DEC-006 was taken.
- **Chosen:** €99 / €199 / €399 excl. VAT, billed per **order** rather than per execution.
- **Why:** Products doing the same headline job — ZioSync, xCore, Combidesk — sell at
  €9.95–€65/month (SRC-026, SRC-027), and the bookkeeping cost actually displaced is
  €228–€585/month (SRC-033). €750 sat above the value it removed.
- **Status of the evidence:** **no customer has paid any of these.** This is a
  hypothesis with a falsification test fixed in advance
  ([pricing_strategy.md](../02_strategy/pricing_strategy.md) §7), not a decision
  backed by revenue.
- **Not yet implemented.** The billing schema cannot express it: `included_executions`
  counts executions, and one order can be several. Changing it requires a migration
  **and** a G0 result. Do neither in isolation.
- **Revisit if:** G0 pricing tests come back against it.

## DEC-014 — Wedge sequencing: payment chain first, sales channels pluggable {#dec-014}
- **Date:** 2026-08-12 · **Status:** DECIDED · **Decided by:** founder
- **Was numbered DEC-007** in `pricing_decisions.md`; renumbered because DEC-007 was taken.
- **Context:** the open question was whether v1 should be Shopify → Mollie → Exact, or
  Mollie → Exact with Shopify as v2 enrichment. Combidesk's webshop-independent module
  (SRC-027) shows a commerce connector is not needed to reconcile payouts to open items.
- **Chosen:** build the payment chain and the matching/exception core first, and treat
  the sales channel as a **pluggable dimension**, not a hard dependency.
- **Founder addition that decided the shape:** the assortment is expected to expand to
  **Amazon and bol.com**. That turns channel-agnosticism from a nicety into a
  requirement — if `Order` takes on Shopify's shape, every later marketplace is a
  rewrite of the matching engine rather than a new connector.
- **Impact:** `SalesChannel` is an enum dimension (`shopify` | `amazon` | `bol` |
  `woocommerce` | `manual`) in both the type model and migration 006. No provider name
  appears in the core. An order is **optional** throughout, so the Mollie → Exact path
  works with no commerce connector at all.
- **Revisit if:** a pilot proves order-level detail is required before payouts reconcile.

## DEC-015 — Sell exception resolution, not reconciliation {#dec-015}
- **Date:** 2026-08-12 · **Status:** DECIDED
- **Was numbered DEC-008** in `pricing_decisions.md`, colliding with the OPEN n8n licence question.
- **Chosen:** position on **explaining and safely resolving what does not match**, not on
  matching itself.
- **Why:** reconciliation is commoditised at €9.95–€65/month. The remainder — the
  exceptions — is where the unpaid hours actually go.
- **Consequence for measurement:** a 99% match rate would *falsify* the business rather
  than validate it, because it would mean the remainder is too small to sell. G2 must
  measure match rate **and** unmatched volume × time to clear. See ASM in
  [assumptions.md](assumptions.md).
- **Impact:** the exception taxonomy is the product surface —
  `packages/finance/src/exceptions.ts`, 21 coded exception types each carrying an
  explanation, evidence and permitted resolutions.

## DEC-016 — Phase 4 integration decisions live in a separate ADR file {#dec-016}
- **Date:** 2026-08-12 · **Status:** DECIDED
- **Context:** Phase 4 produced seven architecture decisions that each need the full
  Context/Options/Decision/Trade-offs/Consequences/Revisit structure. Cramming those
  into this register would bury the product decisions it exists to protect.
- **Chosen:** record them in [adr_phase4.md](adr_phase4.md), referenced from here.
- **The two that change what we can promise:**
  - **ADR-P4-002** — Exact Online's REST API has no reconcile/match endpoint (INFERRED,
    three corroborating sources). Phase 4 therefore **books a bank entry; it does not
    afletter.** Product copy must not claim otherwise.
  - **ADR-P4-007** — Mollie's Settlements and Balances APIs **do not support test mode**
    (VERIFIED against Mollie's docs). The product's reconciliation unit cannot be
    exercised end-to-end in any sandbox; the first real run requires a live account with
    settled money.
- **Impact:** the first end-to-end run is inherently a supervised production event, not a
  test. See [phase4_final_report.md](phase4_final_report.md).

## DEC-017 — The queue gets an explicit capability instead of losing FORCE RLS {#dec-017}
- **Date:** 2026-08-13 · **Status:** DECIDED · **Phase 5**
- **Context:** `FORCE ROW LEVEL SECURITY` on `job_queue` binds the table owner to the
  tenant policy. The worker runs without tenant context by necessity, so it saw zero
  rows and **could never claim a job** — silently. Found by the first run against a real
  PostgreSQL; every fixture test had passed.
- **Options:** (1) drop FORCE on the queue; (2) iterate tenants in the worker;
  (3) an explicit, transaction-local capability.
- **Chosen:** option 3. `app_is_queue_worker()` + `Database.withQueueWorker`, granted
  read+write on `job_queue`/`sync_schedule` and **SELECT-only** on
  `reconciliation_settings`.
- **Why:** option 1 grants blanket cross-tenant access with nothing in the schema
  recording that it is intentional. Option 2 only moves the problem, since "which tenant
  has work" is itself cross-tenant. Option 3 is visible in the schema, must be switched
  on to have, and appears in exactly one place in code.
- **Why SELECT-only on settings:** the scheduler must see who needs syncing; it must
  never be able to rewrite a customer's bank journal or contra GL account. Those stay
  writable only within `withTenant`.
- **Trade-off:** any code with app-pool access could set the flag — the same property
  `app.tenant_id` has. This is a discipline boundary visible in the schema, not a sandbox
  against our own code.
- **Impact:** migrations 009 and 010; two regression tests.
- **Revisit if:** a third cross-tenant subsystem appears, at which point the capability
  probably deserves a name per subsystem rather than one shared flag.

---

## DEC-008 — The external workflow engine is removed; there is one engine {#dec-008}
- **Date:** 2026-08-18 · **Status:** DECIDED · **Decided by:** founder
- **Was OPEN since:** 2026-08-11, blocking on "first invoice"
- **Context:** The platform ran a pinned external workflow engine under the
  **Sustainable Use Licence**. Verified against its own `LICENSE.md`, that licence
  permits use *"for your own internal business purposes or for non-commercial or
  personal use"* and permits distribution *"only if you do so free of charge for
  non-commercial purposes."* While the company had no customers this was
  compliant, and [ADR-N8N-001](adr_n8n_retention.md) recorded exactly that,
  naming its own expiry: *"the first paying customer is signed."*
- **Options considered:**
  1. Buy a commercial licence from the vendor.
  2. Obtain written confirmation that the architecture qualifies as internal use.
  3. Remove the engine entirely and run only `StroomlijnEngine`.
  4. Keep deferring.
- **Chosen:** Option 3.
- **Why:** The engine was no longer load-bearing. Every new workflow already ran
  on `StroomlijnEngine` (DEC-003), the PostgreSQL `SKIP LOCKED` queue (migration
  009) carried all financial work, and the reconciliation product never touched
  the external engine at all. Options 1 and 2 both cost money or legal time to
  keep something the product had already outgrown, and both leave a licence that
  must be re-checked at every pricing or packaging change. Option 4 puts a legal
  exposure on the critical path of the first invoice — the worst possible moment
  to discover it.
- **What changed:** the adapter, its client, its infrastructure directory and the
  vendored source are deleted; migration 011 reduces `workflows.engine` to a
  single value; the health check now reports the real engine (worker + scheduler)
  and the real queue (PostgreSQL) instead of a message broker that existed only
  for the external engine and that the Control Plane never spoke to.
- **Trade-offs:** Workflows that only ever existed inside the external engine
  cannot be recovered from this repository. Migration 011 therefore keeps
  `workflows.engine_workflow_id` as an audit trail and converts orphaned rows to
  an archived, inactive state rather than deleting them. Legacy webhook endpoints
  without a workflow now answer `410 Gone` with an actionable message instead of
  silently accepting deliveries they cannot process.
- **Enforcement:** two CI steps in the `guard` job. One fails if the engine's name
  reappears in application code; the other fails on any dependency whose licence
  falls outside the permissive allowlist. Both were verified to fail on a
  deliberate regression before being relied on.
- **Revisit if:** a customer needs a workflow capability that `StroomlijnEngine`
  cannot express. That is an argument for extending our own engine, not for
  re-adding someone else's under a licence that forbids selling it.
- **Detail:** [ADR-N8N-002](adr_n8n_removal.md) · supersedes [ADR-N8N-001](adr_n8n_retention.md)

---

## DEC-018 — Only an exact match is acted on without a human {#dec-018}
- **Date:** 2026-08-18 · **Status:** DECIDED · **Decided by:** engineering, recorded retroactively
- **Context:** This rule has governed every automated booking since Phase 3 and
  was never written down. The Phase 7 audit found it as an *implicit* decision:
  it lives in `matching.ts:tierFromRules` and `reconcile.ts`, and is discoverable
  only by reading both. It decides when the product moves money without asking,
  which makes it the most consequential rule in the system.
- **The rule:** a match reaches `exact` only with a hard reference **and** an
  equal amount. Anything else — `high`, `low`, `none` — either raises an
  exception or produces a proposal that waits for a person. A `high` match with
  a non-zero difference is recorded as *evidence* of the difference, never as a
  settlement.
- **Options considered:**
  1. Act on `high` as well, since a matching reference is strong evidence.
  2. Act on `exact` only.
  3. Make the threshold configurable per tenant.
- **Chosen:** Option 2.
- **Why:** `high` means "we found the counterpart", not "this is settled". A
  reference can match while the amount differs by a cent — the ordinary result of
  VAT rounded per line — and acting on that silently writes off the difference.
  Option 3 sounds accommodating and is worse: it makes the most dangerous setting
  in the product a checkbox, and the customer who most wants to relax it is the
  one least able to judge the consequence.
- **Evidence this matters:** the Phase 6 corpus report initially counted `high`
  as reconciled and reported 34 automated payments where the engine actually
  automates 21. The *report* was wrong, not the engine — but it took a
  discrepancy in a summary table to notice that the rule was undocumented.
- **Trade-offs:** a lower automation rate than a looser rule would show. That is
  the intended trade: DEC-015 says we sell exception *resolution*, so an
  exception the customer resolves in ten seconds is the product working, not
  failing.
- **Revisit if:** a customer's data shows a category of `high` matches that is
  provably safe. That is an argument for a new named match rule that reaches
  `exact`, not for lowering the bar on `high`.

---

## Decisions still OPEN

| ID | Question | Blocks | Owner |
|---|---|---|---|
| DEC-009 | Shopify public app (review required) or custom app per merchant? | Shopify connector design | founder |
| DEC-010 | Hosting provider and data residency; who is the processor? | DPA, GDPR record, deployment | founder |
| DEC-011 | Legal entity: B.V. now, or sole trader until revenue? | DPA signing, liability | founder |
| DEC-012 | Direct sales or accountant channel first? | Entire GTM | founder |
