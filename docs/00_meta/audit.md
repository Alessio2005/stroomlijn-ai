---
title: Audit — findings against documentation, code and external reality
status: active
owner: founder
last_updated: 2026-09-27
source_of_truth: true
---

# Audit

> **Prices quoted below are as they stood when this audit ran.** Both the DEC-002
> tiers and the DEC-013 hypothesis appear here. The canonical figures are in
> [pricing_strategy.md](../02_strategy/pricing_strategy.md).

Findings from checking the documentation against the code, the code against
external reality, and the numbers against arithmetic.

Severity: **CRITICAL** = can kill the company or make it illegal ·
**HIGH** = wastes months or money · **MEDIUM** = will hurt at scale ·
**LOW** = hygiene.

---

## Status of every finding — walked 2026-08-22

Added in Phase 11 because CRIT-02 sat here marked CRITICAL for two days after it
was resolved, and `master_roadmap.md` kept gating on it. **A finding with no
status is the same as a finding nobody read.** Every row below is one of
RESOLVED (with a date and something checkable), SUPERSEDED (with what replaced
it) or OPEN (with why it is still open). Where a row says *unverified*, that is
the honest state and not a placeholder.

| # | Status | Evidence, or why still open |
|---|---|---|
| [CRIT-01](#crit-01) | **PARTIALLY RESOLVED** 2026-08-13 | Domain core (`packages/finance/`) + wiring (Phase 5/5.2) are built and tested. Two rows of its own table are still absent: the **Shopify connector** and a **live run**. Reduced to those two, it is the same finding as F-13. |
| [CRIT-02](#crit-02) | **RESOLVED** 2026-08-18 | The engine was removed, not licensed. [DEC-008](decisions.md#dec-008), [adr_n8n_removal.md](adr_n8n_removal.md), migration 011 CHECK constraint, CI guard *"Geen externe motor meer in de broncode"*. |
| [CRIT-03](#crit-03) | **OPEN** | The market size is still uncomputed. Nobody has counted how many NL businesses run Shopify **and** Mollie **and** Exact. OQ-P0-002; founder checklist item 5 is the cheapest way to start answering it. |
| CRIT-04 | **RESOLVED (documentation)** 2026-08-12 | [financial_model.md](../09_finance/financial_model.md) rebuilds the model with individually falsifiable assumptions, each labelled. The **underlying numbers remain unvalidated** — that is CRIT-03 and the G0 interviews, not this finding. |
| HIGH-01 | **SUPERSEDED** by [DEC-013](decisions.md#dec-013) | Closed out 2026-08-19: migration `012_pricing_dec013.sql` moves the catalogue to 9900/19900/39900 cents, so code and site quote the same list again. The *metric* (per order, not per execution) is still only in the docs — the seed bills per `included_executions`. Named in [DEC-013](decisions.md#dec-013). |
| HIGH-02 | **PARTIALLY RESOLVED** 2026-08-19 | The rebuilt website has no `aanpak.html` and no *"AVG & EU AI Act: geregeld"* claim; the six copy rules in [website.md](../10_sales_marketing/website.md) forbid that shape of sentence and a CI budget/claim guard runs on every build. **Still open:** there is no DPIA, no processor register and no signable DPA, because there is no legal entity ([DEC-011](decisions.md)). |
| HIGH-03 | **OPEN — read side now measured, write side not** | The 60/min · 5,000/day per-administration ceiling is recorded in `AGENTS.md`, [exact_online.md](../05_integrations/exact_online.md) and `sources.md` (SRC-007), and the backfill design is cursor-based and resumable. **Updated 2026-08-21:** the *read* side is no longer arithmetic — 20,000 orders (a full Schaal month) ingest in **70.7 s at 283 payments/s** over real sockets into a real PostgreSQL, measured by `simulation-volume.test.ts`. The ceiling that HIGH-03 is actually about governs the **write** side into Exact, which sits behind policy and approval; a simulator that grants itself approval would measure the wrong chain. Still open, but now open about a smaller thing. |
| HIGH-04 | **PARTIALLY RESOLVED** | The billing screen labels its figure *Schatting deze periode* (`views/Billing.tsx`). The website's quantified claims are gone with the rebuild. **Still open:** the ROI inputs `minutes_saved_per_run` and `hourly_rate_eur` are still customer-typed guesses and no baseline has ever been measured, because there is no customer. |
| HIGH-05 | **PARTIALLY RESOLVED** 2026-08-12 | [competitive_analysis.md](../02_strategy/competitive_analysis.md) now names ZioSync, xCore and Combidesk with SRC references, and [DEC-015](decisions.md#dec-015) makes exception resolution the claim. **Still open:** nobody has trialled a single incumbent, so the exception gap is inferred from their marketing pages. Founder checklist item 7, under €100. |
| HIGH-06 | **OPEN** | Unchanged and structural. One founder, and the plan still names more tracks than one person runs at once. [growth_strategy.md](../02_strategy/growth_strategy.md) states the weekly budget; nothing enforces it. |
| MED-01 | **RESOLVED** 2026-08-13 | PostgreSQL `FOR UPDATE SKIP LOCKED` job queue with lease reclaim — migrations 009/010, `finance/worker.ts`, `finance/scheduler.ts`. Covered by tests including contention. |
| MED-02 | **RESOLVED** 2026-08-22 | Resolve-then-connect-to-the-resolved-IP, the second of the two routes this finding named. `apps/server/src/engine/outbound.ts`: `keurUitgaandDoel()` resolves the name and rejects if **any** returned address is internal — including `::ffff:169.254.169.254` and `64:ff9b::a9fe:a9fe`, the two forms that reach the cloud-metadata endpoint without the string `169.254.169.254` appearing in the URL. `pinnedFetch()` then connects to that vetted address over `node:https` with a pinned `lookup`, keeping `servername` on the original host so SNI and certificate validation still hold; redirects are not followed, because the vetted address applies to *this* request. 27 tests across `test/outbound.test.ts` and `test/engine.test.ts`, 14 mutations tried and 14 caught. Two runtime defects surfaced during the work that the typecheck could not see: a `require('undici')` in an ESM package, and Node's `{ all: true }` lookup shape. |
| MED-03 | **RESOLVED** 2026-08-22 | `Housekeeper` (`apps/server/src/finance/housekeeping.ts`) runs `purge_expired_audit_log()` hourly, wired in `services.ts` and started in `index.ts`. **Per tenant**, and that detail is the finding: the function is `SECURITY INVOKER`, so the first version — called under the queue role — deleted nothing and reported `0` without an error, which looks exactly like a tidy database. Tests in `test/housekeeping.test.ts`, mutation-verified. |
| MED-04 | **RESOLVED** 2026-08-22 | Same `Housekeeper` round, same per-tenant reason as MED-03. The second line of defence (revalidation after approval in `GuardedExecutionEngine`) was already live and needs no scheduler. |
| MED-05 | **RESOLVED — restated first** 2026-08-22 | **The old row was measured against a tree the connector was not in.** `grep -rn "code_challenge"` now returns `packages/connectors/src/oauth2.ts:327-328`; PKCE landed with Shopify in `837b062` as a declarative `usesPkce` flag, exactly as this finding advised. What was left: the other two. Checked on 2026-08-21 in the vendors' own documentation — **Moneybird** ([developer.moneybird.com/authentication](https://developer.moneybird.com/authentication/)) documents `client_id`, `redirect_uri`, `response_type` and optional `scope`, no PKCE; **Exact Online** (KB *"Step 2. Set up authorization requests"*) documents exactly four parameters — `client_id`, `redirect_uri`, `response_type`, `force_login` — and step 3's token request has no `code_verifier`. Both stay `usesPkce: false`, recorded with that evidence at the field's definition. Sending an undocumented parameter is a gamble with a customer's connection as the stake, and Stroomlijn is a confidential client, which is not PKCE's threat model. Asking both vendors whether it is supported but undocumented is **founder checklist item 11**. Pinned by `test/oauth-refresh-window.test.ts`. |
| MED-06 | **RESOLVED** 2026-08-12 | `packages/finance/src/money.ts` is integer minor units + ISO-4217 and the reconciliation subsystem uses nothing else. The `numeric(n,2)` columns in the ROI/billing tables are exact decimal and were never the finding's real target. |
| MED-07 | **OPEN** | This is [DEC-009](decisions.md), and it is a founder decision, not an engineering one. Workstream F builds for the **custom-app** path per the brief's recommendation and says so in the code; the OAuth flow is the only part that differs. |
| MED-08 | **RESOLVED** 2026-08-19 | `cases.html` no longer exists — the site was rebuilt with 11 routes and no case studies. Rule 2 in [website.md](../10_sales_marketing/website.md) now forbids an unlabelled product image, and rule 1 forbids a claim without a source. |
| LOW-01 | **SUPERSEDED** | The file this finding is about — `docs/README.md` — no longer exists; the knowledge base was restructured under [DEC-007](decisions.md) and the entry point is now [current_state.md](current_state.md), which states the ICP from [icp.md](../02_strategy/icp.md). Verified 2026-08-20: `find docs -name README.md` returns only two integration/feature index files, neither of which describes the product. |
| LOW-02 | **RESOLVED** 2026-08-22 | `listApprovals` left-joins `users`, so `/api/approvals` returns `decidedByName` and `decidedByEmail` beside the id, and `views/Approvals.tsx` renders *"besloten &lt;datum&gt; door &lt;naam&gt;"*. `LEFT`, not inner: an inner join would have dropped every undecided approval from the list the customer actually works in — which is what the second test checks, and what mutation L1 proves it catches. |
| LOW-03 | **RESOLVED (by naming it)** | The two Mollie relationships are named explicitly in [mollie.md](../05_integrations/mollie.md). Nothing else can be done about a genuine ambiguity except to write it down where people read it. |
| LOW-04 | **RESOLVED** 2026-08-22 | `workflow.update` audit metadata now records the name and the ROI parameters that changed, with numeric normalisation so `"12"` and `12` do not read as a change. Those two fields drive billing, which is why a LOW label was the wrong size for it. |
| LOW-05 | **OPEN — founder** | SBI code choice at incorporation. Founder checklist item 1. |
| [MED-09](#med-09) | **RESOLVED** 2026-08-22 | *New, found in Phase 18 while re-measuring MED-05.* Exact Online rejects a refresh that arrives before the token is 9 min 30 s old, with `401 Access Token not expired`. `refreshSkewSeconds` was **60** against a 600-second token, so every scheduled refresh fired at second 540 — thirty seconds inside the forbidden window. And a failed refresh marks the connection `expired`, so the customer would have had to reconnect Exact Online by hand. Now `0`, which the `MIN_REMAINING_SECONDS` floor turns into exactly what Exact advises. `test/oauth-refresh-window.test.ts` pins both edges of the 30-second window; mutations on the skew and on the floor are both caught. |
| [MED-10](#med-10) | **RESOLVED** 2026-08-22 | *New in Phase 18 — carried in from finding G-3 of the phase 12–19 prompt, where it also gated the desktop release.* The refresh token lived in `localStorage`: a multi-day key in a store any script can read. It is now an `HttpOnly; Secure; SameSite=Strict` cookie on `Path=/api/auth`, with the `__Secure-` prefix over TLS and no `Domain`; it appears in no response body and `apps/web` stores nothing. CSRF is answered with an origin check rather than a double-submit token — [DEC-029](decisions.md#dec-029) sets out why. Rotation and reuse detection are unchanged and still tested. 37 tests in `test/auth.test.ts`; eight mutations tried, eight caught, two of which exposed tests that claimed more than they proved. |
| [LOW-06](#low-06) | **OPEN — accepted, with a reason** | *New, found in Phase 18.* `cargo audit` reports **0 vulnerabilities** and **17 warnings** over 471 crates: `atk`, `atk-sys`, `gdk`, `gdk-sys`, `gdkwayland-sys`, `gdkx11`, `gdkx11-sys`, `gtk`, `gtk-sys`, `gtk3-macros`, `proc-macro-error`, `unic-char-property`, `unic-char-range`, `unic-common`, `unic-ucd-ident`, `unic-ucd-version` (unmaintained) and `glib` (unsound iterator impls). Every one is transitive through Tauri's Linux GTK3 backend; `Cargo.toml` names exactly two crates, both Tauri. They clear when Tauri moves to GTK4, and not before. Now checked on every CI run so the count cannot grow unnoticed. **Re-measured 2026-09-27, first run on GitHub:** still 0 vulnerabilities over 471 crates, but **7 warnings, not 17**. The ten GTK3 crates (`atk` through `gtk3-macros`) no longer appear; `proc-macro-error`, the five `unic-*` crates and `glib` remain. Same lockfile, so the difference is in the advisory database, not in our tree. Unverified which advisories changed. |

---

## CRITICAL

### CRIT-01 — The product being sold is not the product that was built {#crit-01}

> **PARTIALLY RESOLVED 2026-08-12.** The **domain core** now exists and is tested:
> `packages/finance/` (money, canonical model, matching, exceptions, policy, guarded
> execution) plus migrations 006/007. The table below is updated accordingly.
> **What has not changed:** none of it is wired to a connector, no route exposes it,
> and it has never processed a real transaction. The gap moved from "the product does
> not exist" to "the product is not connected". See
> [reconciliation_engine.md](../04_technical/reconciliation_engine.md) §7 for exactly
> what is still missing.
>
> | Component | Status 2026-08-12 |
> |---|---|
> | Canonical transaction model | **Built** — channel-agnostic, 11 tables, RLS + FORCE |
> | Matching engine + reason codes | **Built** — named rules, no confidence score |
> | Exception taxonomy | **Built** — 21 codes with explanation and evidence |
> | Guarded execution / policy engine | **Built** — full chain, 20 tests |
> | Financial approval with revalidation | **Built** — revalidates *after* approval |
> | Golden financial test suite | **Built** — 113 domain + 16 database tests |
> | Shopify connector | Still absent — BLOCKED on B3 / DEC-009 |
> | Job queue / worker | Still absent — MED-01 |


**Finding.** The engineering roadmap (D-03, 2026-08-11) and the founder brief
define the first release as *Shopify → Mollie → Exact Online reconciliation with
exception handling*. Searching the entire codebase for `shopify`, `reconcil`,
`matching`, `canonicaltransaction` returns **zero results**.

What exists instead: a generic workflow platform with seven connectors, a visual
editor and template deployment.

Missing for the stated wedge:

| Component | Roadmap section | In code |
|---|---|---|
| Shopify connector (OAuth, GraphQL, webhooks, backfill) | §8 | No |
| Canonical transaction model | §11 | No |
| Matching engine + confidence + reason codes | §13 | No |
| Exception taxonomy and severity | §14 | No |
| Guarded execution / policy engine | §15 | No — writes go straight through the connector proxy |
| Financial approval with pre-execution revalidation | §16 | No — `approvals` is a generic n8n Wait-node resume with no amount, no policy, no revalidation |
| Golden financial test suite | §32 | No |
| Job queue / worker | §21 | No — runs in-process after the 202 |

**Impact.** The roadmap's "first milestone" — one real reconciliation, safely and
repeatably — cannot be built on what exists without a substantial new subsystem.
This is not a bug; it is a strategy-to-code gap that nobody had written down.

**Resolution.** DEC-001: the platform stays as the foundation (auth, RLS, vault,
billing, engine, observability are all genuinely reusable). The reconciliation
core is new work on top. See [gap_analysis](../04_technical/architecture.md#gap).

**Do not** rewrite the platform. The security and multi-tenancy foundations are
better than most funded startups have, and re-earning them would cost months.

---

### CRIT-02 — n8n licence exposure the moment a customer pays {#crit-02}

> **RESOLVED 2026-08-18.** Not by obtaining the legal opinion in mitigation 1, and
> not by a licence: **the engine was removed.** There is one engine, it is ours,
> and `workflows.engine` accepts exactly one value under a CHECK constraint in
> migration 011. A CI guard fails the build if the removed engine's name reappears
> in `apps/`, `packages/`, `infra/` or `scripts/`, and
> `node scripts/licence-audit.mjs` fails on any dependency whose licence falls
> outside a permissive allowlist — so the exposure cannot return through the back
> door either.
>
> See [DEC-008](decisions.md#dec-008) and [adr_n8n_removal.md](adr_n8n_removal.md).
>
> **This finding stayed marked CRITICAL for two days after it was resolved**, and
> `master_roadmap.md` gate G1 kept listing *"CRIT-02 answered"* as a condition
> that was already met. Anyone opening the audit in that window was told the
> company had an unresolved licence bomb. That is why every finding below now
> carries an explicit status: a finding with no status is the same as a finding
> nobody read. Recorded as **F-07** in the Phase 11 block at the end of this
> document.

**Finding.** The n8n Sustainable Use License restricts use to "internal business
purposes" and explicitly excludes, without a separate commercial agreement
(SRC-011):

- white-labelling n8n and offering it to customers for money;
- **hosting n8n and charging people money to access it**;
- embedding n8n in a commercial product.

The repository's own rationale argues that because n8n is network-isolated and
customers never see it, n8n is "an internal executor — comparable to the database
or the message queue".

**Why that reasoning is not safe to rely on.** The licence test is about where
the *value* of the paid service derives from, not about network topology.
Today `workflows.engine` **defaults to `'n8n'`**, and D-09 records that every
existing workflow is still on `engine = 'n8n'`. So at launch a customer would pay
a monthly fee for a service whose execution is performed by n8n. Whether that is
"internal use" or "hosting n8n and charging for access" is a legal question with
real money on it, and an engineer's reading is not a defence.

**Impact.** Licence breach, forced re-platforming under time pressure, or a
commercial licence negotiated from a weak position after you already have
customers.

**Mitigation, in order:**

1. **Before invoicing anyone**, get a written opinion from a Dutch IT/IP lawyer,
   or ask n8n directly for written confirmation. Cost: low hundreds to low
   thousands of euros. This is cheap insurance.
2. Bring forward engine migration Phase 1: **every new workflow on
   `StroomlijnEngine`**, so n8n is never in a paying customer's critical path.
3. Make the Shopify reconciliation vertical **`StroomlijnEngine`-only** — it is
   greenfield, so this costs nothing.
4. Track it as a release gate: no paid tenant may hold a workflow with
   `engine = 'n8n'` until the licence question is answered.

**Owner:** founder + external counsel. **Blocks:** first invoice.

---

### CRIT-03 — TAM/SAM/SOM is not a calculation, it is an assertion {#crit-03}

**Finding.** Three documents give three different totals and none derives the
number that matters.

| Document | TAM | SAM | SOM |
|---|---|---|---|
| D-01 (Jul 2026) | ~1.1M NL SMEs | ~180,000 | 60–120 customers |
| D-02 (Aug 2026) | ~1.5M NL SMEs (1.25M self-employed + ~313k with 2+) | 150,000–200,000 | 60–120 customers |
| CBS (SRC-002) | ~1.5–1.6M SMEs, of which **423,655 have 2–250 people** | — | — |

Problems, in order of seriousness:

1. **The self-employed are counted as market.** ~81% of the 1.5M figure is
   one-person businesses (SRC-002). A sole trader does not buy €750/month
   reconciliation software.
2. **D-02's own arithmetic is inconsistent** — it says 1.5M total with 1.25M
   self-employed and 313k with 2+ staff, which sums to 1.563M, and does not match
   CBS's 423,655 for 2–250.
3. **SAM has no derivation.** "150,000–200,000 businesses in services, wholesale,
   e-commerce, accountancy" appears with no filter, no source, no method.
4. **SOM is defined circularly** — "60–120 customers, which is 0.05–0.1% of SAM"
   works backwards from a comfortable-sounding percentage. §7 of the founder brief
   explicitly forbids this.
5. **None of it describes the actual ICP.** The company sells to businesses that
   run Shopify **and** Mollie **and** Exact Online. That intersection is not
   estimated anywhere.

**Impact.** Every downstream number — revenue forecast, funding need, hiring plan
— rests on a market size nobody has computed. A bottom-up estimate could plausibly
land at a few thousand businesses, not 180,000, which changes the entire strategy.

**Resolution.** [market_analysis.md](../02_strategy/market_analysis.md) rebuilds
this bottom-up and marks the residual unknowns. OQ-P0-002 is the blocking question.

---

### CRIT-04 — The financial model forecasts revenue for a business that is not being built

**Finding.** D-01/D-02 project €165k (Y1) → €450k (Y2) → €865k (Y3) with
break-even at month 9. That model is built from **agency line items**: Quickscans
at €1,500, projects at €3,500–15,000, workshops at €1,200.

But the founder has since priced and shipped a **SaaS**: €750/€1,500/€2,500 per
month with metered overage (DEC-002). The two revenue engines are not
interchangeable and the forecast was never rebuilt.

Further defects in the model itself:

- **No CAC derivation.** "CAC < €1,500" is stated as a target, never computed.
- **No churn assumption anywhere**, yet MRR compounds from 26% to 46% of revenue.
- **LTV > €12,000 is unsupported** — with no churn rate, LTV is not calculable.
- **Personnel cost of €102,000 in Y1** against €165,000 revenue for a solo
  founder implies hires that the roadmap does not plan.
- **Scenarios are ±30%/+25% applied to the top line**, which is not scenario
  planning — it is the same model scaled. Costs do not move, so margins
  mechanically improve in the optimistic case and the downside is understated.
- **Zero customers.** Every figure is an assumption. None is labelled as one.

**Impact.** If this model reaches a bank, Qredits or an investor as a forecast, it
is misrepresentation by omission. Internally, it justifies spending that the
evidence does not support.

**Resolution.** [financial_model.md](../09_finance/financial_model.md) rebuilds it
from the SaaS pricing with explicit, individually falsifiable assumptions.

---

## HIGH

### HIGH-01 — Pricing said three different things; only one is real

> **SUPERSEDED 2026-08-12 — this finding's conclusion is now wrong.** DEC-002 was
> retired the day after this was written and replaced by DEC-006 (€99/€199/€399,
> priced per **order**). The code and website were never updated: the seed in
> `004_billing.sql` still ships 75000/150000/250000 cents billed per
> `included_executions`, and all seven website pages still quote
> €750/€1.500/€2.500. **The code is no longer canonical on price.** It cannot
> even express the new model, because per-order and per-execution are different
> quantities. Do not "fix" the seed before the G0 pricing test runs — that would
> hard-code a second untested guess. See
> [phase3_gap_analysis.md](phase3_gap_analysis.md) §3.

€3,500–15,000 projects (D-01/D-02) vs. €249/€649/€1,499 (D-04's recommendation)
vs. €750/€1,500/€2,500 (shipped in `004_billing.sql` and on the website).

The shipped prices were canonical at the time of writing (DEC-002) — they were
newest and the code and the website agreed, following the commit *"Marketingsite
en product noemen dezelfde prijzen"*. **But note the direction:** D-04 argued the SaaS should be *cheaper*
than the agency model; what shipped is 3× D-04's recommendation. That may be
right — €750/month for reconciliation that saves a bookkeeper two days a month is
defensible — but it is an untested bet, not a validated price (ASM-002).

### HIGH-02 — Compliance claims are stated as facts and at least one is wrong

- **"EU AI Act phased 2025–2027"** (D-01, D-02) is outdated. The Omnibus deferred
  Annex III high-risk obligations to **2027-12-02** and Annex I to **2028-08-02**;
  Article 50 transparency obligations applied from **2026-08-02** — nine days ago
  (SRC-008).
- **"AVG & EU AI Act: geregeld"** on the marketing site (`aanpak.html`) is an
  unsubstantiated claim. There is no DPIA, no processor register, no DPA
  template, no data-retention policy, and the entity that would sign a DPA does
  not legally exist yet.
- **Peppol / e-invoicing.** There is **no Dutch B2B e-invoicing mandate** as of
  today; ViDA cross-border reporting starts 2030-07-01 (SRC-009, SRC-010). Trade
  articles claiming a 2026 or 2027 obligation appear to be describing Belgium.
  Selling urgency on that basis would be false.

**Action:** correct the website before it is deployed. See
[eu_ai_act.md](../07_security_compliance/eu_ai_act.md) and [gdpr.md](../07_security_compliance/gdpr.md).

### HIGH-03 — Exact Online's rate limit is the real ceiling on the wedge, and nobody sized it

Exact Online allows **60 calls/minute and 5,000 calls/day per administration**
(SRC-007). A webshop doing 1,500 orders/month needs, per order, at minimum: a
lookup, a write, and a verification read — plus payout-line reconciliation.

Rough arithmetic: 1,500 orders × ~4 calls = 6,000 calls/month is comfortable on a
steady state, but the **initial backfill** of a year of history (18,000 orders ×
4) is 72,000 calls — **14+ days** at the daily cap, before any other traffic.

**Consequence for design:** onboarding must be incremental and explicitly
communicated ("we import 12 months of history over the first two weeks"), backfill
must be resumable and cursor-based, and the daily budget must be tracked per
administration with headroom reserved for live traffic. This changes the
onboarding promise — "under ten minutes to value" is not achievable for a full
historical reconciliation.

### HIGH-04 — ROI figures are computed from a number the customer types in

`workflows.minutes_saved_per_run` and `hourly_rate_eur` are static, tenant-set
fields. The ROI shown in the dashboard is:

```
minutes_saved = successful_executions × minutes_saved_per_run   (a guess)
value         = minutes_saved / 60 × hourly_rate_eur            (a guess)
```

The formula is transparent and correctly implemented — which is more than most
products manage — but the **baseline is never measured**. The roadmap (§26) is
explicit that a baseline must be measured or labelled as an estimate. It is not
labelled anywhere in the UI.

Meanwhile the website and business plan claim "errors down 90%+" and "5–20 hours
saved per week" with **zero customers**. Under Dutch and EU consumer/advertising
rules, unsubstantiated quantified performance claims are a real exposure, and for
B2B software they are also simply a credibility problem the first time a customer
checks.

**Action:** label every ROI figure in the UI as an estimate with its inputs
visible; remove or qualify the quantified claims on the site until a pilot
produces measured numbers.

### HIGH-05 — The wedge market already has incumbents, and no document mentions them

The Exact Online App Store already lists a **Mollie reconciliation module** and a
**Shopify → Exact integration**; xCore and ZioSync sell the same reconciliation
(SRC-014), with setup fees around €100 and free trial periods.

No archived document names a single one of these. The competitive analysis
compares Stroomlijn to Deloitte, freelancers and Zapier — none of which is the
actual competitor for this wedge.

**Consequence.** The positioning "we connect Shopify to Dutch bookkeeping" is
already occupied. A defensible difference has to be something the incumbents do
not do — the candidate is *exception handling with explained, auditable,
human-approved resolution* rather than a sync that silently fails. That is a
narrower and more honest claim. See
[competitive_analysis.md](../02_strategy/competitive_analysis.md).

### HIGH-06 — Solo-founder capacity is the unmodelled constraint

The plan simultaneously requires: agency delivery, SaaS product development, a new
Shopify vertical, a marketing site, content, sales, support, compliance and
infrastructure. D-01 assumes break-even at month 9 and €102k of personnel cost in
year 1 without naming who is hired or when.

D-04 already identified that manual workflow setup, not compute, is the throughput
ceiling. That is still true for onboarding, pilots and support.

**Action:** [growth_strategy.md](../02_strategy/growth_strategy.md) states an
explicit weekly capacity budget and what gets dropped. Until there is revenue,
the honest answer is that only one of these tracks can run at a time.

---

## MEDIUM

### MED-01 — No queue; execution happens in-process after the 202
`StroomlijnEngine` runs the workflow in the web process after acknowledging the
webhook. If the process dies mid-run the execution is lost with no record and no
retry. Acceptable at zero customers; unacceptable for financial writes. The port
was designed to accept a queue without touching the engine — do that before the
first paying tenant.

### MED-02 — `http.request` allowlist does not stop DNS rebinding — **RESOLVED 2026-08-22** {#med-02}
Documented honestly in D-09. A hostname allowlist resolves at request time; an
attacker-controlled DNS record can point an allowed host at an internal IP.
Needs an egress proxy with IP-level checks, or resolve-then-connect-to-resolved-IP.

> Closed with the second route. `engine/outbound.ts` resolves the name, rejects
> if **any** address is internal, and then connects to that vetted address with a
> pinned `lookup` — because checking and then letting `fetch` resolve again is a
> TOCTOU with exactly the window rebinding needs. `servername` stays on the
> original host, so TLS still validates against the name. Redirects are not
> followed: the vetted address applies to this request only, and a 302 would be
> resolved outside the check.
>
> The tests cover `169.254.169.254` in three shapes — plain, `::ffff:`-mapped and
> NAT64 — because the last two reach the metadata endpoint without that string
> appearing anywhere in the URL.

### MED-03 — No retention policy on `audit_log` — **RESOLVED 2026-08-12**
> Migration 007 adds `retain_until` (default 24 months, backfilled) and
> `purge_expired_audit_log()`, which deletes in bounded batches with
> `FOR UPDATE SKIP LOCKED` so it never takes a long lock. Tested. Still needs to be
> scheduled.

It grows without bound and contains personal data (actor, IP, user agent). GDPR
requires a defined retention period. 24 months is defensible. See
[retention.md](../07_security_compliance/retention.md).

### MED-04 — Approvals expire in the schema but nothing expires them — **RESOLVED 2026-08-12**
> Migration 007 adds `expire_stale_approvals()`. Runs under RLS, so it only touches
> the calling tenant's rows — tested explicitly. Second line of defence added too:
> `GuardedExecutionEngine` revalidates *after* approval, so a stale approval that is
> somehow clicked still cannot execute against moved state.

`approvals.expires_at` exists; no job sets status to `expired`. A stale approval
that is later clicked would execute against a state that has moved on — exactly
the failure the roadmap §16 warns about.

### MED-05 — No PKCE in the OAuth2 flow — **RESOLVED 2026-08-22** {#med-05}
`buildAuthorizationUrl` has no `code_challenge`. Not required by Moneybird or
Exact today. Shopify and future providers will want it. Build it once in the
declarative layer while there are only two providers.

> The advice was taken and then the finding was not re-read. PKCE went in with
> Shopify as a declarative `usesPkce` flag; the row above kept quoting a `grep`
> from before that commit. Re-measured, then finished: Moneybird and Exact both
> document their authorization parameters exhaustively and neither list includes
> PKCE, so both stay off — with the vendor page and the date written at the
> field, not in a commit message. Whether either supports it undocumented is a
> question for a human to ask, and it is on the founder checklist.

### MED-06 — Money is integer cents in billing, `numeric` elsewhere
`plans`/`subscriptions` correctly use integer cents. `minutes_saved_per_run`,
`hourly_rate_eur` and `usage_daily.minutes_saved` use `numeric(n,2)`, which is
exact decimal and therefore acceptable — but the reconciliation subsystem must
use integer minor units + ISO-4217 from the start, per roadmap §4.3. There is no
`Money` type in the codebase yet.

### MED-07 — Shopify app model is undecided and it changes everything
Public app (App Store listing, Shopify review, GraphQL mandatory, ongoing
compliance) versus custom app per merchant (no review, no listing, manual
install, no distribution). This determines timeline, review risk and
go-to-market. Unanswered: OQ-P0-004.

### MED-08 — Website ROI and case studies describe customers that do not exist
`cases.html` presents "Factuur- & boekhoudflow", "Offerte-robot" and
"Content-motor" as cases with hours and euros. With zero customers these are
illustrations. If they read as case studies, that is misleading.

### MED-10 — The refresh token was readable by any script on the page — **RESOLVED 2026-08-22** {#med-10}
Recorded here in Phase 18; it entered as finding G-3 of the phase 12–19 prompt,
where it was also named as the thing blocking the desktop release. That framing
was right: shipping an installable application around a credential any script can
read makes the problem worse, because the window looks more trustworthy than a
browser tab.

`localStorage` holds a key with a lifetime measured in days, in a store shared
with every script on the page — including one that arrives through a dependency
update nobody read. The rotation and reuse detection already in place are good,
and they detect theft *after* it has happened. This removes the theft.

The cookie, the four attributes and the CSRF reasoning are in
[DEC-029](decisions.md#dec-029) and
[authentication.md](../04_technical/authentication.md).

Two of the eight mutations run against this work failed to be caught on the first
attempt, and both were the test's fault rather than the code's:

- `expect(regel).toContain('Secure')` passed with the `Secure` attribute removed,
  because the cookie is **named** `__Secure-stroomlijn_refresh`. The assertion now
  splits the header and checks the attribute.
- The cross-site test passed with the endpoint's allowlist check disabled, because
  the CORS layer refuses an unknown `Origin` before the handler runs. The test now
  says which layer answers, and a second test shows the gap the endpoint check
  actually closes: CORS deliberately lets a request with no `Origin` through.

### MED-09 — Exact Online refuses a refresh that comes too early — **RESOLVED 2026-08-22** {#med-09}
Found on 2026-08-22 while re-measuring MED-05 against Exact's own documentation.
Exact's KB, *"Step 3. Get/use access tokens"*:

> *"You can only request a new access token 9 minutes and 30 seconds after you
> received it. If you request an access token before the 9 minutes and 30 seconds
> have passed, your call will be rejected with response code 401 and reason
> Access Token not expired."*

An Exact access token lives 600 seconds, so refreshing is permitted only between
second 570 and second 600 — a window thirty seconds wide. `refreshSkewSeconds`
was 60, which asks at second 540. Every scheduled refresh would have been
rejected, and because `refreshLocked` marks a failed refresh as `expired`, the
result would not have been a retry but a customer having to reconnect Exact
Online by hand.

This is the same class as the Shopify API version and Mollie's four decimals: a
vendor fact that was assumed rather than read. It is fixed and it is pinned by a
test that walks the whole lifetime second by second, so neither edge of the
window can drift.

---

## LOW

- **LOW-01** — `docs/README.md` describes the platform as an "automation platform for the Dutch SME", which no longer matches the ICP.
- **LOW-02** — `actor_id` is a raw UUID in the audit API response; the UI cannot render a human name.
- **LOW-03** — Two Mollie relationships exist (Mollie as a customer connector; Mollie/Stripe as Stroomlijn's own biller). Easy to confuse in code and in conversation; named explicitly in [mollie.md](../05_integrations/mollie.md).
- **LOW-04** — `workflow.update` audit metadata logs only `{ active }`; ROI parameters and names change silently, and those affect billing.
- **LOW-05** — SBI code 62020 in D-01 is plausible for consultancy; a SaaS product may fit 62010/63111 better. Check with the KvK at incorporation.
- **LOW-06** — {#low-06} `cargo audit`: 0 vulnerabilities, 17 unmaintained/unsound warnings across 471 crates (7 on 2026-09-27; see the status table), all transitive through Tauri's Linux GTK3 backend. Accepted, because there is nothing to act on from a `Cargo.toml` with two Tauri crates in it; now measured on every CI run so the number cannot creep. Revisit when Tauri ships a GTK4 backend.

---

## First CI run on GitHub — measured 2026-09-27

G-0b is closed: the repository has a remote, and `ci.yml` ran on GitHub for the
first time. It had been written, reviewed and run by hand step by step, but
never parsed by the machine that executes it. Details, sources and the
pipeline as a whole: [ci_cd.md](../08_operations/ci_cd.md).

| # | Finding | Status |
|---|---|---|
| **G-16** | **The workflow was unparseable.** Line 89 of `ci.yml` held a literal backspace (0x08) where the Mollie regex's word boundary belonged. GitHub rejected the whole file, so no job started. The local Node YAML parser accepted it without a warning. Introduced in `6c4f23e` (2026-08-22), one day after the hand-run of 2026-08-21, so no green claimed since then was ever machine-checked. The same byte sat in `website_merge_report.md` | **RESOLVED** 2026-09-27. The guard now fails on C0 control characters in any tracked text file (ESC excepted) |
| **G-17** | The harness job checked `.vitest-count.json`, but a filtered run has written `.vitest-count.partial.json` since Phase 19. The step was stale, not the harness | **RESOLVED** 2026-09-27. It now reads the partial measurement and requires it to record the failure (`failed + skipped > 0`), because `green: false` is always true in a partial one |
| **G-18** | docs-check flagged **122 documents** as changed today. `actions/checkout` is shallow by default, and the check dates documents from `git log` | **RESOLVED** 2026-09-27. `build-test` fetches the full history |
| **G-19** | `schone-kloon` gave the site 60 s. A fresh clone first runs the image pipeline; the site's build step took 571 s on the runner | **RESOLVED** 2026-09-27. The wait is longer and fails immediately if the process dies, and the image output is cached with a key stricter than the pipeline's own fingerprint |
| **G-20** | **Latent: the key guard would have printed a found key into the CI log.** It used `git grep -n`, which prints the whole matching line. It also checked the tree only, so a key committed and removed within one push passed | **RESOLVED** 2026-09-27. `scripts/secret-scan.mjs` reports path and kind only, and scans every added line in incoming commits as well as the tree. Tested against a planted key in a throwaway clone |
| **G-21** | **Latent: the signing step would have reported "signing happens" with nothing signed.** `tauri.conf.json` has no signing configuration; the step only checked that the secret existed | **RESOLVED** 2026-09-27. It fails in that state |
| **G-22** | **A webhook test raced the worker.** It waited for "the latest trigger of this workflow" to exist. Two earlier tests start runs without waiting, so the condition could already be true with the previous test's body (`tr_vastleggen` instead of `tr_bytes`). Green on the first CI run, red on the second, green locally | **RESOLVED** 2026-09-27. The three affected tests each read the trigger of their own execution id. The test is more specific, not weaker |
| **G-25** | **The document index would have failed CI on every day after it was generated.** `docs-inventory.mjs` stamped today's date into its front matter and body, and CI regenerates it and demands no diff. It also lists itself, reading its own old date before writing a new one, so one run produced a file the next run changed again. Neither could show before CI ran, and the first only on a second day | **RESOLVED** 2026-09-27. The index takes the date of the newest document it lists, so its output is a pure function of the other documents. Two consecutive runs are byte-identical |
| **G-26** | **The first Dependabot configuration did not fit the budget.** Its first round opened fourteen PRs in two minutes, nine of them single majors. Each one started a full CI run, and each platform PR also started a Windows build, because any lockfile change counted as a desktop path | **RESOLVED** 2026-09-27. Majors grouped per ecosystem; Node majors in the images ignored (F-14); the lockfile only triggers the desktop build when it changes `@tauri-apps`. Checked against all 19 Dependabot branches: 3 still build, 16 skip. The nine major runs were cancelled by hand |
| **G-27** | **Test cleanup raced a webhook tail, and took a second test down with it.** Under the load of the first Dependabot round, `close()` in the test harness deleted a tenant while a webhook was still being forwarded. That happens after the 202, so `app.inject` has already returned. PostgreSQL aborted the delete with a deadlock (40P01), the tenant stayed, and a later migration test that deletes every workflow tripped `webhook_endpoints_target_present` on the orphaned endpoint. Seen on the actions PR (#12). It had nothing to do with actions | **RESOLVED** 2026-09-27. Cleanup retries on 40P01 only, at most five times, as PostgreSQL advises for deadlocks. Retry logic checked separately: two deadlocks then success; another error rethrown at once; five deadlocks, then it gives up |
| **G-23** | **`main` is unprotected, and there is no secret scanning.** GitHub Free gives a private repository neither: rulesets return 403, secret scanning 422. `main` can be force-pushed or deleted, and nothing enforces PR plus green CI | **OPEN — founder (plan choice).** Secret scanning is compensated by G-20's scan. Branch protection needs GitHub Pro or later a Team organisation |
| **G-24** | **Runtime advisories in the server's dependency tree**, reported by Dependabot on the first push: `fast-uri` (four high, two of them server-side request forgery through hostname normalisation) and `fastify` (two medium: `X-Forwarded-*` spoofing under `trustProxy` hop-count, and a schema-validation bypass). Whether a code path in this repository reaches them is **unverified** | **OPEN.** Dependabot PRs #3 (`fastify` 5.12.1) and #5 (`fast-uri` 3.1.8) exist. They ran against the unparseable workflow and need a rebase once the CI fix is on `main` |

**What passed on a clean machine for the first time** (run `36339408709`):
the full suite against PostgreSQL 18 on the non-superuser role, the vendor
contracts, the corpus with EUR 0.00 unexplained, the simulated supervised run,
and `schone-kloon` from an empty directory without a container. The Docker
images had never been built anywhere; they built, and the Control Plane started
and reported its missing configuration (139 s). The Linux installers had never
been built either; `.deb` (1.8 MB) and `.AppImage` (77 MB) were built, and the
window stayed open for 15 s under `xvfb` (540 s). The Windows installers too:
NSIS `.exe` (1.1 MB) and `.msi` (1.5 MB), unsigned as expected (837 s). It was
the first run in this repository's history in which every job was green.

---

## Phase 17 findings — measured 2026-08-21

`EXPLAIN (ANALYZE, BUFFERS)` on the hot queries, with enough rows for the planner
to have an opinion. On an empty table PostgreSQL picks a sequential scan and is
right to; a plan assertion on an empty database measures its own fixture.

| # | Finding | Status |
|---|---|---|
| **G-14** | **The job-queue claim reads the whole queue on every claim.** Measured with 100,000 queued jobs: `Seq Scan on job_queue (rows=100000)` followed by a top-N sort, **52 ms per claim**, by every worker, every round. That is precisely what `FOR UPDATE SKIP LOCKED` exists to avoid. Two causes, and only one of them was fixable here. | **PARTIALLY RESOLVED / OPEN — needs a decision** |
| **G-15** | `job_queue_claim_idx` is `(state, run_after, priority)` while the claim orders by `priority, run_after, created_at`. After the equality on `state`, `priority` has to be the first sort column and it was last, so the index could never satisfy the ordering. | **RESOLVED** 2026-08-21 — migration 013 adds `(state, priority, run_after, created_at)`, partial on the two claimable states. The old index stays: it covers the statistics and cleanup queries, which filter without ordering |

### Why G-14 is not closed, and why that is not a shrug

The index is now correct and still unused, because the index is not the binding
constraint. **The RLS policy is.** `job_queue` carries two permissive policies,
and PostgreSQL combines those with `OR`:

```
(tenant_id = current_setting('app.tenant_id'))
OR (coalesce(current_setting('app.queue_worker'), 'off') = 'on')
```

`current_setting` is `STABLE`, not `IMMUTABLE`, so the planner cannot fold either
branch away and must evaluate the disjunction per row. No index defeats that.

The way forward touches the security boundary — a `SECURITY DEFINER` function
allowed to do the claim and nothing else — and `AGENTS.md` is explicit that a
change to RLS is a decision, not a refactor. It is written up rather than made.

**It is not urgent yet and the reason is worth stating:** with no customers the
queue is empty, and at 4,000 jobs the claim costs 5.9 ms. It becomes urgent at
the first backfill, which puts tens of thousands of jobs in at once — and that is
the *first* thing a new customer triggers.

`performance.test.ts` pins the plan as it is measured today rather than as we
would like it. If the shape changes in either direction, it goes red and somebody
finds out.

### What was already right

- `listUnreconciledPayouts` — index scan on `canonical_payouts_date_idx`, nested
  loop anti join, no sequential scan. (Its first red flag was a false positive of
  the test's own fixture: `canonical_payout_lines` was empty.)
- Payment lookup by channel reference — `canonical_payments_lookup_idx`, no scan,
  no sort.
- Every tenant-scoped table already carries a `(tenant_id, …)` composite index.
  This phase found nothing missing there.

### Frontend budgets — unchanged, byte for byte

| | Phase 11 | Now | Budget |
|---|---|---|---|
| First-load JS, gzip | 76,768 B | **76,768 B** | ≤ 79,000 |
| First-load CSS, gzip | 8,578 B | **8,578 B** | ≤ 9,000 |

Identical. The desktop shell adds nothing to the web bundle, which is what
"renders `apps/web` over the network" is supposed to mean.

### A tooling limitation found on the way

`CREATE INDEX CONCURRENTLY` cannot run inside a transaction block, and the
migration runner wrapped every migration in one. `AGENTS.md` forbids a single
locking migration on financial records, so the capability was missing exactly
where the rule needs it. Migrations can now opt out with `-- @zonder-transactie`
on the first line, which trades the rollback for the ability to build an index
without locking — so such a migration should contain one statement, and the error
message says so when it fails.

---

## Phase 16 findings — measured 2026-08-21

One finding, and it is the one this project has been claiming was not true.

| # | Finding | Status |
|---|---|---|
| **G-13** | **A fresh clone could not start.** `npm install && npm run dev` got as far as applying all twelve migrations and then stopped: *"tenant-isolatie is niet gegarandeerd: password authentication failed for user `stroomlijn_cp`"*. `.env` is created by copying `.env.example`, which carries three URLs containing the literal placeholder `WACHTWOORD`; the generator only filled a key that was **missing or empty**, and a placeholder is neither. The owner role happened to work — it is created with the password from that same URL, so both sides said `WACHTWOORD` and agreed with each other. The application role did not: `db:prepare` creates it with its own random password while the URL kept the placeholder. | **RESOLVED** 2026-08-21 — a placeholder now counts as unfilled for all three URLs |

**Why this matters more than a one-line fix suggests.**
`current_state.md` promises that local development needs "Node and nothing
else". `schone-kloon` exists in CI specifically to keep that promise honest —
and that job has never run, because there is no remote (G-0b). So the promise
had been false for an unknown length of time and nothing could say so.

The `WACHTWOORD` check already existed for `STROOMLIJN_ADMIN_DATABASE_URL`.
Somebody hit this once, fixed the URL in front of them, and moved on. The other
two were left.

**There was no test on `scripts/lib/env-doctor.mjs` at all.** There are four now:
the placeholder is replaced in all three URLs; the application password is
written out *and matches the one embedded in the URL* (the exact mismatch that
caused this); a second run changes nothing, because helpfully regenerating a
password breaks a database that already exists; and the master key is 32 bytes,
because `loadConfig` refuses to start otherwise and the resulting error points at
configuration rather than here.

Mutation-verified: removing the placeholder check again fails two of the four.

**Proof it is fixed** — clean clone, one command, nothing pre-existing:

```
GET /api/ready        {"ready":true,"migrationsApplied":true,"tenantIsolation":true,"worker":"draait"}
GET /api/health/deep  database · rls · engine · queue — all ok
localhost:3000/       <title>Stroomlijn — …</title>
localhost:3000/app    200
localhost:3001/       <title>Stroomlijn — Dashboard</title>
```

---

## Phase 15 findings — measured 2026-08-21

The desktop shell. Four findings, and three of them exist only because the code
was compiled rather than reviewed.

| # | Finding | Status |
|---|---|---|
| **G-9** | **Tauri's icon decoder rejects the web icons.** The shared icon pipeline emits `palette: true, colours: 32`, which the encoder writes as a 4-bit indexed PNG — fine in every browser, and a third the size. Tauri answers `Unsupported PNG bit depth: Four`, then after fixing that, `Unsupported PNG color type: Indexed`. Neither is visible by looking at the file; both stop the build. | **RESOLVED** 2026-08-21 — the desktop set is written as true-colour RGBA (`palette: false`). 11,339 instead of 3,039 bytes at 512 px, well inside the budget. Web icons unchanged |
| **G-10** | **The licence audit had a real parser bug**, found when the Cargo tree first ran through it. `(MIT OR Apache-2.0) AND GPL-3.0` was **approved**: `replace(/^\(+\|\)+$/g, '')` strips the leading paren, the trailing one is mid-string so nothing else is removed, the result splits on `OR`, and `MIT` waves the whole expression through — the `AND` branch is never reached. | **RESOLVED** 2026-08-21 — parens are stripped only when they enclose the whole expression, and `AND` is split before `OR` because it binds looser in SPDX. Fourteen expression cases now tested |
| **G-11** | Cargo's pre-SPDX syntax `MIT/Apache-2.0` means OR, and the parser did not know it. Fourteen harmless crates blocked the build — the state in which somebody widens the allowlist to get rid of the noise, which is the behaviour the check exists to catch. | **RESOLVED** 2026-08-21 — `/` handled as OR |
| **G-12** | **The origin-guard tests were weaker than their own comment claimed.** The comment said a prefix check would accept `app.stroomlijn.ai.kwaad.nl`; on the *parsed* string it does not, because `Url` normalises the allowed origin to a trailing slash. So the first mutation ran clean and the test proved less than it said. | **RESOLVED** 2026-08-21 — the exploitable form is a prefix against the **raw** constant, and the sharpest case is `https://app.stroomlijn.ai@kwaad.nl/`: real host `kwaad.nl`, indistinguishable from ours in an address bar. Added, along with the password variant and the fragment variant. Three mutations now caught |

**Licences.** 231 crates entered the tree. Eighteen `Unicode-3.0` (ICU) and one
`Zlib` were added to the allowlist as permissive, each with a reason. **MPL-2.0
was deliberately not added there**: it is file-level copyleft, and although §3.3
permits distribution inside a larger work, the permission is conditional on not
modifying those files. It sits on a separate list whose obligation is printed on
every run — `cssparser`, `cssparser-macros`, `selectors`, `dtoa-short`,
`option-ext`, all in the window shell and none on the financial path.

### What was verified, and what was not

| | |
|---|---|
| `cargo check` | clean, against the real Tauri 2 API |
| `cargo test` | 2 passed — the origin guard, mutation-verified three ways |
| `licence-audit-cargo.mjs` | 231 crates, none restrictive |
| **An actual installer** | **not built** |

The machine has Visual Studio 2022 with the MSVC compiler but **no Windows SDK**
— `kernel32.lib` is nowhere on disk — so the MSVC linker cannot produce a binary,
and installing the SDK needs administrator rights and several gigabytes. The
Rust was therefore verified with an `x86_64-pc-windows-gnu` toolchain instead:
that proves the code, not the bundle.

The CI matrix builds all four installers on `windows-latest` and `ubuntu-22.04`,
asserts each artefact exists and is non-empty, publishes SHA-256 sums, and
launches the Linux build under `xvfb` to prove the window opens. **That CI has
never run**, because there is no remote (G-0b). Both are on the founder
checklist.

---

## Phase 14 findings — measured 2026-08-21

The simulator's first run found two things, and both are the reason it speaks
over a real socket instead of through an injected `fetch`.

| # | Finding | Status |
|---|---|---|
| **G-7** | The simulator returned **relative** `_links.next` URLs. Mollie returns absolute ones, and the connector parses them with `new URL(href)`, which throws on a relative path. Pagination stopped silently after one page and delivered two of three payments; the only symptom was a payout that did not balance. A fixture-based test would never have shown this — there is no pagination loop to break when the fixture is handed over whole. | **RESOLVED** 2026-08-21 — the simulator emits absolute URLs built from the request's `Host` header, so the links stay correct on whatever free port the kernel assigns |
| **G-8** | **A payment listed twice in one settlement produces two payout lines but one canonical payment.** Deduplication happens at payment level, not at line level. The payout still balances, because Mollie's own amount counted the duplicate too. | **MEASURED, and deliberately unchanged.** The ingestion must not correct the amount Mollie actually paid out. The extra line stays visible in reconciliation as a line without a counterpart — which is the wanted behaviour, and is now pinned by an assertion so nobody later "fixes" it with a balancing entry |

### HIGH-03 — from arithmetic to measurement, partly

`audit.md` has carried this since 2026-08-11: *"Nobody has run a real backfill, so
the 14-day arithmetic is still arithmetic."*

`apps/server/test/simulation-volume.test.ts` now runs a month at Schaal size
through the whole read chain — real sockets, real pagination, real adapter, real
`runSync`, real PostgreSQL with RLS.

**Measured 2026-08-21, 20,000 orders:**

| | |
|---|---|
| Wall clock | **70.7 s** |
| Throughput | **283 payments/s** |
| HTTP requests | 265 |
| Payouts written | 22 (one per working day) |
| Payout lines written | 20,042 |
| Canonical payments | 20,020 |

A full Schaal-tier month of settlement ingestion is **just over a minute**, not
the days the arithmetic feared. Run it yourself with
`STROOMLIJN_SIMULATIE_VOLUME=20000 npm test -- --project server apps/server/test/simulation-volume.test.ts`;
the default is 500, because a suite that costs minutes is a suite people skip.

**It does not close HIGH-03**, and the finding says so rather than being marked
resolved. What is now measured is the **read** side. Exact Online's 60/min and
5,000/day ceiling governs the **write** side, which sits behind policy, approval
and read-back — and a simulator that grants itself approval measures the wrong
chain. HIGH-03's honest status went from *unknown* to *the read side is measured,
the write side is not*.

### What Phase 14 deliberately did not build

- **A camt.053 cross-check (planned as §14.5).** The point was an *independent*
  witness: a bank statement sample that did not come from us. The Betaalvereniging
  implementation guideline is a PDF that is not redistributable (SRC-036), and
  generating our own sample would defeat the purpose — it would be our reading
  again, in another format. Deferred with a reason rather than faked; it belongs
  with a bank-statement importer, which nothing today needs.
- **A fake Exact Online.** The write path is already exercised against real
  database rules in `execution-safety.test.ts`, behind the full policy chain. A
  fake HTTP Exact would add a socket and nothing else.

---

## Phase 13 findings — measured 2026-08-21

Five findings, all from the same move: **stop validating our fixtures against our
own reading of the documentation, and validate them against the vendor's own
published artefact instead.** Three scripts, none of which needs an account.

Two of these are production-breaking, and both were invisible to a suite of 1,063
green tests — because the fixtures and the code came from the same reading, and a
fixture cannot contradict the reading it was written from.

| # | Finding | Status |
|---|---|---|
| **G-2** | `SHOPIFY_API_VERSION` was pinned to `2025-07`, which left support on **2026-07-16** — five weeks earlier. Shopify does not fail such a request; it **falls forward** and serves the oldest available stable version. The connector was silently talking to a different API than its 38 contract tests were written against. | **RESOLVED** 2026-08-21 — pinned to `2026-07` (the newest *stable*; `2026-10` was already served but is a release candidate). `scripts/contract-shopify.ts` now fails when the pin is no longer served and warns at more than two versions behind |
| **G-5a** | **`LineItem.totalTaxSet` does not exist.** The orders query had selected it since the connector was written, and it exists in no currently supported version (checked 2025-10 through 2026-07; it lives on `Order`, not on a line). Per-line VAT comes from `taxLines[].priceSet`, and a line can carry several. | **RESOLVED** 2026-08-21 — the query reads `taxLines { rate priceSet { … } }` and `parseLine` sums them exactly, over decimal strings and never a float. Four new tests, mutation-tested |
| **G-5b** | The same wrong field appeared **twice**, because the paginated query and the bulk mutation each carried their own copy of the field list — and the bulk one is invisible to schema validation, since GraphQL does not validate inside a block string. | **RESOLVED** 2026-08-21 — both documents are composed from one set of leaf-field constants, and a test asserts the bulk mutation names no field the paginated query does not |
| **G-5c** | **`parseMoney` rejected the amounts Mollie actually sends.** Mollie writes the figures inside `settlement.periods` with **four** decimals (`"2.5410"` — six iDEAL transactions at €0.35 plus 21 % VAT), while the payout amount above has two. `extractCostLines` handed those to `parseMoney`, which correctly refuses to truncate money, and the `catch` **skipped the cost line**. On a real settlement every transaction-fee line would have vanished and every payout would have failed its balance check. The corpus never saw it: `toMollieAmount` generates two decimals. | **RESOLVED** 2026-08-21 — new `parseMoneyRounded` in `packages/finance` rounds half-away-from-zero, reports what it discarded, and the adapter writes it into the line description. The corpus now generates four decimals inside `periods`. **Proven by reverting the fix: the fee line disappears and the balance assertion throws** |
| **G-6** | `QueryRoot.currentBulkOperation` — used for backfill polling — is **deprecated in all four supported versions**, with *"Use `bulkOperations` with status filter instead."* as the reason. Deprecated is not removed, so nothing failed; but a field already deprecated everywhere is a field that disappears next, and it would disappear on the backfill path, which only runs for a *new* customer. | **RESOLVED** 2026-08-21 — migrated to `bulkOperations(first: 1, sortKey: CREATED_AT, reverse: true)`, deliberately without a status filter so a `COMPLETED` or `FAILED` export stays visible. Two tests, one of which fails if the deprecated field returns |

**And one thing that is not a defect but is worth knowing.** Mollie's spec does
**not declare** `settlementAmount` on payments, refunds or chargebacks, yet shows
it in its own example responses. We read it — it is the amount actually settled,
after conversion and fees — so we depend on a field Mollie does not formally
promise. `contract-mollie` reports that as a warning on every run rather than
quietly passing. See [SRC-040](sources.md).

**What none of this changes.** These scripts prove our assumptions match the
vendors' published contracts. They do not prove the vendors honour their own
contracts, and they do not replace the first supervised live run. That gap closes
in exactly one place, and it is not here.

---

## Phase 12 findings — measured 2026-08-21

Six findings. Four are one defect in four layers: **the test harness could report
success while a quarter of the suite never ran.** Two are not code at all, and
they are the ones that made the other four possible.

| # | Finding | Status |
|---|---|---|
| **G-0** | Phase 11 was never committed. 171 modified and 50 untracked files, last commit two days old. The untracked half included the Shopify connector, migration 012, four CI guards that `ci.yml` invokes by name, the icon set, the design-system token layer and the root `npm run dev`. One `git clean -fd` would have deleted it; there was no second copy. | **RESOLVED** 2026-08-21 — eight commits, `baf32e8`…`35cc51e` |
| **G-0b** | **There is no git remote.** `git remote -v` is empty and `gh` is not installed, so `.github/workflows/ci.yml` — 600 lines of guards, including `schone-kloon`, which exists to prove that "it works on my machine" is not the standard — **has never executed once.** Every "green" in this repository means green on one laptop. | **RESOLVED** 2026-09-27. Private repository `Alessio2005/stroomlijn-ai`; CI ran on GitHub for the first time and found G-16 to G-24, among them that the workflow had been unparseable since 2026-08-22. See [ci_cd.md](../08_operations/ci_cd.md) |
| **G-1a** | `global-postgres.ts` skipped the bundled PostgreSQL whenever the database URLs were *set*, never checking whether anything answered. With `.env` pointing at a stopped cluster: 19 fallen files, 26 red tests, 248 silently skipped. | **RESOLVED** 2026-08-21 — it opens a real connection now; an unreachable URL counts as absent |
| **G-1b** | The fallback that G-1a opened **had never run on Windows**. `initdb` inherited the system locale (WIN1252), and `db:prepare` died on *"new encoding (UTF8) is incompatible with the encoding of the template database"*. | **RESOLVED** 2026-08-21 — `initdbFlags: ['--encoding=UTF8', '--locale=C']`, and `TEMPLATE template0` on the `CREATE DATABASE`. The second is a production fix: any cluster initialised with a non-UTF8 locale would have hit it |
| **G-1c** | `vitest-count-reporter.mjs` counted collected tasks and set `full: true` on the sole condition that both projects ran. A fallen run therefore wrote the same numbers as a green one, and `docs:check` validated every document against it and passed. | **RESOLVED** 2026-08-21 — the measurement carries `passed`/`failed`/`skipped`/`green`; `docs:check` treats a full-but-red run as a hard error |
| **G-1d** | **`vitest run` exits 0 when a test file fails during setup.** Measured directly: one failed file, ten skipped tests, exit code 0. This is why the three above were invisible — every automated consumer of that exit code saw success. | **RESOLVED** 2026-08-21 — `npm test` is `scripts/run-tests.mjs`, which derives the exit code from the measurement. Cannot be fixed in a reporter: vitest sets its code after reporters run. CI job `harnas-faalt-hard` asserts the inversion |

**What none of this changes.** The suite was and is 1063/1063 green when a
database is present. Nothing was found to be wrong with the *product*; what was
wrong was the ability to know that.

---

## Phase 11 findings — measured 2026-08-20

Fourteen findings, moved here from the phase brief so that the audit is where
they live afterwards rather than a prompt nobody opens again. Every one had
evidence when it was written; every one carries its status now.

Eleven of the fourteen are a single defect wearing different clothes: **a
document, a comment or a config value that describes a version of this product
that no longer exists.** That is what DEC-025 and the two new guards are aimed
at — not at the fourteen individually.

| # | Finding | Status |
|---|---|---|
| **F-01** | The dashboard was not an app and had no icon. `apps/web/public/` held four files, all fonts: no manifest, no service worker, no favicon of any kind, no `<link rel="icon">` in `index.html`. A browser tab rendered the generic blank-page glyph and the dashboard could not be installed anywhere. | **RESOLVED** 2026-08-20 — Workstream B, [DEC-023](decisions.md#dec-023) |
| **F-02** | Opening the app demanded a password before it said what it was. Every address outside `/register` and the four public paths rendered `<Login />`, so `app.stroomlijn.ai/` showed a stranger a password field. | **RESOLVED** 2026-08-20 — Workstream C, [DEC-024](decisions.md#dec-024) |
| **F-03** | Three dead class names on the first screen every customer sees: `.app-orbs`, `.orb`, `.orb-1`/`.orb-2` in `views/Login.tsx`, with no definition in any of the five stylesheets. Leftovers from the Phase 9 dark theme, whose own report claimed the orbs went from 2 to 0 — they went to 0 in the CSS and stayed in the markup. | **RESOLVED** 2026-08-20 — Workstream D, plus a `style:check` rule that fails the build on any class used and never defined |
| **F-04** | The design system was documented in three mutually exclusive versions. `design_system.md`, `tokens.css` and `design-drift.mjs` described Phase 10 (light); `decisions.md` DEC-020, `current_state.md` and `changelog.md` still described Phase 9 (dark). Three documents carrying `source_of_truth: true` described an interface that did not exist. | **RESOLVED** 2026-08-20 — [DEC-022](decisions.md#dec-022), `current_state.md`, and a Phase 10 changelog entry |
| **F-05** | `stroomlijn-platform/README.md` stated a test count 269 tests out of date. `docs-check.mjs` catches this in `/docs/**` and did not read the platform README. Fifth time that number has been wrong. | **RESOLVED** 2026-08-20 — the number is gone from the README, and `docs:check` now reads it |
| **F-06** | Seventeen documents carried a `last_updated` that was a fiction — `decisions.md` claimed 2026-08-11 while containing a decision dated 2026-08-19. `docs-check.mjs` verified the field existed, not that it was true. | **RESOLVED** 2026-08-20 — dates corrected and [DEC-025](decisions.md#dec-025) makes the claim measured |
| **F-07** | `audit.md` still listed a resolved CRITICAL as CRITICAL: CRIT-02 was resolved 2026-08-18 and this file was untouched. `master_roadmap.md` gate G1 still listed *"CRIT-02 answered"* as a gate condition. | **RESOLVED** 2026-08-20 — CRIT-02 statused, every finding statused, G1 restated |
| **F-08** | `reconciliation_engine.md` §7 listed five built subsystems as missing under the heading *"What is NOT connected yet"*: Mollie ingestion, the Exact open-item path, the repository layer, the HTTP routes with the approval UI, and the job queue. All five had shipped in Phase 5/5.2. | **RESOLVED** 2026-08-20 — §7 rewritten against the file names |
| **F-09** | `open_questions.md` priced its most important question at a retired price: OQ-P0-003 asked *"Will anyone pay €750/month"* while [DEC-002](decisions.md) had been retired on 2026-08-12 in favour of [DEC-013](decisions.md#dec-013). | **RESOLVED** 2026-08-20 — restated, with the original kept struck through |
| **F-10** | The live website had no way to reach the application, and no runbook step to change that. `VITE_STROOMLIJN_APP_URL` is empty in a production build, so `HAS_PORTAL` is false and *Inloggen* does not render; `/inloggen` and `/aanmelden` 301 to `/contact`. | **PARTIALLY RESOLVED** 2026-08-20 — the switch is now an ordered, verifiable runbook procedure (E1). **It is deliberately not thrown**: step 1 is DNS, and DNS does not exist. Founder checklist item 3. |
| **F-11** | The marketing site had no deployment configuration in the repository. `docker-compose.yml` builds four services and none is the website; the Caddyfile binds `app.stroomlijn.ai` only. | **RESOLVED (configuration)** 2026-08-20 — a `website` service and a `stroomlijn.ai` site block exist. **The hosting choice itself is a founder decision** ([DEC-010](decisions.md), OQ-P0-005) because a static host is a subprocessor. |
| **F-12** | `router.ts` documented a dashboard that had not existed for two phases: *"Het dashboard heeft precies zeven schermen"*. | **RESOLVED** 2026-08-20 — corrected, and the surrounding comment sweep is Workstream D4 |
| **F-13** | The Shopify connector does not exist. `docs/05_integrations/shopify.md` is a design brief with `status: research` and the sentence *"No Shopify code exists anywhere in the repository."* | **RESOLVED (code)** 2026-08-20 — Workstream F. **The connector has never run against a real store**, and CON-03 — which reference field ties a Shopify order to a Mollie payment — is still OPEN and BLOCKING. Founder checklist item 9. |
| **F-14** | Three files disagreed about the required Node version. `.nvmrc` said 22; the root and website `package.json` said `>=22`; the platform `package.json` said `>=20`; the platform README said *"Node 20+ (zie `.nvmrc`)"* — citing the file that contradicted it. CI resolved it by accident, via `node-version-file: .nvmrc`. | **RESOLVED** 2026-08-20 — all four say 22, and `npm run doctor` fails when they disagree |

**Three of the fourteen are not fully closed, and saying so is the point:** F-10
waits on DNS, F-11 waits on a hosting decision, and F-13's code exists but has
never seen a real store. Each is in
[founder_checklist.md](../08_operations/founder_checklist.md) with what it blocks.


---

## What is genuinely good, and should not be "improved"

Stated plainly, because an agent reading only the findings above would draw the
wrong conclusion and start rewriting things that work.

- **Tenant isolation is real.** RLS on every tenant table, and the application
  role does not own the tables, so it cannot bypass RLS. `assertRowLevelSecurity()`
  refuses to boot if the role is superuser or owner. Explicit cross-tenant tests.
- **The token vault is the best idea in the codebase.** Customer OAuth tokens never
  reach n8n; the Control Plane injects them on the outbound call, behind a host
  allowlist. Revocation is instant, rotation touches no workflow, and compromising
  n8n yields no customer tokens.
- **Refresh-token rotation with reuse detection** — replaying a retired token kills
  every session for that user. Better than most production systems.
- **Webhook ingress is correct** — raw bytes preserved, per-source signature
  verification, idempotency enforced by unique index, persisted before the 202.
- **CI has a secrets gate** that fails the build on committed `.env` files or
  filled-in keys, plus typecheck, RLS verification and image builds.
- **The test suite runs green with 0 skipped** — run `npm test` for the count; it
  is deliberately not restated here, because this is the fifth document that had
  it wrong — including cross-tenant isolation,
  crypto, rotation, backup, the job queue under contention, and the Exception →
  Action bridge. Executed against a real PostgreSQL 18.4 with the application on a
  non-superuser role — an earlier attempt on a WASM Postgres passed while silently
  bypassing RLS, so the engine the suite runs on is itself part of the assurance.
- **The expression language cannot compute.** No `eval`, no `vm`; `1 + 1` raises
  rather than returning 2. A workflow is data, not code. That is a deliberate and
  unusually good security decision.
