---
title: Risk Register
status: active
owner: founder
last_updated: 2026-08-21
source_of_truth: true
confidence: MEDIUM
review_date: 2026-09-12
---

# Risk Register

Every risk that could materially change the outcome, with the evidence that
supports it and the observable event that should force a decision.

**Probability:** LOW (<20%) · MEDIUM (20–60%) · HIGH (>60%) — over the next
12 months unless stated.
**Impact:** LOW (annoying) · MEDIUM (months or thousands of euros) ·
HIGH (changes the strategy) · CRITICAL (ends the company or makes it illegal).

**A risk without a trigger is a worry.** Every entry names an observable event
that forces the mitigation, so the decision is made by evidence rather than by
mood.

---

## Top 5 by expected damage

| # | Risk | P | I | Why it leads |
|---|---|---|---|---|
| 1 | [MKT-01](#mkt-01) — the wedge is too small to reach the revenue ambition | HIGH | HIGH | Arithmetic already suggests it; nothing else matters if true |
| 2 | [PRD-01](#prd-01) — the order reference is not machine-readable | MEDIUM | CRITICAL | Removes tier 1 of matching; product becomes assisted guessing |
| 3 | [MKT-02](#mkt-02) — nobody pays €750/month | MEDIUM | CRITICAL | Zero customers; A2X anchors 10–25× lower |
| 4 | ~~[LEG-01](#leg-01) — n8n licence exposure at first invoice~~ | — | — | **RESOLVED 2026-08-18** — the engine is removed ([DEC-008](decisions.md#dec-008)) |
| 5 | [FND-01](#fnd-01) — solo-founder capacity below what the plan needs | HIGH | HIGH | Unmodelled; every plan assumes it away |

---

## Market

### MKT-01 — The wedge contains too few businesses to reach the revenue ambition {#mkt-01}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** [RF-01](research_plan.md#rf-01) puts the Shopify+Mollie+Exact
  intersection at ~70–440 businesses (INFERRED, 6.3× range). €3M ARR at €1,250
  average would require 200 customers — 45% of the most optimistic estimate of
  the entire market, and nearly 3× the pessimistic one.
- **Mitigation:** treat the wedge as a *sharp entry point*, not the company.
  Keep the architecture provider-agnostic (canonical model + connector
  abstraction) so expansion does not require re-engineering. Keep the MVP
  frozen to one combination until evidence justifies more.
- **Trigger:** OQ-P0-002 returns fewer than 300 businesses → the standalone
  wedge is a lifestyle business; choose deliberately between bootstrap
  economics and provider-agnostic expansion, and rewrite the financial model
  to match.
- **Owner:** founder · **Status:** OPEN

### MKT-02 — Nobody pays the price we are asking {#mkt-02}

> *Heette tot 2026-08-20 "Nobody pays €750/month".* Dat bedrag is
> [DEC-002](decisions.md) en die is op 2026-08-12 teruggetrokken; de hypothese
> staat in [pricing_strategy.md](../02_strategy/pricing_strategy.md). Het risico
> zelf verandert niet — alleen het getal waar het over gaat.

- **Probability:** MEDIUM · **Impact:** CRITICAL
- **Evidence:** zero customers, zero discovery interviews recorded (ASM-002,
  B4). A2X lists from ~$29–79/month for the same core mechanism
  ([RF-02](research_plan.md#rf-02)); Exact App Store incumbents charge ~€100
  one-off (SRC-014).
- **Mitigation:** run G0 before writing connector code. Test the price in
  discovery, not after building. Prepare a defensible value argument for a
  10–25× premium, or prepare to change the price.
- **Trigger:** ≤1 of 5 pilot offers converts at list price → the price or the
  problem is wrong. Do not "try harder"; change one of them.
- **Owner:** founder · **Status:** OPEN

### MKT-03 — The pain is real but not acute enough to be a budget line {#mkt-03}

- **Probability:** MEDIUM · **Impact:** HIGH
- **Evidence:** none either way — ASM-001 is founder intuition. Reconciliation
  friction is chronic and irritating, which is exactly the category of problem
  businesses tolerate indefinitely.
- **Mitigation:** in discovery, ask what they do *today* and how long it takes,
  not whether they would like it automated. Measure minutes, not enthusiasm.
- **Trigger:** <5 of 10 interviewees describe it as acute → stop and re-pick
  the wedge (G0).
- **Owner:** founder · **Status:** OPEN

---

## Product

### PRD-01 — The Shopify order reference is not reliably machine-readable in Mollie {#prd-01}

- **Probability:** MEDIUM · **Impact:** CRITICAL
- **Evidence:** [RF-03](research_plan.md#rf-03) /
  [CON-03](contradictions.md#con-03). Mollie's official Shopify documentation
  describes a *manual* lookup via a payment code; no documentation found that
  the prebuilt app writes a structured order ID to `metadata`.
- **Mitigation:** answer OQ-P0-SHOPIFY-MOLLIE-REFERENCE empirically before any
  matching code. Design the matching hierarchy with tier 1 treated as
  *optional*, so the engine degrades rather than breaks.
- **Wat er op 2026-08-20 van die mitigatie is gedaan:** de tweede helft wél, de
  eerste niet. De matching-hiërarchie behandelt de deterministische verwijzing
  als optioneel en de connector levert **alle** kandidaten benoemd en
  ongeïnterpreteerd (`orderReferenceCandidates`), zodat het antwoord straks één
  functie is en geen herbouw. Maar de connector is gebouwd *vóórdat* de vraag
  empirisch beantwoord was, en dat is precies wat hier stond dat niet moest.
  Zie [shopify.md](../05_integrations/shopify.md) §"Reference extraction".
- **Trigger:** result is UNRELIABLE → re-derive the matching hierarchy and
  re-run the G2 band estimate before committing to the wedge.
- **Owner:** engineering · **Status:** **OPEN en BLOKKEREND.** Founder-checklistpunt 4.

### PRD-02 — Match rate lands in the 70–90% band {#prd-02}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** [CON-01](contradictions.md#con-01). This is the most likely
  single outcome and currently the least well-handled one — three documents let
  it pass a gate that ASM-009 calls failure.
- **Mitigation:** adopt the three-band decision rule with an explicit
  CONDITIONAL outcome. Add "minutes of manual work per 100 orders, before and
  after" as a mandatory second measure.
- **Trigger:** measured rate in 70–90% → do not proceed on the match rate
  alone; produce the residual-work answer first.
- **Owner:** engineering · **Status:** OPEN

### PRD-03 — Match rate is measured but product value is not {#prd-03}

- **Probability:** HIGH · **Impact:** MEDIUM
- **Evidence:** HIGH-04 in [audit.md](audit.md) — ROI is computed from
  customer-entered guesses with no measured baseline; the UI does not label it
  as an estimate.
- **Mitigation:** measure a real before/after baseline in pilot one. Label
  every ROI figure in the UI as an estimate with its inputs visible.
- **Trigger:** first pilot goes live without a recorded baseline → the ROI
  claim can never be substantiated for that customer.
- **Owner:** founder + engineering · **Status:** OPEN

---

## Technical

### TEC-01 — Exact Online rate limits make onboarding slow enough to lose deals {#tec-01}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** [RF-06](research_plan.md#rf-06). 5,000 calls/company/day on base
  editions; a 12-month backfill for a 1,500-orders/month merchant is ~14 days.
- **Mitigation:** resumable cursor-based backfill; per-administration daily
  budget with headroom reserved for live traffic; honest onboarding promise
  ("12 months of history over the first two weeks"). Confirm whether the ICP
  runs Exact Premium (30,000/day), which changes the maths materially.
- **Trigger:** a prospect requires same-week full historical reconciliation →
  either scope to forward-only, or the deal is not winnable on base edition.
- **Owner:** engineering · **Status:** OPEN

### TEC-02 — Execution runs in-process; a crash loses a financial write {#tec-02}

- **Probability:** MEDIUM · **Impact:** HIGH
- **Evidence:** MED-01 in [audit.md](audit.md). `StroomlijnEngine` runs in the
  web process after acknowledging the webhook. No queue, no retry, no record.
- **Mitigation:** introduce a job queue behind the existing engine port before
  the first paying tenant. The port was designed for this.
- **Trigger:** first paying tenant → this must already be done. Acceptable at
  zero customers, unacceptable the moment money and financial writes coincide.
- **Owner:** engineering · **Status:** OPEN

### TEC-03 — The reconciliation core does not exist and is a substantial new subsystem {#tec-03}

> **Gebouwd, en de trigger is overtreden. Gestatust 2026-08-20.**
>
> Alles wat hieronder als ontbrekend staat, bestaat: het canonieke model, de
> matching-engine, de uitzonderingentaxonomie, de policy-engine, financiële
> goedkeuring met hervalidatie, de gouden suite — en sinds 2026-08-20 de
> Shopify-connector.
>
> **De trigger van dit risico luidt: "elke verleiding om de Shopify-connector te
> beginnen vóórdat G0 slaagt → weiger. Dit is de duurste beschikbare fout."**
> G0 staat op nul van de tien gesprekken. De connector is er toch gekomen, op
> opdracht van de eigenaar in fase 11. Dat is geen reden om deze regel te
> herschrijven — het is precies de reden om hem te laten staan, want het risico
> dat hij beschrijft is nu gelopen en niet weggenomen. Zie
> [CON-02](contradictions.md#con-02) en founder-checklistpunt 1.

- **Probability:** HIGH (it is a fact, not a risk of one) · **Impact:** HIGH
- **Evidence:** CRIT-01 in [audit.md](audit.md#crit-01) — no Shopify connector,
  no canonical transaction model, no matching engine, no exception taxonomy, no
  policy engine, no financial approval with revalidation, no golden test suite.
- **Mitigation:** do not rewrite the platform — auth, RLS, vault, billing,
  engine and observability are genuinely reusable. Build the reconciliation core
  on top, and only after G0 and G2.
- **Trigger:** any temptation to start the Shopify connector before G0 passes →
  refuse. This is the single most expensive available mistake.
- **Owner:** engineering · **Status:** **PARTLY CLOSED 2026-08-20** — de code bestaat, de
  volgorde-overtreding staat. Wat resteert is een echte run met echte gegevens.

---

## Security

### SEC-01 — Stroomlijn aggregates OAuth access to a merchant's commerce, payment and accounting systems {#sec-01}

- **Probability:** LOW · **Impact:** CRITICAL
- **Evidence:** [threat_model.md](../07_security_compliance/threat_model.md).
  A single compromised Stroomlijn account yields access to the merchant's full
  financial stack. This is a higher-value target than any of the three systems
  individually.
- **Mitigation:** already strong — RLS with a non-owner application role, boot
  assertion, token vault with tokens never reaching n8n, refresh-token rotation
  with reuse detection, signed webhook ingress, CI secrets gate.
  **Do not degrade these.**
- **Trigger:** any change that would let the application role own tables, or put
  customer tokens inside n8n → block the change.
- **Owner:** engineering · **Status:** MITIGATED, monitored

### SEC-02 — Outbound host allowlist does not stop DNS rebinding {#sec-02}

- **Probability:** LOW · **Impact:** HIGH
- **Evidence:** MED-02 in [audit.md](audit.md). A hostname allowlist resolves at
  request time; attacker-controlled DNS can point an allowed host at an internal
  IP.
- **Mitigation:** egress proxy with IP-level checks, or resolve-then-connect-to-
  resolved-IP.
- **Trigger:** before any customer-configurable outbound URL is exposed.
- **Owner:** engineering · **Status:** OPEN

---

## Legal

### LEG-01 — n8n licence exposure the moment a customer is invoiced {#leg-01}

> **RESOLVED 2026-08-18.** De motor is verwijderd in plaats van gelicentieerd.
> Zie [DEC-008](decisions.md#dec-008) en [CON-07](contradictions.md#con-07).
> Gestatust op 2026-08-20; hij stond twee dagen open nadat hij dicht was.

- **Probability:** MEDIUM · **Impact:** HIGH
- **Evidence:** [RF-04](research_plan.md#rf-04) /
  [CON-07](contradictions.md#con-07). n8n's own help centre states that hosting
  and managing clients' workflows and credentials in an internal n8n instance
  requires an Enterprise licence (SRC-020). `workflows.engine` still defaults to
  `'n8n'`.
- **Mitigation, in this order:** (1) written confirmation from
  `license@n8n.io` — days, free; (2) migrate every workflow to
  `StroomlijnEngine` and make the reconciliation vertical
  `StroomlijnEngine`-only — greenfield, costs nothing; (3) Dutch IT/IP counsel
  if (1) is unfavourable.
- **Trigger:** first invoice. No paid tenant may hold a workflow with
  `engine = 'n8n'` until this is answered in writing.
- **Owner:** founder + counsel · **Status:** **RESOLVED 2026-08-18**

> **How it was resolved.** Mitigation (2) was taken to its conclusion: rather than
> migrating workflows off the external engine and keeping it around, the engine
> was removed entirely — adapter, client, infrastructure and vendored source.
> Migration 011 reduces `workflows.engine` to a single permitted value, so a paid
> tenant *cannot* hold a workflow on the old engine; the database rejects the row.
> Options (1) and (3) were not needed.
>
> The risk is now enforced rather than tracked: a CI guard fails if the engine's
> name reappears in application code, and a second guard fails on any dependency
> whose licence falls outside a permissive allowlist. Both were verified to fail on
> a deliberate regression. See [ADR-N8N-002](adr_n8n_removal.md) and
> [licence_inventory.md](../07_security_compliance/licence_inventory.md).

### LEG-02 — No legal entity exists that can sign a DPA {#leg-02}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** `B.V. i.o.` cannot sign. OQ-P0-006, blocker B5. A pilot
  processing financial personal data without a valid processor agreement is a
  GDPR breach from day one.
- **Mitigation:** incorporate, or contract deliberately as a sole trader with
  the liability that implies. **Do not** let this block the offline G2 test —
  see [CON-02](contradictions.md#con-02).
- **Trigger:** before any real customer data is processed in production.
- **Owner:** founder · **Status:** OPEN

### LEG-03 — Unsubstantiated quantified performance claims {#leg-03}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** HIGH-02 and HIGH-04 in [audit.md](audit.md). "Errors down 90%+",
  "5–20 hours/week saved", "AVG & EU AI Act: geregeld" — all published with zero
  customers and no measurement.
- **Mitigation:** remove or qualify before the site is deployed. Nothing is live
  yet, so this costs nothing today and would cost a great deal later.
- **Trigger:** website deployment.
- **Owner:** founder · **Status:** OPEN

---

## Compliance

### CMP-01 — EU AI Act Article 50 obligations already apply {#cmp-01}

- **Probability:** HIGH · **Impact:** MEDIUM
- **Evidence:** [RF-05](research_plan.md#rf-05). The Digital Omnibus entered
  into force 2026-07-27 and deferred Annex III to 2027-12-02 — but **Article 50
  transparency was not amended and applies from 2026-08-02**, with the
  Article 50(2) watermarking deadline at **2026-12-02** (SRC-024).
- **Mitigation:** the deferral does not help; Stroomlijn's exposure was never
  Annex III. Write the Annex III assessment (ASM-008), and ensure any
  AI-generated explanation shown to a user is disclosed as such.
- **Trigger:** 2026-12-02 watermarking deadline; and any marketing claim of AI
  Act compliance before the assessment exists.
- **Owner:** founder · **Status:** OPEN

### CMP-02 — `audit_log` grows without bound and contains personal data {#cmp-02}

- **Probability:** HIGH · **Impact:** MEDIUM
- **Evidence:** MED-03 in [audit.md](audit.md). Actor, IP and user agent are
  retained indefinitely. GDPR requires a defined retention period.
- **Mitigation:** 24-month retention, implemented, documented in
  [retention.md](../07_security_compliance/retention.md).
- **Trigger:** first production deployment.
- **Owner:** engineering · **Status:** OPEN

### CMP-03 — Peppol / e-invoicing timing misread into a sales claim {#cmp-03}

- **Probability:** LOW · **Impact:** MEDIUM
- **Evidence:** [CON-08](contradictions.md#con-08). No Dutch B2B mandate exists;
  trade press claiming a 2026/2027 obligation is describing Belgium (SRC-010).
  EY recommends domestic B2B from 2030-01-01 with consultation in Q4 2026
  (SRC-021).
- **Mitigation:** keep Peppol out of the wedge and out of marketing. Review at
  the Q4 2026 consultation.
- **Trigger:** Q4 2026 internet consultation; or a paying customer requiring it.
- **Owner:** founder · **Status:** MONITORED

---

## Financial

### FIN-01 — The financial model forecasts a business that is not being built {#fin-01}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** CRIT-04 in [audit.md](audit.md). Projections built from agency
  line items; no CAC derivation, no churn assumption, LTV not calculable,
  €102k Y1 personnel cost against a solo founder, scenarios that are the same
  model scaled.
- **Mitigation:** rebuild from SaaS pricing with individually falsifiable
  assumptions, and bound the top line by [RF-01](research_plan.md#rf-01).
- **Trigger:** any use of the model in a bank, Qredits or investor conversation
  before it is rebuilt → that would be misrepresentation by omission.
- **Owner:** founder · **Status:** OPEN

### FIN-02 — Metered "executions" pricing is not comprehensible to the buyer {#fin-02}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** ASM-012. "Executions" is an engineering unit; a webshop owner
  counts orders. An unpredictable overage bill damages trust at exactly the
  wrong moment.
- **Mitigation:** test comprehension in discovery — show the pricing page and
  ask them to explain it back. Per-order billing is likely clearer and
  revenue-neutral.
- **Trigger:** ≥2 of 10 interviewees cannot explain the pricing back → change
  the unit.
- **Owner:** founder · **Status:** OPEN

---

## Founder

### FND-01 — Solo-founder capacity is below what every plan assumes {#fnd-01}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** HIGH-06 in [audit.md](audit.md), ASM-010. The plan concurrently
  requires product development, sales, discovery, support, operations,
  compliance, infrastructure and documentation. No capacity model exists.
- **Mitigation:** build
  [solo_founder_model.md](../09_finance/solo_founder_model.md) with an explicit
  weekly budget and a stated list of what gets dropped. Until there is revenue,
  the honest answer is that one track runs at a time.
- **Trigger:** onboarding exceeds ~16 hours per customer → self-service is a
  prerequisite to growth, not a later phase.
- **Owner:** founder · **Status:** OPEN

### FND-02 — Documentation workload consumes the time the experiments need {#fnd-02}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** 86 documents exist and zero customer interviews have been
  recorded. That ratio is itself the finding.
- **Mitigation:** documentation exists to make the next decision easier. The
  next decisions are G0 (interviews) and OQ-P0-SHOPIFY-MOLLIE-REFERENCE (hours
  of testing). Neither requires another document.
- **Trigger:** a third full documentation pass before the first customer
  interview → stop writing and go talk to merchants.
- **Owner:** founder · **Status:** OPEN

---

## Competition

### CMP-A01 — The wedge is already occupied by cheaper incumbents {#cmp-a01}

- **Probability:** HIGH · **Impact:** HIGH
- **Evidence:** HIGH-05 in [audit.md](audit.md) and SRC-014 — the Exact Online
  App Store already lists a Mollie reconciliation module and a Shopify→Exact
  integration; xCore and ZioSync sell the same reconciliation at ~€100 one-off
  setup with free trials. [RF-02](research_plan.md#rf-02) adds A2X at
  $29–79/month.
- **Mitigation:** the defensible difference is *exception handling with
  explained, auditable, human-approved resolution* rather than a sync that
  silently fails. That is narrower and more honest than "we connect Shopify to
  Dutch bookkeeping" — which is already occupied. It must be verified, not
  asserted: trial the incumbents and document precisely what breaks.
- **Trigger:** an incumbent ships explained exception handling with approval →
  the differentiation is gone; re-pick.
- **Owner:** founder · **Status:** OPEN

### CMP-A02 — A2X or an equivalent adds Exact Online and Mollie {#cmp-a02}

- **Probability:** LOW–MEDIUM · **Impact:** HIGH
- **Evidence:** A2X's Exact Online support is currently **UNKNOWN**
  ([RF-02](research_plan.md#rf-02)). If it already exists, a large part of the
  differentiation argument is gone today rather than later.
- **Mitigation:** verify immediately — one email or trial signup. Then decide
  whether the argument survives.
- **Trigger:** confirmation that A2X supports Exact Online → rewrite
  positioning and pricing before any further build.
- **Owner:** founder · **Status:** OPEN — cheap, do this week

---

## Distribution

### DST-01 — The accountant channel is assumed rather than tested {#dst-01}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** ASM-005, confidence LOW. Accountants are the persona with veto
  power ([icp.md](../02_strategy/icp.md) — "Peter"), which is not the same as
  being a willing reseller. Delegated cross-tenant access does not exist in the
  product.
- **Mitigation:** keep it a strategic option. Run three direct pilots first.
  Do not build the Accountant Control Tower before evidence justifies it.
- **Trigger:** ≥3 of 5 accountancy firms express concrete resale interest →
  promote from option to plan. Fewer → it is a referral channel at best.
- **Owner:** founder · **Status:** OPEN

### DST-02 — No distribution exists at all today {#dst-02}

- **Probability:** HIGH (it is a fact) · **Impact:** HIGH
- **Evidence:** nothing deployed, no DNS, marketing site built but not live,
  zero interviews (blockers B1, B4).
- **Mitigation:** the Exact Online App Store is where Exact users already look
  and where the incumbents already are. Investigate listing requirements early
  even though the build comes later.
- **Trigger:** G0 passes → distribution becomes the binding constraint, not
  product.
- **Owner:** founder · **Status:** OPEN

---

## Platform dependency

### PLT-01 — Mollie is building reconciliation and accounting integrations itself {#plt-01}

- **Probability:** MEDIUM · **Impact:** HIGH
- **Evidence:** [RF-03](research_plan.md#rf-03). Mollie's own documentation
  index lists *Flexible bank transfer reconciliation (Beta)*, Settlement and
  Balance Reports, a **Mollie for Pennylane** accounting integration and a
  **Mollie Settlement Sync module for Odoo** (SRC-016).
- **Assessment:** this is the risk pattern that kills integration businesses —
  the platform absorbs the integration layer. Mollie has not shipped an Exact
  Online integration, and a PSP has limited incentive to own Dutch ledger
  semantics. But the direction is visible and it should be monitored rather
  than discovered.
- **Mitigation:** provider-agnostic architecture reduces single-platform
  exposure. Compete on the exception layer, which is where a PSP has least
  incentive to go.
- **Trigger:** Mollie announces an Exact Online integration → re-evaluate the
  wedge immediately.
- **Owner:** founder · **Status:** MONITORED

### PLT-02 — Shopify app model is undecided and it changes timeline and distribution {#plt-02}

- **Probability:** MEDIUM · **Impact:** MEDIUM
- **Evidence:** MED-07 in [audit.md](audit.md), OQ-P0-004. Public app means App
  Store listing, Shopify review, mandatory GraphQL and ongoing compliance;
  custom app per merchant means no review and no distribution.
- **Mitigation:** custom app per merchant for the first three pilots — no
  review, faster. Decide the public-app question only when pilots convert.
- **Trigger:** fourth pilot, or a decision to pursue App Store distribution.
- **Owner:** founder · **Status:** OPEN

### PLT-03 — Exact Online is the hardest dependency and the least substitutable {#plt-03}

- **Probability:** LOW · **Impact:** HIGH
- **Evidence:** Exact owns the App Store that is the natural distribution
  channel, sets the rate limits that bound throughput ([RF-06](research_plan.md#rf-06)),
  and hosts the competitors (SRC-014). Stroomlijn depends on Exact for
  distribution, throughput and the ledger itself.
- **Mitigation:** provider-agnostic accounting connectors are the structural
  answer — the existing Moneybird, e-Boekhouden and SnelStart connectors are
  EXPANSION ASSETS precisely because of this
  ([CON-06](contradictions.md#con-06)).
- **Trigger:** Exact changes App Store terms adversely, tightens rate limits, or
  ships equivalent functionality natively.
- **Owner:** founder · **Status:** MONITORED

---

## Review

Reviewed monthly, and immediately after any gate passes or fails. A risk whose
trigger has fired and which is still marked OPEN is a process failure, not a
risk.

**Not yet written:** kill criteria — the conditions under which the wedge,
pricing, connector priority, architecture, distribution strategy or the company
itself must change. That belongs in
[go_to_market.md](../02_strategy/go_to_market.md) and is Phase 2 work.
Several triggers above are kill criteria in draft form.
