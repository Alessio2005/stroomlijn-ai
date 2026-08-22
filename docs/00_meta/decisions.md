---
title: Decision Log
status: active
owner: founder
last_updated: 2026-08-22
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
- **Update (2026-08-19): no longer shipped.** The website moved to DEC-013 while the
  catalogue did not, so `/prijzen` and the portal's plan screen quoted different
  amounts for the same plan. `012_pricing_dec013.sql` sets the catalogue to
  9900/19900/39900 cents. The reservation above was put to the owner and overruled
  deliberately: one price list that is a hypothesis beats two that contradict each
  other. The *metric* is untouched — see DEC-013.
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
- **Partly implemented (2026-08-19).** `012_pricing_dec013.sql` puts the three
  *amounts* in the catalogue, so the portal and the website agree. The *metric* is
  still not expressed: `included_executions` counts executions and one order can be
  several, so the plans remain metered per execution. Two consequences worth naming:
  the included volumes (2,000/10,000/40,000) sit above the order tiers the website
  promises (1,000/5,000/20,000), so nobody is short-changed; but the overage of
  €0.05/execution was 13% of a Starter month and is now 50%. **That rate needs its
  own decision** before anyone is billed on it.
- **Still open:** the per-order metric, and a G0 result. Do neither in isolation.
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

## DEC-020 — The dashboard takes its material from the website and its structure from the iPadOS pattern language {#dec-020}
- **Date:** 2026-08-19 · **Status:** DECIDED · **Decided by:** engineering (Phase 9)
- **Context:** Two design systems shipped in one product. The website is
  graphite, silver-lined, square, flat and self-hosted; the dashboard was
  blue-black (`#0a0a0b`), white-lined, 12–16 px rounded, glassy, CDN-served, with
  two decorative blurred orbs and a gradient primary button. Measured in
  `styles.css` before the change: **15** distinct font sizes across 80
  declarations, **17** distinct white-overlay alphas, **8** literal corner radii,
  **39** distinct padding shorthands, **2** breakpoints, and **96** inline
  `style={{}}` across the views. A customer clicking through from stroomlijn.ai
  crossed a visible seam.
- **Options considered:**
  1. Leave the dashboard as it is; it works.
  2. Port the website's language wholesale, including its editorial rhythm.
  3. Split the sources: material from the website, structure and behaviour from
     Apple's iOS/iPadOS 27 pattern language.
- **Chosen:** Option 3. **Apple decides where things are and how they behave; the
  website decides what they are made of.**
- **Why:** Option 1 leaves the seam and the drift. Option 2 fails on density — a
  marketing page's rhythm and its `clamp(2.9rem, 6.1vw, 6.6rem)` display type are
  built for a stranger reading once, not for the operator who lives in the
  exception queue every morning. Averaging the two produces exactly the generic
  dark SaaS dashboard both references were chosen to avoid, so the rule is a
  split and not a blend.
- **What the split means in practice:** the ink family, the silver hairlines,
  Manrope and DM Sans, square 4 px corners, no shadows and no glass come from the
  site; the sidebar, the scroll edge effect, the collapsing title, inset grouped
  lists, the closed material set, the named type scale and sheets come from the
  Apple pattern language.
- **Licence boundary:** Apple's kit is published under the *License Agreement for
  Apple Design Resources* and depends on SF Symbols. No asset, symbol, typeface,
  colour value or screenshot from it enters this repository. Patterns only; the
  icons are drawn here.
- **Trade-offs:** the dashboard is square where a lot of contemporary software is
  round, which will read as deliberate to some and as dated to others. The
  guardrails (`npm run style:check`, `npm run design:drift`) add two CI steps and
  make ad-hoc styling fail the build — that is the point, and it will occasionally
  be inconvenient.
- **Reversal condition:** if a real customer cannot read the interface or reports
  it as unfinished, revisit the material half; the structural half is independent
  of it.
- **Detail:** [design_system.md](../03_product/design_system.md)
- **Amended 2026-08-20 by [DEC-022](#dec-022).** The material half of this
  decision was reversed in Phase 10; the structural half stands unchanged. The
  original text above is left exactly as it was written, because a decision
  register that edits its own history stops being evidence of anything.

## DEC-021 — Fonts are self-hosted and duplicated per surface, not shared through a package {#dec-021}
- **Date:** 2026-08-19 · **Status:** DECIDED · **Decided by:** engineering (Phase 9)
- **Context:** `apps/web/index.html` fetched Inter and JetBrains Mono from
  Google's servers on every load of a logged-in financial dashboard. Phase 8 left
  this open on the grounds that committing font binaries is the founder's call.
  That question was already answered by a fact: the website had committed
  `manrope-latin.woff2` (24.8 kB) and `dm-sans-latin.woff2` (62.7 kB) during the
  merge.
- **Options considered:**
  1. Keep the CDN.
  2. Extract a shared package that both surfaces depend on.
  3. Copy the two files into the dashboard and check for drift with a script.
- **Chosen:** Option 3.
- **Why:** Option 1 sends a request with the customer's IP to a third party on
  every load of a financial dashboard; the website removed exactly that (W-19)
  and the dashboard had not. Option 2 couples a marketing site's build to a
  product's build to share 87 kB of static bytes, and the two projects are
  deliberately independent. Option 3 costs one duplicated asset and one CI check.
- **Also settled here:** neither font family had a licence file or a source
  register entry anywhere in the repository. Both are SIL OFL 1.1; the licence
  text now travels with the binaries in both projects, and the provenance is
  recorded as SRC-038 and SRC-039 in [sources.md](sources.md). "Both are
  open-licensed" was true but unsourced, which `AGENTS.md` does not allow.
- **Trade-offs:** the same two binaries exist twice in the repository. A drift
  check (`npm run design:drift`) covers the token values; the font files
  themselves are not compared, so replacing one without the other is possible.
- **Reversal condition:** if a third surface needs the same fonts, extract a
  package rather than making a third copy.

## DEC-019 — The dashboard navigation is grouped, with the daily work first {#dec-019}
- **Date:** 2026-08-19 · **Status:** DECIDED · **Decided by:** engineering (Phase 8)
- **Context:** The sidebar listed fourteen destinations as equals. Two pairs even
  shared an icon — `IconLink` for both *Reconciliatie instellen* and
  *Koppelingen*, `IconCheck` for both *Uitzonderingen* and *Goedkeuringen* — so
  two pairs of screens were indistinguishable by shape and could only be found by
  reading. A first-run tenant, verified in the browser on 2026-08-19, landed on
  four zeroed statistics with no indication of what to do first.
- **Options considered:**
  1. Leave it flat and add a search box.
  2. Group the entries and put the daily work first.
  3. Hide the platform screens (editor, templates, system status) behind an
     "advanced" boundary.
- **Chosen:** Option 2, with the groups *Dagelijks werk* · *Inrichten* ·
  *Beheer*.
- **Why:** DEC-015 says we sell **exception resolution**. The screen that carries
  that product sat between system status and templates, weighted the same as
  both. Grouping is reversible, costs no screen, and does not remove anything a
  customer might already have bookmarked — every path is unchanged. Option 3 was
  rejected for now because it hides working screens behind a preference nobody
  has asked for; it stays available if the grouping proves insufficient.
- **Also changed under this decision:**
  - Two new icons (a flag for exceptions, scales for reconciliation) so no two
    destinations look alike.
  - *Executies* is labelled **Verwerkingen** in the interface. It is the engine's
    word, not the merchant's, and in Dutch it carries a second meaning that does
    not belong in a financial dashboard. The route `/executies` is unchanged, so
    existing bookmarks keep working.
  - The overview shows an **Aan de slag** checklist driven by the `nextSteps`
    the server already computed for `/api/reconciliation/setup`. It is derived,
    never dismissed, and only the first incomplete step carries a button.
- **Trade-offs:** anyone used to the flat list has to look once more to find
  *Templates*. Weighed against a new customer not finding the queue at all, that
  is the cheaper cost. The grouping is UI-only: no route, scope or role changed,
  so nothing about authorisation moved with it.

## DEC-022 — The dashboard is a light workbench; the site stays ink {#dec-022}
- **Date:** 2026-08-20 · **Status:** DECIDED · **Decided by:** engineering (Phase 10), retro-recorded in Phase 11
- **Amends:** [DEC-020](#dec-020). The structural half of that decision stands.
  The material half is reversed here.
- **Context:** DEC-020 fixed the dashboard's material to the website's ink family
  — `--surface-0` was literally the site's `--ink`, down to the hex — on the
  argument that site and dashboard must read as one company. Phase 10 shipped the
  opposite material and did not record why. Three documents carrying
  `source_of_truth: true` (`current_state.md`, this register and `changelog.md`)
  therefore described an interface that no longer existed, while `tokens.css`,
  `design_system.md` and `scripts/design-drift.mjs` described the one that did.
  That is the defect this entry closes; the code was never in doubt.
- **Options considered:**
  1. Revert Phase 10 and restore the dark material, on the grounds that DEC-020's
     own reversal condition never fired.
  2. Keep the light material and record it under DEC-020's reversal condition.
  3. Keep the light material and record it as a **different** argument, amending
     the material half explicitly.
- **Chosen:** Option 3.
- **Why:** Option 1 throws away a shipped interface to satisfy a procedural point.
  Option 2 is the dishonest one, and it is why this entry is worded carefully:
  DEC-020's reversal condition is *"a real customer cannot read the interface"*,
  and **no real customer has ever seen either version** — there are none. Claiming
  that condition fired would put an invented event in the register. The argument
  that actually fired is a different one and is stated as its own: this surface is
  a workbench somebody sits in for an hour every morning reading tables and
  approving amounts. Dark surfaces build hierarchy with weight, and that weight
  occupies exactly the space that makes long reading easy. Light builds the same
  hierarchy with white and air.
- **What still comes from the site:** the two typefaces (byte-for-byte, DEC-021),
  the `--ease-out` motion curve, the mark in `favicon.svg` (byte-for-byte since
  Phase 11), and the rule that colour only ever carries meaning and is never
  decoration. `npm run design:drift` enforces the shared set and prints the
  divergent set on every run.
- **What now deliberately diverges:** the five rows printed by
  `scripts/design-drift.mjs` — `--ink` → `--surface-0`, `--silver` → `--text-1`,
  `--green-soft` → `--accent`, `4px` → `10/16px`, green focus → blue focus.
- **Trade-offs:** a customer clicking *Inloggen* on stroomlijn.ai now crosses a
  visible change of material. Removing that seam was the whole point of DEC-020,
  and it is being reintroduced knowingly: the typefaces, the motion curve and the
  mark carry the continuity instead of the surface colour doing it. Whether that
  is enough has never been tested on a real person, and it is recorded here as
  untested rather than as settled.
- **Reversal condition:** a real operator, in a real session, reporting that the
  light surface is harder to read than the dark one was. A preference is not a
  reversal condition, and neither is a redesign impulse.
- **Detail:** [design_system.md](../03_product/design_system.md) §1

## DEC-023 — The dashboard is an installable PWA, and it is not a mobile app {#dec-023}

> **Partially superseded by [DEC-026](#dec-026), 2026-08-21.** The founder asked
> for a downloadable Windows and Linux application. DEC-026 grants exactly that
> and keeps what this decision was actually protecting — one codebase, no second
> implementation, and no financial amount cached anywhere. **The text below is
> unchanged.**
- **Date:** 2026-08-20 · **Status:** DECIDED · **Decided by:** founder
- **Context:** `apps/web/public/` contained four files, all of them fonts. No
  manifest, no service worker, no icon of any kind, no `<link rel="icon">` in
  `index.html`. A browser tab showing this financial dashboard rendered the
  generic blank-page glyph, and the dashboard could not be installed on any
  operating system. Meanwhile `AGENTS.md` §SCOPE DISCIPLINE lists *"a mobile app"*
  among the things not to build without a named paying customer — and there is no
  named paying customer.
- **The tension, named:** this decision does not overrule that rule. It draws the
  boundary the rule was aimed at. What the rule protects against is a **second
  codebase**: a second build, a store account, a review process, a signing
  certificate, and a surface that diverges from the web app the moment either is
  touched. All of that remains forbidden.
- **Options considered:**
  1. Nothing. Ship a favicon and stop there.
  2. A manifest and icons, no service worker — installable, but every cold start
     is a blank screen until the network answers.
  3. A manifest, icons and a **hand-written** service worker with an explicit,
     readable caching policy.
  4. A native or hybrid shell (Electron, Tauri, Capacitor, React Native).
- **Chosen:** Option 3.
- **Why:** Mo's success condition in
  [user_personas.md](../03_product/user_personas.md) is *"the queue is empty by
  09:15"*, and his stated frustration is *"another dashboard to check"*. An icon
  he taps is the difference between a queue he clears and a URL he forgets.
  Option 1 leaves the most embarrassing thing about the product — a blank favicon
  on a financial dashboard — in place. Option 2 is most of the work for a
  noticeably worse cold start. Option 4 is the thing `AGENTS.md` forbids, and
  correctly.
- **What is actually being built:** three static files and an icon set added to
  the **existing** React build — `manifest.webmanifest`, `sw.js`, six icons. No
  second codebase, no second surface, no store, no certificate, **no new runtime
  dependency**. Every screen remains exactly the screen that is already there.
- **Explicitly excluded, and it stays excluded:** App Store, Play Store, Electron,
  Tauri, Capacitor, push notifications, background sync, and any offline **write**
  path. There is no offline approval and there will not be one: DEC-018 says only
  an exact match proceeds without a person, and a person deciding on cached
  figures is not that person.
- **Trade-offs:** a service worker on a domain is one of the hardest things in web
  software to recover from — it can serve its own broken self indefinitely. That
  cost is paid down by three things built before the worker was: `/sw.js` served
  `no-cache`, a kill switch that needs no deploy, and a CI grep that fails the
  build if the string `/api` appears in `sw.js` at all.
- **Reversal condition:** if the service worker ever serves a stale financial
  figure to a real user, the worker is removed the same day and the manifest
  stays. The kill switch is documented in
  [implementation.md](../08_operations/implementation.md).

## DEC-024 — The application has a homescreen; the login form is one door in it {#dec-024}
- **Date:** 2026-08-20 · **Status:** DECIDED · **Decided by:** founder
- **Context:** `App.tsx`'s `phase === 'anonymous'` branch rendered `<Login />` for
  every address that was not `/register` and not one of the four public paths. So
  `app.stroomlijn.ai/` showed a stranger a password field and nothing else.
  `site.ts` named the problem in its own docblock — *"Wie hier per ongeluk belandt
  zonder account moet niet op een dood inlogscherm stranden"* — and answered it
  with two links in a footer. With `start_url: "/"` in the DEC-023 manifest, that
  password field becomes the first thing an installed icon opens.
- **Options considered:**
  1. Leave it. Everyone who reaches this address has an account.
  2. A homescreen: one sentence, three doors, and the service status.
  3. A marketing page inside the application.
- **Chosen:** Option 2.
- **Why:** Option 1 is only true once there are customers, and it is exactly wrong
  for the first ones — Sanne in [user_personas.md](../03_product/user_personas.md)
  arrives before she has an account, by definition. Option 3 is a second copy of
  pages that exist on stroomlijn.ai and are maintained there; a second copy is a
  second thing to keep true, and the six copy rules in
  [website.md](../10_sales_marketing/website.md) exist because the first copy was
  not.
- **What this means concretely:** `/` renders the homescreen when there is no
  session and *Overzicht* when there is. `/login` and `/register` remain real,
  shareable, bookmarkable addresses rendering exactly what they render today. The
  four public paths keep taking precedence over everything. The stored-intent
  mechanism is untouched: someone who bookmarked `/uitzonderingen` still lands
  there after logging in, and `/` is never stored as an intent.
- **The honesty constraint:** the homescreen sells nothing. It states what the
  product is in one sentence — taken from the one place that sentence already
  lives, not composed anew — offers three doors, and shows whether the service is
  up. No pricing, no feature list, no claim, no logo, no statistic, no screenshot.
  The dashboard stays `noindex, nofollow`; a homescreen is not a landing page.
- **Trade-offs:** one more screen to keep true, and one more place the value
  proposition can drift from `current_state.md`. Accepted because the alternative
  is a password field as a first impression.
- **Reversal condition:** if the homescreen ever acquires a claim, a price or a
  statistic, it has become the marketing page this decision rejected, and it goes
  back to being a redirect to `/login`.

## DEC-025 — Documentation freshness is measured, not asserted {#dec-025}
- **Date:** 2026-08-20 · **Status:** DECIDED · **Decided by:** engineering (Phase 11)
- **Context:** Seventeen documents, most of them carrying `source_of_truth: true`,
  claimed `last_updated: 2026-08-11` while containing material dated later than
  that — this register held a decision dated 2026-08-19 under front matter
  claiming 2026-08-11. `scripts/docs-check.mjs` verified that the field *existed*
  and that it was a valid ISO date not in the future. It did not verify that it
  was **true**. A hand-maintained truth claim decays exactly the way the test
  count did, and this repository already solved that once, by measuring it.
- **Options considered:**
  1. Fix the seventeen dates and rely on discipline.
  2. Remove `last_updated` entirely, since a wrong date is worse than none.
  3. Keep the field and have the build compare it against the file's real age.
- **Chosen:** Option 3.
- **Why:** Option 1 is what was done the previous four times the test count was
  wrong. Option 2 throws away a genuinely useful signal — a reader deciding
  whether to trust a document wants to know when it was last touched — to avoid
  maintaining it. Option 3 is the same medicine as `.vitest-count.json`: the claim
  stays, and the build measures it.
- **How it works:** `docs-check.mjs` reads each document's last commit date from
  git and fails when the document was committed after the date it claims. A file
  with uncommitted modifications is compared against its working-tree mtime
  instead, so the check stays honest in a dirty tree rather than silently passing.
  A tree with no git history skips the check with a printed notice — never
  silently, because a silent skip is how the test count stayed wrong.
- **Trade-offs:** every substantive documentation edit now also edits one line of
  front matter, and CI says so when it is forgotten. That is the point, and it
  will occasionally be irritating on a one-word typo fix. The mtime fallback is
  the weaker half of the check: `git checkout` and a fresh clone both rewrite
  mtimes, so on a clean tree the commit date is what counts and the fallback only
  ever sees files somebody is actually editing.
- **Reversal condition:** if the check produces more false failures than true
  ones — a rebase, a bulk reformat or a licence-header sweep rewriting commit
  dates across `/docs` — narrow it to `source_of_truth: true` documents rather
  than removing it.

---

## DEC-026 — The dashboard also ships as a downloadable desktop application {#dec-026}
- **Date:** 2026-08-21 · **Status:** DECIDED · **Decided by:** founder
- **This partially supersedes [DEC-023](#dec-023).** DEC-023's body is untouched
  apart from a pointer here; rewriting a decision after the fact is how a
  decision log stops being one.
- **What DEC-023 rejected, and why that reasoning still stands.** It considered
  *"Option 4 — a native or hybrid shell (Electron, Tauri, Capacitor, React
  Native)"* and rejected it, on the grounds that `AGENTS.md` §SCOPE DISCIPLINE
  forbids "a mobile app" without a named paying customer, and that the thing the
  rule really protects against is **a second codebase**: a second build, a store
  account, a review process, a signing certificate, and a surface that diverges
  from the web app the moment either is touched.
- **That protection is kept in full.** There is one dashboard codebase. The shell
  renders `apps/web` over the network and contains **no product logic, no
  business rules, and no second implementation of any screen** — the whole of
  `main.rs` is a window, an origin check, and a link handler. If anything in it
  ever needs to know what a reconciliation is, the design is wrong.
- **What changed:** the founder asked for a downloadable Windows and Linux
  application with the brand mark as its icon. That is a product request, not a
  scope drift, and it is answered rather than reinterpreted.
- **Chosen: Tauri v2**, not Electron.
- **Why.** The shell uses the operating system's own webview — WebView2 on
  Windows, WebKitGTK on Linux — instead of bundling a browser engine. Installers
  are a few megabytes rather than roughly a hundred. The load-bearing reason is
  not size: **there is no second Chromium for a solo founder to keep patched.** A
  financial product that ships a bundled browser engine inherits every Chromium
  CVE and owes its customers a rebuild for each one. Tauri is MIT/Apache-2.0.
- **The costs, stated rather than glossed:**
  - a Rust toolchain enters the build;
  - `scripts/licence-audit.mjs` reads npm only and must learn Cargo — a licence
    that restricts selling the software is a blocker on the business model, and
    that rule does not stop at a language boundary;
  - Linux rendering goes through WebKitGTK, which is not the engine the design
    system was tested in. That is a named risk, and CI runs the dashboard suite
    under it rather than assuming.
- **Still forbidden, and this list is part of the decision:** an app-store
  listing, a mobile build, push notifications, offline approvals, and any local
  cache of a financial amount. DEC-018 stands, and DEC-023's caching rule is
  carried over verbatim: **no `/api` response is ever written to disk.**
- **macOS is out of scope.** No named user, and it needs a paid Apple Developer
  account, which §0 of the phase brief excludes. Recorded here so it reads as a
  decision rather than an oversight.
- **Signing and auto-update are decided but not purchased.** The build is
  signing-*ready*: the CI step exists, reads a certificate from a secret, and
  skips with a loud log line when the secret is absent. An unsigned Windows
  installer triggers SmartScreen, and a finance product asking a bookkeeper to
  click "Run anyway" is a bad first impression — so the download page says so
  plainly rather than hoping nobody notices. Auto-update needs a hosted signed
  manifest, which needs the DNS record that does not exist; the shell therefore
  *tells* the user a newer version exists instead of fetching it. Simpler, and it
  cannot silently replace a financial application's binary.

## DEC-027 — The simulator is a product artefact, not test scaffolding {#dec-027}
- **Date:** 2026-08-21 · **Status:** DECIDED · **Decided by:** founder
- **Context:** `GET /v2/settlements` is the endpoint this entire product rests
  on, and Mollie documents that *"all API endpoints which are related to business
  operations, do not support test mode."* Settlements are business operations.
  **Nobody can sandbox the reconciliation path** — a fully verified Mollie account
  with a KvK number cannot either. The founder's lack of a company is therefore
  not what blocks testing it; there is no sandbox to block access to.
- **What that leaves:** a real settlement on a real account, or a simulator built
  to the published specification. The first is out of scope until the business
  exists. The second is `tools/simulator/`.
- **Decided:** the simulator is maintained, reviewed and versioned to the same
  standard as `packages/finance/`. It speaks the real wire shapes over real
  sockets — HAL pagination with absolute links, `RateLimit` headers, four
  decimals inside `periods` and two outside, Mollie's error bodies — so the code
  under test is the real `HttpClient`, the real pagination loop, the real
  adapter and the real `runSync`, against a real PostgreSQL with RLS on the
  non-superuser role. Nothing is stubbed except the other end of the socket.
- **Anything that is the only proof of correctness is load-bearing**, and this is
  the only pre-live proof that exists for the settlement path.
- **The limit, recorded here so every report has to repeat it:** a simulator
  proves the product handles the documented shape correctly. It **cannot** prove
  the vendor sends the documented shape. That gap closes on the first supervised
  live run and nowhere else. `scripts/simulate.mjs` prints that sentence, and a
  "what this does not prove" section, on every run — in the build log, not only
  in a document.
- **Why it lives as a test file rather than a standalone script:** it needs a real
  database with the application on the non-superuser role, and that setup already
  exists in `global-postgres.ts` and `setup.ts`. A second copy would drift, and
  the copy that does not run in `npm test` is the copy that quietly rots. The
  consequence is that it runs on every suite; `npm run simulate` is a thin layer
  that prints the report.
- **What it found on its first run:** the simulator returned *relative*
  `_links.next` URLs where Mollie returns absolute ones. The connector parses
  them with `new URL(href)`, which throws on a relative path, so pagination
  stopped after one page and delivered two of three payments — silently, with an
  unbalanced payout as the only symptom. An injected `fetch` would never have
  shown that; a real socket did.

## DEC-028 — Vendor assumptions are validated against published specifications {#dec-028}
- **Date:** 2026-08-21 · **Status:** DECIDED · **Decided by:** founder
- **Context:** every fixture in this repository was ultimately written by someone
  reading vendor documentation. A fixture written from the same reading as the
  code cannot contradict that reading — which is exactly how
  `LineItem.totalTaxSet`, a field that does not exist, survived 38 green contract
  tests, and how Mollie's four-decimal `periods` amounts stayed invisible while
  they would have voided every fee line in production.
- **Decided:** every provider assumption is checked in CI against the vendor's own
  machine-readable artefact. None of them needs an account:
  - **Mollie** — the official OpenAPI 3.1 spec (`github.com/mollie/openapi`),
    pinned by commit SHA. **Not vendored**: the repository has no LICENSE file,
    and an absent licence is not a permissive one (SRC-040).
  - **Shopify** — the public introspection proxy, which validates documents
    against the real schema and returns real cost figures (SRC-041).
  - **Exact Online** — the public REST resource index. There is **no**
    unauthenticated machine-readable contract; `$metadata` answers HTTP 200 with
    an HTML login page, so a status-code check would report success against a
    login form (SRC-042).
- **Pinned, never floating.** Mollie's spec received a commit on the day it was
  first used. Following `main` would mean today's build validates against
  something different from yesterday's without anyone having changed anything.
- **Fails, never degrades.** A failed fetch fails the build. A check that
  silently becomes "validated against nothing" is more dangerous than no check,
  because it reassures.
- **Three outcomes, not two.** A field declared in the schema passes. A field that
  appears only in the vendor's examples **warns** — it exists and we depend on it,
  but the vendor does not formally promise it (`settlementAmount` is exactly
  this). A field that appears nowhere **fails**: we invented it.

---

## DEC-029 — The refresh token lives in an `HttpOnly` cookie, and CSRF is answered with an origin check {#dec-029}
- **Date:** 2026-08-22 · **Status:** DECIDED · **Decided by:** founder
- **Context:** finding G-3. The refresh token sat in `localStorage` — a key with
  a lifetime measured in days, in a store any script on the page can read,
  including one that arrives through a dependency. One XSS and an attacker holds
  not a fifteen-minute session but the means to renew it indefinitely, after the
  user has closed the browser. The rotation and reuse-detection that already
  existed are good, but they detect theft *after* it happened.
- **Decided:** the token moves to a cookie with `HttpOnly; Secure;
  SameSite=Strict`, `Path=/api/auth`, and no `Domain`. It no longer appears in
  any response body. `apps/web` stores nothing at all.

### Why `Path=/api/auth` and not `/api/auth/refresh`
Tighter is better right up to the point where it breaks something. A `Set-Cookie`
only deletes a cookie on the **same path**, so a cookie scoped to the refresh
endpoint alone cannot be cleared by `/api/auth/logout`. `/api/auth` is the
smallest path both routes sit under. The cookie still travels with a handful of
auth calls and with nothing else in the API.

### Why no `Domain` attribute
Without it the cookie belongs to exactly the host that set it. With
`Domain=stroomlijn.ai` every subdomain would receive it — including the marketing
site and anything temporary anyone ever parks there.

### Why `__Secure-` and not `__Host-`
`__Host-` is the stronger prefix, and it requires `Path=/`. That is one
requirement too many: we want the narrow path. `__Secure-` enforces the part we
do want — the browser rejects the cookie if `Secure` is missing — and leaves the
path alone. Over plain HTTP (local development) the prefix is not allowed at all,
so the name falls back to the bare form; both names are read, so switching TLS on
does not log everyone out.

### CSRF: origin check, not double-submit
A cookie is sent automatically, which makes `/api/auth/refresh` reachable from
any page. The attacker cannot **read** the new access token — CORS stops that —
but they do not need to. Every refresh **rotates**: force one, and the legitimate
tab then presents a surrendered token, reuse-detection fires, and every session
that user has is revoked. Any website could log a Stroomlijn customer out.

Two defensible answers:

| | Double-submit token | Origin check |
|---|---|---|
| New secret to manage | yes | no |
| Requires a JS-readable cookie | **yes** | no |
| Reuses something already deployed | no | `STROOMLIJN_CORS_ORIGINS` |
| Extra plumbing through the desktop shell | yes | no |

**Chosen: the origin check.** A double-submit token needs a second cookie that
JavaScript *can* read, which is the exact category of value this decision is
removing. The origin allowlist already exists, is already enforced as non-loopback
in production, and is already correct in every environment.

The endpoint requires an `Origin` header on the allowlist and rejects the request
otherwise — including when the header is absent. That last part is the half the
CORS layer does not cover: `app.ts` deliberately lets a request with no `Origin`
through, because that is server-to-server traffic and falls outside the CORS
model. For this endpoint there is no such caller — the credential is a browser
cookie — so the rule is stricter here than it is anywhere else in the API.

`SameSite=Strict` does much the same work. That is not a reason to pick one: the
cookie attribute depends on the browser honouring it, the origin check is enforced
by the server. Two locks of different make.

### What this costs
`hasStoredSession()` is gone: the client can no longer tell whether a session
exists, which is the point of `HttpOnly`. The dashboard now always starts in its
restoring state and asks the server — one POST that returns a session or a 401.
An anonymous visitor sees the loading state for the length of one request instead
of the login screen immediately. That is the whole price.

### The desktop shell
Inherits it and stores nothing. The shell loads the real origin
(`WebviewUrl::External`), so the WebView is a browser and the cookie behaves
exactly as it does in one. That the shell *cannot* store anything is checked
structurally by `scripts/desktop-guard.mjs`: no storage plugin in `Cargo.toml`,
no storage permission in `capabilities/`, `withGlobalTauri` and `assetProtocol`
both off. Absence of behaviour cannot be shown by sampling; absence of an API can.

### Breaking change
`/api/auth/register`, `/api/auth/login`, `/api/auth/login/totp` and
`/api/auth/refresh` no longer return `refreshToken` in the body, and
`/api/auth/refresh` no longer accepts one. Keeping a body fallback would have
left the original vulnerability reachable by any client that chose it. There are
no customers, so the cost of the break is zero today and would not stay that way.

---

## Decisions still OPEN

| ID | Question | Blocks | Owner |
|---|---|---|---|
| DEC-009 | Shopify public app (review required) or custom app per merchant? | Shopify connector design | founder |
| DEC-010 | Hosting provider and data residency; who is the processor? | DPA, GDPR record, deployment | founder |
| DEC-011 | Legal entity: B.V. now, or sole trader until revenue? | DPA signing, liability | founder |
| DEC-012 | Direct sales or accountant channel first? | Entire GTM | founder |
