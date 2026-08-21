---
title: Incident Management (operational)
status: draft
owner: founder
last_updated: 2026-08-15
---

# Incident Management — operational

Procedure and severities: [incident_response.md](../07_security_compliance/incident_response.md).
This is the operational wrapper.

## Detection

Automated alerts ([monitoring.md](monitoring.md)) · customer report · founder
observation. **Assume the customer will notice first** until monitoring has been
proven in production.

## During an incident

One person means no incident commander role to assign. Instead:

1. **Write it down as you go.** A running log in a single file. Memory is
   unreliable under pressure and the log becomes the RCA.
2. **Stop the bleeding before diagnosing.** For financial incidents this means
   disabling automation first.
3. **Tell the customer early.** Before you know the cause. "We have paused your
   reconciliation while we investigate an issue; next update in two hours."
4. **Do not clean up.** The mess is the evidence.

## After

- Written RCA within 5 business days: timeline, cause, impact, what was done, what
  changes.
- **A golden test for the specific failure** ([evaluation.md](../06_ai/evaluation.md)).
- Update the runbook.
- Share the RCA with affected customers. For a product handling financial records,
  a transparent RCA builds more trust than an unblemished record.

## Register

| ID | Date | Severity | Summary | RCA | Test added |
|---|---|---|---|---|---|
| — | — | — | none yet | — | — |

## Rehearsal

Before the first pilot, rehearse one scenario end to end. A **restore** is the
obvious choice: it is the least-tested critical path and the rehearsal produces
the real RTO number that
[disaster_recovery.md](../04_technical/disaster_recovery.md) currently lacks.
