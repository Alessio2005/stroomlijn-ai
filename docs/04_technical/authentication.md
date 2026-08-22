---
title: Authentication
status: active
owner: engineering
last_updated: 2026-08-22
source_of_truth: true
---

# Authentication

## As built

| Mechanism | State |
|---|---|
| Password login | Argon2-class hashing (`security/password.ts`) |
| Access token | Short-lived JWT |
| Refresh token | **Rotates on every use**, and lives in an `HttpOnly` cookie — never in a response body, never reachable from JavaScript |
| Refresh cookie | `HttpOnly; Secure; SameSite=Strict`, `Path=/api/auth`, no `Domain`, `__Secure-` prefix over TLS |
| CSRF on refresh | `Origin` must be present **and** on the CORS allowlist ([DEC-029](../00_meta/decisions.md#dec-029)) |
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

## Where the refresh token lives, and why it moved

Until 2026-08-22 it lived in `localStorage`. That is a key with a lifetime in days
sitting in a store that any script on the page can read — including one that
arrives through a dependency. One XSS and an attacker does not hold a
fifteen-minute session; they hold the means to renew one indefinitely, long after
the user has closed the browser. Rotation and reuse detection catch that *after*
the fact. The cookie prevents the theft.

It is now a cookie with four attributes, each doing its own work:

| Attribute | What it prevents |
|---|---|
| `HttpOnly` | JavaScript reading the token. This is the whole point. |
| `Secure` | The token crossing the network in the clear. |
| `SameSite=Strict` | Another site's page causing the cookie to be sent. |
| `Path=/api/auth` | The token travelling with every API call instead of a handful. |

No `Domain`, so it belongs to the host that set it and not to every subdomain.
The `__Secure-` prefix makes the browser itself refuse the cookie if `Secure` is
ever dropped; `__Host-` would be stronger but requires `Path=/`, which is one
requirement too many.

### The CSRF question this created

A cookie is sent automatically, so `/api/auth/refresh` became reachable from any
page. The new access token cannot be **read** cross-origin — CORS stops that — but
reading it was never the prize. Every refresh **rotates**. Force one from an
attacker's page and the real tab then presents a surrendered token, reuse
detection fires, and every session that user has is revoked. Any website could
have logged a customer out.

The answer is an origin check on the endpoint, chosen over a double-submit token
because double-submit needs a second cookie that JavaScript *can* read — the exact
thing being removed here. The reasoning is written out in
[DEC-029](../00_meta/decisions.md#dec-029).

Note what the endpoint check adds over CORS, because it is not obvious: the CORS
layer in `app.ts` deliberately allows a request with **no** `Origin` header,
since that is server-to-server traffic outside the CORS model. For this one
endpoint there is no such caller — the credential is a browser cookie — so a
missing `Origin` is rejected here and nowhere else. A cross-site `Origin` is
already refused by CORS before the handler runs; `test/auth.test.ts` says so
explicitly rather than letting the test look like it proved something it did not.

### What it costs the client

`apps/web` can no longer tell whether a session exists — that is what `HttpOnly`
means. The dashboard always starts in its restoring state and asks the server: one
POST that returns a session or a 401. An anonymous visitor sees the loading state
for the length of one request. That is the entire cost.

### The desktop shell

Inherits it and stores nothing of its own. The shell loads the real origin, so its
WebView is a browser and the cookie behaves as it does in one. That it *cannot*
store anything is checked structurally by `scripts/desktop-guard.mjs` on every CI
run: no storage plugin, no storage permission, `withGlobalTauri` and
`assetProtocol` both off.

## Why 2FA matters more here than elsewhere

A Stroomlijn account holds OAuth connections to a customer's bookkeeping and
payment systems. Taking over that account gives an attacker read and write access
to financial data **without ever knowing the Exact Online password and without
passing Exact's own 2FA.**

Stroomlijn is the aggregation point, which makes it a more valuable target than
any single system it connects to. TOTP is a precondition for selling to anyone
with an IT function, not a feature.

## Rules

1. **Never return a refresh token in a response body.** It goes in the
   `HttpOnly` cookie or nowhere. A body fallback "for API clients" would leave the
   original vulnerability reachable by anything that chose to use it.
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
