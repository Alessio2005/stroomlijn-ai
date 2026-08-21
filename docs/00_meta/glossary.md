---
title: Glossary
status: active
owner: documentation
last_updated: 2026-08-15
---

# Glossary

Terms that are ambiguous, Dutch-specific, or used here in a narrower sense than
usual. Getting these wrong causes real bugs — several are distinctions the
matching engine depends on.

## Product and domain

| Term | Meaning |
|---|---|
| **Control Plane** | The Stroomlijn API (`apps/server`). The only thing a customer's browser and a supplier's webhook ever talk to. |
| **Dashboard** | The React app (`apps/web`). The only customer-facing UI. |
| **Engine** | Executes a workflow. Two exist: `StroomlijnEngine` (own) and `N8nEngine` (adapter). Chosen per workflow in `workflows.engine`. |
| **Workflow** | A graph of nodes. **Data, not code** — there is no `eval` and the expression language cannot compute. |
| **Execution** | One run of one workflow. Currently also the billing unit (see ASM-012). |
| **Connector** | A typed client for one external API, with retry, throttling and idempotency. |
| **Connection** | One tenant's authorised link to one provider, holding encrypted credentials. |
| **Template** | A parameterised workflow definition that can be deployed into a tenant with its own connection IDs substituted. |
| **Approval** | A human decision gate. Today: generic, resumes an n8n Wait node. Target: a financial action revalidated at approval time. |
| **Exception** | A transaction that could not be matched or resolved safely. The core unit of work in the wedge product. |
| **Match** | A deterministic link between records in different systems, with a confidence score and a reason code. |
| **Tenant** | One customer organisation. The unit of isolation. |

## Financial — these distinctions matter

| Term | Meaning |
|---|---|
| **Payment** | One customer paying for one order. Mollie `tr_...`. |
| **Settlement** | Mollie's periodic grouping of many payments, refunds, chargebacks and fees into one bank transfer. **Not a payment.** |
| **Payout** | The bank transfer itself. |
| **Balance transaction** | A movement on the Mollie balance. Mollie distinguishes *time-based* bookkeeping (Balances) from *settlement-based* bookkeeping (Settlements) — SRC-006. |
| **Afletteren** | Dutch for reconciling an open item against an incoming payment. The core job of the wedge. |
| **Administratie / Division** | An Exact Online bookkeeping entity. Rate limits are **per administration** (SRC-007). |
| **Grootboekrekening** | General-ledger account. |
| **BTW** | Dutch VAT. |
| **OSS** | One Stop Shop — the EU VAT scheme for cross-border B2C sales. Relevant because Dutch webshops selling into the EU must handle it, and international integrations handle it badly. |
| **ICP (tax)** | *Intracommunautaire prestaties* — the EU B2B sales listing. Not to be confused with ICP below. |
| **ICP (commercial)** | Ideal Customer Profile. |
| **Money** | Integer minor units + ISO-4217 currency. **Never a float.** €19.95 EUR is `1995`. |

## Technical

| Term | Meaning |
|---|---|
| **RLS** | PostgreSQL Row Level Security. The isolation boundary. The app role does not own the tables, so it cannot bypass it. |
| **Idempotency key** | A deterministic key making a repeated side effect a no-op that returns the original result. |
| **Cursor / watermark** | The position of an incremental sync. Advanced only after processing is durably stored. |
| **Leaky bucket** | Shopify's rate-limit model — a bucket of cost points refilled at a fixed rate (SRC-003). |
| **Calculated query cost** | Shopify limits by query complexity, not request count. Mutations cost 10 points. |
| **Guarded execution** | Every external write passes PolicyEngine → ActionValidator → IdempotencyGuard → ExecutionEngine → AuditLogger. No direct `connector.write()`. |
| **Golden test** | A fixed financial input with a known-correct expected match, exception, action and ledger effect. |
| **DLQ** | Dead-letter queue. Not yet built (MED-01). |
| **PKCE** | OAuth2 Proof Key for Code Exchange. Not yet implemented (MED-05). |

## Compliance

| Term | Meaning |
|---|---|
| **AVG / GDPR** | Same regulation; AVG is the Dutch name. |
| **DPA / verwerkersovereenkomst** | Data processing agreement. Stroomlijn is the **processor**; the customer is the **controller**. |
| **DPIA** | Data Protection Impact Assessment. |
| **Subprocessor** | A third party processing customer data on our behalf — hosting, mail, error tracking, LLM providers. Must be listed and disclosed. |
| **EU AI Act Article 50** | Transparency duties (disclose AI interaction, mark AI-generated content). **In force since 2026-08-02** (SRC-008). |
| **Annex III** | The AI Act's high-risk categories. Obligations deferred to 2027-12-02. |
| **ViDA** | VAT in the Digital Age. Cross-border digital reporting from 2030-07-01 (SRC-009). |
| **Peppol** | The EU e-invoicing network. **No Dutch B2B mandate exists** (SRC-010). |
