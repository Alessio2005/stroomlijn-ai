---
title: Authorization
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Authorization

## Roles

| Role | Purpose |
|---|---|
| `OWNER` | Full control including billing and deletion |
| `ADMIN` | Everything except ownership transfer |
| `ACCOUNTANT` | Read + approve. **Cannot change connections or settings** |
| `OPERATOR` | Daily work: view executions, resolve exceptions, approve within policy |
| `VIEWER` | Read only |

`ACCOUNTANT` is a commercial requirement, not a technical one. Persona "Peter" in
[icp.md](../02_strategy/icp.md) can veto the purchase; he needs to inspect and
approve without the ability to change how the system is wired.

## Permissions

```
connections.read      connections.manage
transactions.read     transactions.write
approvals.read        approvals.execute
billing.read          billing.manage
audit.read            users.manage         tenant.manage
```

## Rules

1. **Enforced in the backend, always.** Hiding a button is not a security boundary.
2. Permission checks happen before the work, not after.
3. Denials are audited — a pattern of denials is a signal.
4. RLS is the second line: even a missed check cannot cross tenants (DEC-005).
5. Financial writes need `approvals.execute` **and** a passing policy check. Both.

## Gaps

- No per-connection permissions — a user with `connections.manage` manages all of
  them. Fine at current scale.
- No delegated access for an accountant across multiple client tenants. Blocks the
  accountant channel (HYP-002) and should be designed before that channel is tested.
- No step-up requirement for high-value approvals.
