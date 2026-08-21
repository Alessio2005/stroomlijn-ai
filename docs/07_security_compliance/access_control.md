---
title: Access Control (operational)
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Access Control — operational

Product-level roles are in [authorization.md](../04_technical/authorization.md).
This is about **who at Stroomlijn can reach what**.

## Principles

1. **Least privilege**, including for the founder.
2. **No standing production database access.** Access is requested, time-boxed and
   logged — even when the requester is the only employee. Habits formed at one
   person are the habits at ten.
3. **No customer data on a laptop.** Debug from logs and metrics, not from a
   `pg_dump` in `~/Downloads`.
4. **Every administrative action is audited**, including Stroomlijn's own.

## Systems and who holds the keys

| System | Access | Control |
|---|---|---|
| Production database | Founder | Should be break-glass; today it is standing access — **gap** |
| `STROOMLIJN_MASTER_KEY` | Founder | Password manager with shared emergency access + paper (INF-5) |
| Hosting provider | Founder | 2FA mandatory |
| Stripe | Founder | 2FA mandatory |
| Domain registrar | Founder | 2FA mandatory. **Domain loss is an existential event** |
| GitHub | Founder | 2FA mandatory; branch protection on `main` |
| Sentry | Founder | Must not contain personal data — scrub |
| Email provider | Founder | 2FA mandatory |

## The single-person problem

Every credential above has exactly one holder. If that person is unavailable —
illness, accident, a lost device — the company cannot operate and customer data
cannot be recovered.

**Mitigation, before the first paying customer:**
- Password manager with an emergency-access contact configured.
- Paper copy of the master key and recovery codes in a physical safe.
- A written "what to do if I am unavailable" note for one trusted person.

This is not morbid. Customers are trusting the company with their financial
records, and a bus factor of one is a real risk to them.

## Support access to tenant data

Not yet built. Before it is:
- Explicit, time-boxed, and audited.
- Ideally requiring the customer's consent per session.
- Never a permanent impersonation capability.

Design it now, while there are no customers, rather than improvising it during
the first support emergency.
