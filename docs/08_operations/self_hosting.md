---
title: Self-Hosting Without Commercial Services
status: active
owner: founder
last_updated: 2026-08-18
---

# Self-Hosting Without Commercial Services

**The claim this document makes, and backs with a command:** Stroomlijn AI boots,
reconciles and can be sold with **Sentry, Postmark, SMTP and Stripe all unset**.
None of them is a dependency. Each is an integration you may switch on.

Verified on 2026-08-18 by starting the Control Plane with `STROOMLIJN_SENTRY_DSN`,
`STROOMLIJN_POSTMARK_TOKEN`, `STROOMLIJN_SMTP_HOST`, `STROOMLIJN_STRIPE_SECRET_KEY`
and `STROOMLIJN_STRIPE_WEBHOOK_SECRET` removed from the environment:

```
error-tracking uit (geen STROOMLIJN_SENTRY_DSN)
tenant-isolatie geverifieerd: row level security is actief
scheduler actief — verbruik wordt geteld, maar niet gemeld (geen Stripe)
reconciliatie actief — synchronisatie ingepland en de worker draait
Stroomlijn Control Plane luistert op http://127.0.0.1:4321

GET /api/health/deep → 200
  database  ok  verbinding in orde
  rls       ok  row level security actief op de applicatierol
  engine    ok  worker en planner draaien
  queue     ok  leeg — al het werk is afgerond
```

---

## What is genuinely required

Exactly two things, and neither costs money:

| Component | Why it cannot be optional |
|---|---|
| **PostgreSQL 18** | It is the database, the job queue (migration 009) and the tenant isolation boundary (RLS). Everything else is replaceable; this is not. |
| **Mollie + Exact Online** | These are the customer's own accounts and the reason the product exists. See [DEC-001](../00_meta/decisions.md). Not our cost, not our dependency. |

There is no message broker. There used to be a reference to one, for an external
workflow engine that no longer exists — see [DEC-008](../00_meta/decisions.md).
The queue that carries the financial work is a PostgreSQL table with `SKIP LOCKED`.

---

## Sentry — error tracking

| | |
|---|---|
| **Env var** | `STROOMLIJN_SENTRY_DSN` |
| **When absent** | `initSentry` is a clean no-op and logs `error-tracking uit`. Nothing is sent anywhere. Errors still reach the application log and still produce correct HTTP responses. |
| **What you lose** | Aggregated stack traces with release and tenant context. You keep the raw logs. |
| **Free replacement** | **GlitchTip**, self-hostable, speaks the Sentry protocol. |

`@sentry/node` is MIT-licensed and talks to whatever host the DSN points at.
Switching to GlitchTip therefore requires **only a different DSN** — no code
change, no extra dependency:

```bash
STROOMLIJN_SENTRY_DSN=https://<key>@glitchtip.uw-domein.nl/1
```

---

## Postmark — transactional email

| | |
|---|---|
| **Env vars** | `STROOMLIJN_POSTMARK_TOKEN` + `STROOMLIJN_MAIL_FROM` |
| **When absent** | Falls through to SMTP if configured, otherwise to `LoggingMailer`: messages are written to the process log instead of being sent. |
| **What you lose** | Password reset links, invitations and security notifications never leave the machine. Locally that is exactly what you want. **In production it is a real outage** — a user who cannot reset their password is locked out. |
| **Free replacement** | Any SMTP server, including one you already pay for as part of hosting. |

The platform ships its own SMTP client (`apps/server/src/mail/smtp.ts`) — about
200 lines, no dependency. It speaks STARTTLS (587) and implicit TLS (465), does
`AUTH LOGIN`, and refuses to send unencrypted to anything but localhost.

```bash
STROOMLIJN_MAIL_FROM="Uw Bedrijf <noreply@uw-domein.nl>"
STROOMLIJN_SMTP_HOST=mail.uw-domein.nl
STROOMLIJN_SMTP_PORT=587          # 465 for implicit TLS
STROOMLIJN_SMTP_SECURITY=starttls # implicit | starttls | none
STROOMLIJN_SMTP_USERNAME=noreply@uw-domein.nl
STROOMLIJN_SMTP_PASSWORD=…
```

Leave username and password empty for a relay that authenticates on IP address.
`STROOMLIJN_SMTP_SECURITY=none` is rejected at boot for any host other than
`localhost` — credentials and password-reset links must not cross the network in
the clear.

**Order of precedence:** Postmark → SMTP → log. Configuring both means Postmark
wins; that is the more deliberate choice of the two.

---

## Stripe — subscription billing

| | |
|---|---|
| **Env vars** | `STROOMLIJN_STRIPE_SECRET_KEY` + `STROOMLIJN_STRIPE_WEBHOOK_SECRET` |
| **When absent** | The scheduler still runs and still counts usage into `usage_daily`. The startup log says so: `scheduler actief — verbruik wordt geteld, maar niet gemeld (geen Stripe)`. |
| **What you lose** | Automatic metering, subscription state and card collection. |
| **What you keep** | **The billing data.** `usage_daily` is frozen per day and is the billing source of truth (`AGENTS.md`, Database rules). |

Billing without Stripe is manual, not impossible: export `usage_daily` per tenant
per month and invoice from your own accounting package. For a handful of
customers that is a spreadsheet, not a project. Prices live only in
[pricing_strategy.md](../02_strategy/pricing_strategy.md).

There is no free self-hosted replacement for card payments; that is a payment
processor's job, not something to self-host. What matters is that the absence of
one does not stop the product from working.

---

## Prometheus metrics

`/metrics` does not exist unless `STROOMLIJN_METRICS_TOKEN` is set. That is
deliberate: metrics leak how many customers there are, when it is quiet and which
routes exist. An endpoint that only exists once you switch it on also cannot be
left on by accident.

Prometheus and Grafana are both Apache-2.0 and self-hostable; see
[observability.md](../04_technical/observability.md).

---

## The complete free stack

Everything below is either permissively licensed open source or your own
infrastructure. Nothing here has a per-seat or per-message cost.

| Need | Choice | Licence |
|---|---|---|
| Database | PostgreSQL 18 | PostgreSQL Licence (permissive) |
| Workflow engine | `@stroomlijn/engine` — our own | our own code |
| Job queue | PostgreSQL `SKIP LOCKED` (migration 009) | — |
| Reverse proxy + TLS | Caddy | Apache-2.0 |
| Error tracking | GlitchTip | MIT |
| Email | Your own SMTP server | — |
| Metrics | Prometheus + Grafana | Apache-2.0 / AGPL-3.0 (Grafana; run as a separate service, not linked into our product) |
| Containers | Docker Compose | Apache-2.0 |

> **On Grafana.** Grafana Labs moved Grafana to AGPL-3.0 in 2021. It runs as a
> separate process that reads Prometheus over HTTP; it is not distributed with
> our product and is not linked into it, so its licence does not reach our code.
> If that distinction is uncomfortable for your situation, **Perses** (Apache-2.0)
> is a drop-in dashboard alternative. Prometheus itself is Apache-2.0 either way.

Our own dependency tree is verified permissive on every build — see
[licence_inventory.md](../07_security_compliance/licence_inventory.md) and the
`Geen restrictieve licenties` step in CI.

---

## Verifying it yourself

```bash
node scripts/licence-audit.mjs
```

Prints a licence histogram and exits non-zero if any installed package carries a
licence outside the allowlist in `scripts/licence-audit.mjs`.
