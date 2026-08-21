---
title: Documentation Audit Report
status: active
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Documentation Audit Report

**Date:** 2026-08-11 · **Scope:** all Stroomlijn AI documentation, code and
external claims · **Method:** repository scan → document inventory → claim
classification → external verification → conflict detection → domain audits →
canonical rebuild → consistency check.

---

## Executive summary

Eleven documents describing three different companies were replaced by one
knowledge base describing the company that actually exists.

The central discovery is not a documentation problem. It is this:

> **The product being sold and the product that was built are different products,
> and nobody had written that down.**

The Aug 11 engineering roadmap and the founder brief define the first release as
Shopify → Mollie → Exact Online reconciliation. Searching ~57,000 lines of code
for `shopify`, `reconcil`, `matching` or `canonicaltransaction` returns **zero
results**. What exists is a generic workflow-automation platform with seven
connectors, none of which is Shopify.

This is now resolved as DEC-001 — the platform is the foundation, the
reconciliation wedge is the first vertical — and the gap is quantified: roughly
two-thirds of the wedge is new build, and the remaining third (multi-tenancy,
the token vault, webhooks, billing, observability) is genuinely good and should
not be rewritten.

The second discovery is a legal one. The n8n Sustainable Use Licence forbids
"hosting n8n and charging people money to access it". Every workflow currently
defaults to the n8n engine. **This blocks the first invoice** and needs a lawyer,
not an engineer's reading.

The third is arithmetic. With zero customers and zero revenue, the archived
financial model forecast €865k of year-3 revenue using agency line items that are
no longer the business, with no churn assumption, no CAC derivation, and a market
size that counted 1.2 million one-person businesses as addressable.

---

## Documents created

**86 files** across 13 domains, plus `/AGENTS.md` at the repository root.

| Domain | Files | Notable |
|---|---|---|
| `00_meta` | 10 | current_state, decisions, assumptions, open_questions, audit, sources, inventory, glossary, changelog, this report |
| `01_company` | 4 | overview, mission, business model, legal structure |
| `02_strategy` | 8 | market analysis (rebuilt bottom-up), ICP, positioning, pricing, competitors, GTM, growth, plan summary |
| `03_product` | 9 | requirements, strategy, vision, personas, flows, workflows, approval queue, ROI engine, feature-spec template |
| `04_technical` | 11 | architecture + gap analysis, stack, database, API, auth, authz, multi-tenancy, security, observability, infrastructure, DR |
| `05_integrations` | 6 | Shopify, Mollie, Exact, Stripe, Peppol, overview |
| `06_ai` | 7 | AI architecture, guardrails, model strategy, HITL, evaluation, prompts, agent architecture |
| `07_security_compliance` | 7 | GDPR, EU AI Act, threat model, incident response, access control, data processing, retention |
| `08_operations` | 6 | implementation runbook, onboarding, support, SLA, monitoring, incident management |
| `09_finance` | 6 | financial model, unit economics, revenue, cashflow, scenarios, funding |
| `10_sales_marketing` | 6 | sales process, outbound, messaging, website, content, partnerships |
| `11_roadmap` | 5 | master, product, technical, GTM roadmaps, milestones |
| `99_archive` | 2 | two files preserved because they are not in git |

## Documents archived and deleted

**Deleted** (recoverable with `git show b798708:<path>`): `Bedrijfsplan_Stroomlijn_AI.pdf`,
`Managementsamenvatting.pdf`\*, `GO_TO_MARKET_AUDIT.md`,
`Stroomlijn-platform-strategisch-advies.md`, `MIGRATION_REPORT.md`,
`NAAR_PRODUCTIE.md`, `CONNECTOREN_ONDERZOEK.md`, `WORKFLOW_ENGINE.md`,
`docs/README.md`, `stroomlijn-ai-enterprise-architecture.pdf`.

**Preserved in `99_archive/`** — `Managementsamenvatting.pdf` and
`stroomlijn_ai_production_ready_agent_roadmap.md`. These two were **never
committed to git**, so deleting them would have been irreversible. The second is
the most current strategy document in the project. This deviates from the
instruction to delete everything, deliberately.

## Research performed

**14 sources registered**, prioritising primary documentation: CBS (AI adoption,
business counts), Shopify developer docs (rate limits, GraphQL migration), Mollie
docs (rate limiting, settlements/payouts API), Exact Online support (API limits),
European Commission AI Act service desk + legal analysis (Omnibus deferral), ViDA
directive, Tweede Kamer (Dutch e-invoicing position), n8n licence, BuiltWith-based
trade reporting (Shopify share), Exact Online App Store listings (competitors).

**Six previously-cited claims could not be verified** and are marked as such: the
"€230bn AI contribution to the Dutch economy", the "$35.5bn → $66bn/$74bn digital
transformation market" (two contradictory versions of the same claim), the "71.6%
of non-users" figure, the "150,000–200,000 SAM", and the quantified ROI claims
("errors down 90%+", "5–20 hours/week").

---

## Major discoveries

1. **The wedge and the codebase are different products.** No Shopify connector, no
   canonical transaction model, no matching engine, no exception taxonomy, no
   policy engine, no financial approval. Roughly two-thirds new build.

2. **n8n licence exposure blocks the first invoice.** The licence forbids hosting
   n8n and charging for access; `workflows.engine` defaults to `n8n`. The
   repository's "it's an internal tool" reasoning is a legal position, not a
   technical fact.

3. **The addressable market is plausibly in the hundreds, not the hundreds of
   thousands.** A bottom-up estimate of businesses running Shopify **and** Mollie
   **and** Exact Online lands at ~60–300. This is not a disaster — it makes direct
   sales viable and content marketing pointless — but it caps the base case at
   roughly €300–700k ARR and makes expansion to a second system combination a
   strategic requirement rather than an option.

4. **The wedge market already has incumbents that no document mentioned.** The
   Exact Online App Store lists a Mollie reconciliation module and Shopify
   integrations; xCore charges ~€100 one-off for the same job. The positioning
   "we connect Shopify to Dutch bookkeeping" is occupied. The defensible claim is
   narrower: exception handling with explained, auditable, human-approved
   resolution.

5. **Exact Online's rate limit is the binding constraint on the whole product.**
   60 calls/minute and 5,000/day *per administration*. A 12-month backfill of
   18,000 orders is ~72,000 calls — over 14 days at the cap. This makes the
   promised "first automation within 30 days" and any "ten-minute onboarding"
   target unachievable, and it must be designed and sold around.

6. **Compliance claims are wrong in a checkable way.** The EU AI Act's high-risk
   obligations were *deferred* to 2027-12-02, not accelerated; Article 50
   transparency has applied since 2026-08-02. There is **no Dutch B2B e-invoicing
   mandate** — ViDA cross-border reporting starts 2030-07-01. Trade articles
   claiming a 2026/2027 Dutch obligation appear to describe Belgium.

7. **Five days of commits closed almost every blocker in the Aug 6 audit.** Email,
   2FA, CI, backups, scheduler, team UI, templates, billing and the visual editor
   all shipped. The documentation had not caught up, which is how a stale audit
   becomes a misleading one.

8. **The ROI number is a guess multiplied by a count.** `minutes_saved_per_run` is
   typed in by the tenant; the dashboard reports the product to three significant
   figures without labelling it an estimate.

---

## Contradictions found

| Conflict | Resolution |
|---|---|
| Shopify reconciliation product vs. generic automation platform | DEC-001 |
| €3,500–15,000 projects vs. €249/€649/€1,499 vs. €750/€1,500/€2,500 | Code + website win → DEC-002 |
| NL business count: 1.1M vs. 1.5M vs. CBS's 423,655 with 2–250 staff | All previous uses rejected; rebuilt bottom-up |
| ICP "all NL SMEs, 6 sectors" vs. "Shopify+Mollie+Exact webshops" | Narrow wins |
| "Break-even month 9, €165k year 1" vs. zero customers | Reclassified as assumption |
| Aug 6 audit's blocker list vs. shipped code | Audit was stale; verified against code |
| "EU AI Act phased 2025–2027" vs. the Omnibus deferral | Corrected |
| Marketing claims vs. zero measurements | Flagged for removal before deployment |

---

## Risks

**Business** — nobody has ever been asked to pay (ASM-002) · market plausibly a
few hundred businesses · incumbents already occupy the positioning at 1/100th the
price · solo-founder capacity against a plan requiring agency + SaaS + new
vertical simultaneously · a platform vendor (Exact, Shopify) could close the wedge.

**Technical** — two-thirds of the wedge unbuilt · no queue, so execution is lost
if the process dies mid-run · no `Money` type before financial code depends on one
· DNS rebinding not prevented by the hostname allowlist · no dependency scanning ·
approvals never expire · master key exists in one place.

**Financial** — every figure is an assumption · no churn basis, so LTV is not
calculable · the optimistic scenario exceeds the estimated market · implementation
fees are agency revenue that could quietly become the business.

**Compliance** — no legal entity, so no signable DPA · no privacy policy, record
of processing, subprocessor list or retention policy · unsubstantiated compliance
and performance claims on a site about to be published · n8n licence unresolved.

---

## Missing information

The market intersection (OQ-P0-002) · whether the problem is acute (ASM-001) ·
whether anyone pays €750 (ASM-002) · the real match rate on real data (ASM-009) ·
onboarding and support hours (ASM-010) · what the incumbents actually fail at
(OQ-P1-005) · real infrastructure and AI cost per customer · the Exact App Store
listing requirements · the answer to the n8n licence question.

**Every one of these is cheap to obtain and none requires writing code.**

---

## Founder decisions required

| # | Decision | Blocks |
|---|---|---|
| DEC-008 | n8n: commercial licence, full migration, or written confirmation | First invoice |
| DEC-009 | Shopify public app or custom app per merchant | Connector design |
| DEC-010 | Hosting provider and data residency | DPA, deployment |
| DEC-011 | B.V. now or sole trader | Contracting, liability |
| DEC-012 | Direct sales or accountant channel first | Entire GTM |
| — | How many months can you work unpaid? | The real deadline for everything above |

---

## The ten most important next actions, by impact

1. **Do ten discovery interviews.** Two weeks, no code, no company. It determines
   whether anything else on this list matters. Gate: ≥5 of 10 recognise the pain.
2. **Get one merchant's Shopify + Mollie export and test the matching rules in a
   spreadsheet.** One to two days. Can invalidate months of engineering (ASM-009).
3. **Resolve the n8n licence.** A few hundred euros of legal time removes the
   blocker on your first invoice.
4. **Trial the incumbent App Store modules** on a real Exact administration. Watch
   what a payout containing a cross-period refund does to them. That specific
   failure is either your business or the end of the thesis.
5. **Remove the unsubstantiated claims from the website** before it is deployed —
   "AVG & EU AI Act: geregeld", "errors down 90%+", the three fictional case studies.
6. **Perform a backup restore, including decrypting a customer OAuth token.** Under
   a day. Turns RPO/RTO from claims into facts.
7. **Put the master key in a password manager with emergency access, and on paper.**
   An hour. Prevents an unrecoverable outcome.
8. **Add dependency scanning to CI.** Thirty minutes. Highest security value per
   minute available.
9. **Decide the legal entity and get a DPA template drafted.** Without it, the first
   pilot is a GDPR breach on day one.
10. **Put every new workflow on `StroomlijnEngine`.** Free on greenfield work,
    and it removes the licence question from the critical path.

**Note the shape of this list.** Nine of ten items require no product engineering,
and the two most valuable cost two weeks and two days respectively. The most
expensive available mistake right now is building the Shopify connector before
item 1 is done.

---

## Quality gates

| Gate | Status |
|---|---|
| 1 — Inventory | **Pass.** 11 documents, ~57k LOC, 23 tables, git history, website |
| 2 — Research | **Pass.** 14 sources; 6 claims marked unverifiable |
| 3 — Conflicts | **Pass.** 8 identified; 7 resolved, 1 escalated as DEC-008 |
| 4 — Canonicalisation | **Pass.** One source of truth per topic; prices only in `pricing.md` |
| 5 — Completeness | **Pass.** 13 domains; 15 previously undocumented subjects written |
| 6 — Financial consistency | **Pass.** Model rebuilt and arithmetic verified; all inputs labelled |
| 7 — Technical consistency | **Pass.** Gap analysis maps every requirement to built/not-built |
| 8 — Security | **Pass.** Threat model with 17 threats, owners and mitigations |
| 9 — Compliance | **Pass.** GDPR, AI Act and e-invoicing researched and corrected |
| 10 — Agent readiness | **Pass.** 183 internal links resolve; all DEC/ASM/OQ/SRC references intact; five-file onboarding path ≈30 minutes |

## Honest limitations of this audit

- **No customer, market or pricing claim could be validated.** There are no
  customers to validate against. The audit improved the *labelling* of these
  claims, not their truth.
- **The market estimate contains three unsourced multipliers.** It is a research
  plan, not a market size.
- **Legal conclusions are engineering readings.** The n8n licence, the AI Act
  Annex III assessment and the GDPR analysis all need a lawyer.
- **Competitor weaknesses are hypotheses.** Nothing was trialled (OQ-P1-005).
- **Code was read, not run.** Test counts and CI configuration are from source;
  the suite was not executed in this session.
