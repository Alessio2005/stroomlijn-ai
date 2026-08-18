---
title: Production-Ready Agent Roadmap (archived)
status: archived
owner: founder
last_updated: 2026-08-18
---

> **Archived.** Superseded by the roadmap in `/docs/11_roadmap/`. Kept because it
> records what was planned before the reconciliation wedge was chosen (DEC-001).

# STROOMLIJN AI — Production-Ready Agent Engineering Roadmap

**Documenttype:** Technical implementation plan / agent handoff  
**Rol:** Lead Engineer  
**Product:** Stroomlijn AI  
**Primary wedge:** Shopify → Mollie → Exact Online reconciliation & exception handling  
**Doel:** van bestaande prototypefundering naar een veilige, observeerbare, production-ready SaaS voor financiële automatisering.

---

## 0. Executive engineering brief

Stroomlijn AI is géén generieke AI-agent die willekeurig acties uitvoert. De eerste production release is een **guarded financial automation system**.

De kernlus:

1. Connect Shopify, Mollie en Exact Online.
2. Ingest events en/of periodieke synchronisaties.
3. Normaliseer transacties naar één intern datamodel.
4. Match orders, payments, payouts, refunds en boekingsgegevens.
5. Classificeer uitzonderingen.
6. Voer alleen acties uit die volgens expliciete policyregels veilig zijn.
7. Zet onzekere of risicovolle acties in een approval queue.
8. Log elke beslissing en mutatie.
9. Maak resultaten meetbaar: volume, match-rate, exception-rate, fouten, latency en bespaarde tijd.
10. Zorg dat elke stap reproduceerbaar en herstelbaar is.

**Belangrijk:** AI/LLM is niet de bron van waarheid voor financiële boekingen. Deterministische code en expliciete business rules zijn leidend. Een LLM mag alleen worden ingezet voor beperkte, gecontroleerde taken zoals classificatie van ongestructureerde uitzonderingen.

---

# 1. Definition of Done

De MVP is pas production-ready wanneer alle onderstaande categorieën voldoen.

## 1.1 Functioneel

- [ ] Tenant kan worden aangemaakt.
- [ ] Gebruiker kan inloggen en uitloggen.
- [ ] Rollen en permissions werken.
- [ ] Shopify kan veilig worden gekoppeld.
- [ ] Mollie kan veilig worden gekoppeld.
- [ ] Exact Online kan veilig worden gekoppeld.
- [ ] OAuth tokens worden versleuteld opgeslagen.
- [ ] Connector health zichtbaar.
- [ ] Orders kunnen worden geïmporteerd.
- [ ] Payments kunnen worden geïmporteerd.
- [ ] Payouts kunnen worden geïmporteerd.
- [ ] Refunds kunnen worden geïmporteerd.
- [ ] Exact-gegevens kunnen worden opgehaald.
- [ ] Data wordt genormaliseerd.
- [ ] Matching engine werkt.
- [ ] Exception engine werkt.
- [ ] Approval queue werkt.
- [ ] Approve/reject/retry werkt.
- [ ] Mutaties zijn idempotent.
- [ ] Audit trail bestaat.
- [ ] ROI-metrics bestaan.
- [ ] Tenant isolation is aantoonbaar getest.
- [ ] Failed jobs kunnen veilig worden herhaald.
- [ ] Production monitoring werkt.
- [ ] Backups en recovery zijn getest.

## 1.2 Security

- [ ] HTTPS everywhere.
- [ ] Secrets nooit in source code.
- [ ] OAuth tokens encrypted at rest.
- [ ] Least-privilege access.
- [ ] PostgreSQL RLS actief.
- [ ] Tenant ID server-side afgedwongen.
- [ ] Audit logging.
- [ ] Rate limiting.
- [ ] CSRF/XSS/SQL-injection bescherming.
- [ ] Dependency scanning.
- [ ] Container/image scanning indien relevant.
- [ ] Secure headers.
- [ ] Session expiration.
- [ ] MFA/2FA voor privileged accounts.
- [ ] Production database niet publiek toegankelijk.
- [ ] Backups encrypted.
- [ ] Incident-response procedure.

## 1.3 Reliability

- [ ] Idempotency keys.
- [ ] Retry policy met exponential backoff.
- [ ] Dead-letter queue.
- [ ] Job timeout.
- [ ] Circuit breaker voor externe APIs.
- [ ] Webhook deduplication.
- [ ] Reconciliation jobs kunnen opnieuw draaien zonder dubbele boekingen.
- [ ] Database migrations rollback/forward strategy.
- [ ] Health checks.
- [ ] Readiness/liveness probes.
- [ ] Alerting.

---

# 2. Productarchitectuur

## 2.1 Aanbevolen componenten

```text
                         ┌──────────────────────┐
                         │      Web Client      │
                         │ React / Next.js      │
                         └──────────┬───────────┘
                                    │ HTTPS
                                    ▼
                         ┌──────────────────────┐
                         │      API Layer       │
                         │ Fastify / TypeScript │
                         └──────────┬───────────┘
                                    │
             ┌──────────────────────┼──────────────────────┐
             │                      │                      │
             ▼                      ▼                      ▼
      ┌─────────────┐       ┌──────────────┐       ┌──────────────┐
      │ Auth/RBAC   │       │ Workflow/API │       │ Billing      │
      └─────────────┘       └──────┬───────┘       └──────────────┘
                                    │
                                    ▼
                         ┌──────────────────────┐
                         │     Job Queue        │
                         │ async orchestration  │
                         └──────────┬───────────┘
                                    │
          ┌─────────────────────────┼─────────────────────────┐
          │                         │                         │
          ▼                         ▼                         ▼
 ┌────────────────┐        ┌────────────────┐        ┌────────────────┐
 │ Shopify Worker │        │ Mollie Worker  │        │ Exact Worker   │
 └───────┬────────┘        └───────┬────────┘        └───────┬────────┘
         │                         │                         │
         └─────────────────────────┼─────────────────────────┘
                                   ▼
                         ┌──────────────────────┐
                         │ Normalization Layer  │
                         └──────────┬───────────┘
                                    ▼
                         ┌──────────────────────┐
                         │ Matching Engine       │
                         │ deterministic rules   │
                         └──────────┬───────────┘
                                    ▼
                         ┌──────────────────────┐
                         │ Exception Engine     │
                         └──────────┬───────────┘
                                    │
                         ┌──────────┴───────────┐
                         ▼                      ▼
                 ┌──────────────┐       ┌──────────────┐
                 │ Auto Execute │       │ Approval     │
                 │ guarded      │       │ Queue        │
                 └──────┬───────┘       └──────┬───────┘
                        │                      │
                        └──────────┬───────────┘
                                   ▼
                         ┌──────────────────────┐
                         │ Audit/Event Store    │
                         └──────────┬───────────┘
                                    ▼
                         ┌──────────────────────┐
                         │ Metrics / Observability│
                         └──────────────────────┘
```

---

# 3. Repository structure

Gebruik een duidelijke monorepo.

```text
stroomlijn/
├── apps/
│   ├── api/
│   ├── web/
│   └── worker/
├── packages/
│   ├── domain/
│   ├── db/
│   ├── auth/
│   ├── connectors/
│   │   ├── shopify/
│   │   ├── mollie/
│   │   └── exact/
│   ├── matching/
│   ├── rules/
│   ├── approvals/
│   ├── audit/
│   ├── billing/
│   ├── observability/
│   ├── security/
│   └── shared/
├── migrations/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   └── fixtures/
├── infra/
│   ├── docker/
│   ├── terraform/
│   └── monitoring/
├── docs/
│   ├── architecture/
│   ├── runbooks/
│   ├── api/
│   └── compliance/
└── scripts/
```

Regel: domain logic mag niet afhankelijk zijn van HTTP, UI of een specifieke connector.

---

# 4. Domain model

De agent moet eerst het interne datamodel ontwerpen.

## 4.1 Kern-entiteiten

```text
Tenant
User
Role
Permission
Connection
OAuthCredential
Order
OrderLine
Customer
Payment
Refund
Payout
PayoutLine
Invoice
LedgerEntry
TaxRecord
CurrencyRate
Match
MatchCandidate
Exception
Approval
Workflow
WorkflowRun
Action
AuditEvent
WebhookEvent
SyncCursor
Job
UsageRecord
MetricSnapshot
```

## 4.2 Verplichte eigenschappen

Vrijwel elke tenant-owned tabel bevat:

```text
id
tenant_id
created_at
updated_at
```

Eventueel:

```text
deleted_at
version
created_by
updated_by
```

## 4.3 Money type

Geld nooit als floating-point opslaan.

Gebruik:

```text
amount_minor: integer
currency: ISO-4217 code
```

Voorbeeld:

```text
€19,95 EUR → 1995
```

Alle berekeningen gebeuren in integer minor units of een decimal library.

## 4.4 Financial immutability

Brontransacties mogen niet stilzwijgend worden overschreven.

Gebruik:

```text
source record
+
normalized record
+
derived match
+
action/audit event
```

Correcties zijn nieuwe events/mutaties, geen destructieve edits.

---

# 5. Multi-tenancy & database security

## 5.1 PostgreSQL RLS

Elke tenant-owned tabel krijgt RLS.

Conceptueel:

```sql
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation
ON orders
USING (tenant_id = current_setting('app.tenant_id')::uuid);
```

De daadwerkelijke implementatie moet voorkomen dat applicatiecode RLS eenvoudig kan omzeilen.

## 5.2 Tenant context

Tenant context moet server-side worden afgeleid uit authenticated identity.

Nooit:

```text
POST /orders
{
  tenantId: "..."
}
```

zonder server-side verificatie.

## 5.3 Cross-tenant tests

Schrijf expliciete tests:

```text
Tenant A kan eigen orders lezen.
Tenant A kan Tenant B orders NIET lezen.
Tenant A kan Tenant B order IDs NIET muteren.
Admin van Tenant A kan Tenant B niet bereiken.
Background worker behoudt tenant context.
Exports respecteren tenant isolation.
Logs lekken geen tenant data.
```

Dit is een release blocker.

---

# 6. Authentication & authorization

Implementeren:

- passwordless of secure password auth;
- session management;
- refresh/session rotation;
- email verification;
- password reset indien passwords worden gebruikt;
- MFA voor privileged users;
- RBAC.

Rollen minimaal:

```text
OWNER
ADMIN
ACCOUNTANT
OPERATOR
VIEWER
```

Permissions bijvoorbeeld:

```text
connections.read
connections.manage
transactions.read
transactions.write
approvals.read
approvals.execute
billing.read
billing.manage
audit.read
users.manage
tenant.manage
```

Authorization moet op backend worden afgedwongen.

UI-verbergen is geen security boundary.

---

# 7. OAuth credential vault

## 7.1 Requirements

- Encrypt credentials at rest.
- Encryption key buiten database.
- Key rotation mogelijk.
- Token refresh veilig.
- OAuth scopes minimaal.
- Secrets nooit loggen.
- Access token niet naar frontend sturen.
- Refresh tokens nooit naar frontend sturen.

## 7.2 Connection state machine

```text
PENDING
→ CONNECTED
→ TOKEN_EXPIRING
→ REFRESHING
→ CONNECTED

of

CONNECTED
→ AUTH_FAILED
→ REAUTH_REQUIRED
```

Connector health moet dit zichtbaar maken.

---

# 8. Shopify connector

De Shopify REST Admin API is legacy; nieuwe integraties moeten op de GraphQL Admin API worden gebouwd. Shopify gebruikt voor GraphQL een cost-based rate-limitmodel. Ontwerp dus vanaf het begin rond query-cost, batching en throttling. 

## 8.1 Implementeren

- OAuth/app installation flow.
- Required scopes minimaal houden.
- GraphQL client.
- Pagination.
- Cursor persistence.
- Query cost monitoring.
- Rate-limit handling.
- Retry/backoff.
- Webhook verification.
- Webhook deduplication.
- Order ingestion.
- Order update ingestion.
- Refund ingestion.
- Customer reference ingestion.
- Transaction/payment references.
- Fulfillment/shipping references indien nodig.

## 8.2 Webhook flow

```text
Shopify webhook
→ verify signature
→ persist raw event
→ deduplicate
→ enqueue job
→ return success quickly
→ process asynchronously
```

Nooit zware verwerking uitvoeren voordat de webhook response teruggaat.

---

# 9. Mollie connector

Implementeren:

- OAuth/authentication volgens gekozen integration model.
- Payments.
- Refunds.
- Settlements/payouts.
- Settlement lines.
- Payment status transitions.
- Webhooks.
- Pagination.
- Rate-limit handling.
- Retry/backoff.
- Idempotency.
- Reconciliation metadata.

Belangrijk onderscheid:

```text
Payment ≠ Payout/Settlement
```

De matching engine moet deze concepten afzonderlijk modelleren.

---

# 10. Exact Online connector

Implementeren:

- OAuth.
- Token refresh.
- Division administration mapping.
- API client.
- Pagination.
- Rate limiting.
- Retry.
- Connection health.
- Relevant financial entities.
- Read-before-write validation.
- Write operations achter guarded policies.
- Exact external IDs opslaan.

Nooit aannemen dat een succesvolle HTTP-call betekent dat de financiële operatie semantisch correct is.

Elke write:

```text
validate
→ policy check
→ idempotency check
→ execute
→ verify response
→ persist result
→ audit
```

---

# 11. Canonical data layer

Connectoren mogen niet rechtstreeks business logic aansturen.

Gebruik:

```text
ShopifyOrder
MolliePayment
MolliePayout
ExactTransaction
        ↓
CanonicalTransaction
```

Voorbeeld:

```ts
type CanonicalTransaction = {
  id: string;
  tenantId: string;
  externalReferences: ExternalReference[];
  amount: Money;
  tax: TaxBreakdown;
  currency: Currency;
  transactionType: TransactionType;
  occurredAt: Date;
  customer?: CustomerReference;
  order?: OrderReference;
  source: SourceSystem;
};
```

Voordeel:

Nieuwe connector ≠ nieuwe matching engine.

---

# 12. Synchronisatie-engine

## 12.1 Initial sync

```text
CONNECT
→ DISCOVER CAPABILITIES
→ INITIALIZE CURSORS
→ BACKFILL DATA
→ NORMALIZE
→ MATCH
→ REPORT
```

## 12.2 Incremental sync

Gebruik cursor/watermark.

```text
last_successful_cursor
→ fetch next page
→ persist
→ process
→ update cursor
```

Cursor pas vooruitzetten nadat verwerking succesvol is opgeslagen.

## 12.3 Failure

Als page 5 faalt:

```text
pages 1–4 blijven committed
cursor blijft op page 4
retry page 5
```

---

# 13. Matching engine

Dit is de kern van Stroomlijn.

Begin volledig deterministisch.

## 13.1 Matching hierarchy

Sterkste match:

```text
1. Exact external transaction ID
2. Exact payout/payment reference
3. Exact order ID + amount + currency
4. Order ID + amount + date tolerance
5. Amount + currency + temporal window
6. Amount + customer/reference evidence
7. Fuzzy candidate generation
8. Human approval
```

## 13.2 Confidence

Gebruik geen magisch AI-getal zonder betekenis.

Bijvoorbeeld:

```text
100 = deterministic unique match
95  = deterministic match with small temporal tolerance
80  = strong multi-field match
60  = probable candidate
<60 = exception
```

Deze thresholds moeten configurable en testbaar zijn.

## 13.3 Matching moet uitleggen waarom

Voorbeeld:

```text
MATCHED

Order: #10492
Payment: tr_123
Amount: €149.95
Currency: EUR
Reference: exact match
Date delta: 0 days

Reason:
ORDER_ID + AMOUNT + CURRENCY
```

Niet:

```text
AI says this is probably correct.
```

---

# 14. Exception engine

Elke mismatch krijgt een expliciet type.

```text
UNKNOWN_PAYMENT
MISSING_ORDER
AMOUNT_MISMATCH
CURRENCY_MISMATCH
DUPLICATE_TRANSACTION
REFUND_MISMATCH
PAYOUT_UNBALANCED
TAX_MISMATCH
CUSTOMER_MISMATCH
MISSING_REFERENCE
CONNECTOR_ERROR
POLICY_BLOCK
```

## 14.1 Severity

```text
INFO
LOW
MEDIUM
HIGH
CRITICAL
```

## 14.2 Risk policy

Voorbeeld:

```text
LOW:
auto-process

MEDIUM:
auto-process only if deterministic rule passes

HIGH:
human approval

CRITICAL:
block execution
```

---

# 15. Guarded execution engine

Dit is de belangrijkste security boundary.

Een workflow mag niet rechtstreeks:

```text
connector.write()
```

aanroepen.

Alle writes gaan via:

```text
PolicyEngine
→ ActionValidator
→ IdempotencyGuard
→ ExecutionEngine
→ AuditLogger
```

## 15.1 Action object

```ts
type Action = {
  id: string;
  tenantId: string;
  actionType: ActionType;
  targetSystem: TargetSystem;
  payload: unknown;
  riskLevel: RiskLevel;
  policyVersion: string;
  requiresApproval: boolean;
  idempotencyKey: string;
};
```

## 15.2 Execution state

```text
PROPOSED
→ APPROVAL_REQUIRED
→ APPROVED
→ EXECUTING
→ SUCCEEDED

or

REJECTED
FAILED
CANCELLED
EXPIRED
```

---

# 16. Approval queue

De approval UI moet uitzonderingen oplossen, niet workflows bouwen.

Elke approval toont:

```text
Wat is er gebeurd?
Waarom is dit afwijkend?
Wat stelt Stroomlijn voor?
Welke data ondersteunt die beslissing?
Wat verandert er als ik approve?
Wat is het risico?
```

Buttons:

```text
APPROVE
REJECT
EDIT
DEFER
RETRY
```

Voor financiële writes:

```text
Approve → revalidate current state → execute
```

Niet:

```text
Approve → blind execute old payload
```

Dit voorkomt stale-state fouten.

---

# 17. AI/LLM subsystem

AI is ondersteunend.

## 17.1 Waar LLM wel mag

- Classificatie van ongestructureerde e-mails.
- Samenvatten van exception context.
- Extractie van vrije tekst.
- Voorstellen voor exception resolution.
- Natural-language explanation.
- Support/knowledge assistant.

## 17.2 Waar LLM niet leidend mag zijn

- Definitieve financiële bedragen.
- Boekhoudkundige waarheid.
- BTW-berekeningen zonder deterministische validatie.
- Permission checks.
- Tenant isolation.
- Security decisions.
- Idempotency.
- Directe financiële writes zonder policy engine.

## 17.3 Structured output

LLM outputs altijd schema-validated.

```json
{
  "classification": "REFUND_MISMATCH",
  "confidence": 0.91,
  "evidence": [
    "customer mentions partial refund",
    "refund amount differs from order amount"
  ],
  "recommendedAction": "REVIEW"
}
```

Invalid JSON/schema:

```text
→ reject output
→ exception
```

---

# 18. Human-in-the-loop policy

Maak approval policies configureerbaar.

Voorbeeld:

```yaml
rules:
  - name: deterministic_order_match
    condition:
      order_id: exact
      amount: exact
      currency: exact
    action: auto_execute

  - name: refund_difference
    condition:
      amount_difference_gt: 0
    action: approval_required

  - name: unknown_tax_country
    action: block
```

Nooit hardcoded verspreid door tientallen files.

---

# 19. Workflow model

Hoewel de klant geen technische workflow-editor nodig heeft in MVP, moet de backend workflow execution conceptueel correct zijn.

```text
Trigger
→ Load context
→ Validate
→ Transform
→ Match
→ Policy
→ Action
→ Verify
→ Audit
```

Elke node:

```text
input
output
status
duration
error
retryCount
traceId
```

---

# 20. Idempotency

Elke side effect krijgt een deterministische idempotency key.

Bijvoorbeeld:

```text
tenantId
+
actionType
+
sourceSystem
+
sourceObjectId
+
actionVersion
```

Opslaan in:

```text
idempotency_keys
```

Unique constraint:

```text
UNIQUE(tenant_id, idempotency_key)
```

Als dezelfde actie twee keer binnenkomt:

```text
first → execute
second → return existing result
```

---

# 21. Job system

Gebruik een betrouwbare queue.

Elke job:

```text
id
tenant_id
type
payload
status
attempt_count
max_attempts
available_at
started_at
completed_at
last_error
trace_id
```

States:

```text
QUEUED
RUNNING
SUCCEEDED
RETRYING
FAILED
DEAD_LETTER
CANCELLED
```

Retry:

```text
1m
5m
15m
1h
6h
```

Niet retryen bij permanente fouten zoals invalid credentials zonder eerst de connection state te veranderen.

---

# 22. Webhook ingestion

Universeel patroon:

```text
receive
→ verify
→ normalize metadata
→ persist raw event
→ deduplicate
→ enqueue
→ process
```

Database uniqueness bijvoorbeeld:

```text
UNIQUE(source, tenant_id, external_event_id)
```

Webhook handler moet snel zijn.

---

# 23. Audit logging

Elke relevante actie krijgt een audit event.

```text
WHO
WHAT
WHEN
TENANT
SOURCE
TARGET
INPUT HASH
RESULT
POLICY VERSION
APPROVAL ID
TRACE ID
```

Geen gevoelige tokens in audit logs.

Audit logs moeten append-only gedrag hebben.

---

# 24. Observability

Gebruik minimaal:

```text
structured logs
metrics
traces
error tracking
```

## 24.1 Metrics

Platform:

```text
request_count
request_latency
error_rate
job_success_rate
job_retry_rate
queue_depth
webhook_latency
connector_error_rate
```

Business:

```text
transactions_processed
transactions_matched
exceptions_created
exceptions_resolved
auto_execution_rate
approval_rate
execution_failure_rate
estimated_hours_saved
estimated_cash_acceleration
```

## 24.2 SLO's

Begin met interne targets:

```text
API availability: ≥ 99.9%
Webhook ingestion success: ≥ 99.9%
Critical job success after retry: ≥ 99.9%
No known cross-tenant data leakage: 100%
Financial duplicate execution: 0
```

De laatste twee zijn absolute release/security objectives.

---

# 25. Dashboard

MVP dashboard:

```text
┌───────────────────────────────────────┐
│ This month                            │
│                                       │
│ 12,482 transactions processed         │
│ 98.7% automatically matched           │
│ 164 exceptions                        │
│ 37 approvals pending                  │
│ 31.5 hours estimated saved            │
└───────────────────────────────────────┘
```

Maar vermijd ongefundeerde ROI.

Elke ROI metric moet een formule hebben.

---

# 26. ROI mathematics

## 26.1 Time saved

```text
hours_saved =
automated_items × baseline_minutes_per_item / 60
```

## 26.2 Labor value

```text
labor_value =
hours_saved × loaded_hourly_cost
```

## 26.3 Net ROI

```text
net_monthly_value =
labor_value
+ avoided_error_cost
+ avoided_delay_cost
- Stroomlijn_monthly_fee
```

## 26.4 ROI percentage

```text
ROI =
(net_monthly_value / Stroomlijn_monthly_fee) × 100
```

Belangrijk:

Baseline moet worden gemeten of expliciet als schatting worden gemarkeerd.

Nooit:

```text
€4,250 saved
```

zonder onderliggende berekening.

---

# 27. Billing

Stripe Billing integreren nadat core product economics duidelijk zijn.

Entiteiten:

```text
Subscription
Plan
UsageRecord
Invoice
Payment
Entitlement
```

Gebruik geen technische "executions" als enige pricing metric.

Gebruik eventueel:

```text
orders/month
transactions/month
automation scope
features
support/SLA
```

Usage metering moet reconciliable zijn.

---

# 28. Admin/control plane

Interne admin UI:

```text
Tenants
Users
Connections
Connector health
Jobs
Failed jobs
Exceptions
Approvals
Audit events
Usage
Billing
Feature flags
System health
```

Admin acties altijd auditen.

---

# 29. Feature flags

Gebruik flags voor:

```text
new_matching_engine
new_shopify_sync
auto_refunds
llm_exception_classifier
peppol
new_billing
```

Per tenant kunnen activeren.

---

# 30. Configuration

Geen business rules verspreid over environment variables.

Maak onderscheid:

```text
ENV CONFIG
→ infrastructuur

TENANT CONFIG
→ klant-specifieke instellingen

POLICY CONFIG
→ financiële execution rules

FEATURE FLAGS
→ rollout
```

---

# 31. Testing strategy

## 31.1 Unit tests

Minimaal:

- money arithmetic;
- tax arithmetic;
- matching rules;
- confidence calculation;
- policy engine;
- idempotency;
- retry classification;
- state transitions.

## 31.2 Integration tests

Realistische fixtures voor:

```text
Shopify order
Mollie payment
Mollie payout
Mollie refund
Exact transaction
```

Test volledige flows.

## 31.3 E2E

Scenario:

```text
connect Shopify
connect Mollie
connect Exact
sync
match
create exception
approve
execute
verify
```

## 31.4 Security tests

- tenant breakout;
- privilege escalation;
- invalid OAuth state;
- webhook forgery;
- replay attack;
- injection;
- malformed payload;
- rate limit abuse;
- session abuse.

## 31.5 Chaos/failure tests

Simuleer:

```text
Shopify timeout
Mollie timeout
Exact unavailable
database reconnect
duplicate webhook
worker crash
job timeout
token expiration
partial processing
```

---

# 32. Financial correctness test suite

Maak golden test cases.

Voor elke case:

```text
INPUT
EXPECTED MATCH
EXPECTED EXCEPTION
EXPECTED ACTION
EXPECTED LEDGER EFFECT
```

Voorbeeld:

```text
Case: exact order/payment match

Order:
€100 EUR

Payment:
€100 EUR

Expected:
MATCHED

Action:
AUTO_PROCESS

Duplicate webhook:
No duplicate action
```

Complexe cases:

```text
partial refund
full refund
multiple refunds
currency conversion
payout contains multiple orders
fees deducted from payout
chargeback
cancelled order
duplicate payment
missing order
amount mismatch
VAT discrepancy
```

Geen production release zonder deze suite.

---

# 33. Connector contract tests

Elke connector implementeert hetzelfde interface.

```ts
interface Connector {
  connect(): Promise<ConnectionResult>;
  health(): Promise<HealthResult>;
  sync(cursor?: string): Promise<SyncResult>;
  get(id: string): Promise<CanonicalObject>;
  execute(action: Action): Promise<ActionResult>;
}
```

Connector-specifieke verschillen blijven intern.

---

# 34. Data retention

Definieer per datatype:

```text
raw webhook retention
transaction retention
audit retention
application logs
error logs
analytics data
deleted tenant data
```

Retention policy moet aansluiten op wettelijke, contractuele en operationele eisen.

Verwijder geen gegevens die nodig zijn voor audit voordat daarvoor een geldige retention policy bestaat.

---

# 35. GDPR / privacy engineering

Implementeren:

- data inventory;
- processor/controller mapping;
- DPA support;
- deletion workflow;
- export workflow;
- access logging;
- least data principle;
- subprocessors register;
- privacy policy support;
- breach procedure;
- data residency decision.

Voor AI:

```text
Welke data gaat naar welk model?
Waarom?
Hoe lang?
Wordt data gebruikt voor training?
Welke subprocessors?
```

Dit moet documenteerbaar zijn.

---

# 36. Peppol — later, niet in MVP

Peppol moet als aparte connector/module worden behandeld.

OpenPeppol publiceert actuele BIS Billing 3.0-specificaties en releasecycli; de technische standaard verandert dus over tijd. De implementatie moet versioneerbaar zijn en niet hardcoded rond één historische BIS-versie. citeturn0search0turn0search1

Niet bouwen in MVP tenzij een betalende klant het vereist.

Later:

```text
Invoice
→ EN16931 validation
→ Peppol BIS transformation
→ validation
→ access point
→ delivery status
→ audit
```

---

# 37. Deployment

Aanbevolen eerste productieomgeving:

```text
EU region
Managed PostgreSQL
Managed Redis/queue
Containerized API
Containerized worker
Static/web deployment
Object storage
Secrets manager
Monitoring
Backups
```

Maak onderscheid:

```text
development
staging
production
```

Nooit rechtstreeks lokaal → production.

---

# 38. CI/CD

Pipeline:

```text
push
→ lint
→ typecheck
→ unit tests
→ integration tests
→ security scan
→ build
→ migration validation
→ deploy staging
→ smoke tests
→ production approval
→ deploy
→ health checks
→ rollback if unhealthy
```

Branch protection:

- PR required;
- tests required;
- review required voor production-critical code.

---

# 39. Database migration discipline

Elke migration:

```text
forward compatible
backward compatible where possible
tested against production-like data
```

Voor grote tabellen:

```text
expand
→ migrate
→ backfill
→ switch
→ contract
```

Niet zomaar een grote locking migration draaien op production.

---

# 40. Secrets management

Secrets:

```text
DATABASE_URL
OAUTH_CLIENT_SECRET
ENCRYPTION_KEY
STRIPE_SECRET
MODEL_API_KEYS
WEBHOOK_SECRETS
```

Nooit:

```text
.env committed
logs
frontend bundle
Git history
error messages
```

Automatisch secret scanning in CI.

---

# 41. Backups & disaster recovery

Definieer:

```text
RPO = maximaal aanvaardbaar dataverlies
RTO = maximaal aanvaardbare hersteltijd
```

Startdoel:

```text
RPO ≤ 1 hour
RTO ≤ 4 hours
```

Dit zijn engineering targets, geen marketingclaims.

Test restore daadwerkelijk.

Een backup die nooit is teruggezet is geen bewezen backup.

---

# 42. Incident response

Runbook voor:

```text
database outage
connector outage
OAuth compromise
cross-tenant leakage
incorrect financial execution
webhook storm
queue backlog
LLM provider outage
billing outage
```

Voor financiële fout:

```text
STOP AUTOMATION
→ identify scope
→ disable affected policy
→ preserve audit evidence
→ assess impacted tenants
→ notify internally
→ correct/reconcile
→ document RCA
→ restore automation only after validation
```

---

# 43. Security release gates

Production deployment BLOCKED wanneer:

```text
RLS tests fail
OAuth token can leak
idempotency test fails
financial golden test fails
critical dependency vulnerability unresolved
backup restore fails
audit trail missing
approval bypass possible
production secrets exposed
```

---

# 44. Performance targets

Starttargets:

```text
API p95 < 500ms for normal reads
API p95 < 1s for normal writes
Webhook acknowledgement < 2s
Queue processing measured independently
```

Voor bulk imports:

```text
async processing
progress reporting
rate-aware workers
```

Niet proberen alles synchroon af te handelen.

---

# 45. Production readiness checklist

## Architecture

- [ ] Clear domain boundaries
- [ ] Connector abstraction
- [ ] Queue
- [ ] Idempotency
- [ ] Audit
- [ ] Policy engine
- [ ] Observability

## Security

- [ ] RLS
- [ ] RBAC
- [ ] OAuth vault
- [ ] Secrets management
- [ ] MFA
- [ ] Security testing

## Data

- [ ] Canonical model
- [ ] Money precision
- [ ] Immutable source records
- [ ] Retention
- [ ] Backup
- [ ] Restore test

## Integrations

- [ ] Shopify
- [ ] Mollie
- [ ] Exact
- [ ] Webhooks
- [ ] Retry
- [ ] Rate limiting
- [ ] Connection health

## Automation

- [ ] Matching
- [ ] Exceptions
- [ ] Approval queue
- [ ] Guarded execution
- [ ] Revalidation before write

## AI

- [ ] Structured outputs
- [ ] Schema validation
- [ ] Prompt/version tracking
- [ ] LLM failure fallback
- [ ] No autonomous financial truth decisions

## Operations

- [ ] Monitoring
- [ ] Alerting
- [ ] Incident runbooks
- [ ] CI/CD
- [ ] Staging
- [ ] Rollback

---

# 46. Suggested implementation order

Dit is de volgorde die de coding agent moet volgen.

## Phase 0 — Audit existing code

1. Inspect repository.
2. Map current architecture.
3. Identify existing auth.
4. Identify current DB schema.
5. Identify connector code.
6. Identify security gaps.
7. Identify duplicated logic.
8. Create `TECHNICAL_DEBT.md`.
9. Do NOT rewrite working code blindly.

Deliverable:

```text
docs/architecture/current-state.md
docs/architecture/gap-analysis.md
```

---

## Phase 1 — Domain foundation

Build:

1. Tenant model.
2. User/RBAC.
3. Canonical transaction model.
4. Money type.
5. Audit model.
6. Connection model.
7. Idempotency model.
8. Job model.
9. Exception model.
10. Approval model.

Add migrations and tests.

---

## Phase 2 — Security foundation

Build:

1. Auth.
2. RBAC.
3. RLS.
4. OAuth credential encryption.
5. Secrets handling.
6. Audit logging.
7. Rate limiting.
8. Security middleware.
9. Tenant isolation tests.

Do not proceed if tenant isolation is unproven.

---

## Phase 3 — Shopify connector

Build:

1. OAuth.
2. GraphQL client.
3. Webhook ingestion.
4. Backfill.
5. Incremental sync.
6. Rate limiting.
7. Retry.
8. Normalization.
9. Contract tests.

---

## Phase 4 — Mollie connector

Build:

1. Auth.
2. Payments.
3. Refunds.
4. Payouts.
5. Settlement lines.
6. Webhooks.
7. Normalization.
8. Contract tests.

---

## Phase 5 — Exact connector

Build:

1. OAuth.
2. Division selection.
3. Read APIs.
4. Required write APIs.
5. Rate limiting.
6. Retry.
7. Normalization.
8. Write verification.
9. Contract tests.

---

## Phase 6 — Matching engine

Build:

1. deterministic matching;
2. candidate generation;
3. confidence model;
4. reason codes;
5. match persistence;
6. golden test suite;
7. reconciliation reports.

No LLM required yet.

---

## Phase 7 — Exception engine

Build:

1. exception taxonomy;
2. severity;
3. rules;
4. exception lifecycle;
5. deduplication;
6. resolution;
7. metrics.

---

## Phase 8 — Guarded execution

Build:

1. Action model.
2. Policy engine.
3. Idempotency.
4. approval requirement.
5. stale-state revalidation.
6. execution.
7. verification.
8. rollback/compensation strategy where possible.
9. audit.

This phase is critical.

---

## Phase 9 — Approval UI

Build:

1. exception list;
2. filters;
3. exception detail;
4. evidence;
5. proposed action;
6. approve;
7. reject;
8. defer;
9. retry;
10. audit history.

---

## Phase 10 — ROI dashboard

Build:

1. transaction count;
2. match rate;
3. exception rate;
4. approval rate;
5. estimated time saved;
6. value estimate;
7. formula transparency.

Every metric must be traceable to source data.

---

## Phase 11 — Observability

Build:

1. structured logging;
2. tracing;
3. metrics;
4. error tracking;
5. connector health;
6. queue health;
7. alerts;
8. dashboards.

---

## Phase 12 — Billing

Build:

1. Stripe customer.
2. Subscription.
3. Entitlements.
4. Usage.
5. Invoice events.
6. Payment failure handling.
7. Subscription lifecycle.

Billing must never determine financial reconciliation correctness.

---

## Phase 13 — Production hardening

Run:

1. security audit;
2. load test;
3. failure tests;
4. tenant isolation tests;
5. backup restore;
6. disaster recovery drill;
7. migration rehearsal;
8. connector outage simulation;
9. duplicate webhook tests;
10. financial golden suite.

---

# 47. First production workflow

The first workflow should be deliberately narrow.

```text
Shopify order
      ↓
Mollie payment
      ↓
Deterministic matching
      ↓
Matched?
   /       \
 YES       NO
 |          |
validate   exception
 |          |
policy     approval
 |
Exact action
 |
verify
 |
audit
 |
ROI metric
```

Do not build ten workflows before this one is reliable.

---

# 48. What NOT to build yet

The agent must actively resist scope creep.

Do NOT build in MVP:

- generic AI agent marketplace;
- arbitrary workflow builder;
- 30 connectors;
- generic chatbot;
- full accountant portal;
- Peppol infrastructure;
- autonomous bookkeeping;
- complex multi-agent architecture;
- custom LLM;
- mobile app;
- elaborate analytics;
- enterprise SSO unless a customer requires it;
- internationalization;
- Vlaanderen expansion;
- broad CRM automation.

Every new feature needs a customer-backed reason.

---

# 49. Engineering principles

1. **Correctness before autonomy.**
2. **Deterministic before probabilistic.**
3. **Auditability before convenience.**
4. **Idempotency before scale.**
5. **Tenant isolation before features.**
6. **Observability before production.**
7. **Narrow scope before platformization.**
8. **Customer evidence before architecture expansion.**
9. **Never hide uncertainty.**
10. **Never allow an LLM to silently become the financial source of truth.**

---

# 50. Agent operating instructions

When an AI coding agent receives this document:

## Before coding

- Inspect existing code.
- Do not assume architecture.
- Do not delete working functionality without justification.
- Produce a gap analysis.
- Identify blockers.
- Ask only when a decision genuinely cannot be inferred.

## While coding

For every feature:

```text
1. Define domain behavior.
2. Define security implications.
3. Define failure modes.
4. Implement.
5. Add unit tests.
6. Add integration tests.
7. Add logging/metrics.
8. Update documentation.
9. Run relevant tests.
10. Report exactly what changed.
```

## Never

- hardcode secrets;
- skip tests to make CI green;
- disable RLS;
- bypass policy engine;
- directly call financial writes from UI;
- trust client-supplied tenant IDs;
- use floating point for money;
- swallow exceptions;
- retry permanent errors forever;
- log OAuth tokens;
- make financial decisions solely with an LLM;
- claim production-ready status without evidence.

---

# 51. Final production gate

The system may be called **Production Ready** only when:

```text
ALL critical tests pass
AND
tenant isolation is verified
AND
financial golden suite passes
AND
idempotency is verified
AND
OAuth/token security is verified
AND
backup restore is verified
AND
monitoring is active
AND
incident runbooks exist
AND
staging mirrors production architecture sufficiently
AND
at least one complete real-world workflow has survived controlled pilot usage
```

If any critical condition fails:

```text
STATUS = NOT PRODUCTION READY
```

Do not compensate with marketing language.

---

# 52. Recommended first milestone

The first engineering milestone is not "build the AI agent".

It is:

> **Process one real Shopify → Mollie → Exact reconciliation flow safely, deterministically, repeatably and auditable, including one deliberate failure and one human approval.**

Success criteria:

```text
1 real tenant
1 complete flow
0 duplicate writes
0 cross-tenant leakage
100% audit coverage
repeatable sync
repeatable retry
correct exception
correct approval
correct final state
```

Once this is true, expand horizontally.

