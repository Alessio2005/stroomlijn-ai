---
title: Documentation Changelog
status: active
owner: documentation
last_updated: 2026-12-14
---

# Changelog

## 2026-12-14 — Docker-database startte niet: volume op het oude PostgreSQL-pad

**Correctie op het item hieronder.** De echte oorzaak van `Connection terminated
unexpectedly` bleek op de machine van de oprichter (Windows, Docker Desktop) een
container in een crashlus: `docker ps` toonde `Restarting (1)`. Beide
compose-bestanden (`stroomlijn-platform/infra/dev/docker-compose.yml` en
`stroomlijn-platform/docker-compose.yml`) hingen het volume op
`/var/lib/postgresql/data`. Sinds `postgres:18` staat de data in een versiemap
onder `/var/lib/postgresql`, en de image weigert te starten met een volume op het
oude pad. **Fix:** volume op `/var/lib/postgresql`. **Niet gecontroleerd** tegen
een draaiende container: Docker is er in de ontwikkelomgeving van deze sessie
niet. De oorzaak volgt uit het gedrag van de image en het gezien `Restarting (1)`,
niet uit de containerlog; de log (`docker logs stroomlijn-dev-postgres-1`) moet
dat bevestigen. Bestaande volumes op het oude pad zijn onbruikbaar: één keer
`docker compose down -v`. De wachtfix hieronder blijft zinvol, maar was niet de
oorzaak van deze fout.

## 2026-12-14 — `dev:start` viel om op de eerste start van de Docker-database

**Gevonden bij de eerste start op een Windows-machine met Docker Desktop.**
`waitForReady` (`stroomlijn-platform/scripts/lib/postgres.mjs`) behandelde
`Connection terminated unexpectedly` als een definitieve fout en meldde ten
onrechte dat de gegevens in `.env` niet bij de database pasten. De
`postgres:18-alpine`-image start bij een leeg volume eerst een tijdelijke server
die alleen op een unix-socket luistert; Docker neemt de TCP-verbinding op de
gepubliceerde poort in die tijd al wel aan en verbreekt hem weer. `pg` geeft dat
zonder SQLSTATE terug, dus de `BEZIG`-lijst (die op codes matcht) herkende het
niet.

**Fix:** een fout zonder code waarvan de melding op `terminated unexpectedly`,
`ECONNRESET`, `ECONNREFUSED`, `timeout` of `starting up` wijst, geldt nu als
"nog even geduld". Afgewezen wachtwoorden blijven `28P01` en eindigen nog steeds
direct met de nette melding. Gecontroleerd met een nepserver die verbindingen
accepteert en direct verbreekt: voor de fix de oorspronkelijke fout, erna blijft
de functie wachten. **Niet** gecontroleerd tegen een echte Docker-container, en
niet op Windows; dat moet de eerstvolgende `npm run dev` daar laten zien.

## 2026-09-27 — The remote, the first CI run, and a release pipeline

**The repository has a remote.** It is private, at `github.com/Alessio2005/stroomlijn-ai`.
That closes G-0b and founder-checklist item 0. It also ends the phrase every
report here had to use, *green on the founder's laptop*.

**The first run found that the workflow had never been runnable since
2026-08-22.** A literal backspace byte sat where a regex word boundary belonged,
and GitHub rejected the entire file. The local YAML parser had accepted it
silently. Seven more defects followed that only a clean runner shows (G-17 to
G-22 and G-25 in [audit.md](audit.md)). One would only have appeared on the
second day: the document index was stamped with the clock, so CI would have
failed daily with nothing changed. One was a test that raced the worker, green on
the first run and red on the second. Two were latent: a key guard that would
have printed a found key into the log, and a signing step that would have
reported signing with nothing signed.

**GitHub Free sets the constraints, and they are sourced rather than assumed.**
A private repository gets no branch protection and no secret scanning, 2,000
Actions minutes and 500 MB of shared storage, and Actions stops when the quota
runs out if there is no payment method. `scripts/secret-scan.mjs` now covers the
secret-scanning gap, including every added line in incoming commits. The image
pipeline is cached, the Rust/Windows desktop build runs only when the shell is
touched, and artefacts live three days. Branch protection cannot be compensated
for; it is founder-checklist item 0b.

**CD, as far as it can honestly go.** `release.yml` runs on a `vX.Y.Z` tag on
`main`. It calls the full CI on that commit, pushes both images to GHCR with an
SBOM and provenance (no `latest`), and creates a GitHub release with the
installers, checksums, the download manifest and the image digests. **It deploys
nothing**, because where the product runs is DEC-010, which is open. Dependabot
now has a schedule. On the first push it had already opened six security PRs,
including runtime advisories in `fastify` and `fast-uri` (G-24, open).

Canonical document: [ci_cd.md](../08_operations/ci_cd.md).

---

## 2026-08-21 — Phase 17: the plans, measured against rows that make the planner think

**`EXPLAIN (ANALYZE, BUFFERS)` on the hot queries, with enough rows to mean
something.** On an empty table PostgreSQL picks a sequential scan and is right to.
A plan assertion against an empty database measures its own fixture and nothing
else, so the measurements were taken against enough rows for the planner to have
an opinion. The numbers are in [audit.md](audit.md) under *Phase 17 findings* and
in [database.md](../04_technical/database.md).

**One index, and it needed a migration mechanism that did not exist.** The job
queue's claim query — `state, priority, run_after, created_at` filtered on
`queued`/`retrying` — got a partial index in `013_job_queue_claim_order.sql`.
`CREATE INDEX CONCURRENTLY` cannot run inside a transaction block, and the
migration runner wrapped every file in one. Migrations now honour a
`@zonder-transactie` marker; without it the file fails loudly rather than locking
the table it is trying to speed up.

**G-14 stays open, deliberately.** The remaining sequential scan on the job-queue
claim comes from the `OR` in its row-level-security policy. Fixing it means
touching the security boundary, and `AGENTS.md` says that is a decision rather
than a refactor. Named rather than quietly worked around.

**Frontend budgets green.** The volume measurement was re-run at package size —
20,000 orders, 265 HTTP requests, **71.3 s at 281 payments/s**, measured with
`STROOMLIJN_SIMULATIE_VOLUME=20000`. Not with `npm run simulate -- --volume
20000`, which this line originally cited: that command ignored its own flag. See
the Phase 19 entry.

---

## 2026-08-22 — Phase 19: the gate, run in one go, and a command that measured nothing

**Every gate step executed and pasted into**
[phase12_to_19_final_report.md](phase12_to_19_final_report.md) — output, not a
summary. Nineteen commands, all exit 0.

**`npm run simulate -- --volume 20000` had never measured anything.** `npm run
simulate` was a chain in `package.json`, so arguments arrived at the *reporter*,
which ignored them. The command ran the default 500 orders, exited 0, and printed
a convincing report — and it stood as a gate step in the phase 12–19 brief and as
an evidence line in the Phase 17 changelog entry written earlier the same day.
The 20,000-order figure itself was real, measured with
`STROOMLIJN_SIMULATIE_VOLUME=20000`; only the command citing it was empty.
`simulate.mjs` now drives the run and rejects a flag it does not know, guarded by
five tests. Re-measured for real: **20,000 orders, 265 HTTP requests, 71.3 s at
281 payments/s.** This is the Phase 12 defect one layer up — a command that
appears to measure and does not is worse than one that is missing, because it
answers.

**`test:corpus` was blinding `docs:check`.** A filtered run overwrote
`.vitest-count.json` with `{ tests: 6, full: false }`, and `test:corpus` sits
before `docs:check` in the gate — so the guard that exists to stop documentation
lying about test counts could never check them. A partial run now writes
`.vitest-count.partial.json` and leaves the authoritative measurement alone.

**The line count was stale by a factor of two.** `current_state.md` said
`~38,500 lines of source` and had said so for ten phases; counted with
`git ls-files` it is **76,929**, broken down by part so the next reader can
re-derive it rather than trust it.

**A product-version guard.** Ten places name a version — eight `package.json`
files, `tauri.conf.json` and the shell’s `Cargo.toml` — and Tauri puts that
version in the filename of every installer, which the download page reads from the
release manifest. One drifting number means the page offers a file that does not
exist, and no compiler sees it. `doctor --versions` now checks all ten plus the
manifest; three mutations tried, three caught.

**Not done, and said plainly:** AppImage and `.deb` were not built (Linux targets,
Windows machine), CI has still never run, and the intermittent
“close timed out” message on the embedded-database path is recorded rather than
guessed at.

---

## 2026-08-22 — Phase 18: the security close-out, and two bugs the typecheck could not see

**The refresh token left `localStorage`.** It had been sitting there since the
dashboard was built: a key valid for thirty days, in a store every script on the
page can read, including one arriving through a dependency nobody reviewed. One
XSS and an attacker holds not a fifteen-minute session but the means to renew one
indefinitely, long after the user has closed the browser. It is now an
`HttpOnly; Secure; SameSite=Strict` cookie on `Path=/api/auth`, with the
`__Secure-` prefix over TLS and no `Domain`, and it appears in no response body
at all. Verified in a real browser: registered, logged in, `document.cookie`
empty, `localStorage` empty, reload restored the session from the cookie alone,
logout cleared it and the next refresh returned 401.

**The CSRF question that created, and the answer.** A cookie is sent
automatically, so `/api/auth/refresh` became reachable from any page. The
attacker cannot read the new access token — CORS stops that — but reading it was
never the prize. Every refresh **rotates**: force one and the real tab then
presents a surrendered token, reuse detection fires, and every session that user
has is revoked. Any website could have logged a customer out. Answered with an
origin check rather than a double-submit token, because double-submit needs a
second cookie that JavaScript *can* read — the exact thing being removed.
[DEC-029](decisions.md#dec-029) writes out both options and why.

**Two mutations caught tests that claimed more than they proved.**
`expect(cookie).toContain('Secure')` passed with the `Secure` attribute deleted,
because the cookie is *named* `__Secure-stroomlijn_refresh`. And the cross-site
test passed with the endpoint's allowlist check disabled, because CORS refuses an
unknown `Origin` before the handler runs — the endpoint check earns its place on
the *missing*-Origin case, which CORS deliberately allows through as
server-to-server traffic. Both tests now say what they actually test.

**SSRF (MED-02) is closed, and the first attempt would have crashed on the first
call.** `keurUitgaandDoel()` resolves an allowlisted hostname and rejects if
**any** returned address is internal — including `::ffff:169.254.169.254` and
`64:ff9b::a9fe:a9fe`, both of which reach the cloud metadata endpoint without
that string appearing in the URL. `pinnedFetch()` then connects to the vetted
address, because checking and letting `fetch` resolve again is a TOCTOU with
exactly the window rebinding needs.

The first version used undici's dispatcher, obtained with `require('undici')`.
`npm run typecheck` was silent — `require` is in the Node types — but this is an
ESM package, so `require` does not exist, and `undici` is not in `node_modules`
at all. Every `http.request` node in a customer workflow would have thrown
`ReferenceError`. The second defect surfaced the same way: Node calls a custom
`lookup` with `{ all: true }` since `autoSelectFamily` became the default and
expects an array back, not a string. Both were found by a test running against a
real HTTP server on the loopback, and neither was visible to any static check.

**Exact Online's refresh window (MED-09, new).** Found while re-measuring MED-05
against Exact's own documentation. Exact rejects a refresh that arrives before the
token is 9 min 30 s old, with `401 Access Token not expired`. `refreshSkewSeconds`
was 60 against a 600-second token, so every scheduled refresh fired at second 540
— thirty seconds inside the forbidden window. A failed refresh marks the
connection `expired`, so the outcome would not have been a retry but a customer
reconnecting Exact Online by hand. Same class as the Shopify API version and
Mollie's four decimals: a vendor fact assumed rather than read.

**MED-05 was restated before it was closed.** The finding claimed
`grep -rn "code_challenge"` returned nothing; it had returned something since
Shopify landed. Re-measured, then finished: Moneybird and Exact both document
their authorization parameters exhaustively and neither list includes PKCE, so
both stay off — with the vendor page and the date recorded at the field. Asking
whether either supports it undocumented is founder checklist item 11.

**The purge functions now run.** `purge_expired_audit_log()` and
`expire_stale_approvals()` had existed and been tested since migration 007, and
nothing called them. Per tenant, because they are `SECURITY INVOKER`: the first
version, called under the queue role, deleted nothing and returned `0` without an
error — which looks exactly like a tidy database.

**Sweep.** `npm audit` clean on both projects. `cargo audit`: 0 vulnerabilities,
17 unmaintained/unsound warnings across 471 crates, every one transitive through
Tauri's Linux GTK3 backend, recorded as LOW-06 and now measured on every CI run.
The engine-name guard did not cover `tools/`, which did not exist when it was
written. A second key guard was added for vendor credentials, with patterns tight
enough that the existing test fixtures do not trip it. And a structural guard on
the desktop shell: absence of behaviour cannot be shown by sampling, but absence
of an API can — no storage plugin, no storage permission, `withGlobalTauri` and
`assetProtocol` both off.

**Also fixed:** `decidedBy` on `/api/approvals` resolves to a name (LOW-02) — a
`LEFT` join, because an inner one drops every undecided approval from the list the
customer works in. And the embedded-PostgreSQL teardown no longer leaves the
process hanging on Windows with `EBUSY` on its own temp directory.

**Tests:** 1122 → 1140. Fourteen mutations on the SSRF work, eight on the cookie,
six on the desktop guard, two on the join, five on the refresh window — all
caught, after the two test corrections above.

**Decisions recorded:** [DEC-029](decisions.md#dec-029).

**Findings:** MED-02, MED-03, MED-04, MED-05, LOW-02, LOW-04 resolved. MED-09 and
MED-10 opened and resolved in the same phase; LOW-06 opened and accepted with a
reason. Founder checklist grew to twelve items.

---

## 2026-08-21 — Phase 16: the download page, and a clean clone that could not start

**The promise that local development needs "Node and nothing else" was false.**
A fresh clone ran `npm install && npm run dev`, applied all twelve migrations,
and then stopped: *password authentication failed for user `stroomlijn_cp`*.

`.env` is created by copying `.env.example`, which carries three URLs containing
the literal placeholder `WACHTWOORD`. The generator only filled a key that was
missing or empty — and a placeholder is neither. The owner role worked by
coincidence (both sides said `WACHTWOORD`, so they agreed with each other); the
application role did not, because `db:prepare` gives it a real random password
while the URL kept the placeholder. Migrations run as the owner, so everything
looked fine right up to the row-level-security check.

The same check already existed for the admin URL. Somebody hit this once, fixed
the URL in front of them, and moved on.

`schone-kloon` exists in CI to keep exactly this promise honest, and it has never
run, because there is no remote. There was also **no test at all** on
`env-doctor.mjs`. There are four now, mutation-verified, and a clean clone now
comes up with `tenantIsolation: true` on all three services.

**The download page reads a generated manifest.** Tauri names its output with the
version in it, so a hand-typed link is right for one release and a 404 after
that — on the page where somebody is trying to get the product. CI writes
`releases.json` from the files it actually built, recomputing the SHA-256 rather
than copying it. Empty is a valid state: the manifest ships empty, and the page
says there is no release yet — no date, no "coming soon". Same rule as
`HAS_PORTAL`, same reason.

**The unsigned warning is on the page, not in the small print.** When no signing
certificate was present, the page explains that Windows will show "De pc is
beschermd door Windows" and hide the continue button, and that this means no
certificate has been bought — not that the download is broken.

**A cross-link guard.** The two projects share no code, so the dashboard knows a
handful of site addresses and vice versa, and no compiler notices a rename. That
is not hypothetical: `site.ts` records it having happened, and a 301 kept the
links working while sending customers through a redirect to a renamed page. The
guard reads the route tables rather than the served responses, and fails on a
link that lands on a 301 as well as on one that lands nowhere.

Two things checked rather than changed: the pricing → registration path already
treats the plan as a lookup key with the price coming from the database, so a
client cannot choose what it is billed. And the `stroomlijn://` protocol handler
was deliberately **not** built — there is no released installer and no DNS, so it
would mean shipping an untested inbound-input surface. The security requirement
is written down for whoever adds it.

## 2026-08-21 — Phase 15: a window and an icon, compiled rather than reviewed

**The dashboard now ships as a desktop application for Windows and Linux.**
[DEC-026](decisions.md#dec-026) partially supersedes
[DEC-023](decisions.md#dec-023) and keeps what that decision actually protected:
one codebase, no second implementation, and no financial amount cached anywhere.
`main.rs` is a hundred lines — a window, an origin check, a link handler — and
contains no product logic at all.

**Tauri, not Electron.** The shell uses the operating system's own webview.
Installers are a few megabytes instead of a hundred, but that is the visible
reason. The load-bearing one is that there is **no second Chromium for a solo
founder to keep patched**: a financial product bundling a browser engine
inherits every Chromium CVE and owes its customers a rebuild for each one.

**Three findings that only a compiler produces.** Tauri's icon decoder rejects
the shared web icons — first `Unsupported PNG bit depth: Four`, then
`Unsupported PNG color type: Indexed`. The web set uses a 32-colour palette,
which every browser reads and which is a third the size; the desktop set is now
true-colour RGBA. Neither error is visible by looking at the file.

The licence audit, run against a Rust tree for the first time, turned out to
have **a real bug**: `(MIT OR Apache-2.0) AND GPL-3.0` was *approved*, because
the naive paren-strip removed the leading bracket, the trailing one sat
mid-string, the rest split on `OR`, and `MIT` waved the whole expression
through. The `AND` branch never ran. Parens are now stripped only when they
enclose everything, and `AND` splits first. Fourteen expression cases tested.

And the origin-guard tests **claimed more than they proved**. The comment said a
prefix check would accept `app.stroomlijn.ai.kwaad.nl`; on the parsed string it
would not, because `Url` normalises to a trailing slash. The exploitable form is
a prefix against the raw constant, and the sharpest address is
`https://app.stroomlijn.ai@kwaad.nl/` — real host `kwaad.nl`, indistinguishable
from ours in an address bar. Added, and three mutations are now caught.

**The licence audit learned Cargo.** 231 crates no npm scan can see, checked
against the same allowlist rather than a copy. `Unicode-3.0` and `Zlib` added as
permissive with reasons. **MPL-2.0 deliberately not added there** — it is
file-level copyleft, permitted inside a larger work only on the condition that
we do not modify those files, so it sits on a separate list whose obligation is
printed on every run.

**No installer was built.** This machine has MSVC but no Windows SDK, so the
linker cannot produce a binary, and installing the SDK needs admin rights and
gigabytes. The Rust was verified with a GNU toolchain instead: `cargo check`
clean, `cargo test` green, licence audit green. That proves the code, not the
bundle. CI builds all four installers, checksums them, and launches the Linux
one under `xvfb` — and CI has still never run, because there is no remote.

## 2026-08-21 — Phase 14: a simulator, because nobody can sandbox this path

**`GET /v2/settlements` has no test mode.** Mollie states it plainly: *"all API
endpoints which are related to business operations, do not support test mode."*
Settlements are business operations. A fully verified account with a KvK number
cannot sandbox this either — so the missing company was never what blocked
testing the reconciliation path. There is no sandbox to be blocked from.

That leaves two options: a real settlement on a real account, or a simulator
built to the published specification. `tools/simulator/` is the second
([DEC-027](decisions.md#dec-027)).

**It is a real HTTP server, not a stub, and that distinction earned its keep
within the first run.** HAL pagination with absolute `_links.next`, `RateLimit`
headers, Mollie's error bodies, four decimals inside `periods` and two outside.
What runs against it is the real `HttpClient` with its retries, the real
pagination loop, the real `MollieAdapter`, the real `runSync` with cursors and
sync-runs, and a real PostgreSQL 18.4 with RLS on the non-superuser role.
Nothing is stubbed except the other end of the socket.

**Two findings from the first run.** The simulator returned *relative*
`_links.next` URLs; Mollie returns absolute ones, and the connector parses them
with `new URL(href)`, which throws on a relative path. Pagination stopped after
one page and delivered two of three payments — silently, with an unbalanced
payout as the only symptom. An injected `fetch` has no pagination loop to break.

And: a payment listed twice in one settlement produces **two payout lines but one
canonical payment**. Deduplication happens at payment level, not line level. The
payout still balances, because Mollie's own amount counted the duplicate too, and
the extra line stays visible in reconciliation instead of being absorbed. That is
the wanted behaviour and it is now pinned by an assertion, so nobody later
"fixes" it with a balancing entry.

**Ten scenarios, and the deck's last section is the honest one.** Clean
settlement, partial refund, refund crossing a period boundary, chargeback with
its fee, month boundary, duplicate payment, currency conversion that must *not*
balance, an `open` settlement that must be rejected with a reason, a month of
costs with no revenue, and rounding across three fee lines. `npm run simulate`
prints all of it — and then prints what it does **not** prove: the Shopify side,
the Exact write path, CON-03, and above all that Mollie honours its own
specification. That last one cannot be proven here by construction: the simulator
was built from the same specification as the code.

**HIGH-03 went from arithmetic to a number.** It has said since 2026-08-11 that
*"nobody has run a real backfill, so the 14-day arithmetic is still arithmetic."*
A full Schaal-tier month — **20,000 orders** — now ingests in **70.7 seconds at
283 payments per second**, 265 HTTP requests, 20,042 payout lines, through the
whole real chain. The finding stays open, because the ceiling it is really about
governs the *write* side into Exact, and a simulator that grants itself approval
measures the wrong chain. But it is now open about a smaller thing.

Suite: 1,090 tests, still zero skipped. And still no customer, no live
transaction, nothing deployed, no legal entity, zero G0 interviews.

## 2026-08-21 — Phase 13: the vendors' own specifications as referee

**Three checks, no account needed, and they found two production-breaking
defects in a repository whose 1,063 tests were green.**

The corpus has always said what it proves: that the matching rules are correct
*on input with Mollie's documented shape*. It never proved that Mollie's real
output has that shape — and it could not, because every fixture here was
ultimately written by someone reading documentation. Phase 13 removes that
reading from the loop.

**Mollie publishes an OpenAPI 3.1 spec** (`github.com/mollie/openapi`, pinned by
commit — it moves, and it moved on the day it was first used). It is **not
vendored**: the repository has no LICENSE file, and an absent licence is not a
permissive one. `scripts/contract-mollie.ts` fetches it and checks every field
the connector reads.

**Shopify publishes an introspection proxy** that answers real queries against a
demo store without credentials, validates documents against the real schema, and
returns genuine cost figures. **Exact publishes no machine-readable contract
without login** — `$metadata` redirects to the login screen and then answers
HTTP 200 with an HTML login form, which is exactly the kind of green a
status-code check would report. So the Exact script asserts on content, checks
the 362 documented paths, and re-tests the metadata endpoint every run in case
that ever changes.

**What they found.**

`SHOPIFY_API_VERSION` was `2025-07`, out of support since 2026-07-16. Shopify
does not fail such a request — it *falls forward* — so the connector had been
silently talking to a different API than its tests assume. Now `2026-07`, the
newest **stable** (`2026-10` is already served but is a release candidate).

`LineItem.totalTaxSet` **does not exist**, and never did in any supported
version. The orders query had selected it since the connector was written. Per-
line VAT comes from `taxLines[].priceSet`, and a line can carry several, so it is
a sum — computed exactly over decimal strings, never a float. The same wrong
field sat in the bulk mutation too, invisible to schema validation because
GraphQL does not look inside a block string; both documents now compose from one
set of leaf-field constants, and a test keeps them that way.

And the one that would have broken every real settlement: **Mollie writes the
amounts inside `settlement.periods` with four decimals** (`"2.5410"` — six iDEAL
transactions at €0.35 plus 21 % VAT) while the payout amount above has two.
`extractCostLines` passed those to `parseMoney`, which correctly refuses to
truncate money, and the `catch` **skipped the cost line**. Every transaction-fee
line would have vanished and every payout would have failed its balance check.
The corpus generated two decimals, so it could not see it.

`parseMoney` had said what to do all along — *"round upstream explicitly"* — and
that rounding did not exist. It does now: `parseMoneyRounded`, half away from
zero, reporting what it discarded, with the discarded part written into the
line's description. A rounded cent that nobody can trace is precisely what this
product removes for a customer. The corpus generates four decimals now, and
reverting the fix makes the fee line disappear and the balance assertion throw —
which is how we know the bug was real.

Also migrated: `currentBulkOperation`, deprecated in all four supported versions.
Not broken yet; it would have broken on the backfill path, which only runs for a
new customer.

Twenty new tests, each mutation-tested. Suite: 1,083, still zero skipped. And
still no customer, no live transaction, nothing deployed, no legal entity, and
zero of the ten G0 interviews.

## 2026-08-21 — Phase 12: the harness could report green while failing

**Four layered defects in the test infrastructure, and each one hid the next.**
Found by running `npm test` without starting the development database first —
which is what a colleague, a new machine or a cold CI runner would do.

`apps/server/test/global-postgres.ts` skipped the bundled PostgreSQL whenever
`STROOMLIJN_DATABASE_URL` was *set*, never checking whether anything answered.
With `.env` pointing at a stopped cluster the result was 19 fallen test files,
26 red tests and 248 silently skipped — the outcome that file's own comment
calls *"de gevaarlijkste uitkomst die een testsuite heeft"*. It now opens a real
connection and treats an unreachable URL as absent.

Which opened a path that **had never run on Windows**: `initdb` inherited the
system locale, so the cluster came up WIN1252 and `db:prepare` died on *"new
encoding (UTF8) is incompatible with the encoding of the template database"*.
Two fixes — `initdbFlags: ['--encoding=UTF8', '--locale=C']`, matching what
`scripts/lib/postgres.mjs` had always passed, and `TEMPLATE template0` on the
`CREATE DATABASE`, which is a production fix as much as a test fix.

`scripts/vitest-count-reporter.mjs` counted collected tasks and set `full: true`
on the sole condition that both projects ran, so a fallen run wrote the same
numbers as a green one. `docs:check` then validated every document's test count
against it and passed. **The mechanism built to stop the test count from lying
certified a lie.** The measurement now carries `passed`, `failed`, `skipped` and
`green`, and `docs:check` treats a full-but-red run as a hard error rather than
a missing measurement.

And underneath all of it: **`vitest run` exits 0 when a test file fails during
setup.** Measured directly — one failed file, ten skipped tests, exit code 0.
That is why nobody noticed the other three. It cannot be fixed in a reporter
(vitest sets its code after reporters run), so `npm test` is now
`scripts/run-tests.mjs`, which derives the exit code from the measurement and
fails on any failure, any skip, or a missing measurement.

`ci.yml` gains `harnas-faalt-hard`, which points the database at a refused port,
disables the fallback, and **fails the build if the suite passes**.

Two findings that are not code. **Phase 11 was never committed** — 171 modified
and 50 untracked files, including the Shopify connector, migration 012, four CI
guards the workflow invokes by name, the icon set and the root `npm run dev`.
Committed in eight commits, `baf32e8`…`35cc51e`. And **there is no git remote**,
so `.github/workflows/ci.yml` has never executed once; every CI step was
therefore run by hand against a fresh clone, and the remote is now item 0 on
[founder_checklist.md](../08_operations/founder_checklist.md).

Nothing here changes the five sentences. No customer has logged in, no real
transaction has been processed, nothing is deployed, there is no legal entity,
and zero of the ten G0 interviews have happened.

## 2026-08-20 — Phase 11: finished, and honest about what that does not mean

**Every document that lied has stopped lying, and the build now checks.** A
hundred documents carried a `last_updated` that was provably wrong — the brief
said seventeen, which were the ones somebody had noticed. `docs:check` now reads
each document's real age from git and fails on a stale claim
([DEC-025](decisions.md#dec-025)); it compares the text below the front matter,
so fixing a date does not make the file look changed. Proven both ways: green,
then a deliberately reverted date fails, then green again.

`audit.md` gained a status for all 36 findings — CRIT-02 had sat marked CRITICAL
for two days after the engine was removed, and `master_roadmap.md` was still
gating on it. `contradictions.md` CON-07 had the same defect in a second
register. `reconciliation_engine.md` §7 listed five shipped subsystems as
missing. All corrected, with file names so the next reader can check rather than
believe.

**The dashboard is an application.** A mark derived from the site's own
`favicon.svg` — 316 bytes, byte-compared by `design:drift` so one can never be
updated without the other — becomes six icons totalling 7,619 bytes. A manifest,
and a hand-written service worker whose first rule is that **no API response is
ever cached**, made mechanically true by a CI grep for the string `/api` in the
built worker. Verified live: three health calls through a controlled page leave
zero cache entries; with the server stopped the app boots from cache, routes,
and renders — and the API call fails outright rather than answering from
yesterday. A new worker waits and offers one button; nobody is reloaded
mid-approval ([DEC-023](decisions.md#dec-023)).

**Opening the app no longer demands a password before it says what it is.** `/`
without a session is a homescreen: the mark, one sentence taken from the site's
own route description, three doors and the service status. With a session it is
Overzicht, and a test pumps twenty microtask boundaries to prove the homescreen
never flashes ([DEC-024](decisions.md#dec-024)).

**Twenty-four screens, four widths, five real defects.** A new `style:check` rule
collects every class name used in JSX and every class defined in the five
stylesheets, and fails on the difference. It found eleven undefined classes —
the brief named three — including two `btn btn-primary` buttons on the
reconciliation screen that had been rendering as plain buttons. Measurement also
found touch targets of 32–34 px at 375 px where `--target-min: 44px` already
existed and was used nowhere, white text at 4.02:1 on `--accent` in two
components where the token layer says `--accent-strong` (5.01) carries white
text, and three unlabelled filters on the activity screen.

**The Shopify connector exists.** GraphQL, because REST is legacy. Throttling
paced from `extensions.cost.throttleStatus` on every response rather than a
hardcoded rate — Shopify prices per field and the refill rate differs per plan,
so a constant is wrong for most customers by construction. Bulk operations for
backfill, PKCE (closing MED-05 in the declarative layer as the audit asked),
HMAC-verified webhooks deduplicated on the delivery id, and read-only scopes with
each one justified in writing. 57 tests including every ugly case: partial
refunds, a refund arriving before its order, an order with no payment, a payment
with no reference, a VAT rate carrying floating-point noise. **Zero golden files
changed.**

**And it has never spoken to Shopify.** [CON-03](contradictions.md#con-03) — which
field ties a Shopify order to a Mollie payment — is still open and still blocking.
The connector answers it by refusing to: it returns every candidate, named and
uninterpreted, so the answer becomes one function instead of a rewrite. There is
a test whose only job is to record that nobody has looked at real data.

**Found in passing:** a CORS rejection returned **500 "Er ging intern iets mis"**
instead of a 403 naming the variable — the single most expensive misconfiguration
possible on first deploy, since a wrong `STROOMLIJN_CORS_ORIGINS` would break
every login with a message pointing nowhere. Also a spelling error in the copy on
the first screen every customer sees, a comment promising a 44 px touch target
that was 36 px, and an icon set documented as fourteen that is eighteen.

**What this did not change.** Zero customers, zero revenue, no legal entity,
nothing deployed, no real transaction ever processed, and zero of the ten G0
interviews held. The roadmap says nothing after a gate starts before that gate
passes; G3 is now built and G0 is at zero of ten. That is written into
`master_roadmap.md` and TEC-03 rather than smoothed over. Full account, including
everything that could not be verified — no screenshot was taken, the app was
never installed, and no nginx config was ever executed — in
[phase11_final_report.md](phase11_final_report.md).

## 2026-08-19 — Phase 10: the canvas became paper

**Written on 2026-08-20, a day late.** Phase 10 shipped the interface that is in
the repository and left no record of itself: no changelog entry, no decision, and
three documents carrying `source_of_truth: true` still describing Phase 9's dark
surface. `tokens.css`, `design_system.md` and `design-drift.mjs` described the
light one. Recorded now as [DEC-022](decisions.md#dec-022) and F-04 in
[audit.md](audit.md).

**The dashboard is light.** Phase 9 made it the site's ink, down to the hex, so
that site and dashboard read as one company. Phase 10 reversed that half of the
decision on a different argument: this surface is a **workbench**. Someone opens
it every morning and spends an hour reading tables and approving amounts. Dark
builds hierarchy with weight, and that weight occupies exactly the space that
makes long reading easy; light builds the same hierarchy with white and air.

Five values now diverge from the site on purpose, and `npm run design:drift`
prints all five on every run so nobody can claim they did not know:

| Site | Dashboard |
|---|---|
| `--ink` `#101113` | `--surface-0` `#f5f5f7` |
| `--silver` `#e7e7e3` | `--text-1` `#1d1d1f` |
| `--green-soft` | `--accent` `#007aff` |
| `--radius` `4px` | `10px` control · `16px` card |
| green focus ring | blue focus ring |

**What still crosses both surfaces:** the two self-hosted typefaces compared
byte for byte, the `--ease-out` motion curve, and the rule that colour only ever
carries meaning. The brand mark joined that list in Phase 11.

**Contrast was computed, not eyeballed.** Every text token against all four
surfaces, with the WCAG 2.1 formula — the table is in
[design_system.md](../03_product/design_system.md) §2.3. `--text-1` on
`--surface-1` measures 16.83:1. One cell lands under AA at 4.04 (`--text-3` on
`--surface-3`) and is documented as a combination that must not occur, which is
why `.tab-count` uses `--text-2`. The reference palette the phase started from
does not itself pass — `#86868B` as muted text is 3.62:1, `#007AFF` as text is
4.02:1 — so the system colours stay dots, fills and borders and darkened
siblings carry the text.

### The before-values, and the ones that are gone

Honesty about measurement, because this entry is being written after the fact and
the temptation is to fill the table in.

- **Recoverable:** the state *before Phase 9*. `git show HEAD:…/styles.css` is
  626 lines of the blue-black interface — two decorative blurred orbs, 12/16 px
  radii, `rgba(255,255,255,·)` overlays, fonts from a third-party CDN.
- **Not recoverable:** the state *after Phase 9 and before Phase 10*. That
  intermediate — dark surfaces on the new five-file token layer — was never
  committed. Phase 9 and Phase 10 both landed in the same uncommitted working
  tree, so the diff that would isolate Phase 10's contribution does not exist.
- **Therefore:** the per-value before/after table that Phase 9's entry has cannot
  be reproduced for Phase 10, and **no number here is reconstructed from
  memory.** What is measured is the current state: five stylesheets — `tokens.css`
  286, `base.css` 188, `shell.css` 372, `components.css` 966, and `editor.css`
  154 lines loaded lazily.

That gap is itself the finding: **two phases of interface work exist only in a
working tree.** Committing per workstream, which Phase 11 does, is the fix.

## 2026-08-19 — The platform starts, even when the database needs a minute

Four faults on one path, all found by trying to start the platform after an
unclean shutdown.

**`dev:start` waited for a port instead of an answer.** PostgreSQL binds its
socket immediately and then refuses everything with `57P03` while it recovers —
37 seconds on the development machine. Step 3 ran inside that window and fell
over on a database that worked moments later. It now waits until the server
accepts connections, on every path.

**The failure surfaced as a stack trace.** `db/cli.ts` had no top-level catch, so
Node printed `pg-protocol` internals over the start script. Database errors now
come out as one sentence plus what to do about it.

**Logging in during that window said "Er ging intern iets mis".** Connection- and
availability-level database errors now map to **503 `database_unavailable`** with
a readable message. Query errors and RLS refusals stay 500 on purpose — hiding a
real bug behind "try again later" is worse.

**`dev:stop` reported a failure that was not one:** with the bundled cluster
already stopped it tried `docker compose down`, which fails whenever Docker
Desktop leaves its command on the PATH without a running daemon. It now uses the
same probe the start script has.

## 2026-08-19 — Phase 9: one design system instead of two

**The seam is gone.** The dashboard used to be blue-black, rounded, glassy and
CDN-served while the website is graphite, square, flat and self-hosted. The
dashboard now takes its material from the site — the ink family to the hex, the
silver hairlines, Manrope and DM Sans, 4 px corners, no shadows, no glass — and
its structure from the iPadOS pattern language: a sidebar that reads as chrome, a
top bar that draws no line until something scrolls under it, a title that
collapses into that bar, inset grouped lists and sheets. The split is recorded as
[DEC-020](decisions.md#dec-020).

**One vocabulary.** `styles.css` (703 lines, one file) became `tokens.css`,
`base.css`, `shell.css`, `components.css` and a lazily loaded `editor.css`.
Fifteen font sizes became seven; seventeen improvised white alphas became two
line tokens and four surfaces; thirty-nine padding shorthands became a six-step
grid; **96 inline `style={{}}` became one**, and that one is a computed
percentage with its exception documented in the guard.

**The screen that is the product was styled with class names that did not
exist.** `views/Exceptions.tsx` used `btn-ghost`, `btn-primary`, `numeric`,
`definitions`, `timeline` and `row gap`; none of the six was defined anywhere.
The visible consequence was that the money column was **not right-aligned**. That
screen is now the workbench: a list beside a detail, arrow-key navigation, and
the decision controls pinned to the bottom of the pane so you never scroll to
decide. *Goedkeuringen* uses the same template.

**Accessibility.** Below 820 px the sidebar hid its labels with `display: none`,
and because every icon is `aria-hidden`, all fourteen destinations lost their
accessible name. The labels are clipped now, not removed. Measured after the
change: every text token clears WCAG AA on all four surfaces (tightest 4.83:1),
the focus ring measures `solid 2px rgb(127, 168, 148)` at 2 px offset on a
keyboard-focused control, and the mobile menu traps focus, closes on Escape and
returns focus to its trigger.

**No more third parties.** The Google Fonts link is gone; Manrope and DM Sans are
served from `apps/web/public/fonts/` with their licences beside them
([DEC-021](decisions.md#dec-021), SRC-038 and SRC-039 in [sources.md](sources.md)).
A CI step fails if an external host reappears in the built `index.html`.

**Two new guards.** `npm run style:check` fails on any colour, size, padding or
radius outside the token layer; `npm run design:drift` compares the twelve values
that site and dashboard share and fails when they diverge. Both run in CI.

Full report: [phase9_final_report.md](phase9_final_report.md). Reference:
[design_system.md](../03_product/design_system.md).


## 2026-08-19 — Phase 8, part 1: the platform starts without Docker, and a new tenant knows what to do

**Startup.** `npm run dev:start` required a working container runtime for its
database. On the machine this repository is developed on, that runtime has
failed to start across three phases — so the platform could not be started for a
reason that had nothing to do with the platform. It now falls back to a bundled
PostgreSQL 18.4 (`embedded-postgres`, the same binaries the test setup already
used), with the data in `.dev-database/`. Verified end to end on this machine:
cluster created, migrations applied, RLS verified, deep health green.

**A latent blocker this exposed.** `bootstrap` claimed in its own docblock to
create the owner role and did not. Any fresh database — new volume, new cluster,
new server — failed on `role "stroomlijn" does not exist`, with the only
workaround living in the CI configuration. It now creates both roles, both
`NOSUPERUSER NOBYPASSRLS`.

**`npm run doctor`** — reports Node version, dependencies, `.env`, ports, the
container runtime, the database, migrations and disk space, and changes nothing.
Every failure names the cause and the command that fixes it.

**CI: `schone-kloon`** clones into an empty directory, installs, starts with
`--no-container`, requires every health component green and the dashboard
served, then requires `dev:stop` to leave nothing listening.

**First run.** A new tenant landed on four zeroed statistics with fourteen
equal-weight menu entries and no indication of what to do first. The overview now
shows an **Aan de slag** checklist built from the `nextSteps` the server already
computed. It is derived, never dismissed, and only the first incomplete step
carries a button.

**Navigation** is grouped — *Dagelijks werk* · *Inrichten* · *Beheer*
([DEC-019](decisions.md#dec-019)) — with two new icons so no two destinations
look alike, and *Executies* labelled *Verwerkingen* in the interface. Routes are
unchanged.

**Corrections to things that were quietly wrong:**
- The overview told a tenant with nothing connected that "2 van de 7 koppelingen"
  were active. KVK and VIES are platform connectors that are always available;
  the counter now counts only what the customer connects.
- The empty approval queue said the platform "handles everything independently".
  In an unconfigured environment nothing is handled, and DEC-018 says only an
  exact match proceeds without a person.
- `bootstrap` printed the application role's password even when it came from the
  environment. It now prints it only when it generated it.

**Accessibility.** There was no visible focus anywhere in the stylesheet, no
`prefers-reduced-motion` handling, and `--faint` carried 11px text at roughly
2.9:1. Measured in the running page afterwards: 5.79:1, and a keyboard `Tab`
produces a 2px focus ring.

**Resilience.** There was no error boundary; one render error blanked the page.
There is one per screen now, inside the shell so the menu survives, and it tells
a stale lazy-chunk apart from a real fault.

**Not done, and stated plainly:** the fonts still load from a third-party CDN
(self-hosting needs a deliberate download decision); nothing in Workstreams C and
D was attempted — no Shopify decision, no live run, no deployment. See
[phase8_final_report.md](phase8_final_report.md).

---

## 2026-08-19 — De website: twee versies worden er één

Er stonden twee sites in deze repository. De ene was met de hand geschreven en
had het betere vakmanschap; de andere kwam van een leverancier, had de betere
vormtaal, en was hier nog nooit geïnstalleerd of gebouwd. Ze zijn samengevoegd
tot één project in `stroomlijn-website/`.

**Wat er kapot was, en niet zichtbaar.** Alle acht beelden ontbraken: de URL's
wezen naar een map die niet bestond, dus elke donkere sectie viel terug op een
vlak zwart veld. Dat was de belangrijkste reden dat de site "te zwart" las — geen
smaakkwestie maar een 404. De gebouwde `index.html` was 368 kB, waarvan 367 kB
één inline debug-script met een tweede kopie van React erin. Beide formulieren
zetten "verzonden" en verstuurden niets.

**Wat er niet waar was.** De site claimde "98,7% automatisch gecontroleerd" en
toonde een accountantsweergave met 42 klanten. Er zijn nul klanten en er is nog
nooit een echte transactie verwerkt. De prijzen kwamen uit niets — niet uit
`pricing_strategy.md`, dat de enige plek is waar een prijs mag staan. De
accountantspagina verkocht een portefeuilleweergave waarvan §3 van datzelfde
document vaststelt dat de benodigde cross-tenant toegang **niet in het product
bestaat**.

Alles daarvan is weg of herschreven. Elk productpaneel draagt nu zichtbaar
"Voorbeeldweergave". Het enige getal dat als eigenschap wordt gepresenteerd is
21, en dat is te tellen in `packages/finance/src/exceptions.ts`.

**Wat erbij kwam.** `/uitzonderingen` bouwt het voorbeeld uit `website.md` —
uitbetaling #12842, €47,31 onverklaard over 43 betalingen — als middelpunt van de
site. Dat is volgens dat document het ding dat verkoopt. En er staan nu een
privacyverklaring, voorwaarden en een subverwerkerslijst, alle drie eerlijk over
het feit dat er nog geen rechtspersoon is die iets kan tekenen.

**Gemeten, niet aangenomen.** JS van 163,5 naar 82,1 kB gzip, CSS van 20,3 naar
8,1 kB, `index.html` van 368 naar 24 kB, npm-pakketten van 60 naar 11, verzoeken
naar derden van 3 naar 0. Twaalf routes met een eigen titel in de geprerenderde
HTML. Contrast nagemeten over 828 tekstknooppunten op alle routes: nul gevallen
onder AA, waar de eyebrow — de meest herhaalde tekst van de site — eerst op
2,23:1 stond.

**Wat er niet gehaald is.** Het JS-budget van 60 kB gzip. React 19 is op zichzelf
al 72,3 kB; alle eigen code samen is 6,2 kB. Er valt niets te schrappen dat dit
oplost, en de enige knop is het framework — dat ligt vast. Het staat als
zichtbare afwijking in `check:budget` en als openstaand punt in het rapport, niet
als stilletjes opgehoogd getal.

Verantwoording, inclusief de bugtabel en de lijst met wat er nog niet waar is:
[website_merge_report.md](website_merge_report.md).

## 2026-08-18 — Phase 7: the documentation truth pass

Phase 6 made the documentation mechanically consistent. This phase asked whether
it was **true**, and found three statements that were not.

**A claim smuggled into a status field.** `first_end_to_end_run.md` had
`status: BLOCKED on credentials only — the chain is complete and tested end to
end`, while its own first line reads "the live run has NOT happened". Because
`document_inventory.md` renders the status verbatim, anyone scanning the index
read "complete and tested end to end" with none of the qualification. A closed
status set now makes free text impossible.

**AGENTS.md rule 3 pointed at a superseded document.** It named `pricing.md` as
the canonical price location; that file is superseded by `pricing_strategy.md`,
so every reader following the rule arrived at retired tiers. Nine documents
linked there — four added during Phase 6 while believing the rule was being
followed. The link resolves, so Phase 6's checks passed it: the clearest example
of the gap between consistent and true.

**A missing section and a stale table.** `reconciliation_engine.md` never got the
corpus section Phase 6 required and still showed 581 tests. It now documents the
corpus, why a Mollie sandbox cannot substitute (SRC-034), the nine scenarios, the
money invariant, and what the corpus does not prove.

**New:** [failure_modes.md](../08_operations/failure_modes.md) — eight failure
modes of the reconciliation chain, separating what is implemented (five, mostly
undocumented until now) from what is not. [DEC-018](decisions.md#dec-018) records
the rule that only an exact match is acted on without a human; it had governed
every automated booking since Phase 3 and lived in two files.

**Checks added**, each proven to fail on a deliberate violation: closed status
set, ISO dates not in the future, `superseded_by` must resolve, **links into
superseded documents**, `SRC-` cited but missing, `SRC-` orphaned, and `DEC-`
both decided and open. Three of them were wrong first — the count check trusted
partial test runs, the `SRC-` check flagged its own documentation, and neither
could tell a subset count from a total.

**Fixed a determinism bug introduced here:** enabling the scheduler for local
development made the suite inherit it from a developer's `.env`. Tests now pin it
off.

**985 tests, 52 files, 0 skipped.** Full account, including what was *not* done:
[phase7_final_report.md](phase7_final_report.md) §7.

## 2026-08-18 — Phase 6B–E: corpus, production hardening, product clarity

**Validation corpus.** Mollie's Settlements API has no test mode (SRC-034,
verbatim), so the reconciliation unit cannot be rehearsed in a sandbox at all.
`packages/finance/test/corpus/` generates settlements in the documented Mollie
shape from a seed — deterministic, reproducible from the seed alone. Property
tests assert that matched + unmatched + fees equals the settlement total exactly,
in integer minor units. **Unexplained is exactly €0,00.** Golden files are never
auto-updated and CI cannot write them.

Two corrections the corpus forced: Mollie amounts are **string decimals**, not
integer minor units (SRC-035), and `periods` is keyed by year then month. A
corpus using minor units on the wire would test a schema Mollie does not have.

**Production.** `docker-compose.yml` loaded the development `.env`, whose
`127.0.0.1` addresses mean *the container itself* inside a compose network.
Added `apps/server/.env.production.example`, `${STROOMLIJN_ENV_FILE}`, and a boot
guard that refuses to start when `NODE_ENV=production` and any database or base
URL points at the local machine — the whole `127.0.0.0/8` block, `::1` and
`.localhost`, with passwords masked in the message. `/api/ready` is now separate
from `/api/health`. `Worker.stop()` releases its own leases instead of leaving
work stalled for the lease duration on every restart.

**Performance, measured.** Web initial chunk 528.33 kB → 244.79 kB
(162.30 → **74.89 kB gzipped**) via route-level `React.lazy`. Test suite
96.04 s → 70.09 s. Both before/after in
[observability.md](../04_technical/observability.md).

**Product clarity.** Every exception now returns `probleem` / `oorzaak` / `actie`
/ `gevolg` with the amounts and dates of that occurrence, enforced by tests that
reject internal codes, UUIDs and stack traces. `moneyEvidence` was rendering
`149.00 EUR` — the machine format — straight into the queue; now `€ 149,00`. The
Exact REST afletteren limitation (ADR-P4-002) appears at the moment of approval.
The silent skip when the bank journal and suspense account are unset is now
stated out loud.

**Documentation.** `scripts/docs-check.mjs` fails on broken links, stale test
counts, a restated price list, the removed engine outside a historical allowlist,
and missing front-matter. The test count is now **measured** — a vitest reporter
writes `.vitest-count.json` — rather than retyped, which is how it came to be
wrong four times. `document_inventory.md` is generated.

**Not done, stated plainly:** the Docker images were not built (Docker Desktop's
WSL backend would not start here), no `EXPLAIN ANALYZE` was run and no indexes
added, and the backup restore round-trip was not automated. See
[phase6_final_report.md](phase6_final_report.md) §6.

**733 → 985 tests, 52 files, 0 skipped.**

## 2026-08-18 — Phase 6A: licence liberation

**Removed n8n entirely.** Its Sustainable Use Licence permits use only *"for your
own internal business purposes or for non-commercial or personal use"* and
distribution *"only if you do so free of charge for non-commercial purposes"*
(verified in the vendor's own `LICENSE.md`). Serving paying customers is neither.
[ADR-N8N-001](adr_n8n_retention.md) named its own expiry — *"the first paying
customer is signed"* — and that is what fired. See
[ADR-N8N-002](adr_n8n_removal.md), [DEC-008](decisions.md#dec-008).

Deleted: the client, the adapter, `scripts/n8n-apikey.mjs`, `infra/n8n/` and the
vendored source. Repaired every caller: config, services, startup, health,
routes, the web dashboard and the dev/stop scripts.

**Removed the message broker with it.** It was referenced in exactly one place —
a raw ping in the health check — and existed only because n8n needed it. The
Control Plane never spoke to it. **The `queue` health component now measures the
PostgreSQL job queue** (migration 009): pending, leased, scheduled, dead-lettered,
age of the oldest eligible job, last completion. It fails when the oldest eligible
job passes 15 minutes. The old check pinged something irrelevant while the queue
that actually carries the money went unmeasured.

**Added migration 011** — `workflows.engine` reduced to one permitted value.
Legacy rows are converted, not dropped: they get an empty-but-valid graph and are
archived and deactivated, and `engine_workflow_id` is kept as the audit trail.
The migration asserts its own outcome, because the first version of it searched
for the wrong pattern, silently changed nothing and reported success.

**Added a self-hosting path.** New SMTP mailer (`apps/server/src/mail/smtp.ts`,
~200 lines, no dependency, STARTTLS and implicit TLS, refuses cleartext to
anything but localhost) so transactional mail does not require a commercial
account. Verified: the server boots healthy with `SENTRY_DSN`, Postmark, SMTP and
Stripe **all unset** — `/api/health/deep` returns 200 with all four components
`ok`. See [self_hosting.md](../08_operations/self_hosting.md).

**Added two CI guards**, both proven to fail on a deliberate regression: one on
the engine's name reappearing in application code, one on any dependency licence
outside a permissive allowlist (`scripts/licence-audit.mjs`). Generated
[licence_inventory.md](../07_security_compliance/licence_inventory.md): **291
packages, all permissive, zero copyleft.**

**Renamed one environment variable.** `STROOMLIJN_N8N_TIMEOUT_MS` →
`STROOMLIJN_OUTBOUND_TIMEOUT_MS`. It governs the connector proxy, workflow resume
and the engine's HTTP node, and had nothing to do with that engine for a long
time. **Existing installations must copy the value across**; the old name is no
longer read.

**Two API behaviours changed.** `POST /api/workflows` with `engineWorkflowId`
now returns `410 Gone`; a webhook endpoint without a workflow returns `410 Gone`
after signature verification. Both were previously routes to a `500`. Creating an
endpoint without a workflow is now rejected at creation time rather than at the
first real payment.

**New:** `infra/dev/docker-compose.yml` — the local database used to come with the
n8n stack and now stands on its own.

**Closed:** DEC-008, OQ-P0-001, risk LEG-01. **Rewrote** `AGENTS.md` rule 7.

## 2026-08-12 — Phase 3.4–3.18: the reconciliation core exists

**Added** `packages/finance/` — the domain core that CRIT-01 said was missing.
Six modules, dependent on nothing: `money` (integer minor units + ISO-4217),
`canonical` (channel-agnostic model), `matching` (named rules, **no confidence
score**), `exceptions` (21 coded types), `policy` (defaults to *require approval*),
`execution` (policy → revalidate → idempotency → write → audit).

**Added** migration 006 (11 financial tables, RLS + FORCE on all) and 007
(hardening). **Added** `docs/04_technical/reconciliation_engine.md`,
`phase3_gap_analysis.md` and `phase3_final_report.md`.

**Tests: 452 → 581, all passing, no regressions.** Verified against PostgreSQL 18.4:
migrations from empty, typecheck clean across 5 workspaces, cross-tenant isolation on
every financial table, dashboard builds.

**Fixed MED-03** — `audit_log` now has a 24-month `retain_until` plus
`purge_expired_audit_log()`. **Fixed MED-04** — `expire_stale_approvals()` actually
expires approvals; `expires_at` had existed with nothing acting on it.

**Fixed HIGH-02** — removed or qualified across 7 website pages: "90%+ minder fouten",
"5–20 uur/wk", "AVG & EU AI Act: geregeld", "AVG-proof", and the outdated "gefaseerde
invoering (2025–2027)" (Article 50 has applied since 2026-08-02; Annex III deferred to
2027-12-02, Annex I to 2028-08-02 — SRC-008).

**Fixed a decision-register collision.** `pricing_decisions.md` had assigned new
decisions to `DEC-006`, `DEC-007` and `DEC-008`, IDs already taken in `decisions.md`.
`DEC-006` meant three different things across four documents marked
`source_of_truth: true`, and `DEC-008` was both an OPEN question and a DECIDED
positioning. Renumbered to **DEC-013** (pricing), **DEC-014** (wedge), **DEC-015**
(positioning), with a collision table in `decisions.md`.

**Founder decision — DEC-014.** Payment chain first; the sales channel is a pluggable
dimension. The founder confirmed planned expansion to **Amazon and bol.com**, which
makes channel-agnosticism a requirement rather than a preference: no provider name
appears in the canonical core, and an `Order` is optional throughout.

**Two bugs found by the new tests:**
- `CHECK (array_length(rules,1) >= 1)` constrained nothing — `array_length` returns
  NULL on an empty array and a CHECK only fails on FALSE. A match with no stated
  reason was insertable. Now `cardinality(rules) >= 1`.
- Blanket `FORCE ROW LEVEL SECURITY` dropped 49 tests, and the tests were right:
  every inbound webhook is cross-tenant at arrival, so the tenant must be looked up
  before a context can exist. FORCE applies to the financial tables only; the reason
  is recorded in migration 007 rather than left to be rediscovered.

**Deliberately not done:** the prices in `004_billing.sql` and on the website still
say €750/€1,500/€2,500. Changing them before the G0 pricing test would swap one
untested guess for another.

**Phase 3 is not marked DONE.** See `phase3_final_report.md` §5.

## 2026-08-12 — Phase 3.1/3.2: claims re-executed against the code

**Added:** `00_meta/phase3_gap_analysis.md` — gap analysis and architecture
health report, built by running the build rather than reading about it.

**Verified by execution** (clean Linux tree, `npm ci`, PostgreSQL 18.4):
typecheck clean across 4 workspaces · **452/452 tests pass**, 0 skipped ·
5 migrations apply from empty · RLS enabled with ≥1 policy on **21/21**
tenant-owned tables · 10/10 cross-tenant isolation tests · dashboard builds.
Every executable technical claim in `current_state.md` held.

**Corrected three stale numbers** that nobody had re-measured: test count was
documented as 436 (`current_state.md`) and 235 (`ci.yml`) — both are **452**;
LOC was documented as ~57,000 — measured **38,451**.

**New finding — the shipped prices are the retired ones.** DEC-002 was retired
in favour of DEC-006 (€99/€199/€399 per *order*), but `004_billing.sql` still
seeds €750/€1.500/€2.500 billed per *execution*, and all seven website pages
still quote the old figures. HIGH-01's conclusion ("the shipped prices are
canonical") is superseded and has been marked as such.

**Confirmed CRIT-01 in code, not just in prose:** zero files match `shopify`,
`reconcil`, `canonical`, `payout`, `settlement`, `minor_unit`; zero occurrences
of `PolicyEngine`, `ActionValidator`, `ExecutionEngine`, `IdempotencyGuard`.

**New observation:** `FORCE ROW LEVEL SECURITY` is not set on any table.
Isolation currently rests on the non-owner application role plus the boot-time
`assertRowLevelSecurity()` check — sound, verified working, but one migration
would move the guarantee from runtime into the schema.

**Recorded a false alarm:** typechecking the Windows-mounted working copy
directly fails with ~30 `TS2307` errors because the npm workspace symlinks are
unreadable across the mount. Not a code defect.

**Not done, deliberately:** Phase 3.4–3.18. Seven of eight remaining blockers are
founder decisions or founder admin, and Phase 3.5 (Shopify) is blocked on the
still-pending DEC-007. Raised rather than assumed — gap analysis §6.

## 2026-08-11 — Knowledge base rebuilt from scratch

**Rebuilt.** Nine documents and three PDFs replaced by a canonical structure of
domain-scoped documents with one source of truth per topic.

**Added:** `00_meta` (inventory, sources, assumptions, open questions, decisions,
audit, glossary, current state, changelog, audit report); `01_company` …
`11_roadmap`; `/AGENTS.md` at the repository root.

**Deleted** (recoverable at `git show b798708:<path>`): `Bedrijfsplan_Stroomlijn_AI.pdf`,
`GO_TO_MARKET_AUDIT.md`, `Stroomlijn-platform-strategisch-advies.md`,
`MIGRATION_REPORT.md`, `NAAR_PRODUCTIE.md`, `CONNECTOREN_ONDERZOEK.md`,
`WORKFLOW_ENGINE.md`, `docs/README.md`, `stroomlijn-ai-enterprise-architecture.pdf`.

**Preserved in `99_archive/`** because they were never committed to git and
deletion would be irreversible: `Managementsamenvatting.pdf`,
`stroomlijn_ai_production_ready_agent_roadmap.md`.

**Decisions recorded:** DEC-001 … DEC-007; DEC-008 … DEC-012 opened.

**Findings:** 4 CRITICAL, 6 HIGH, 8 MEDIUM, 5 LOW — see `audit.md`.

**Research:** 14 sources registered; 6 previously-cited claims could not be
verified and are marked as such, including the "€230bn" and
"digital transformation market" figures.

**Corrections to previously documented facts:**
- EU AI Act timeline was outdated — Annex III high-risk deferred to 2027-12-02; Article 50 in force since 2026-08-02.
- No Dutch B2B e-invoicing mandate exists; ViDA cross-border reporting starts 2030-07-01.
- NL business counts in both business plans conflict with each other and with CBS.
- Every gap listed as blocking in the 2026-08-06 go-to-market audit (email, 2FA, CI, backups, scheduler, team UI, templates) has since been shipped.

---

## How to update this knowledge base

1. Find the canonical document for the topic. If two documents cover it, one of them is wrong — fix that first.
2. Check whether the change contradicts a `DEC-`. If so, add a superseding decision; never edit the old one.
3. Update the canonical document and its `last_updated`.
4. Update `assumptions.md` if evidence changed a confidence level.
5. Update `open_questions.md` if a question was answered.
6. Update `current_state.md` if the phase, priorities or blockers moved.
7. Add a line here.
8. Mark anything that is no longer true as `DEPRECATED` rather than deleting it silently.
