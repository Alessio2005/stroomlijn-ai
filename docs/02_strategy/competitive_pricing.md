---
title: Competitive Price Ladder and Feature Matrix
status: active
owner: founder
last_updated: 2026-08-12
source_of_truth: true
confidence: MEDIUM
review_date: 2026-11-12
---

# Competitive Price Ladder and Feature Matrix

Evidence in [pricing_research.md](pricing_research.md). All prices retrieved
2026-08-12.

The purpose of this document is **not** to prove Stroomlijn should cost more.
It is to locate the one place on the ladder where Stroomlijn adds enough value
to justify any premium at all — and to show clearly where it does not.

---

## 1. The price ladder

| Alternative | Price / month | What the customer gets | What the customer still does |
|---|---:|---|---|
| Spreadsheet / manual | €0 software | Full control, no vendor risk | **All of it.** 2–8 hrs/month |
| Make / Zapier DIY | €11–€30 | A sync they built themselves | Build it, maintain it, debug it, handle every exception |
| **ZioSync** | **€9.95** | Mollie → Exact matching | Every unmatched payment, manually |
| **xCore** | **€21–€65** (+€100 setup optional) | Mollie → Exact matching, fees split out | Every unmatched payment, manually |
| **Combidesk** | not published (~€18–36 band) | Mollie → Exact matching, webshop-independent, 10-min install | Every unmatched payment, manually |
| A2X / Link My Books / Taxomate | €13–€165 | Payout reconciliation into Xero/QBO/NetSuite | Setup, edge cases. **Cannot serve Exact Online or Mollie** |
| Synder | €48–€255 | Higher-volume multi-channel sync | Setup, edge cases. Same stack limitation |
| Link My Books Enterprise | ~€290 | Accountant portfolio, 250k orders, 10 channels | Exceptions. Xero/QBO only |
| **Stroomlijn — proposed** | **€99–€399** | Reconciliation **+ explained exceptions + approval + audit trail** | Approve the exceptions that need a human decision |
| Bookkeeper doing it manually | €260–€520 | A human handles everything | Pay for every hour, every month, forever |
| Full bookkeeping package | €150–€500 | Human handles the whole administration | Little — but pays for all of it |
| **Stroomlijn — current list price** | **€750** | *(above the entire value ceiling)* | — |

**Read the ladder from the bottom up, not the top down.** The relevant
comparison is not "we are more expensive than ZioSync." It is: *the manual work
Stroomlijn removes costs €260–€520/month, and the tools that remove half of it
cost €10–€65.* Stroomlijn must land between those two numbers, closer to the
tools than to the labour.

**Where €750 sits:** above the manual alternative it claims to replace, and
above the entire monthly bookkeeping bill of most of the ICP. It is not
mispriced against competitors. It is mispriced against **value**, which is a
harder problem and cannot be fixed with positioning.

---

## 2. Feature matrix — verified only

`✓` = documented by the vendor · `✗` = vendor documents the absence or it is
structurally impossible · `?` = **not published, not verified — do not assume**

| Capability | A2X | Link My Books | Combidesk | xCore | ZioSync | Stroomlijn (built) | Stroomlijn (planned) |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| Shopify | ✓ | ✓ | ✓ | ? | ? | ✗ | planned |
| Mollie | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Exact Online | ✗ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Xero / QBO / NetSuite | ✓ | ✓ | ? | ✗ | ✗ | ✗ | not planned |
| Payout → open-item matching | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | planned |
| PSP fees booked separately | ✓ | ✓ | ✓ | ✓ | ? | ✗ | planned |
| Auto-book on 100% match | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | planned |
| **Exception queue** | ? | ? | partial¹ | partial¹ | ? | ✗ | planned |
| **Explained exception (reason code)** | ? | ? | **✗**² | **✗**² | ? | ✗ | planned |
| **Suggested resolution** | ? | ? | ? | ? | ? | ✗ | planned |
| **Human approval before write** | ? | ? | ? | ? | ? | partial³ | planned |
| **Controlled / policy-gated write-back** | ? | ? | ? | ? | ? | ✗ | planned |
| **Audit trail of every decision** | ? | ? | ? | ? | ? | ✓⁴ | ✓ |
| Multi-PSP | ✗ | ✗ | ? | ✓⁵ | ? | ✗ | planned |
| Multi-accounting-system | ✓ | ✓ | ✓ | ✓ | ? | ✓⁶ | ✓ |
| Cross-system context (order↔payment↔payout↔ledger) | ✓⁷ | ✓⁷ | ✗ | ✗ | ✗ | ✗ | planned |
| Self-install < 15 min | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | **must be** |

¹ Unmatched items are *marked* as not matched. That is a flag, not a queue with
  workflow. Verified from Combidesk's own FAQ (SRC-027).
² Vendor documentation describes marking an item unmatched. No reason code,
  no explanation of *why* it failed, is documented by any of them.
³ `approvals` exists in the schema but is a generic workflow-resume with no
  amount, no policy and no pre-execution revalidation (audit.md CRIT-01).
⁴ Genuinely built and good — but `audit_log` currently has no retention policy
  (CMP-02).
⁵ xCore lists Mollie, Pay. and Blokker modules — separate products, not one
  engine.
⁶ Seven connectors exist; none has served a customer.
⁷ A2X and Link My Books reconcile order-to-payout within one commerce platform.
  Neither spans a *separate* PSP and a Dutch ledger.

**Rule for maintaining this table:** never convert a `?` to `✗` because a
feature is absent from a marketing page. Convert it only by trialling the
product or reading vendor documentation that addresses it directly. Six
`?` cells above can be closed for under €100 — see
[pricing_research.md](pricing_research.md) §7.

---

## 3. What the matrix actually says

**Three rows are white space.** Explained exceptions, suggested resolution, and
policy-gated write-back are `?` or `✗` for every competitor. Two of those are
`✗` on verified evidence — the Dutch incumbents document that they mark an item
unmatched and stop.

**Three rows are lost.** Shopify, Xero/QBO/NetSuite, and self-install under
15 minutes. The last one is not a feature gap, it is a business-model
requirement: at €99–€399 there is no room for a hand-onboarded implementation.

**One row is the trap.** "Multi-accounting-system" looks like a Stroomlijn
strength — seven connectors exist. It is not a strength until a customer uses
one. Connector count is the weakest possible moat (see
[differentiation.md](differentiation.md)).

---

## 4. Honest competitive verdict

**Stroomlijn loses outright on:**

- price against ZioSync and Combidesk for a customer who only wants matching;
- breadth against A2X and Link My Books for anyone on Xero or QuickBooks;
- time-to-value against every incumbent, all of whom self-install in minutes;
- maturity — they have customers, Stroomlijn has none.

**Stroomlijn can plausibly win on:**

- the unmatched remainder, which every incumbent hands back unexplained;
- writes into the ledger being policy-gated, approved and auditable rather than
  automatic-or-nothing;
- cross-system context once Shopify order detail is added — but that is an
  *enrichment*, not the entry product.

**Segments Stroomlijn should concede, deliberately:**

- shops under ~500 orders/month — the exception volume is too low to be worth
  €99; ZioSync at €9.95 is genuinely the right answer for them;
- anyone on Xero or QuickBooks — A2X and Link My Books are better and cheaper;
- customers who only want a sync and are content to fix exceptions themselves.

Conceding these is not a weakness in the strategy. It is what makes the
remaining claim narrow enough to be true.
