---
title: Current State
status: active
owner: founder
last_updated: 2026-09-27
source_of_truth: true
read_time: 2 minutes
---

# Current State — Stroomlijn AI

> **This is the entry point.** If you read one document, read this one.
> It is deliberately short. Every claim here links to a canonical document.
> If this document and another document disagree, **this one is wrong** and must be updated.

---

## PROJECT

Stroomlijn AI — a Dutch B2B SaaS that automates financial back-office work for
NL SMEs. Pre-incorporation (`B.V. i.o.`), solo founder, **zero customers, zero revenue**
as of 2026-08-11.

## CURRENT PHASE

**Pre-revenue, pre-launch, pre-deployment.** The platform is built and tested but
**nothing is running in production** and **no customer has ever used it**.

> **No customer has ever logged in. No real transaction has ever been processed.
> Nothing is deployed. There is no legal entity. Zero of the ten G0 discovery
> interviews have happened.**
>
> Those five sentences survive every green CI run, every finished screen and
> every installable icon. Nothing below changes any of them.

| Dimension | State |
|---|---|
| Code | **77,096 lines**, counted 2026-08-22 with `git ls-files`, not estimated: 43,931 application source (`apps/*/src`, `packages/*/src`) · 19,587 tests · 7,227 scripts and the simulator · 2,546 SQL migrations · 3,620 website · 185 Rust in the desktop shell. The figure read `~38,500` until this count; it had not been re-derived in ten phases. **1145 test cases across 65 files — all passing, 0 skipped** (read from `.vitest-count.json`, never typed; this figure has been wrong five times, most recently in the platform README — and since 2026-08-21 `npm test` derives its own exit code from that measurement, so a run that skipped a quarter of the suite can no longer report success). Six npm workspaces, of which **five run `typecheck`** — the desktop shell is Rust and is checked by `cargo test` and `cargo audit` instead. Executed against a real **PostgreSQL 18.4** with the application connecting as the non-superuser role `stroomlijn_cp`, so RLS is genuinely enforced rather than merely present. Re-verified 2026-08-13, see [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) |
| Source control and CI | Private GitHub repository since 2026-09-27. CI runs on GitHub on every PR and push to `main`; tagged releases publish images and installers. **Nothing deploys.** See [ci_cd.md](../08_operations/ci_cd.md) |
| Production environment | **Does not exist.** No server, no DNS for `app.stroomlijn.ai` |
| Marketing site | Built (7 pages), **not deployed** |
| Customers | **0** |
| Revenue | **€0** |
| Legal entity | Not yet incorporated |

## CURRENT PRODUCT

Two things exist, and they are not the same thing:

1. **What is built** — a generic multi-tenant workflow-automation platform
   (Control Plane + dashboard + own workflow engine + visual editor
   + template deploy + Stripe billing). Connectors: Moneybird, Exact Online,
   e-Boekhouden, SnelStart, Mollie, KVK, VIES.
2. **What is being sold first** — Shopify → Mollie → Exact Online financial
   reconciliation with exception handling and human approval.

**They now meet.** Since 2026-08-12 the **domain core** exists and is tested —
canonical transaction model, matching engine, exception taxonomy, policy and
guarded execution, in `packages/finance/` plus migrations 006/007.

**The wiring is now built too.** Phase 5 and 5.2 closed it: Mollie→canonical
ingestion (`mollieSettlements.ts` + `finance/sync.ts`), the repository layer
(`repositories/finance.ts`, `repositories/integration.ts`), the routes
(`routes/reconciliation.ts`, `routes/reconciliationSetup.ts`), the approval-queue
UI (`views/Approvals.tsx`, `views/Exceptions.tsx`, `views/ReconciliationSetup.tsx`),
and a PostgreSQL `SKIP LOCKED` job queue with lease reclaim (migration 009,
`finance/worker.ts`, `finance/scheduler.ts`). The Exception → Action bridge is
complete and covered by 52 dedicated tests.

**One design system, and since 2026-08-19 it is enforced rather than intended.**
The dashboard and the marketing site used to look like two products: graphite,
square and self-hosted on one side, blue-black, rounded and CDN-served on the
other. Phase 9 removed the seam by making the dashboard the site's ink
([DEC-020](decisions.md#dec-020)); Phase 10 reversed that material half, because
this surface is a workbench somebody reads tables in for an hour every morning
and light builds hierarchy with air where dark needs weight
([DEC-022](decisions.md#dec-022)). **What the dashboard is today: light.**
`--surface-0` is `#f5f5f7`, `--text-1` is `#1d1d1f`, `--accent` is `#007aff`,
cards are 16 px and controls 10 px. What still crosses both surfaces is the pair
of self-hosted typefaces ([DEC-021](decisions.md#dec-021)), the motion curve, the
brand mark, and the rule that colour only ever carries meaning. Two CI guards
(`npm run style:check`, `npm run design:drift`) keep the shared values shared and
print the five deliberate divergences on every run. Reference:
[design_system.md](../03_product/design_system.md).

**The dashboard is installable, and that is an icon and a shell — not a
customer.** Since 2026-08-20 `apps/web` ships a manifest, an icon set derived
from the site's mark, and a hand-written service worker that never caches a
single `/api` response ([DEC-023](decisions.md#dec-023)). Opening
`app.stroomlijn.ai/` without a session now shows a homescreen — one sentence,
three doors and the service status — instead of a password field
([DEC-024](decisions.md#dec-024)). Nobody has installed it, because there is
nothing deployed to install it from.

**What is still genuinely missing:** the **Shopify connector**, and a **live run**.
**Nothing has processed a real transaction.** See
[reconciliation_engine.md](../04_technical/reconciliation_engine.md) §7,
[DEC-001](decisions.md) for how the split is resolved, and
[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) for the
assertion checklist that gates the first supervised run.

## CURRENT ICP

**FOUNDER DECISION (DEC-001):** Dutch Shopify webshops that take payments via
Mollie and keep their books in Exact Online.

- Indicative size: €1M–€10M revenue — **ASSUMPTION, not validated** (ASM-004)
- Number of businesses matching all three criteria: **UNKNOWN** (OQ-P0-002)
- Everything about willingness to pay: **UNVALIDATED** (HYP-001)

Earlier documents describe a much wider ICP (all NL SMEs, 5–100 employees,
6+ sectors). That is **DEPRECATED** — see [icp.md](../02_strategy/icp.md).

## CURRENT VALUE PROPOSITION

> Your Shopify orders, Mollie payouts and Exact bookkeeping are reconciled
> automatically. What matches is booked. What doesn't lands in one approval
> queue with an explanation. Every action is auditable.

**Status: UNVALIDATED.** No customer has confirmed this is worth paying for.

## CURRENT BUSINESS MODEL

Subscription, priced per **order** (not per "execution" — ASM-012).

| Plan | €/month excl. VAT | Included orders/month |
|---|---|---|
| Start | €99 | 1,000 |
| Groei | €199 | 5,000 |
| Schaal | €399 | 20,000, multi-PSP |

Optional assisted onboarding €250 one-off, refunded on 30-day cancellation.
Annual billing: 2 months free.

**These are HYPOTHESES.** No customer has paid any of them. The falsification
test is fixed in [pricing_strategy.md](../02_strategy/pricing_strategy.md) §7 and
must run during G0.

> **DEC-002 (€750 / €1,500 / €2,500) is RETIRED.** Products doing the same
> headline job — ZioSync, xCore, Combidesk — sell for **€9.95–€65/month**
> (SRC-026, SRC-027), and the hard bookkeeping cost being displaced is
> **€228–€585/month** (SRC-033). €750 sat above the value it removed. See
> [pricing_decisions.md](pricing_decisions.md).

Canonical: [pricing_strategy.md](../02_strategy/pricing_strategy.md).

## CURRENT TECH STACK

TypeScript everywhere. Fastify API, React 18.3 + Vite dashboard, PostgreSQL 18.4
with Row Level Security — which is also the job queue (`FOR UPDATE SKIP LOCKED`,
migration 009) — one in-process workflow engine, Docker Compose + Caddy for
production.

**Local development needs Node and nothing else since 2026-08-19.** If no
container runtime answers, `npm run dev:start` starts a bundled PostgreSQL 18.4
from `embedded-postgres` — the same binaries the test setup uses. `npm run
doctor` reports the environment without changing it.

Stripe Billing, transactional mail (Postmark **or** a plain SMTP server) and
Sentry are all **optional**: the platform boots, reconciles and is sellable with
every one of them unset. Verified, not asserted — see
[self_hosting.md](../08_operations/self_hosting.md).

Canonical: [tech_stack.md](../04_technical/tech_stack.md).

## CURRENT ARCHITECTURE

Customers only ever touch the **Stroomlijn Control Plane**. There is one
execution engine and it runs inside that process; OAuth tokens live in the
encrypted vault and are attached only to the outgoing call.

**On the external engine:** it was removed on 2026-08-18. Its Sustainable Use
Licence permits use only "for your own internal business purposes or for
non-commercial or personal use", which stops being true the moment a customer
pays. See [DEC-008](decisions.md#dec-008) and
[adr_n8n_removal.md](adr_n8n_removal.md). Two CI guards keep it out.


## CURRENT ROADMAP

| Horizon | Goal |
|---|---|
| Now | Ship one real Shopify → Mollie → Exact reconciliation, safely, for one pilot |
| Next | 3 paid pilots; prove someone pays the [DEC-013](decisions.md#dec-013) price at all *(this row said "€750+/month" until 2026-08-20 — that is the retired DEC-002 number)* |
| Later | Templates, self-service, accountant channel |

Canonical: [master_roadmap.md](../11_roadmap/master_roadmap.md).

## CURRENT PRIORITIES

Everything in the first block costs under €100 and about a week. None of it
needs a legal entity, a deployment, or a line of connector code.

1. **G0 discovery — 10 merchants.** Is the *unmatched remainder* painful, or do
   they hand it to a bookkeeper and never see it? If the latter, the buyer is
   the accountant and the whole GTM changes.
2. **Run the pricing test** (€99/€199/€399 vs €49/€99/€199) inside those same
   calls. Decision rules are fixed in advance.
3. **Trial ZioSync, xCore and Combidesk** (<€100). Verify the exception gap is
   real rather than inferred from their marketing pages.
4. **Test the Shopify↔Mollie order reference** on a live store
   (OQ-P0-SHOPIFY-MOLLIE-REFERENCE) — hours of work, still unanswered.
5. **Offline match test** on one merchant's real export (G2) — 1–2 days, a
   spreadsheet. Measure **both** match rate and unmatched volume × time to clear.

Then, and only then:

6. ~~Resolve the engine licence question.~~ **DONE 2026-08-18** — the external
   engine was removed rather than licensed. See [DEC-008](decisions.md#dec-008).
7. Build the reconciliation core: canonical model → matching engine → exception
   taxonomy with reason codes → approval → guarded execution.
8. **Self-service onboarding.** At €99–€399 this is a pricing prerequisite, not
   a feature. Combidesk installs in 10 minutes (SRC-027).

## CURRENT BLOCKERS

| # | Blocker | Owner |
|---|---|---|
| B1 | No production environment, no DNS, nothing deployed | founder |
| ~~B2~~ | ~~Engine licence unresolved for a paid product~~ — **RESOLVED 2026-08-18**, the engine is removed ([DEC-008](decisions.md#dec-008)) | — |
| B3 | No Shopify Partner app; public app needs Shopify review | founder |
| B4 | No customer contact — zero discovery interviews recorded | founder |
| B5 | Legal entity not incorporated; cannot sign a DPA | founder |

## CURRENT RISKS

Top five, full register in [audit.md](audit.md):

1. Building the wrong thing — the wedge is unvalidated and the code doesn't serve it.
2. ~~Engine licence exposure the moment money changes hands.~~ **Resolved 2026-08-18.**
3. Solo-founder capacity vs. a plan that assumes agency + SaaS + new vertical at once.
4. Financial model built on assumptions presented as forecasts.
5. Marketing claims ("90% fewer errors", "EU AI Act-proof") that cannot be substantiated.

## CURRENT DECISIONS

See [decisions.md](decisions.md). The load-bearing ones:

- **DEC-001** — Platform is the foundation; reconciliation is the first vertical.
- **DEC-002** — ~~Prices are €750 / €1,500 / €2,500~~ **RETIRED 2026-08-12.**
- **DEC-013** — Pricing hypothesis is €99 / €199 / €399 per month, priced per order. *(Renumbered from DEC-006 on 2026-08-12 — that ID was already the docs-language decision. See the collision table in [decisions.md](decisions.md).)*
- **DEC-014** — *(DECIDED 2026-08-12)* Payment chain first; the sales channel is a **pluggable dimension**, not a dependency. The founder confirmed expansion to **Amazon and bol.com**, which makes channel-agnosticism a requirement rather than a preference. *(Renumbered from DEC-007.)*
- **DEC-015** — Sell **exception resolution**, not reconciliation. Reconciliation is commoditised (SRC-026, SRC-027). *(Renumbered from DEC-008 — that ID is the engine licence question, now DECIDED.)*
- **DEC-003** — Own workflow engine behind a port. *(Amended by DEC-008: the second engine is gone; there is one.)*
- **DEC-008** — *(DECIDED 2026-08-18)* The external engine is removed. Its licence permits internal or non-commercial use only, which does not survive a paying customer.
- **DEC-004** — Deterministic code owns money. An LLM never decides a financial fact.
- **DEC-005** — Tenant isolation via PostgreSQL RLS with a non-owner application role.
- **DEC-020** — *(DECIDED 2026-08-19)* The dashboard takes its material from the website and its structure from the iPadOS pattern language. Apple's design resources themselves are not redistributable and none of them are in this repository. *(Material half amended by DEC-022; the structural half stands.)*
- **DEC-021** — *(DECIDED 2026-08-19)* Fonts are self-hosted per surface, not shared through a package. The Google Fonts CDN is gone from the logged-in dashboard.
- **DEC-022** — *(DECIDED 2026-08-20, retro-recorded for Phase 10)* The dashboard is a **light** workbench. Its material no longer comes from the site; the typefaces, the motion curve and the mark still do.
- **DEC-023** — *(DECIDED 2026-08-20)* The dashboard is an installable PWA and is **not** a mobile app: a manifest, an icon set and a hand-written service worker on the existing build. No store, no second codebase, no runtime dependency, and no `/api` response ever cached.
- **DEC-024** — *(DECIDED 2026-08-20)* The application has a homescreen; the login form is one door in it. `/` without a session states what the product is and offers three ways forward.
- **DEC-025** — *(DECIDED 2026-08-20)* Documentation freshness is **measured**, not asserted. `docs:check` compares every `last_updated` against the file's real age and fails on a stale one.

## CURRENT OPEN QUESTIONS

P0 only — full list in [open_questions.md](open_questions.md):

- ~~**OQ-P0-001** Does the engine licence permit this architecture once customers pay?~~ **CLOSED 2026-08-18: no, and the engine is gone.**
- **OQ-P0-002** How many NL businesses actually run Shopify **and** Mollie **and** Exact Online?
- **OQ-P0-003** Will anyone pay the [DEC-013](decisions.md#dec-013) price for exception resolution? (No evidence either way. Restated 2026-08-20; it asked about the retired DEC-002 amount until then.)
- **OQ-P0-004** Public Shopify app or custom app per merchant? Determines review burden.
- **OQ-P0-005** Where does production run, and who is the data processor?

## WHAT NOT TO BUILD

Do not build these without a named paying customer asking for them:

- More connectors. Seven exist and none has ever been used by a customer.
- A generic AI agent, chatbot or agent marketplace.
- Peppol / e-invoicing. There is **no Dutch B2B e-invoicing mandate** as of
  2026-08-11; ViDA cross-border reporting starts 2030-07-01. See
  [peppol.md](../05_integrations/peppol.md).
- Enterprise SSO, mobile app, internationalisation, Flanders expansion.
- Elaborate analytics dashboards.
- A deeper visual workflow editor. It exists and no customer has asked for it.
- Autonomous bookkeeping. Every financial write stays behind policy + approval.
