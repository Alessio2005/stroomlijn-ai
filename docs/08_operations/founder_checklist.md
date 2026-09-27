---
title: Founder Checklist — everything no agent can do
status: active
owner: founder
last_updated: 2026-09-27
source_of_truth: true
---

# Founder Checklist

Every open item in this repository that needs a signature, money, an external
account or a conversation with another human. Nothing here can be written by an
agent, and nothing below this line gets less true by shipping more code.

**The ordering rule is not "most important first".** It is *cheapest thing that
could invalidate everything after it*. That puts two phone-call-and-spreadsheet
exercises above incorporation, hosting and the Shopify Partner account — because
if items 1 and 2 come back negative, items 3 to 6 were money spent on the wrong
product.

> **[CON-02](../00_meta/contradictions.md#con-02) is the standing objection to
> exactly this ordering, and it is OPEN.** It argues that gate G1 in
> [master_roadmap.md](../11_roadmap/master_roadmap.md) puts incorporation and
> hosting on the critical path of a spreadsheet exercise. This document takes the
> other side by putting them lower — and that is a proposal, not a resolution.
> **Do not treat this ordering as settling CON-02.** It is a founder decision and
> it stays open until the founder closes it.

---

## The order

| # | Action | Cost | Blocks | Register |
|---|---|---|---|---|
| ~~0~~ | ~~Create the git remote and push~~ — **done 2026-09-27** | €0 | — | [G-0b](../00_meta/audit.md), [ci_cd.md](ci_cd.md) |
| **0b** | **Decide whether an enforced `main` is worth GitHub Pro** | a GitHub Pro subscription ([github.com/pricing](https://github.com/pricing)) | nothing today; enforced PR + green CI, and deploy approvals once DEC-010 lands | [G-23](../00_meta/audit.md) |
| **1** | **Run the ten G0 discovery interviews** | ~1 week, €0 | the entire roadmap | G0, ASM-001, [OQ-P0-002](../00_meta/open_questions.md) |
| **2** | **Get one merchant's real export and run the offline match test** | 1–2 days, €0 | gate G2, the whole matching thesis | [OQ-P1-001](../00_meta/open_questions.md), [CON-01](../00_meta/contradictions.md#con-01) |
| **3** | **Run the pricing test inside those same calls** | €0, same conversations | [DEC-013](../00_meta/decisions.md#dec-013) validation | [CON-04](../00_meta/contradictions.md), OQ-P0-003 |
| **4** | **Answer the Shopify ↔ Mollie reference question on live data** | hours | the matching design | [CON-03](../00_meta/contradictions.md#con-03), [shopify.md](../05_integrations/shopify.md) |
| **5** | **Trial ZioSync, xCore and Combidesk** | < €100 | HIGH-05, the differentiation claim | [OQ-P1-005](../00_meta/open_questions.md) |
| **6** | **Register `app.stroomlijn.ai` DNS** | ~€10/yr | everything customer-facing | B1, F-10, runbook §1 |
| **7** | **Choose hosting and data residency; sign the DPA; record the subprocessor** | €20–80/mo | deployment, GDPR Art. 30 | [DEC-010](../00_meta/decisions.md), OQ-P0-005 |
| **8** | **Decide website hosting: same host, or a static host** | €0–20/mo | site deployment | E3, subprocessor register |
| **9** | **Incorporate, or decide to trade as a sole trader** | €50–800 | DPA signing, the first pilot | [DEC-011](../00_meta/decisions.md), OQ-P0-006, B5, LOW-05 |
| **10** | **Create the Shopify Partner account; decide [DEC-009](../00_meta/decisions.md)** | €0 | Shopify connector distribution | MED-07, B3 |
| **11** | **Ask Moneybird and Exact whether PKCE is supported** | €0, two emails | nothing — it is defence in depth | [MED-05](../00_meta/audit.md) |
| **12** | **Open a Mollie account and connect one real shop** | €0 to open; Mollie charges per transaction | item 13, and the only thing that can validate the settlement path | [DEC-027](../00_meta/decisions.md#dec-027), [CON-03](../00_meta/contradictions.md#con-03) |
| **13** | **Run the first supervised live transaction** | one afternoon, and a real payment | **every claim about the product working end to end** | [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md), HIGH-03 |
| **14** | **Buy an Authenticode certificate and sign the installers** | €200–700/yr | only the download experience — not the product | [desktop_app.md](../04_technical/desktop_app.md) |

---

## Why in this order

**1 and 2 come first because they can end the project.** Ten conversations and
one spreadsheet answer whether the unmatched remainder is painful enough to pay
for, and whether it can actually be matched. Both cost about a week and nothing
in money. Every item below them costs money or a signature, and every one of them
is wasted if 1 or 2 come back negative.

There is a specific failure mode item 1 is aimed at: **if merchants hand the
remainder to a bookkeeper and never see it, the buyer is the accountant and the
entire go-to-market changes** — pricing, positioning, the onboarding flow, and
[DEC-012](../00_meta/decisions.md), which is still OPEN.

**3 rides along with 1** and costs nothing extra. Do not schedule it separately;
the decision rules are already fixed in
[pricing_strategy.md](../02_strategy/pricing_strategy.md) §7, so fix them before
the first call and do not adjust them afterwards.

**4 is engineering-blocking and cheap.** The connector is built so that reference
extraction is a named, tested, swappable strategy rather than an assumption baked
into the matcher — precisely because nobody knows the answer yet. That design
survives any answer. What it cannot do is *be* the answer.

**5 is under €100** and turns an inference into an observation. The claim that
the incumbents fail at exception handling currently rests on reading their
marketing pages.

**6 through 10 are the money and signature items.** They unblock deployment and
the first pilot, and none of them makes the product more likely to be wanted.

---

## What each item actually means

### 0. The git remote — done 2026-09-27

**Resolved.** The repository is private at `github.com/Alessio2005/stroomlijn-ai`,
and CI has run on GitHub. The first run proved this item's point: the workflow
had been **unparseable since 2026-08-22** (a backspace byte in `ci.yml`), and it
found six more defects that only a clean runner could show. See
[ci_cd.md](ci_cd.md) and G-16 to G-24 in [audit.md](../00_meta/audit.md). What
follows is the reasoning as it stood before, kept because it was right.


**Discovered 2026-08-21.** `git remote -v` is empty. There is no GitHub
repository, no remote-tracking branch, and `gh` is not installed. Which means
`.github/workflows/ci.yml` — the secret sweep, the licence audit, the engine
grep, the RLS-verifying database setup, the Docker image smoke tests, the header
assertions on `/sw.js` and `/manifest.webmanifest`, and `schone-kloon` itself —
**has never executed once.**

It is item 0 rather than item 11 because it is the cheapest thing on this list
and it unblocks the most. Every "green" in every report in this repository
currently means *green on the founder's laptop*. Until a remote exists, that is
the only honest phrasing available, and the phase reports use it.

It also protects the work: on 2026-08-21 the entire Phase 11 body — the Shopify
connector, migration 012, four CI guards, the icon set, the design-system token
layer, the root `npm run dev` — sat uncommitted for two days with no second
copy anywhere. That is committed now, but a local-only repository is one disk
failure from the same outcome.

Nothing about this needs a company, a card or a domain. A private repository on
any host will do.

### 0b. GitHub Pro, or not

GitHub Free gives a private repository no branch protection and no secret
scanning (G-23). Today that means `main` can be force-pushed, and "PR plus green
CI" is a habit rather than a rule. Secret scanning is compensated in CI. Branch
protection is not, and cannot be. It also becomes the gate for a deploy job once
DEC-010 is decided, because deployment approvals in a private repository need
Pro or Team.

Not urgent while one person commits. Worth deciding before a second person or a
second agent gets write access. Also relevant: Free includes 2,000 Actions
minutes a month, and without a payment method Actions stops when they run out.
See [ci_cd.md](ci_cd.md#the-plans-budget).

### 1. Ten discovery interviews
Ten Dutch Shopify merchants using Mollie and Exact Online. The success condition
is fixed in advance: **≥ 5 of 10 recognise the unmatched remainder as an acute
problem** (ASM-001). Fewer than that is a finding, not a reason to reword the
question.

### 2. The offline match test
One merchant's Shopify order export plus their Mollie settlement export, matched
by hand in a spreadsheet. Measure **both** numbers: the match rate, and the
unmatched volume × time to clear it. The second number is the product — see
[DEC-015](../00_meta/decisions.md#dec-015). Read
[CON-01](../00_meta/contradictions.md#con-01) first: the ≥ 70 % threshold in gate
G2 is contested by the assumption register, and running the test against a
threshold that is wrong wastes the one export you managed to get.

### 3. The pricing test
Inside the same ten calls. The amounts are in
[pricing_strategy.md](../02_strategy/pricing_strategy.md) and are deliberately not
repeated here (`AGENTS.md` rule 3).

### 4. The Shopify ↔ Mollie reference
How do Shopify's own `transactions` reconcile against Mollie payments when Mollie
is the gateway? Needs one live store, one live Mollie account, and one order
followed end to end. Write the answer into
[shopify.md](../05_integrations/shopify.md) §"Reference extraction" with the
evidence — and if the answer is "none yet", write "none yet".

### 5. Trial the incumbents
ZioSync, xCore, Combidesk. Install each, feed it a messy month, and record what it
does when something does not match. That is the whole differentiation argument in
one afternoon.

### 6. DNS
`app.stroomlijn.ai` and `stroomlijn.ai` A/AAAA records. This is runbook step 1
and it is also the first of the four steps in runbook §15 that turn on the
portal link from the website. Nothing about the deployment works before it.

### 7. Hosting and the DPA
Pick a provider with an EU/NL region, sign their DPA, record them in the
subprocessor register **before** any customer data exists. Note the
sequencing: you cannot sign a DPA without item 9, so 7 and 9 land together in
practice even though 7 is listed first — 7 is the choice, 9 is the signature.

### 8. Website hosting
Two options, written out with the trade-off in
[implementation.md](implementation.md) and in `docker-compose.yml`:

- **Same host, behind the existing Caddy** — one machine, one proxy, one
  certificate authority, no new subprocessor. The configuration for this exists
  in the repository as of 2026-08-20.
- **A static host** (Netlify, Cloudflare Pages, S3+CDN) — genuinely cheaper and
  faster, and it **adds a subprocessor**: a GDPR Article 30 entry and a line in
  the subprocessor register, which visitors can read.

This is not a technical decision, which is why it is here and not in a `DEC-`.

### 9. Legal entity
`B.V. i.o.` cannot sign a DPA. A pilot handling financial data without a valid
processor agreement is a GDPR breach on day one. Decide deliberately: incorporate,
or contract as a sole trader with the liability that implies. While you are at
the KvK, settle the SBI code (LOW-05): 62020 is plausible for consultancy;
62010/63111 may fit a SaaS product better.

### 10. Shopify Partner account and DEC-009
Free to create. The decision it unblocks — public app (Shopify review, App Store
listing, ongoing compliance) versus custom app per merchant (no review, manual
install, no distribution) — is [DEC-009](../00_meta/decisions.md), still OPEN.
**The connector is already built for the custom-app path** and says so in its own
code and in [shopify.md](../05_integrations/shopify.md); only the OAuth
installation flow differs, so deciding late costs little.

### 11. Ask Moneybird and Exact whether PKCE is supported
Two emails, no cost, and the answer is either "yes" or "no" — both useful.

Neither vendor documents PKCE. Moneybird's authentication page lists `client_id`,
`redirect_uri`, `response_type` and optional `scope`; Exact's KB lists exactly
four parameters and its token request has no `code_verifier`. So the connector
leaves it off for both (MED-05), because sending an undocumented parameter to a
production OAuth endpoint is a gamble with a customer's connection as the stake.

Undocumented is not the same as unsupported. If either says yes, turning it on is
one boolean in `packages/connectors/src/oauth2.ts` and the tests already exist —
Shopify uses the same code path. Ask developer support directly; do not infer it
from a silent endpoint that ignores unknown parameters, because ignoring is
exactly what a server that does not support PKCE also does.

### 12. A Mollie account, and one real shop connected to it
Free to open; Mollie charges per transaction, so the cost is whatever the first
real payment costs. This is the item everything about the settlement path waits
on, and it cannot be substituted.

Mollie's Settlements API has **no test mode — for anyone**, not just for a company
that does not exist yet ([DEC-027](../00_meta/decisions.md#dec-027)). The
simulator in `tools/simulator/` was built to Mollie's published OpenAPI spec and
proves our side handles the documented shapes, including the ugly ones: four
decimals inside `periods`, HAL pagination, a settlement that is nothing but costs,
a currency difference between `amount` and `settlementAmount`. What it cannot do
is contradict the specification it was built from.

### 13. The first supervised live transaction
One afternoon, one real payment, and somebody watching.
[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) is the assertion
checklist, and every assertion in it is already executable against the simulator —
so this is a **re-run**, not a first run, and a failure means one of them is wrong
about reality rather than that nobody thought about it.

This is the item that changes the sentence at the bottom of every report in this
repository. Until it happens, *no real transaction has ever been processed* stays
true, and no amount of green changes that.

Blocked by: 6 (DNS), 7 (hosting), 9 (a legal entity that can sign a DPA), 10
(Shopify), 12 (Mollie).

### 14. An Authenticode certificate
€200–700 a year, depending on OV versus EV and whether a hardware token is
included. Deliberately **last**, because it blocks nothing about whether the
product works.

Without it Windows shows *"De pc is beschermd door Windows"* and hides the
continue button behind **Meer informatie**. The download page says so on the page
rather than in the small print, and explains it means no certificate has been
bought — not that the download is broken. That is an acceptable state for a
product with no customers and an unacceptable one for a product with them.

An EV certificate additionally builds SmartScreen reputation immediately; an OV
one accumulates it over downloads. If the first pilot customers are being walked
through installation anyway, OV is enough.

---

## What is NOT on this list, and why

- **Anything an agent can do.** If it can be written, tested and committed, it is
  not a founder item and it does not belong here.
- **Marketing, content, outbound.** Not blocked by anything, and not urgent
  before item 1 says there is a buyer.
- **More connectors, the editor, Peppol, SSO, i18n, analytics.** `AGENTS.md`
  §SCOPE DISCIPLINE: not without a named paying customer asking.

---

## The state this list is written against

> Stroomlijn has **zero customers**, **zero revenue**, **no legal entity** and
> **nothing deployed**. It has **never processed a real transaction**. **None** of
> the ten G0 discovery interviews has taken place.

Fifteen items, numbered 0 to 14. Two of them cost under €100 and about a week
together, and they are the two that could stop everything else from being worth
doing.

Item **13** is the one that changes what this repository is allowed to claim.
Everything before it is preparation; everything after it is polish.
