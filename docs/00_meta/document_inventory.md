---
title: Document Inventory
status: active
owner: documentation
last_updated: 2026-08-11
source_of_truth: true
---

# Document Inventory

Every pre-existing artefact found in the repository on 2026-08-11, what it
contained, how much it can be trusted, and what happened to it.

## Method

Scanned: all Markdown, PDF, SQL, YAML, TypeScript, TSX and HTML outside
`node_modules/` and `vendor/n8n/`. Git history read (14 commits, single `main`
branch). PDFs text-extracted with `pdfplumber`. Claims cross-checked against the
code that was supposed to implement them.

## Source documents

| # | Document | Date | Type | Topic | Reliability | Canonical? | Action |
|---|---|---|---|---|---|---|---|
| D-01 | `Bedrijfsplan_Stroomlijn_AI.pdf` | 2026-07 | PDF, 25 pp | Full business plan, agency model | **Low** — superseded product, unsourced market maths | No | Deleted (in git @ `b798708`) |
| D-02 | `Managementsamenvatting.pdf` | 2026-08-10 | PDF, 20 pp | Narrative business plan | **Low–Medium** — newer, but repeats D-01's errors and adds a contradictory company count | No | **Kept in `99_archive/`** — not in git |
| D-03 | `stroomlijn_ai_production_ready_agent_roadmap.md` | 2026-08-11 | MD, 39 KB | Engineering plan for the Shopify wedge | **High** — most current, internally consistent, correctly cautious | Partly — sourced into `03_*`, `04_*`, `06_*` | **Kept in `99_archive/`** — not in git |
| D-04 | `GO_TO_MARKET_AUDIT.md` | 2026-08-06 | MD, 58 KB | Code-verified gap & profitability audit | **High** for its date — explicitly verification-based | No — largely overtaken by 5 days of commits | Deleted (in git) |
| D-05 | `Stroomlijn-platform-strategisch-advies.md` | 2026-08-05 | MD, 29 KB | Platform review, connector priorities | Medium — predates the engine and billing work | No | Deleted (in git) |
| D-06 | `MIGRATION_REPORT.md` | 2026-08-06 | MD, 50 KB | Architecture + env vars + test results | Medium–High, partly stale | No — content split into `04_technical/` | Deleted (in git) |
| D-07 | `NAAR_PRODUCTIE.md` | 2026-08-09 | MD, 10 KB | Production runbook | High — operationally accurate | No — became `08_operations/implementation.md` | Deleted (in git) |
| D-08 | `CONNECTOREN_ONDERZOEK.md` | 2026-08-09 | MD, 10 KB | e-Boekhouden + SnelStart API research | High | No — split into `05_integrations/` | Deleted (in git) |
| D-09 | `WORKFLOW_ENGINE.md` | 2026-08-08 | MD, 10 KB | Engine choice and migration | High | No — became `04_technical/architecture.md` §Engines | Deleted (in git) |
| D-10 | `docs/README.md` | 2026-08-09 | MD, 5 KB | Repo readme | High | No | Deleted (in git) |
| D-11 | `stroomlijn-ai-enterprise-architecture.pdf` | 2026-07-04 | PDF, 3 pp | Early architecture sketch | **Very low** — superseded | No | Deleted (in git) |

**Recovery:** every deleted file is retrievable with
`git show b798708:<path>`. D-02 and D-03 were never committed, so they are
preserved in `99_archive/` instead of deleted.

## Code and configuration read as primary evidence

Where documents and code disagreed, **code won**. These were treated as fact:

| Artefact | What it establishes |
|---|---|
| `infra/db/migrations/001–005*.sql` | 23 tables, RLS policies, money as integer cents, plan prices |
| `packages/connectors/src/*` | Exactly 7 connectors exist; **no Shopify** |
| `packages/connectors/src/oauth2.ts` | Only 2 OAuth2 providers: `moneybird`, `exactonline` |
| `apps/server/src/routes/*` | Live API surface |
| `apps/server/src/engine/*` | Two engines behind one port; default is `n8n` |
| `apps/server/src/oauth/outbound.ts` | Host allowlist — the anti-SSRF boundary |
| `.github/workflows/ci.yml` | Secrets gate, typecheck, tests, RLS verification, image build |
| `stroomlijn-website/*.html` | Prices actually published: €750 / €1,500 / €2,500 |
| `git log` | 14 commits; work between 2026-08-06 and 2026-08-11 closed most D-04 blockers |

## Conflicts found

Detailed in [audit.md](audit.md); summarised here for traceability.

| ID | Conflict | Documents | Resolution |
|---|---|---|---|
| CF-01 | Product is a Shopify reconciliation tool **vs.** a generic automation platform | D-03 vs. code + D-04/D-05 | DEC-001: platform = foundation, Shopify = first vertical |
| CF-02 | Prices €3,500–15,000 projects **vs.** €249/€649/€1,499 **vs.** €750/€1,500/€2,500 | D-01/D-02 vs. D-04 vs. code + site | Code + site win (newest, and they agree) → DEC-002 |
| CF-03 | NL business count: 1.1M **vs.** 1.5M **vs.** CBS's actual figures | D-01 vs. D-02 vs. CBS | Both wrong as used; see [market_analysis.md](../02_strategy/market_analysis.md) |
| CF-04 | ICP "all NL SME, 5–100 staff, 6 sectors" **vs.** "Shopify+Mollie+Exact webshops" | D-01/D-02 vs. D-03 | Narrow wins → [icp.md](../02_strategy/icp.md) |
| CF-05 | "Break-even month 9, €165k year 1" **vs.** zero customers and no live product | D-01/D-02 vs. reality | Forecast reclassified as ASSUMPTION |
| CF-06 | D-04 lists email/2FA/CI/backups as missing | D-04 vs. code | All shipped since; D-04 is stale |
| CF-07 | "EU AI Act phased 2025–2027" | D-01/D-02 vs. AI Act Omnibus | Outdated; see [eu_ai_act.md](../07_security_compliance/eu_ai_act.md) |

## Migration delta — 2026-08-12

The 2026-08-11 migration replaced the "AI automation agency" concept with the
Shopify→Mollie→Exact reconciliation wedge and did so well. This second pass is a
**delta migration**, not a repeat: it keeps what is already evidence-backed and
changes only what the revised strategic direction and new external research
require.

**What the revised direction changes.** The architecture becomes explicitly
provider-agnostic (commerce × PSP × accounting), the wedge becomes customer
configuration #1 rather than the permanent market boundary, and the MVP stays
frozen to one combination until evidence justifies expansion:

```text
Architecture = broad
MVP          = narrow
Roadmap      = evidence-driven
```

**What the research changes.** [RF-01](research_plan.md#rf-01) sizes the wedge
at ~70–440 businesses, which bounds every revenue document.
[RF-02](research_plan.md#rf-02) introduces A2X at $29–79/month as the price
anchor. [RF-03](research_plan.md#rf-03) casts doubt on the load-bearing matching
assumption. [RF-04](research_plan.md#rf-04) hardens the n8n exposure.

Status vocabulary:

```text
KEEP      correct and evidence-backed; no change needed
AMEND     largely correct; specific claims must change
REBUILD   structurally wrong for the revised strategy; rewrite
CREATE    required by the revised strategy and does not exist
ARCHIVE   historical value only
```

### 00_meta (10 docs → 15)

| Document | Status | Change required |
|---|---|---|
| `current_state.md` | AMEND | Add provider-agnostic framing; bound revenue claims by RF-01; add OQ-P0-SHOPIFY-MOLLIE-REFERENCE to P0; reclassify connectors per CON-06 |
| `audit.md` | KEEP | Findings stand. CRIT-03 is now answered by RF-01; add the cross-reference |
| `assumptions.md` | AMEND | ASM-002 gains the A2X anchor; ASM-007 raised per RF-04; ASM-009 threshold reconciled per CON-01; add ASM-013 (pain generalises across combinations) |
| `open_questions.md` | AMEND | Add OQ-P0-SHOPIFY-MOLLIE-REFERENCE as P0; OQ-P2-004 resolved by CON-06 vocabulary |
| `decisions.md` | AMEND | DEC-002 reclassified as a pricing hypothesis (CON-04); add DEC-006 (provider-agnostic architecture, frozen MVP) |
| `sources.md` | KEEP | SRC-015–025 appended 2026-08-12 |
| `document_inventory.md` | AMEND | This section |
| `documentation_audit_report.md` | ARCHIVE | Superseded by `documentation_migration_report.md` |
| `changelog.md` | AMEND | Record the 2026-08-12 pass |
| `glossary.md` | AMEND | Add: canonical model, connector abstraction, expansion asset, exception, guarded execution |
| `contradictions.md` | **CREATED** | 8 contradictions, 4 BLOCKING |
| `research_plan.md` | **CREATED** | 6 findings, 10 open items |
| `risk_register.md` | **CREATED** | 11 categories, 24 risks |
| `source_of_truth.md` | CREATE | Subject → canonical document map |
| `product_technical_gap.md` | CREATE | Capability × BUILT/WORKING/TESTED/PRODUCTION-READY |

### 01_company (4 → 5)

| Document | Status | Change required |
|---|---|---|
| `company_overview.md` | AMEND | Reposition to the reconciliation and controlled-execution layer |
| `mission_vision.md` | KEEP | Already appropriately restrained |
| `business_model.md` | REBUILD | Recurring software core; implementation optional; accountant portfolio and enterprise as future, evidence-gated |
| `legal_structure.md` | AMEND | Separate legal readiness from the critical path per CON-02 |
| `investor_thesis.md` | CREATE | Investor memo, not a pitch deck. Must include what kills the thesis |

### 02_strategy (8 → 11)

| Document | Status | Change required |
|---|---|---|
| `positioning.md` | REBUILD | Current product / current wedge / strategic direction / long-term vision as four separate sections |
| `icp.md` | AMEND | Add RF-01's bottom-up derivation and the honest size range |
| `market_analysis.md` | REBUILD | Replace the TAM assertion with RF-01, weaknesses visible |
| `pricing.md` | REBUILD | A2X anchor, incumbent anchor, manual-alternative cost; all prices as falsifiable hypotheses |
| `competitive_analysis.md` | REBUILD | Full competitor set with the required 14-field schema and VERIFIED/INFERRED/HYPOTHESIZED/UNKNOWN grading. A2X mandatory |
| `go_to_market.md` | AMEND | Gate thresholds aligned to CON-01 |
| `growth_strategy.md` | AMEND | Bound by founder capacity |
| `business_plan.md` | AMEND | Match-rate language aligned to CON-01 |
| `validation_plan.md` | CREATE | Hypotheses A–F with evidence, confidence, test, success/failure thresholds, decision — plus **kill criteria** |
| `scale_strategy.md` | CREATE | What would have to be true for €10M / €50M / €100M ARR. Conditions, never forecasts |
| `positioning_history.md` | CREATE (optional) | Why the agency model was abandoned — decision evolution |

### 03_product (9), 04_technical (11), 06_ai (7)

| Document | Status | Change required |
|---|---|---|
| `product_strategy.md` | AMEND | Phase 6 gate aligned to CON-01 |
| `product_requirements.md` | AMEND | Mark each stage of Observe→Quantify→Simulate→Approve→Automate→Monitor as existing / partial / planned / unvalidated |
| `04_technical/architecture.md` | REBUILD | Provider-agnostic target architecture; state explicitly that **a new connector must not require a new reconciliation engine** |
| `04_technical/*` (10 others) | KEEP | Accurate. Security and multi-tenancy foundations are genuinely good — do not "improve" them |
| `06_ai/evaluation.md` | KEEP | Already holds the correct three-band framework; it becomes canonical for CON-01 |
| `06_ai/*` (6 others) | KEEP | Deterministic-vs-AI split is correct and credible |
| Other `03_product/*` | KEEP | — |

### 05_integrations (6)

| Document | Status | Change required |
|---|---|---|
| `README.md` | AMEND | Introduce the connector status vocabulary from CON-06 |
| `shopify.md` | AMEND | Add OQ-P0-SHOPIFY-MOLLIE-REFERENCE; the crux question it already raises is now a P0 research item |
| `mollie.md` | AMEND | Add SRC-015/016; add Mollie's own reconciliation direction as platform risk |
| `exact_online.md` | AMEND | Confirm rate limits (SRC-025); add the base-vs-Premium edition question |
| `peppol.md` | AMEND | Reclassify as regulatory monitoring with a Q4 2026 review date (CON-08) |
| `stripe.md` | KEEP | — |

### 07_security_compliance (6), 08_operations (6)

| Document | Status | Change required |
|---|---|---|
| `eu_ai_act.md` | AMEND | Omnibus in force 2026-07-27; Article 50 applies now; watermarking 2026-12-02 (SRC-024) |
| All others | KEEP | Threat model, GDPR, retention, incident response, SLA and onboarding are accurate |

### 09_finance (6 → 8)

| Document | Status | Change required |
|---|---|---|
| `financial_model.md` | REBUILD | Three scenarios (solo bootstrap / scalable SaaS / extreme upside, explicitly labelled NOT BASE CASE). Top line bounded by RF-01 |
| `revenue_model.md` | REBUILD | Recurring software core |
| `unit_economics.md` | AMEND | CAC, CAC payback, churn and gross margin must be derived, not asserted |
| `scenarios.md` | REBUILD | Real scenarios with independent cost behaviour, not ±30% on the top line |
| `cashflow.md`, `funding.md` | AMEND | Follow the rebuilt model |
| `founder_capacity.md` | CREATE | Weekly hours across product / sales / research / support / ops / admin / documentation, and what gets dropped |
| `arr_model_3m.md` | CREATE | The €3M ARR = €250k MRR model, with the RF-01 feasibility check stated plainly |

### 10_sales_marketing (6 → 7), 11_roadmap (5)

| Document | Status | Change required |
|---|---|---|
| `website.md` | REBUILD | Messaging hierarchy: pain → proof → how it works → supported systems → exceptions → approval → result. Lead with the financial problem, not AI |
| `messaging.md` | REBUILD | Remove AI-forward framing from the primary sales page |
| `accountant_strategy.md` | CREATE | Option, not plan. Needs, workflow, economics, channel conflict, product requirements |
| Other `10_*` | AMEND | Follow positioning |
| `master_roadmap.md` | REBUILD | Parallel tracks per CON-02; three-outcome G2 per CON-01 |
| `product_roadmap.md` | REBUILD | Phases 0–7 from the revised direction |
| `technical_roadmap.md` | AMEND | Canonical model and connector abstraction as first-class items |
| `go_to_market_roadmap.md`, `milestones.md` | AMEND | Gate alignment |

### Root

| File | Status | Change required |
|---|---|---|
| `AGENTS.md` | AMEND | Must lead with the provider-agnostic principle and the frozen MVP, so a coding agent does not build connectors |

### Summary

```text
86 documents inventoried
 3 created 2026-08-12 (contradictions, research_plan, risk_register)
11 to create
19 to rebuild
34 to amend
32 to keep unchanged
 1 to archive
```

**The pass is not complete.** Phase 1 produced the meta layer and the research.
Phase 2 rebuilds strategy, product, technical, finance, roadmap and GTM, then
runs the cross-document consistency audit and writes
`documentation_migration_report.md`.

## Gaps — subjects with no source document at all

These were written from scratch, from code and external research:

threat model · data retention · incident response · DPA / processor mapping ·
subprocessor register · unit economics per customer · SLA definition · support
process · KPI framework · assumption register · decision log · Shopify /
Stripe / Peppol integration specs · AI guardrails and evaluation · disaster
recovery targets.
