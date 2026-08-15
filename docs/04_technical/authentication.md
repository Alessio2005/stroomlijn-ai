---
title: Authentication
status: active
owner: engineering
last_updated: 2026-08-11
source_of_truth: true
---

# Authentication

## As built

| Mechanism | State |
|---|---|
| Password login | Argon2-class hashing (`security/password.ts`) |
| Access token | Short-lived JWT |
| Refresh token | **Rotates on every use** |
| Reuse detection | Replaying a retired refresh token **revokes every session for that user** |
| Email verification | Yes (`account_tokens`) |
| Password reset | Yes, tokenised, expiring |
| Password change | Yes, for a logged-in user |
| 2FA | TOTP (RFC 6238), secret encrypted in the vault |
| Recovery codes | Yes (`recovery_codes`) |
| Invitations | Tokenised with expiry — the invitee sets their own password |
| Sessions | Tracked with user agent, IP, last used |
| API keys | Hashed at rest, per tenant |

Refresh-token reuse detection is better than most production systems. It turns an
undetected breach into a detected one.

## Why 2FA matters more here than elsewhere

A Stroomlijn account holds OAuth connections to a customer's bookkeeping and
payment systems. Taking over that account gives an attacker read and write access
to financial data **without ever knowing the Exact Online password and without
passing Exact's own 2FA.**

Stroomlijn is the aggregation point, which makes it a more valuable target than
any single system it connects to. TOTP is a precondition for selling to anyone
with an IT function, not a feature.

## Rules

1. Never return a refresh token to JavaScript that does not need it.
2. Never log a token, a password or a TOTP secret.
3. Sessions expire; expiry is enforced server-side.
4. 2FA is enforceable per tenant on Groei and Schaal plans.
5. Failed-login rate limiting per account **and** per IP.

## Gaps

- **No session-management UI.** `sessions` holds user agent, IP and last-used;
  there is no screen to view or revoke them. Backend work is done.
- **No SSO/SAML.** Correct for now — do not build without an enterprise customer.
- **No step-up authentication** for high-risk approvals. Consider requiring TOTP
  re-entry for a CRITICAL financial approval once guarded execution exists.
