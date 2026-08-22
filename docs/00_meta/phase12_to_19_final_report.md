---
title: Phase 12–19 Final Report
status: active
owner: founder
last_updated: 2026-08-22
---

# Phases 12 → 19 — Final Report

## 1. The headline

The test harness could report green while a quarter of the suite was failing, and
that was the first thing fixed, because no measurement taken after it would have
meant anything otherwise. Every vendor assumption is now validated in CI against
the vendor's own published artefact. The money path — Mollie settlements, which
**no** Mollie customer can sandbox — is exercised end to end against a simulator
built to the published OpenAPI spec, over real sockets into a real PostgreSQL
with row-level security enforced on a non-superuser role. The product installs as
a Windows application with its own icon. Every OPEN finding in `audit.md` that was
an engineering problem is closed with a test and a file path; the ones that are
not engineering problems are named and routed to the founder checklist.

And: **no customer has ever logged in, no real transaction has ever been
processed, nothing is deployed, there is no legal entity, and zero of the ten G0
discovery interviews have happened.** None of the work in these eight phases was
the kind that changes any of those.

---

## 2. The full gate, in one run

Run on 2026-08-22 on the founder's machine (Windows 11, Node 24.18.0, PostgreSQL
18.4 — the embedded fallback, because the development instance was not up).
Output is pasted, not summarised.

| Command | Exit | Wall clock | Output |
|---|---|---|---|
| `npm run doctor` | **0** | 2 s | `Niets blokkeert` (one warning: 6.5 GB free disk) |
| `npm run typecheck` | **0** | 15 s | clean, five workspaces |
| `npm test` | **0** | 134 s | `Test Files 65 passed (65)` · `Tests 1145 passed (1145)` |
| `npm run test:corpus` | **0** | 11 s | corpus, golden set and Shopify chain — three files, 146 cases (a filtered run; see §4) |
| `npm run contract:check` | **0** | 4 s | Mollie, Shopify, Exact — 22 checks OK, 3 warnings |
| `npm run simulate` | **0** | 38 s | 9 scenarios, all as recorded |
| `npm run simulate -- --volume 20000` | **0** | 110 s | 20,000 orders · 265 requests · **71.3 s · 281 payments/s** |
| `npm run docs:check` | **0** | 1 s | `Geen onwaarheden gevonden` |
| `npm run docs:inventory` | **0** | 1 s | `128 documenten` |
| `npm run style:check` | **0** | <1 s | one design system, no loose values |
| `npm run design:drift` | **0** | <1 s | 4 shared values, 5 deliberate divergences |
| `npm run licence:audit` | **0** | 1 s | `Geen enkele restrictieve of copyleft-licentie gevonden` |
| `npm run licence:audit:cargo` | **0** | 8 s | clean; 5 MPL-2.0 crates listed with their obligation |
| `npm run desktop:guard` | **0** | 1 s | no storage plugin, no storage permission, no session code |
| `npm run links:check` | **0** | 1 s | 6 cross-links, every one resolves |
| `npm run build:web` | **0** | 4 s | `✓ built in 2.13s` |
| `npm run build:desktop` | **0** | 5 m 44 s | NSIS + MSI at `1.0.0` |
| `cargo audit` | **0** | 20 s | **0 vulnerabilities**, 17 warnings (§6) |
| `npm audit` (both projects) | **0** | 3 s | `found 0 vulnerabilities` |

### The measurement itself

```
 Test Files  65 passed (65)
      Tests  1145 passed (1145)
   Duration  122.14s (transform 2.07s, setup 1.59s, collect 9.57s,
                      tests 108.42s, environment 4.96s, prepare 1.00s)
```

`.vitest-count.json`, written by the runner rather than typed by anyone:

```json
{ "tests": 1145, "files": 65, "passed": 1145, "failed": 0, "skipped": 0,
  "full": true, "green": true }
```

### The volume run

```
  Volumemeting — 20000 orders gevraagd
    265 HTTP-verzoeken · 71.3 s · 281 betalingen/s
```

### The installers

```
    Finished 2 bundles at:
        C:\...\bundle\nsis\Stroomlijn_1.0.0_x64-setup.exe   1,139,885 B
        C:\...\bundle\msi\Stroomlijn_1.0.0_x64_en-US.msi    1,708,032 B
```

**Two bundles, not four.** AppImage and `.deb` are Linux targets and this is a
Windows machine. The CI matrix builds them on `ubuntu-22.04`; that job has never
run, for the reason in §7. Anyone claiming four installers exist should be asked
to name the machine they were built on.

---

## 3. Before and after

| | Phase 12 start | Phase 19 end | How measured |
|---|---|---|---|
| Tests | 1,063 | **1,145** | `.vitest-count.json` |
| Test files | 57 | **65** | idem |
| Skipped | 0 | **0** | idem |
| Source lines | ~38,500 *(stale)* | **77,096** | `git ls-files \| xargs wc -l`, §3.1 |
| OPEN engineering findings | 11 | **0** | `audit.md` status table |
| First-load JS, gzip | 76,768 B | **76,699 B** | `gzip -9` on `dist/assets/index-*.js` |
| First-load CSS, gzip | 8,578 B | **8,578 B** | idem, `.css` |
| npm runtime deps added | — | **0** | `git diff` on both `package.json` files |

### 3.1 The line count was stale by a factor of two

`current_state.md` said `~38,500 lines of source` and had said so for ten phases.
Counted on 2026-08-22:

| Part | Lines |
|---|---|
| Application source (`apps/*/src`, `packages/*/src`) | 43,931 |
| Tests | 19,587 |
| Scripts and the simulator | 7,227 |
| SQL migrations | 2,546 |
| Website | 3,620 |
| Desktop shell (Rust) | 185 |
| **Total** | **77,096** |

Not a defect in the software, but a defect in a document carrying
`source_of_truth: true` — which is what §5 of the Phase 19 brief exists to catch.

---

## 4. What was found by running things

Every entry here was found by executing something, not by reading it. That is the
point of listing them: a report that only lists successes gives the reader nothing
to calibrate against.

### G-0 — `npm test` reported green with 26 failed and 248 skipped

Four defects stacked on top of each other, and each one alone would have been
survivable:

1. The test setup trusted the *presence* of `STROOMLIJN_DATABASE_URL` rather than
   its *reachability*, so an unreachable database counted as "configured".
2. The count reporter counted tests **collected**, not tests **passed**.
3. `docs:check` validated documentation against that number.
4. `vitest run` **exits 0** when a test file fails during setup.

The fourth is the one that made the rest lethal, and it needed a wrapper —
`scripts/run-tests.mjs` — because vitest sets its exit code after reporters have
run. `npm test` now derives its own exit code from the measurement, and a skipped
test counts as a failure.

### G-13 — a fresh clone could not start

`npm install && npm run dev` on a clean checkout applied all twelve migrations and
then stopped with *password authentication failed for user `stroomlijn_cp`*. The
generator only filled a key that was missing or empty, and `.env.example` carried
the literal placeholder `WACHTWOORD` — which is neither. The owner role worked by
coincidence, because both sides said `WACHTWOORD` and therefore agreed.

### `LineItem.totalTaxSet` does not exist

Found by the Phase 13 contract check against Shopify's real schema. It had
survived 38 green contract tests, because the fixtures were written from the same
reading of the documentation as the code.

### Mollie returns four decimals inside `periods`

Found the same way, in Mollie's own OpenAPI spec. Proven by reverting the fix and
watching two tests fail with `expected [] to have a length of 1` and
`CanonicalModelError: Uitbetaling`. Without it every fee line would have been
void.

### `require('undici')` in an ESM package

Phase 18. The first SSRF fix used undici's dispatcher. `npm run typecheck` was
silent, because `require` is in the Node types — but this package is ESM, so
`require` does not exist, and `undici` is not in `node_modules` at all. **Every
`http.request` node in a customer workflow would have thrown `ReferenceError`.**
Found by a test running against a real HTTP server on the loopback. No static
check could have seen it.

### Node's `lookup` contract changed under `autoSelectFamily`

The replacement pinning `lookup` returned a string. Node calls a custom `lookup`
with `{ all: true }` since `autoSelectFamily` became the default, and expects an
array of `{ address, family }`. Result: `Invalid IP address: undefined`. Same
test, same run.

### Exact Online rejects a refresh that arrives too early

Found while re-measuring MED-05 against Exact's own documentation. Their KB:

> *"You can only request a new access token 9 minutes and 30 seconds after you
> received it. If you request an access token before the 9 minutes and 30 seconds
> have passed, your call will be rejected with response code 401 and reason
> Access Token not expired."*

A token lives 600 seconds. `refreshSkewSeconds` was **60**, so every scheduled
refresh fired at second 540 — thirty seconds inside the forbidden window. And a
failed refresh marks the connection `expired`, so the outcome would not have been
a retry but a customer reconnecting Exact Online by hand. Recorded as MED-09.

### `npm run simulate -- --volume 20000` measured nothing

Phase 19, and the most uncomfortable one, because **this document's own brief
listed that command as a gate step and the Phase 17 changelog cited it as
evidence.** `npm run simulate` was a chain in `package.json`; arguments arrived at
the *reporter*, which ignored them. The command ran the default 500 orders, exited
0, and printed a convincing report.

The 20,000-order figure itself was real — it had been measured with
`STROOMLIJN_SIMULATIE_VOLUME=20000`. Only the command pointing at it was empty.
`simulate.mjs` now drives the run and **rejects a flag it does not know**;
`test/simulate-flags.test.ts` keeps it that way.

This is the Phase 12 defect one layer up: *a command that appears to measure and
does not is worse than a command that is missing, because it answers.*

### Two tests that claimed more than they proved

Both surfaced by mutation testing in Phase 18, and both were the test's fault:

- `expect(cookie).toContain('Secure')` passed with the `Secure` attribute deleted,
  because the cookie is **named** `__Secure-stroomlijn_refresh`.
- The cross-site CSRF test passed with the endpoint's allowlist check disabled,
  because the CORS layer refuses an unknown `Origin` before the handler runs. The
  endpoint check earns its place on the *missing*-`Origin` case, which CORS
  deliberately lets through as server-to-server traffic.

### Smaller ones, in one line each

| What | Where |
|---|---|
| `new encoding (UTF8) is incompatible with … (WIN1252)` — the embedded fallback had never run on Windows | `test/global-postgres.ts`, `db/cli.ts` |
| Licence parser approved `(MIT OR Apache-2.0) AND GPL-3.0` — naive paren strip skipped the AND branch | `scripts/licence-audit.mjs` |
| Origin guard in Rust: the first mutation ran clean because `Url` normalises a trailing slash | `src-tauri/src/main.rs` |
| `CREATE INDEX CONCURRENTLY cannot run inside a transaction block` | migration 013, `db/migrate.ts` |
| Purge returned 0 rows silently — the functions are `SECURITY INVOKER` | `finance/housekeeping.ts` |
| `-0` from `parseMoneyRounded` | `packages/finance/src/money.ts` |
| Embedded PostgreSQL teardown left `EBUSY` and a hanging process on Windows | `test/global-postgres.ts` |

---

## 5. Findings closed

| Finding | Was | Now | Evidence |
|---|---|---|---|
| MED-02 | SSRF via the hostname allowlist | **RESOLVED** | `engine/outbound.ts`; 27 tests; 14 mutations, 14 caught |
| MED-03 | `purge_expired_audit_log()` scheduled nowhere | **RESOLVED** | `finance/housekeeping.ts`, per tenant |
| MED-04 | `expire_stale_approvals()` scheduled nowhere | **RESOLVED** | same round |
| MED-05 | "no PKCE anywhere" | **RESOLVED — restated first** | measured against both vendors' docs, 2026-08-21 |
| MED-09 | *new* — Exact's refresh window | **RESOLVED** | `test/oauth-refresh-window.test.ts` |
| MED-10 | *new (G-3)* — refresh token in `localStorage` | **RESOLVED** | `auth/refreshCookie.ts`, DEC-029, 37 tests |
| LOW-02 | `actorId` as a raw UUID | **RESOLVED** | `LEFT JOIN users`, 2 mutations caught |
| LOW-04 | `workflow.update` audit metadata | **RESOLVED** | old and new value, numerically normalised |
| LOW-06 | *new* — 17 `cargo audit` warnings | **OPEN, accepted with a reason** | all transitive through Tauri's GTK3 backend |
| G-14 | job-queue claim seq-scan | **OPEN, deliberately** | the fix touches the RLS policy; `AGENTS.md` calls that a decision |

MED-05 deserves its own line. The finding claimed `grep -rn "code_challenge"`
returned nothing; it had returned something since Shopify landed in `837b062`.
**The finding was measured against a tree the connector was not in.** Restating it
before closing it was the only honest order, and it is the same class of error as
G-0.

---

## 6. Budgets

| Budget | Limit | Measured | |
|---|---|---|---|
| New runtime deps, `apps/web` | 0 | **0** | ✓ |
| New runtime deps, `apps/server` | 0 | **0** | ✓ |
| New runtime deps, `tools/simulator` | 0 | **0** | ✓ |
| First-load JS, gzip | ≤ 79,000 B | **76,699 B** | ✓ |
| First-load CSS, gzip | ≤ 9,000 B | **8,578 B** | ✓ |
| Windows installer | ≤ 15 MB | **1.09 MB** (NSIS) / 1.63 MB (MSI) | ✓ |
| Linux AppImage | ≤ 20 MB | **not built** | see §2 |
| `npm test` wall clock | ≤ 120 s | **122.1 s** vitest / **134 s** end-to-end | ✗ see below |
| `npm run simulate` wall clock | ≤ 300 s | **110 s** at 20,000 orders | ✓ |

**The test budget is exceeded end-to-end, and here is the number rather than a
shrug.** Vitest's own duration is 122.14 s — 2.14 s over. Measured from the
shell it is 134 s, because `npm test` also initialises an embedded PostgreSQL when
no database is listening (this run) and tears it down afterwards. Across six runs
this session the spread was 105.9 s – 155.5 s, dominated entirely by that. On a
machine with the development database up, it is inside budget. Accepted: the cause
is the fallback that exists so a fresh clone can run tests at all, and 82 tests
were added since the 1,063 baseline.

**One `cargo audit` note.** Zero vulnerabilities; 17 unmaintained/unsound warnings
across 471 crates — `atk`, `gdk*`, `gtk*`, `glib`, `unic-*`, `proc-macro-error`.
Every one is transitive through Tauri's Linux GTK3 backend. `Cargo.toml` names
exactly two crates, both Tauri. They clear when Tauri moves to GTK4 and not
before. Recorded as LOW-06 and now measured on every CI run so the count cannot
grow unnoticed.

---

## 7. What is still not proven, and cannot be from here

**CI has never run.** There is no git remote and `gh` is not installed, so every
"green" in this document means *green on one laptop*. The CI file is written and
every one of its steps has been executed by hand against a fresh clone, which is
the closest available substitute and is not the same thing. This is founder
checklist item 0.

**The simulator cannot contradict the specification it was built from.** Mollie
has no settlements sandbox — not for Stroomlijn, not for anyone
([DEC-027](decisions.md#dec-027)). The simulator is built to Mollie's published
OpenAPI spec, so it proves *our* side is correct against the documented shape. It
cannot prove Mollie honours its own documentation. Only the first supervised live
run closes that, and every report citing the simulator repeats this sentence.

**CON-03 is open and blocking.** Which field ties a Shopify order to a Mollie
payment is unanswered, and no simulator can answer it — only one real shop with
one real payment. Founder checklist item 4.

**HIGH-03 is smaller but still open.** The read side is measured: 20,000 orders in
71.3 s at 281 payments/s. The ceiling that finding is really about — Exact's
60/min and 5,000/day per administration — governs the **write** side, which runs
behind policy, approval and read-back. A simulator that grants itself approval
would measure the wrong chain and produce a reassuring number.

**The desktop shell has been compiled and its window opened; it has never been
installed by anyone other than the machine that built it.** It is unsigned, so
Windows will show "De pc is beschermd door Windows" and hide the continue button.
The download page says so in the page, not in the small print.

**An intermittent teardown message.** On the embedded-PostgreSQL path, `npm test`
sometimes prints *"close timed out after 10000ms — something prevents the main
process from exiting"* after reporting green. Exit code is 0 and every test has
run; it costs ten seconds. It did not reproduce under `--reporter=hanging-process`,
so it is recorded rather than guessed at.

---

## 8. The founder checklist

Fifteen items, numbered 0 to 14, in
[founder_checklist.md](../08_operations/founder_checklist.md). Everything
requiring money, a KvK number, DNS or an external account lives there and was
deliberately **not** performed — that boundary was the founder's decision on
2026-08-21 and this report does not renegotiate it.

The two that cost under €100 and about a week together are the two that could stop
everything else from being worth doing: **ten discovery interviews** and **the
offline match test**.

---

## 9. The ending

The software works, as far as anything can be said to work without a customer. The
harness that measures it can no longer report green while failing, and that
sentence is worth more than the count it protects. Every vendor assumption is
checked against the vendor's own words rather than against ours. The one thing
this repository cannot do is tell you whether anybody wants it.

**A green build is not a customer.**

> No customer has ever logged in. No real transaction has ever been processed.
> Nothing is deployed. There is no legal entity. Zero of the ten G0 discovery
> interviews have happened.
