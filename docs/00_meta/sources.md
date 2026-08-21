---
title: Source Register
status: active
owner: research
last_updated: 2026-08-21
source_of_truth: true
---

# Source Register

Every external claim in this knowledge base that matters cites an ID from this
register. If a claim has no `SRC-` reference, treat it as **unverified**.

Reliability scale: **Primary** (the organisation that owns the fact) ·
**Secondary** (reputable reporting on a primary source) · **Tertiary** (trade
press, vendor blog — context only, never load-bearing).

---

### SRC-001 — CBS, AI use by Dutch businesses
- **URL:** https://www.cbs.nl/nl-nl/nieuws/2025/44/bedrijven-die-ai-gebruiken-zijn-vaak-groter · https://longreads.cbs.nl/nederland-in-cijfers-2025/hoeveel-bedrijven-gebruiken-ai/
- **Retrieved:** 2026-08-11 · **Published:** 2025 (reporting year 2025)
- **Reliability:** Primary (national statistics office)
- **Supports:** 13.8% of micro-businesses (2–10 staff), 29.8% of SMEs (10–249), 66.2% of large businesses (250+) used one or more of **seven specific AI technologies** in 2025. Strongest growth in the 50–250 band (20% in 2023 → 45% in 2025).
- **Caveat:** This measures *seven named AI technologies*, not "AI adoption" in general, and not "process automation". Do not restate it as a market size.

### SRC-002 — CBS, number of businesses in the Netherlands
- **URL:** https://www.cbs.nl/nl-nl/nieuws/2024/15/ruim-1-5-miljoen-mkb-bedrijven-in-nederland
- **Retrieved:** 2026-08-11 · **Published:** 2024, updated series 2025
- **Reliability:** Primary
- **Supports:** ~1.5–1.6 million SMEs; **423,655 businesses with 2–250 people** at the start of 2025; the self-employed share rose from 70% (2014) to 81% (2025).
- **Caveat:** The "1.5 million" headline is ~81% one-person businesses. Using it as an addressable base is the single most common error in the archived business plans.

### SRC-003 — Shopify, API limits
- **URL:** https://shopify.dev/docs/api/usage/limits
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (vendor documentation)
- **Supports:** GraphQL Admin API is limited by **calculated query cost**, not request count. Standard 100 points/s, Advanced 200, Plus 1,000, Commerce Components 2,000. Leaky bucket. Single query max 1,000 points. Input arrays max 250. Pagination capped at 25,000 objects. Mutations cost 10. Bulk operations bypass cost and rate limits. `Shopify-GraphQL-Cost-Debug: 1` returns a per-field cost breakdown; every response carries `extensions.cost.throttleStatus`.

### SRC-004 — Shopify, REST Admin API is legacy
- **URL:** https://shopify.dev/docs/api/admin-graphql (REST listed as "REST Admin API (legacy)" in the API index)
- **Retrieved:** 2026-08-11
- **Reliability:** Primary
- **Supports:** New public App Store submissions must use the GraphQL Admin API. REST receives no new features.
- **Note:** Build Shopify on GraphQL from line one. Do not port a REST design.

### SRC-005 — Mollie, rate limiting
- **URL:** https://docs.mollie.com/reference/rate-limiting
- **Retrieved:** 2026-08-11 · **Page updated:** 2026-08-05
- **Reliability:** Primary
- **Supports:** Dynamic per-endpoint limits in requests/second with burst capacity, **being rolled out gradually — not every account has it yet**. Read and write limits are tracked in **separate buckets**. All API keys and OAuth apps for the same merchant **share one bucket**. Headers `RateLimit-Policy`, `RateLimit`, and `Retry-After` (429 only). Test mode has lower limits.
- **Design consequence:** limits are not a fixed number you can hardcode. Read the headers and pace from them.

### SRC-006 — Mollie, API surface
- **URL:** https://docs.mollie.com/reference/overview · `/settlements-api` · `/payouts-api` · `/balances-api` · `/api-idempotency` · `/oauth-api`
- **Retrieved:** 2026-08-11
- **Reliability:** Primary
- **Supports:** Distinct APIs exist for Payments, Refunds, Chargebacks, Captures, **Settlements** (incl. settlement payments/refunds/chargebacks sub-resources), **Payouts**, **Balances**. Mollie explicitly distinguishes *time-based bookkeeping* (Balances) from *settlement-based bookkeeping* (Settlements). Native idempotency support. OAuth via Mollie Connect.
- **Design consequence:** payment ≠ settlement ≠ payout ≠ balance transaction. Model all four.

### SRC-007 — Exact Online, API limits
- **URL:** https://support.exactonline.com/community/s/article/All-All-HNO-Concept-general-exactonlineappcentre-appcent-apilimitc
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (vendor knowledge base)
- **Supports:** **60 API calls per company per minute** and **5,000 API calls per company per day** for base editions. Premium: 60/app/administration/minute and 30,000/administration/day across apps. `X-RateLimit-Minutely-Limit`, `X-RateLimit-Minutely-Remaining`, `X-RateLimit-Limit` headers. HTTP 429 on breach.
- **Design consequence:** this is the binding constraint on reconciliation throughput. See [audit.md HIGH-06](audit.md).

### SRC-008 — EU AI Act, Omnibus delay
- **URL:** https://ai-act-service-desk.ec.europa.eu/en/ai-act/timeline/timeline-implementation-eu-ai-act · https://www.lw.com/en/insights/ai-act-update-eu-resolves-to-change-rules-and-extend-deadlines
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (Commission service desk) + Secondary (law firm analysis)
- **Supports:** Political agreement on the AI Act Omnibus reached **2026-05-07**. High-risk obligations for standalone Annex III systems deferred to **2027-12-02**; Annex I embedded systems to **2028-08-02**. **Article 50 transparency obligations were not postponed and apply from 2026-08-02.** Watermarking/marking of AI-generated content due 2026-12-02.
- **Caveat:** Omnibus takes legal effect only on publication in the Official Journal. Re-verify before making any compliance claim.

### SRC-009 — ViDA, EU e-invoicing and digital reporting
- **URL:** https://research.ibfd.org/home/content/vat-digital-age-vida · https://www.vatcalc.com/eu/eu-2028-digital-reporting-requirements-drr-e-invoice/
- **Retrieved:** 2026-08-11 · **Adopted:** 2025-03-11 (Council of the EU)
- **Reliability:** Primary (directive) + Secondary
- **Supports:** Member states must transpose e-invoicing and Digital Reporting Requirements by **2030-06-30**, effective **2030-07-01**, for **intra-EU cross-border** B2B. Domestic B2B is left to member-state choice.

### SRC-010 — Netherlands, e-invoicing status
- **URL:** https://www.tweedekamer.nl/kamerstukken/brieven_regering/detail?id=2026Z04773&did=2026D10877 (cabinet response to the EY/ViDA report, 2026-03-10)
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (parliamentary document)
- **Supports:** **There is no Dutch mandatory B2B e-invoicing obligation for domestic transactions as of August 2026.** EY advised extending it to domestic transactions; the cabinet is still weighing this. Draft bill goes to consultation in **Q4 2026**; legislation targeted for mid-2028.
- **Critical:** several trade-press articles claim an EU-wide obligation started 2026-01-01 or that NL thresholds apply from 2027/2028. **These are wrong** (they appear to describe Belgium). Do not repeat them in marketing.

### SRC-011 — n8n Sustainable Use License
- **URL:** https://docs.n8n.io/sustainable-use-license/
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (licensor documentation)
- **Supports:** Use is limited to "internal business purposes". Explicitly **not** permitted without a separate commercial agreement: white-labelling n8n and offering it to customers for money; **hosting n8n and charging people money to access it**; embedding n8n in a commercial product.
- **Consequence:** see [audit.md CRIT-02](audit.md#crit-02). This needs a lawyer, not an engineer's reading.

### SRC-012 — Shopify share of new Dutch webshops
- **URL:** https://www.emerce.nl/nieuws/helft-nieuwe-webwinkels-nederland-draait-shopify · https://www.ecommercenews.nl/shopify-populairste-webshopsoftware-in-nederland/
- **Retrieved:** 2026-08-11
- **Reliability:** Secondary (trade press citing BuiltWith)
- **Supports:** ~31% Shopify share of NL webshops (BuiltWith, Jan 2025); **54% of all new Dutch webshops chose Shopify in 2025**; other 2026 measurements put WooCommerce at 34% and Shopify at 26%.
- **Caveat:** BuiltWith detects technology on crawled domains — it counts *shops*, not *revenue* and not *active businesses*. Sources disagree by 8 percentage points. Use as directional only.

### SRC-013 — Dutch online retail turnover
- **URL:** https://searchlab.nl/statistieken/webshop-statistieken-nederland-2026
- **Retrieved:** 2026-08-11
- **Reliability:** Tertiary (aggregator)
- **Supports:** ~€35.4bn NL online retail turnover 2025, ~€38bn expected 2026.
- **Caveat:** Aggregator, not a primary statistic. Replace with a CBS or Thuiswinkel.org figure before using in any funding document.

### SRC-014 — Existing Shopify↔Exact / Mollie↔Exact reconciliation products
- **URL:** https://www.exact.com/nl/app-store/mollie-aflettermodule-combidesk · https://www.exact.com/nl/app-store/shopify-integratie-iwebdevelopment · https://xcore.nl/afletteren-exact-online-mollie/ · https://www.ziosync.com/app-store/mollie/
- **Retrieved:** 2026-08-11
- **Reliability:** Primary (vendor listings)
- **Supports:** Products already exist in the Exact Online App Store that reconcile Mollie payments against Exact open items, and that sync Shopify orders into Exact. xCore charges ~€100 one-off for setup; ZioSync offers a 2-month free trial.
- **Consequence:** the wedge is **not** an empty market. See [competitive_analysis.md](../02_strategy/competitive_analysis.md).

---

## Added 2026-08-12 (documentation migration, phase 1)

### SRC-015 — Mollie, Shopify order ↔ payment linking
- **URL:** https://docs.mollie.com/docs/shopify-manage-orders
- **Retrieved:** 2026-08-12 · **Page updated:** 2025-05-20
- **Reliability:** Primary (vendor documentation)
- **Supports:** "Shopify sends payment descriptions to Mollie. You can use this description to link payment in Shopify to the matching order in your Mollie account." The documented procedure is **manual**: open the order in Shopify, select the Mollie payment notification in the timeline, expand it, copy the payment code, then search that code in the Mollie web app.
- **Critical:** this is the only official Mollie page addressing Shopify↔Mollie order linking, and it describes a human workaround, not an automated field mapping. It does **not** support the claim that a Shopify order ID is machine-readable on the Mollie payment object. See [CON-03](contradictions.md#con-03) and OQ-P0-SHOPIFY-MOLLIE-REFERENCE.

### SRC-016 — Mollie, documentation index and adjacent capabilities
- **URL:** https://docs.mollie.com/docs (navigation index) · `/docs/accepting-payments` · `/docs/flexible-bank-transfer-reconciliation-beta` · `/docs/settlement-report` · `/docs/balance-report` · `/docs/pennylane-get-started` · `/docs/odoo-mollie-settlements-module`
- **Retrieved:** 2026-08-12
- **Reliability:** Primary
- **Supports:** A `metadata` field exists on the Payments API and can be populated by a custom integration. Mollie also publishes: *Flexible bank transfer reconciliation (Beta)*, a Settlement Report, a Balance Report, a **Mollie for Pennylane** accounting integration, and a **Mollie Settlement Sync module for Odoo**.
- **Consequence:** Mollie is building reconciliation and accounting-integration capability itself. Platform dependency risk — see [risk_register.md PLT-01](risk_register.md#plt-01).

### SRC-017 — A2X, pricing and product scope
- **URL:** https://www.a2xaccounting.com/ · https://www.capterra.com/p/173271/A2X-Accounting/ · https://www.getapp.com/finance-accounting-software/a/a2x-for-amazon-accounting/
- **Retrieved:** 2026-08-12
- **Reliability:** Primary (vendor site) + Secondary (review aggregators)
- **Supports:** Plans for Amazon, Shopify, Etsy and eBay **from ~$29/month**; Walmart from ~$79/month. Reported range ~$19/month (<100 orders) to ~$79/month (>10,000 orders). Function: automatically reconcile payouts from sales channels into the accounting ledger; match sales and fees against bank deposits. 2026 positioning covers payout reconciliation, multi-channel accounting, COGS, and sales tax/VAT workflows.
- **Caveat:** aggregator-reported tier boundaries vary. Re-verify current list prices on a2xaccounting.com before quoting externally.

### SRC-018 — A2X, supported accounting platforms
- **URL:** https://www.a2xaccounting.com/integrations
- **Retrieved:** 2026-08-12
- **Reliability:** Primary
- **Supports:** A2X reconciles into **QuickBooks Online, Xero, Sage and NetSuite**.
- **Not found:** no reference to **Exact Online** or **Mollie** on A2X's published integration pages.
- **Critical:** this is **absence of evidence, not evidence of absence**. Do not write "A2X cannot do Exact Online." Write "no evidence found in A2X's published integration pages that Exact Online is supported." Verify directly with A2X — see [risk_register.md CMP-A02](risk_register.md#cmp-a02).

### SRC-019 — Dutch webshop market statistics 2026
- **URL:** https://searchlab.nl/statistieken/webshop-statistieken-nederland-2026
- **Retrieved:** 2026-08-12 · **Published:** 2026-03-17
- **Reliability:** **Tertiary (aggregator)** — cites Thuiswinkel.org, CBS, KvK, BuiltWith, Datanyze, Ecommerce Foundation
- **Supports:** ~89,000 active NL webshops (2026, +11% vs 2024); 62% with revenue < €100k; median webshop revenue €68,000/yr; top 1% (~890 shops) generate >60% of online retail revenue; 74% are sole traders or micro-businesses (<5 staff), only 8% have >25 staff. Platform share: WooCommerce 34%, **Shopify 26%**, Lightspeed 12%, Magento/Adobe 9% (but 31% of revenue, dominant above €1M), CCV Shop 6%. Payment share: iDEAL 70%, card 12%, BNPL 8%, PayPal 5%. Online retail turnover €35.4bn (2025), ~€38bn expected 2026.
- **Caveat:** this is the **largest single input to [RF-01](research_plan.md#rf-01) and its weakest link.** Replace with primary CBS / Thuiswinkel.org / KvK figures before any external use. No published distribution of NL webshop revenue **above** €1M was found in any source.

### SRC-020 — n8n, licence guidance by use case
- **URL:** https://support.n8n.io/article/can-i-use-your-license-for-my-use-case · https://docs.n8n.io/sustainable-use-license/
- **Retrieved:** 2026-08-12
- **Reliability:** Primary (licensor help centre)
- **Supports:** Hosting and managing **clients'** workflows and credentials within your own internal n8n instance → **Enterprise licence required**. Embedding n8n into your product such that workflows are exposed to clients → **white-label Embed licence required**. Using n8n to automate your own business, or building workflows *for* clients, → no restriction. n8n directs specific cases to `license@n8n.io` for explicit written permission.
- **Consequence:** stronger than SRC-011 alone. The licensor describes Stroomlijn's architecture as requiring a paid licence. See [CON-07](contradictions.md#con-07) and [risk_register.md LEG-01](risk_register.md#leg-01).

### SRC-021 — Netherlands, e-invoicing legislative direction
- **URL:** https://econnect.eu/nl/blog/ey-rapport-vida-nederland-koerst-op-verplichte-e-facturatie-via-peppol · https://www.peppol.nu/blog-items/ey-rapport-vida-e-facturatie-nederland/ · https://www.digitaleoverheid.nl/overzicht-van-alle-onderwerpen/digitaal-zakendoen/voortgang/
- **Retrieved:** 2026-08-12
- **Reliability:** Secondary (analysis of the EY report submitted to the Tweede Kamer)
- **Supports:** EY advises **Peppol as mandatory infrastructure** for e-invoicing and digital reporting, with domestic B2B e-invoicing from **2030-01-01**, phased through **2032** (the "ViDA-B" broader variant). Report submitted to the Tweede Kamer in February 2026. **Draft bill goes to internet consultation in Q4 2026.**
- **Unchanged:** there is still **no** Dutch B2B e-invoicing mandate today (SRC-010). E-invoicing to Dutch government bodies remains mandatory; B2B does not.

### SRC-022 — Mollie, market position in the Netherlands
- **URL:** https://bedrijfssoftwaregids.nl/blog/mollie-review-2026/ · https://bedrijfssoftwaregids.nl/blog/beste-payment-providers-2026/
- **Retrieved:** 2026-08-12
- **Reliability:** **Tertiary** (comparison site)
- **Supports:** Mollie described as the largest payment provider for Dutch webshops and SMBs, with **130,000+ active businesses** on the platform. iDEAL accounts for 70%+ of Dutch online payments.
- **Caveat:** 130,000+ is all Mollie merchants, not NL webshops, and not the ICP band. Do not use as a denominator. Directional only.

### SRC-023 — Exact, customer count
- **URL:** https://www.exact.com/nl/producten/accountancy/boekhouden · https://bedrijfssoftwaregids.nl/blog/snelstart-vs-exact-online-2026/
- **Retrieved:** 2026-08-12
- **Reliability:** Primary (vendor) + Tertiary (comparison site)
- **Supports:** Exact reports **580,000+ customers**; described as the most established name in Dutch SME accounting software, with packages from ~€45/month.
- **Critical caveat:** this figure covers **all Exact products across all countries**. It is **not** an Exact Online NL SME count and must never be used as one. Exact Online's share among NL e-commerce businesses specifically is **UNKNOWN**.

### SRC-024 — EU AI Act, Digital Omnibus in force
- **URL:** https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/ · https://www.joneswalker.com/en/insights/blogs/ai-law-blog/yes-august-2-still-matters-the-eu-approved-a-high-risk-ai-delay-but-most-trans.html · https://www.aiactblog.nl/en/posts/digital-omnibus-high-risk-postponement-december-2027
- **Retrieved:** 2026-08-12
- **Reliability:** Secondary (multiple independent law-firm analyses, consistent)
- **Supports:** The Omnibus was signed **2026-07-08**, published in the Official Journal, and **entered into force 2026-07-27**. Annex III high-risk deadline moves from 2026-08-02 to **2027-12-02**; Annex I to **2028-08-02**. **Article 50 transparency obligations were not amended** and apply from **2026-08-02**; the Article 50(2) watermarking deadline remains **2026-12-02**.
- **Supersedes:** SRC-008's caveat that the Omnibus "takes legal effect only on publication". It has now been published and is in force.

### SRC-025 — Exact Online, API rate limits (confirmation)
- **URL:** https://www.apideck.com/blog/guide-to-exact-online-api-integration
- **Retrieved:** 2026-08-12
- **Reliability:** Secondary (integration vendor documentation)
- **Supports:** Independently confirms SRC-007 — **60 calls/company/minute, 5,000 calls/company/day**, HTTP 429 on breach, with `X-RateLimit-Minutely-Remaining` and `X-RateLimit-Minutely-Reset` headers. No publicly documented tiered pricing for higher limits, though partners may negotiate.

---

## Added 2026-08-12 (documentation migration, phase 2 — pricing)

All prices retrieved **2026-08-12**. Competitor pricing changes; re-verify
before external use.

### SRC-026 — Dutch Mollie↔Exact Online reconciliation modules, pricing
- **URL:** https://xcore.nl/afletteren-exact-online-mollie/ · https://www.ziosync.com/app-store/mollie/ · https://www.exact.com/nl/app-store/mollie-aflettermodule-ziosync
- **Retrieved:** 2026-08-12 · **Reliability:** Primary (vendor pages) + Secondary
- **Supports:** **xCore Mollie Aflettermodule — €21 / €45 / €65 per month** by transaction volume, plus an **optional €100 one-off** implementation fee if xCore installs it. Retrieves Mollie payout files, matches to outstanding invoices in Exact Online; **100% matches are booked and reconciled automatically.** **ZioSync Mollie koppeling — €9.95/month**, 2 months free trial.
- **Critical:** this is the real price of the job Stroomlijn's wedge describes. See [pricing_decisions.md](pricing_decisions.md).

### SRC-027 — Combidesk Mollie↔Exact Online aflettermodule
- **URL:** https://nl.combidesk.com/koppeling/mollie-exactonline/ · https://www.exact.com/nl/app-store/mollie-aflettermodule-combidesk
- **Retrieved:** 2026-08-12 · **Reliability:** Primary (vendor page, read directly)
- **Supports:** Daily automatic retrieval of Mollie payouts, matched to open items in Exact Online. Booking processed directly **on a full match**. Mollie transaction fees booked separately to a chosen GL account. **Self-install in 10 minutes, no developer.** 30 days free, no payment details. 1-month cancellation. Optional paid installation, refunded if unused. Price **not published** — disclosed after the trial. Sibling product (Shopify↔Moneybird) is tiered basis $18 / pro $24 / premium $36 per month.
- **Two critical facts:**
  1. **Webshop-independent.** "Works regardless of platform — Shopify, WooCommerce, Lightspeed, Mijnwebwinkel, CCV Shop, Plug&Pay or any other — as long as you use Mollie. No webshop but you do have Mollie? Then you can use the reconciliation module too." **A commerce connector is not required to reconcile payouts to open items.**
  2. **Exception handling is explicitly absent.** Vendor FAQ: *"If a payment cannot be fully matched to an open item, it is marked as 'not matched' so that you can check it manually."* No reason code, no suggested resolution, no approval workflow is documented.
- **Consequence:** the verified basis for [differentiation.md](../02_strategy/differentiation.md) and for DEC-007.

### SRC-028 — A2X pricing page
- **URL:** https://www.a2xaccounting.com/pricing
- **Retrieved:** 2026-08-12 · **Reliability:** Primary (read directly)
- **Supports:** **US$29/month** entry for Amazon, Shopify, Etsy, eBay and PayPal; **US$79/month** for Walmart. Accounting integrations shown: **QuickBooks Online, Xero, NetSuite**. Products: A2X Core, A2X Subledger, A2X Clarity. Free trial. Accountant/bookkeeper directory and partner programme.
- **Not found:** Exact Online, Mollie, or Sage on the current pricing/integration navigation. Supersedes the Sage reference in SRC-018.

### SRC-029 — Link My Books pricing
- **URL:** https://linkmybooks.com · https://www.capterra.com/p/184768/Link-My-Books/pricing/
- **Retrieved:** 2026-08-12 · **Reliability:** Secondary (aggregators + vendor content)
- **Supports:** $21/mo (200 orders, 1 channel) · $41 (1,000) · $60 (5,000) · $100 (10,000) · $136 (15,000) · $176 (20,000) · **£249/mo Enterprise** (250,000 orders, 10 channels, aimed at accountants). Xero and QuickBooks. Channels include Amazon, eBay, Shopify, Etsy, Walmart, TikTok Shop, Square, WooCommerce. Unlimited users on all paid plans. 14-day trial.
- **Not found:** Exact Online or Mollie support.

### SRC-030 — Synder pricing
- **URL:** https://synder.com/pricing/ · https://costbench.com/software/accounting/synder/
- **Retrieved:** 2026-08-12 · **Reliability:** Secondary
- **Supports:** Basic $52/mo annual or $65 monthly · Essential $92/$115 · Pro ~$220–275 · Premium custom. Base includes 20,000 synced transactions/month; additional volume billed separately. 15-day trial, 20% annual discount.

### SRC-031 — Taxomate pricing
- **URL:** https://taxomate.com/pricing
- **Retrieved:** 2026-08-12 · **Reliability:** Secondary
- **Supports:** From **$14/month**, priced on usage and connected sales channels. Integrates QuickBooks Online, QuickBooks Online Advanced, Xero, Wave; Amazon, Shopify and other channels each count as one channel.

### SRC-032 — DIY automation platform pricing
- **URL:** https://zapier.com/blog/make-com-pricing/ · https://www.nocode.mba/articles/zapier-pricing-2026
- **Retrieved:** 2026-08-12 · **Reliability:** Secondary
- **Supports:** **Make** — free (1,000 ops) · Core $10.59/mo (10,000 ops) · Pro $18.82 · Teams $34.12. One module execution = one operation. **Zapier** — free (100 tasks) · Professional $19.99/mo annual, $29.99 monthly (750 tasks) · Team $69/mo. One action step = one task.
- **Relevance:** sets the price anchor for "I could just build this myself."

### SRC-033 — Dutch bookkeeping labour cost
- **URL:** https://www.boekhouders.nl/blog/kosten-boekhouder · https://boekhoudergids.nl/kosten-boekhouder/ · https://zzpdaily.nl/wat-kost-een-boekhouder/
- **Retrieved:** 2026-08-12 · **Reliability:** **Tertiary** (comparison sites, multiple independent, consistent)
- **Supports:** Average zzp bookkeeper hourly rate **€65/hr excl. VAT** in 2026; reported ranges €60–€110/hr. Monthly bookkeeping €150–€500/month for small MKB; €100–€300/month subscription packages per client.
- **Use:** this is the **value ceiling** for pricing. See [pricing_strategy.md](../02_strategy/pricing_strategy.md) §1. Replace with a primary source (NBA, SRA or a branche-organisatie survey) before external use.

---

## Claims that could NOT be verified

| Claim | Where it came from | Status |
|---|---|---|
| "AI can add €230bn to the Dutch economy by 2030" | D-01, D-02 | **Source unavailable.** No primary reference found. Do not use. |
| "NL digital transformation market $35.5bn (2025) → $66bn (2030)" / "→ $74bn (2031)" | D-01 says 2030, D-02 says 2031 | **Conflicting and unsourced.** Two versions of the same claim. Do not use. |
| "71.6% of non-users cite lack of experience" | D-02 | Plausibly CBS but the exact table was not located. Mark unverified. |
| "SAM = 150,000–200,000 businesses" | D-01, D-02 | **No derivation exists.** Not a source, an assertion. |
| "Errors down 90%+", "5–20 hours/week saved" | D-01, D-02, website | **No measurement basis.** Zero customers. See [audit.md HIGH-04](audit.md). |
### SRC-034 — Mollie: business-operations endpoints have no test mode
- **URL:** https://docs.mollie.com/reference/testing
- **Retrieved:** 2026-08-18 · **Reliability:** Primary (the vendor's own API documentation)
- **Supports, verbatim:** *"Please note that all API endpoints which are related to business operations, do not support test mode."*
- **Why this matters more than it looks.** Settlements and Balances are business-operations endpoints. **The reconciliation unit of this product therefore cannot be exercised end-to-end in a Mollie sandbox at all** — not partially, not with reduced fidelity, not at all. Every "we will validate it in test mode first" plan is void. This is the reason the validation corpus in `packages/finance/test/corpus/` exists, and the reason no amount of corpus work substitutes for the first live run.

### SRC-035 — Mollie Settlements API: the settlement object schema
- **URL:** https://docs.mollie.com/reference/get-settlement · https://docs.mollie.com/reference/settlements-api
- **Retrieved:** 2026-08-18 · **Reliability:** Primary
- **Supports:** The settlement resource carries `id` (`stl_` prefix), `reference` (bank reference, e.g. `1234567.2404.03`), `status` (`open` · `pending` · `processing-at-bank` · `paidout` · `failed`), `settledAt`, `balanceId`, `invoiceId`, and `periods`. `periods` is **keyed hierarchically by year then month** (`periods["2026"]["08"]`), not a list. Each period holds `revenue[]` and `costs[]`; each entry has `description`, `method`, `count`, `amountNet`, `amountVat`, `amountGross`, and costs additionally carry `rate` with `fixed` and `percentage`.
- **Correction to an internal assumption:** **Mollie amounts are string decimals, not integer minor units.** The wire format is `{ "currency": "EUR", "value": "39.75" }`. `AGENTS.md` rule 4 (integer minor units) applies to *our* canonical model; the boundary conversion happens in `apps/server/src/finance/adapters/mollie.ts`. A fixture corpus that used integer minor units on the wire would be testing a schema Mollie does not have, and would skip the exact string→integer conversion where a rounding bug would enter.

### SRC-040 — Mollie's official OpenAPI 3.1 specification
- **URL:** https://github.com/mollie/openapi · raw: `https://raw.githubusercontent.com/mollie/openapi/<sha>/specs.yaml`
- **Retrieved:** 2026-08-21, pinned at commit `48ca5ee2cc267c93c181ef2d23470e9daafd76fe` · **Reliability:** Primary (Mollie's own repository)
- **Size:** 1,936,585 bytes, OpenAPI 3.1.0, 400 schemas.
- **Used by:** `scripts/contract-mollie.ts`, run in CI. It validates that every field the connector reads exists in Mollie's own schema.
- **NOT VENDORED, AND THIS IS A LICENCE DECISION.** The repository carries **no LICENSE file** — verified 2026-08-21, both `LICENSE` and `LICENSE.md` return 404. Under the licence rule in `AGENTS.md`, an absent licence is not a permissive licence, so the file is fetched at build time and never committed here.
- **Pinned by commit, deliberately.** The spec moves: it received a commit on 2026-08-21, the same day it was first used. Following `main` would mean today's build validates against something different from yesterday's without anyone having changed anything.
- **What it revealed:** `settlementAmount` — which the connector reads on payments, refunds and chargebacks, and which carries the amount actually paid out after conversion and fees — is **not declared** in `entity-payment`, `entity-refund` or `entity-chargeback`, yet appears in Mollie's own example responses. The field exists and we depend on it; Mollie does not formally promise it. The contract check reports this as a warning on every run rather than hiding it.
- **And the four decimals.** The spec's own examples show `periods[].costs[].amountGross` as `"2.5410"` — four decimals — while the top-level `amount` has two. That single detail was a production-breaking defect in this repository until 2026-08-21; see [audit.md](audit.md) §Phase 13, finding G-5.

### SRC-041 — Shopify's public Admin GraphQL introspection proxy
- **URL:** `https://shopify.dev/admin-graphql-direct-proxy/<version>`
- **Retrieved:** 2026-08-21 · **Reliability:** Primary (Shopify's own endpoint, answering against a demo store)
- **Requires no credentials.** It accepts POSTed GraphQL, validates against the real schema, answers introspection queries, and returns genuine `extensions.cost` values. A retired version answers HTTP 400 with `{"error":"Invalid API version"}`.
- **Used by:** `scripts/contract-shopify.ts`, run in CI. Three checks: the pinned version is still served, every document the connector sends validates, and no field we select is deprecated.
- **Measured, not estimated:** the paginated orders query costs **218 points** of the documented 1,000-point single-query ceiling, at API version 2026-07. The connector's `first: 100` had been described as "measured safe" since it was written; this is the first time anyone measured it.
- **Versions live on 2026-08-21:** 2025-10, 2026-01, 2026-04, 2026-07 stable, plus 2026-10 as a release candidate ahead of its date. `2025-07` was **not** served — it left support on 2026-07-16, and the connector was pinned to it. Shopify falls forward silently rather than failing, which is why nothing noticed.

### SRC-042 — Exact Online's public REST resource index
- **URL:** https://start.exactonline.nl/docs/HlpRestAPIResources.aspx
- **Retrieved:** 2026-08-21 · **Reliability:** Primary (Exact's own documentation), but **HTML, not a schema**
- **Used by:** `scripts/contract-exact.ts`, run in CI. It extracts the 362 documented `/api/v1/...` paths and asserts the five the connector calls are among them.
- **There is no unauthenticated machine-readable contract for Exact.** `https://start.exactonline.nl/api/v1/$metadata` redirects to the login screen and then answers **HTTP 200 with an HTML login page** — so a check that only inspected the status code would report success against a login form. That trap is why the script asserts on content and re-checks the metadata endpoint on every run: if Exact ever publishes the schema openly, that is news worth acting on.
- **What this can and cannot prove:** it proves an endpoint still exists under the same name — which matters, because Exact is the only provider this software *writes* to. It does not validate field names; deriving those from HTML would be a regex that breaks when a `<td>` moves, and a check that fails silently on a layout change is worse than none.

### SRC-036 — Dutch Payments Association, CAMT.053 implementation guideline
- **URL:** https://www.betaalvereniging.nl/en/focus/giro-based-payments/sepa-standards/
- **Retrieved:** 2026-08-18 · **Reliability:** Primary (the scheme owner Dutch banks follow)
- **Status:** **Referenced, not vendored.** The guideline is a PDF published by the Betaalvereniging under its own terms; it is not redistributable from this repository. The corpus does not depend on it — bank statement parsing is not in the reconciliation path today (Mollie settlements are the input, not CAMT files). Recorded here so the reference exists when a bank-statement importer is built.
- **Caveat:** the exact document URL has moved between revisions. Treat the landing page as canonical and locate the current IG from there, rather than deep-linking a version that will 404.

### SRC-038 — Manrope, SIL Open Font License 1.1
- **URL:** https://github.com/google/fonts/blob/main/ofl/manrope/OFL.txt
- **Retrieved:** 2026-08-19 · **Reliability:** Primary (the Google Fonts catalogue, which is the distribution the file was taken from)
- **Supports:** Manrope is licensed under the SIL Open Font License 1.1. The licence text opens with *"Copyright 2018 The Manrope Project Authors"* and names https://github.com/sharanda/manrope as the project.
- **Where it lives:** the licence travels with the binaries, in `stroomlijn-platform/apps/web/public/fonts/manrope-OFL.txt` and `stroomlijn-website/client/public/fonts/manrope-OFL.txt`.
- **Caveat:** the project URL inside the copyright line no longer resolves (the repository has moved or been renamed); the licence text is reproduced unchanged regardless, because that is what the licence requires. The upstream *distribution* used here is the Google Fonts catalogue.

### SRC-039 — DM Sans, SIL Open Font License 1.1
- **URL:** https://github.com/googlefonts/dm-fonts/blob/main/Sans/OFL.txt
- **Retrieved:** 2026-08-19 · **Reliability:** Primary (the project repository)
- **Supports:** DM Sans is licensed under the SIL Open Font License 1.1, *"Copyright 2014 The DM Sans Project Authors"*.
- **Where it lives:** `stroomlijn-platform/apps/web/public/fonts/dm-sans-OFL.txt` and `stroomlijn-website/client/public/fonts/dm-sans-OFL.txt`.
- **Why this is recorded at all:** both `.woff2` files were committed during the website merge with no licence file and no register entry. "Both are open-licensed" was true but unsourced, and `AGENTS.md` does not allow that. Phase 9 copied the binaries into the dashboard as well, which made the omission twice as wide.

### SRC-037 — OpenPEPPOL BIS Billing 3.0 example invoices
- **URL:** https://github.com/OpenPEPPOL/peppol-bis-invoice-3
- **Retrieved:** 2026-08-18 · **Reliability:** Primary (the standards body)
- **Licence:** the repository is published under a permissive licence, but the examples are **not used** in the corpus.
- **Why not used:** UBL invoice XML describes an invoice document. The reconciliation engine matches a *payment* against an *open item*, and never parses UBL. Adding a UBL corpus would produce fixtures that no code path reads — coverage theatre. Recorded so the choice is visible rather than looking like an oversight.

---

| Mollie's exact numeric rate limits | — | Deliberately not published as fixed numbers (SRC-005). Read the headers. |
