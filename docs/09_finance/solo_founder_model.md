---
title: Solo Founder Model and Unit Economics
status: ACTIVE
owner: founder
last_updated: 2026-08-12
source_of_truth: true
confidence: MEDIUM
review_date: 2026-11-12
---

# Solo Founder Model and Unit Economics

Built on the pricing in [pricing_strategy.md](../02_strategy/pricing_strategy.md):
€99 / €199 / €399, blended **ARPA €150**.

**Every number here is modelled, not measured.** There are zero customers. The
purpose is to find the point at which the founder becomes the bottleneck, and to
identify which single assumption most changes the answer.

---

## 1. Unit economics per customer per month

| Line | Amount | Basis | Confidence |
|---|---:|---|---|
| Revenue (ARPA) | €150 | Blend of €99/€199/€399 | HYPOTHESIZED |
| Infrastructure | −€4 | Shared VPS + Postgres + Redis, amortised at 50 customers | MEDIUM |
| Payment processing | −€3 | ~2% of €150 (Stripe/Mollie) | HIGH |
| LLM | −€2 | Hard cap. Deterministic core; AI only writes exception explanations | TARGET |
| Monitoring, mail, misc | −€1 | Sentry, Postmark, DNS | MEDIUM |
| **Non-labour COGS** | **−€10** | | |
| **Gross margin (ex-support)** | **€140 · 93%** | | |
| Support @ 0.5 hr × €65 | −€33 | Opportunity cost of founder time | **HYPOTHESIZED — see §4** |
| **Contribution margin** | **€107 · 71%** | | |

**The €2 LLM cap is a design constraint, not a forecast.** If reconciliation
requires an LLM call per transaction, this model breaks. The core matching must
be deterministic; AI is permitted only for generating the human-readable
explanation attached to an exception, and only once per exception. Target:

```text
≤ €2.00  LLM cost / customer / month
≤ €0.05  LLM cost / explained exception
€0       LLM cost / matched transaction
```

## 2. CAC, payback and LTV

| Metric | Value | Basis |
|---|---:|---|
| Founder hours per closed customer | 6–12 | Prospecting, demo, follow-up |
| CAC (opportunity cost @ €65/hr) | €390–€780 | No paid acquisition assumed |
| CAC payback | **3.6–7.3 months** | CAC ÷ €107 contribution |
| Monthly churn — optimistic | 3% | Typical SMB SaaS embedded in a finance workflow |
| Monthly churn — pessimistic | 5% | Typical SMB SaaS at a €99 entry price |
| Customer lifetime | 20–33 months | 1 ÷ churn |
| **LTV** | **€2,140–€3,530** | Contribution × lifetime |
| **LTV / CAC** | **2.7× – 9.1×** | |

**Read the bottom of that range, not the top.** At 5% churn and €780 CAC the
ratio is 2.7×, which is below the 3× rule of thumb and would mean growth barely
pays for itself. Churn is the single most dangerous unknown here and it cannot
be estimated from anything currently available.

**Retention is a product question, not a marketing one.** The thing that makes
this business work is that Stroomlijn becomes where the month-end close happens.
If it is a tool someone logs into occasionally, churn will be 5%+ and the model
is marginal.

## 3. Founder capacity model

Available: **45 hrs/week nominal, ~36 productive.** Anything above ~45 sustained
is a planning error, not a plan.

| Customers | New/mo | Support | Onboard | Sales | Eng | Admin | **Total hrs/wk** | Status |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 | 3 | 1.2 | 1.4 | 8 | 14 | 3 | **27.6** | Comfortable |
| 25 | 4 | 2.9 | 1.8 | 8 | 14 | 3 | **29.7** | Comfortable |
| 50 | 5 | 5.8 | 2.3 | 8 | 12 | 4 | **32.1** | Sustainable |
| 100 | 8 | 11.5 | 3.7 | 10 | 12 | 5 | **42.2** | **At the limit** |
| 150 | 10 | 17.3 | 4.6 | 10 | 12 | 5 | **48.9** | **Over — hire required** |
| 250 | 12 | 28.8 | 5.5 | 10 | 12 | 6 | **62.3** | Impossible solo |

Assumptions: support 0.5 hr/customer/month · onboarding 2 hrs/customer ·
engineering does not scale with customers but does not fall below 12 hrs/week
for maintenance, connectors and incidents.

### The founder becomes the bottleneck at ~110–130 customers (≈€17–20k MRR).

**First hiring trigger:** when support alone exceeds **10 hrs/week** — roughly
**87 customers, ≈€13k MRR**. Hire part-time support first, not an engineer.
Support is the load that scales linearly with revenue; engineering is not.

## 4. The assumption that decides everything

**Support hours per customer per month.** The model assumes 0.5. Sensitivity:

| Support hrs/cust/mo | Contribution margin | Founder saturates at | Verdict |
|---:|---:|---:|---|
| 0.25 | €124 (83%) | ~220 customers | Shape C reachable solo |
| **0.50** | **€107 (71%)** | **~120 customers** | **Base case** |
| 1.00 | €75 (50%) | ~60 customers | Shape A only; margins thin |
| 2.00 | €10 (7%) | ~30 customers | **Not a business.** €99/mo SaaS funded by €130/mo of founder labour |

At 2 hrs/customer/month the company is a consultancy wearing a SaaS price list.
This is the trap the whole strategy must avoid, and the only defence is that
**onboarding is self-service and exceptions are self-explaining.** Every hour of
hand-holding designed into the product is an hour multiplied by every customer,
forever.

**Measure this from customer one.** Log every support minute against a customer
ID. If the first three pilots average above 1 hour/month, stop selling and fix
the product before adding customers.

## 5. Standardisation targets

```text
≥80%   standard        works out of the box
≤20%   configuration   ledger accounts, journals, thresholds, approval tiers
  0%   custom code     per customer
```

**Hard rule:** no customer gets a code change. If two customers need the same
thing, it becomes configuration. If one customer needs something unique, they
are not a customer for this product. A solo founder who writes custom code per
customer has built an agency with a SaaS price, and the unit economics above
become fiction.

## 6. Profit before tax — solo, no salary drawn

| Customers | MRR | ARR | COGS/yr | Fixed costs/yr | **PBT/yr** |
|---:|---:|---:|---:|---:|---:|
| 10 | €1,500 | €18,000 | €1,200 | €6,000 | **€10,800** |
| 25 | €3,750 | €45,000 | €3,000 | €7,000 | **€35,000** |
| 50 | €7,500 | €90,000 | €6,000 | €8,000 | **€76,000** |
| 100 | €15,000 | €180,000 | €12,000 | €10,000 | **€158,000** |
| 150 | €22,500 | €270,000 | €18,000 | €45,000¹ | **€207,000** |
| 250 | €37,500 | €450,000 | €30,000 | €95,000² | **€325,000** |

Fixed costs: hosting baseline, accounting, insurance, tooling, KvK, legal.
¹ includes part-time support hire (~€35k). ² includes support + one engineer.

**50 customers — €90k ARR, €76k profit, ~32 hrs/week, one person.** That is a
genuinely good business and it is reachable. It should be treated as the
primary target, not as a milestone on the way to something else.

## 7. Revenue roadmap — gates, not dates

| Phase | MRR | Customers | What must be true first |
|---|---:|---:|---|
| **0** | €0 | 0 | G0 passes: ≥5 of 10 merchants call reconciliation acute. Pricing test run |
| **1** | €0–2k | 1–13 | One real Mollie→Exact reconciliation, correct and audited. n8n licence answered |
| **2** | €2–5k | 13–33 | ≥3 paying at list price. Support measured ≤1 hr/customer/mo |
| **3** | €5–15k | 33–100 | Self-service onboarding works. Churn measured, <5%/mo |
| **4** | €15–50k | 100–330 | First hire made. Second PSP or accounting system shipped on demand |
| **5** | €50k+ | 330+ | Accountant channel validated, or multi-provider expansion proven |

**Nothing after a phase starts before that phase's condition is met.** The most
expensive available mistake remains building phase 3 before phase 0 answers
whether anyone wants it.

## 8. What would falsify this model

- **Support exceeds 1 hr/customer/month** → margins collapse; see §4.
- **Churn exceeds 5%/month** → LTV/CAC falls below 3×; growth stops paying.
- **Onboarding cannot be self-service** → Model A is unsellable and the entry
  price must rise, which reintroduces every problem €750 had.
- **ARPA lands below €120** → too many customers on the €99 tier; either the
  volume tiers are wrong or the ICP skews smaller than assumed.
- **Infrastructure exceeds €10/customer/month** → the 93% gross margin
  assumption fails; likely caused by Exact API retries or unbatched sync.
