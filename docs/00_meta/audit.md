---
title: Audit — findings against documentation, code and external reality
status: active
owner: founder
last_updated: 2026-08-11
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

### MED-02 — `http.request` allowlist does not stop DNS rebinding
Documented honestly in D-09. A hostname allowlist resolves at request time; an
attacker-controlled DNS record can point an allowed host at an internal IP.
Needs an egress proxy with IP-level checks, or resolve-then-connect-to-resolved-IP.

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

### MED-05 — No PKCE in the OAuth2 flow
`buildAuthorizationUrl` has no `code_challenge`. Not required by Moneybird or
Exact today. Shopify and future providers will want it. Build it once in the
declarative layer while there are only two providers.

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

---

## LOW

- **LOW-01** — `docs/README.md` describes the platform as an "automation platform for the Dutch SME", which no longer matches the ICP.
- **LOW-02** — `actor_id` is a raw UUID in the audit API response; the UI cannot render a human name.
- **LOW-03** — Two Mollie relationships exist (Mollie as a customer connector; Mollie/Stripe as Stroomlijn's own biller). Easy to confuse in code and in conversation; named explicitly in [mollie.md](../05_integrations/mollie.md).
- **LOW-04** — `workflow.update` audit metadata logs only `{ active }`; ROI parameters and names change silently, and those affect billing.
- **LOW-05** — SBI code 62020 in D-01 is plausible for consultancy; a SaaS product may fit 62010/63111 better. Check with the KvK at incorporation.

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
- **711 server + 17 web test cases, 0 skipped**, including cross-tenant isolation,
  crypto, rotation, backup, the job queue under contention, and the Exception →
  Action bridge. Executed against a real PostgreSQL 18.4 with the application on a
  non-superuser role — an earlier attempt on a WASM Postgres passed while silently
  bypassing RLS, so the engine the suite runs on is itself part of the assurance.
- **The expression language cannot compute.** No `eval`, no `vm`; `1 + 1` raises
  rather than returning 2. A workflow is data, not code. That is a deliberate and
  unusually good security decision.
