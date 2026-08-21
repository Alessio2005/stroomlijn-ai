---
title: Failure Modes of the Reconciliation Chain
status: active
owner: engineering
last_updated: 2026-08-20
---

# Failure Modes of the Reconciliation Chain

`AGENTS.md` names "define the failure modes" as step 4 of the workflow for every
change, and immediately adds that it is one of the steps that gets skipped. It
was skipped. This document is the catch-up.

**Read the third column first.** Several of these are implemented and were simply
never written down; others are neither. The distinction matters more than the
descriptions, because an undocumented behaviour that exists costs an hour of
reading, and one that does not exist costs a customer's money.

| # | What goes wrong | Handled? |
|---|---|---|
| 1 | Mollie unreachable mid-sync | **Yes** — implemented, was undocumented |
| 2 | Exact Online returns 429 | **Yes** — implemented, was undocumented |
| 3 | Worker dies holding a lease | **Yes** — implemented, hardened in Phase 6 |
| 4 | The same settlement arrives twice | **Yes** — implemented, was undocumented |
| 5 | A write succeeds but we never learn it | **Yes** — the `indeterminate` state |
| 6 | Customer revokes OAuth mid-run | **Partly** — detected, but the run is not resumable |
| 7 | Exact's period is closed | **Partly** — surfaced as an exception, no guided fix |
| 8 | Mollie's output differs from its documentation | **No** — and cannot be, until the live run |

---

## 1. Mollie unreachable mid-sync

**What happens.** `HttpClient` retries on 408, 425, 429 and any 5xx with
exponential backoff, honouring `Retry-After` when the server sends it
(`packages/connectors/src/http.ts`). A connection error is retryable; a 401 is
not — a permanent error is never retried without first changing the connection
state, per `AGENTS.md`.

**What the customer sees.** Nothing, on a short outage. On a long one, the sync
job exhausts its attempts and lands in `dead_letter`, which the queue health
component counts.

**What is not handled.** A partial page. The sync cursor advances only after
processing is durably stored, so a failure mid-page re-fetches that page — which
is correct, and means Mollie sees repeated reads. That is within their read
bucket and has not been measured against a real account.

---

## 2. Exact Online returns 429

**What happens.** Exact allows 60 calls/minute and 5,000/day per administration
(SRC-007, SRC-025) — the binding constraint on this product.
`finance/adapters/exact.ts:345` treats 429 specially and raises
`RATE_LIMIT_EXHAUSTED`, which is the one exception in the taxonomy marked
`autoResolvable: true`. The remaining bookings continue the next day.

**What the customer sees.** An exception that says, in Dutch, that the daily
limit is reached, that it is not a fault, and that nothing is required of them.

**Why the retry jitters.** `worker.ts:239` notes it explicitly: without jitter,
every worker that got a 429 at the same moment retries at the same moment.

---

## 3. Worker dies holding a lease

**What happens.** Two mechanisms, and the distinction is the point:

- **Unplanned death** — the lease expires and `reclaimExpiredJobs` returns the
  job to the queue. Default lease is five minutes, so recovery takes up to five
  minutes.
- **Planned shutdown** — since Phase 6, `Worker.stop()` finishes the in-flight
  job and then releases its own leases immediately. Without that, a rolling
  deploy stalled work for the full lease duration on every restart.

Release is scoped to the worker's own id, so a deploy cannot pull work out from
under the instance that just started.

**What this depends on.** Every job must be idempotent, because a reclaimed job
runs again. That is stated on the `locked_until` column in migration 008 and is
the reason `financial_executions` has a unique `(tenant_id, idempotency_key)`.

---

## 4. The same settlement arrives twice

**What happens.** Two independent layers:

- **The queue** deduplicates on `dedupe_key` while work is outstanding —
  `reconcile:${payout.id}` for a reconciliation, `sync:${system}:${resource}` for
  a sync (`finance/jobs.ts`). Scheduling the same job twice yields one job.
- **The write** deduplicates on `(tenant_id, idempotency_key)` in
  `financial_executions`. A repeated booking is suppressed rather than repeated.

**Why both.** The queue key stops duplicate *work*; the execution key stops a
duplicate *external write*. A job that is retried after a crash passes the first
and must still be stopped by the second.

---

## 5. A write succeeds but we never learn it

**The dangerous one.** The request reached Exact, Exact acted on it, and the
response never came back — a timeout, a dropped connection, a proxy.

**What happens.** The execution is marked `indeterminate`, and that state is
deliberately not `failed`. `AGENTS.md` is explicit: an HTTP 200 is not proof the
financial operation was semantically correct, and the inverse holds too — the
absence of a 200 is not proof it did not happen. **Never blindly retry an
`indeterminate`; read back first** (`finance/services/execute.ts:475`).

**What the operator sees.** `executionsIndeterminate` is counted separately in
the reconciliation summary, because it is the number to look at first in the
morning. Every instance is a booking that may or may not exist.

---

## 6. Customer revokes OAuth mid-run

**Handled:** the connection status moves to `revoked` or `expired`
(`oauth/manager.ts`), a permanent error is not retried, and the customer's
tokens are no longer usable.

**Not handled:** the run does not resume by itself once the customer
reconnects. The remaining work sits in the queue until it is retried or expires.
There is no screen that says "this connection was revoked, N items are waiting,
reconnect to continue".

**Consequence if this happens on a real account:** silent partial processing.
Some payments booked, some not, with nothing linking the two facts together for
the customer. **This is the most likely of the unhandled cases to occur first**,
because revoking access is a normal thing for a customer to do.

---

## 7. Exact's period is closed

**Handled:** the write is rejected and raises `LEDGER_WRITE_REJECTED`, which
states in Dutch that nothing was booked — not partially, not twice.

**Not handled:** there is no guided path from there. The customer must open
Exact, reopen the period or pick another date, and retry. The exception says
what happened; it does not offer the fix.

---

## 8. Mollie's output differs from its documentation

**Not handled, and not handleable yet.** The validation corpus generates
settlements matching Mollie's *documented* shape (SRC-035). If the real API sends
a field the documentation omits, or a value in a form the parser does not expect,
the corpus cannot know. `SOURCE_DATA_INVALID` exists for exactly this and
deliberately refuses to guess — but which fields trigger it is unknown until a
real settlement arrives.

This is not a gap that more testing closes. It closes with one supervised run;
see [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md).

---

## 9. Shopify: een bulk-operatie die nooit klaar komt

**Nieuw 2026-08-20 met de Shopify-connector.** Een backfill loopt via een bulk
operation: je dient hem in, Shopify voert hem asynchroon uit, en je pollt tot hij
klaar is. Er is geen tijdslimiet aan hun kant en geen belofte over hoe lang het
duurt.

**Wat er kan gebeuren.** Status blijft `RUNNING` en beweegt niet, of komt terug
als `FAILED`/`EXPIRED` met een `errorCode`. En zolang er één loopt, weigert
Shopify een tweede — dus een vastgelopen operatie blokkeert elke volgende
backfill voor die winkel.

**Hoe je het ziet.** `pollBulkOperation()` geeft `status`, `objectCount` en
`errorCode`. Beweegt `objectCount` niet over meerdere pollrondes, dan gebeurt er
niets meer.

**Wat je doet.** Annuleer de operatie aan Shopify's kant en dien hem opnieuw in
over een kleiner tijdvak. `startBulkOrders` neemt een `updatedAtMin`; een
backfill in maandstukken duurt langer maar strandt niet in zijn geheel.

**Wat er níet gebeurt:** de dagelijkse sync loopt gewoon door. Die gebruikt de
gepagineerde weg en deelt alleen het kostenbudget, niet de bulk-slot.

---

## 10. Shopify: het kostenbudget raakt op midden in een backfill

Shopify rekent per veld en niet per verzoek, en het budget is gedeeld tussen
alles wat deze app voor deze winkel doet — de sync, een webhookverwerking, en een
handmatige actie tegelijk.

**Wat er kan gebeuren.** `ShopifyCostThrottle` houdt een reserve van 50 punten
aan juist om dit te voorkomen. Raakt het budget tóch op, dan komt er een
`THROTTLED`-fout terug — **met HTTP 200**, want dit is GraphQL — en die wordt
vertaald naar een `rate_limit`-fout die herhaalbaar is.

**Wat je doet.** Niets, in eerste instantie: de throttle rekent zelf uit hoe lang
hij moet wachten en doet dat. Zie je het herhaaldelijk, dan draait er iets
buiten de throttle om, of staat de reserve te laag voor een winkel die zelf ook
apps draait.

**Wat je niet doet:** een vaste vertraging inbouwen. Het budget herstelt met
`restoreRate` punten per seconde en dat getal verschilt per Shopify-abonnement;
een constante is per definitie voor de helft van de klanten fout.

---

## 11. Shopify: een webhook komt binnen vóórdat het token is opgeslagen

**De onvermijdelijke race bij installatie.** Shopify registreert webhooks bij de
app en niet bij een sessie, dus een `orders/create` kan aankomen in het venster
tussen "de klant heeft de app geïnstalleerd" en "wij hebben het token in de kluis
gezet".

**Wat er gebeurt.** De HMAC-verificatie slaagt — die gebruikt het app-geheim en
niet het token — dus de webhook wordt correct als echt herkend, ruw opgeslagen en
in de wachtrij gezet. Pas bij het verwerken blijkt er geen koppeling te zijn.

**Waarom dat goed is.** De volgorde uit de ingress is precies hierop gebouwd:
verifiëren → ruw opslaan → dedupliceren → in de wachtrij → 200 → verwerken. Het
feit is dan al veilig, en de verwerking mag mislukken en opnieuw. Zou de
verwerking vóór de 200 zitten, dan zou Shopify blijven herhalen op iets wat pas
over tien seconden kan lukken.

**Wat je doet.** Niets. De job faalt, wordt opnieuw geprobeerd met backoff, en
slaagt zodra het token er is. Blijft hij falen tot dead-letter, dan is de
installatie zelf misgegaan — en dan is de webhook het symptoom en niet het
probleem.

---

## What is missing from this document

Written from the code, not from operating experience — **nothing here has been
observed in production, because there is no production.** These are the failure
modes the implementation anticipates. The ones it does not anticipate are, by
definition, absent from this list, and the first real run is where they appear.
