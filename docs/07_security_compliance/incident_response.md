---
title: Incident Response
status: draft
owner: founder
last_updated: 2026-08-21
source_of_truth: true
---

# Incident Response

**Status: DRAFT, never rehearsed.** With one person there is no rotation and no
24/7 cover. Say that honestly rather than implying otherwise in an SLA.

## Severity

| Level | Definition | Response |
|---|---|---|
| **SEV-1** | Cross-tenant leak, incorrect financial execution, credential compromise, data loss | Immediate. Everything else stops |
| **SEV-2** | Platform down, all reconciliation halted, backup failure | Same business day |
| **SEV-3** | One tenant affected, one connector down | Next business day |
| **SEV-4** | Degraded, no customer impact | Backlog |

## The financial incident runbook

The most likely serious incident is **wrong bookings at volume**. Order matters —
the instinct to "fix it quickly" makes it worse.

```
1. STOP AUTOMATION            disable the policy or the tenant's execution. Do this FIRST
2. PRESERVE EVIDENCE          do not delete, do not "clean up". The audit log is the record
3. DETERMINE SCOPE            which tenants, which period, how many actions, what amounts
4. NOTIFY INTERNALLY          write it down as you go
5. NOTIFY THE CUSTOMER        early and plainly. They will find out; better from you
6. CORRECT                    via compensating entries, never destructive edits
7. VERIFY                     reconcile the correction itself
8. ROOT CAUSE                 written RCA
9. ADD A GOLDEN TEST          the specific case that failed
10. RESTORE AUTOMATION        only after the test passes
```

**Never** restore automation before step 9. An incident that recurs after being
"fixed" ends the customer relationship.

## Data breach

Personal data breach → assess within hours. Under GDPR, notify the Autoriteit
Persoonsgegevens **within 72 hours** where required, and affected individuals
where the risk is high. The controller (the customer) leads notification to data
subjects; Stroomlijn as processor must inform the controller **without undue
delay**. Put that obligation in the DPA and honour it.

## Other runbooks needed

Database outage · connector outage · OAuth compromise · **cross-tenant leakage** ·
webhook storm · queue backlog · LLM provider outage · billing outage · master-key
compromise.

Each: detection, immediate action, communication, recovery, verification.

## Communication

Be specific and early: what happened, what it affected, what was done, what
happens next, when the next update comes. Do not minimise. For a product handling
financial records, trust is the entire proposition — a well-handled incident can
strengthen it, a concealed one is terminal.

## Before the first pilot

- [ ] Contact route customers can actually reach
- [ ] SEV-1 checklist printed and to hand
- [ ] Rehearse one scenario end to end (a restore is the obvious candidate)
- [ ] Decide and publish honest support hours
