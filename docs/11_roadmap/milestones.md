---
title: Milestones
status: active
owner: founder
last_updated: 2026-08-11
source_of_truth: true
---

# Milestones

Each is a verifiable event, not an activity. **No dates** — one person, no
validated demand. Gates, not deadlines.

| # | Milestone | Verification | Blocked by |
|---|---|---|---|
| M1 | 10 discovery interviews completed | Notes for all 10, with quotes | — |
| M2 | Pain confirmed or refuted | ASM-001 marked CONFIRMED or FALSIFIED | M1 |
| M3 | Match rate measured on real data | A number, from a real merchant export | A merchant willing to share |
| ~~M4~~ | ~~Engine licence question answered~~ | **DONE 2026-08-18** — removed rather than licensed (DEC-008) | — |
| M5 | Legal entity exists | KvK number | — |
| M6 | Production deployed | `app.stroomlijn.ai` serves the dashboard over TLS | M5, hosting decision |
| M7 | **Restore performed** | A tenant reconstructed from backup, including decrypting its OAuth tokens, with the elapsed time recorded | M6 |
| M8 | Website corrected and published | No unsubstantiated claims remain | — |
| M9 | Canonical model + Money type shipped | Tests pass | — |
| M10 | Three connectors ingesting real data | Data flowing in staging | M9, DEC-009 |
| M11 | Golden financial test suite passes | CI green on all cases | M10 |
| M12 | One reconciliation end to end in staging | Verified correct in a test Exact administration | M11 |
| M13 | **Pilot 1 live** | One real customer, real money, correct booking, audited | M12, M5, M6, M4 |
| M14 | One deliberate failure handled correctly | Documented, with a golden test added | M13 |
| M15 | Three paying customers at list price | Three invoices paid | M13 |
| M16 | Onboarding under 8 hours | Measured across three customers | M15 |
| M17 | First month with no founder intervention | Support log | M16 |

## The two that matter most

**M2** — because everything downstream is void if the pain is not real, and it
costs two weeks to find out.

**M13** — because a first real reconciliation is the only thing that converts every
assumption on this page into evidence.

## Anti-milestones

Things that will feel like progress and are not:

- More connectors built
- The workflow editor improved
- The website redesigned
- More tests added to code nobody uses
- Documentation refined further (including this knowledge base)

If a week ends with one of these as the main achievement and M1–M3 are still open,
the week was spent avoiding the hard question.
