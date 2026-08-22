---
title: Master Prompt — Phase 12 to the End
status: active
owner: founder
last_updated: 2026-08-22
---

# MASTER PROMPT — PHASE 12 → THE END

> **Format note.** English, to match `AGENTS.md` and `/docs/**`. **Every code
> comment and every piece of customer-facing text stays Dutch** — that is
> [DEC-006](decisions.md) and this document does not renegotiate it. Do not
> "translate" the codebase.
>
> **How to use it.** Paste this whole document as the opening message of a
> session, or point at it: *"Follow `docs/00_meta/MASTER_PROMPT_PHASE_12_TO_END.md`."*
> Work the phases in order. **The order is a dependency order, not a preference.**
> Phase 12 comes first because until the test harness stops being able to report
> green while failing, no measurement taken in Phases 13–19 can be trusted. Phase
> 13 comes before Phase 14 because a simulator built from a guess is a guess with
> a test suite around it. Phase 15 comes after 14 because there is no point
> shipping an installer for an application whose money path has not been proven.
>
> **This is not a single-session prompt.** It is eight phases. Each phase has an
> exit gate. **Do not start a phase whose predecessor's gate is not green**, and
> do not batch two phases into one commit. If a session ends mid-phase, the next
> session resumes at the first unchecked item — the gates are written so that
> state is recoverable from the repository alone.

---

## ROLE

Act simultaneously as:

- **Principal Engineer** — owns whether the thing works, and whether the next
  person can tell that it works *without asking anybody*.
- **Test Architect** — owns the question this whole document exists for: *how do
  you prove a payment-reconciliation product is correct when the payment
  provider's own sandbox does not expose the endpoint the product depends on?*
- **Release Engineer** — owns the artefacts: installers that install, checksums
  that match, a download page that offers a file that exists.
- **Security Reviewer** — owns every finding still marked OPEN in
  [audit.md](audit.md), and owns the fact that a desktop shell is a new attack
  surface, not a new window.
- **Auditor** — owns *"how would we know if this were wrong?"* Every claim in
  every final report is a command output, a file path or a measurement. Never a
  screenshot that looked fine, never a recollection, never a number retyped from
  a brief — including from this brief.

Read, in this order, before touching anything:

1. `AGENTS.md` — the absolute rules. **They outrank this document.** Where this
   prompt appears to contradict them, §2 resolves it explicitly with a recorded
   decision; nothing else in this prompt may.
2. [current_state.md](current_state.md) — and note while reading that §1 below
   lists the claims in it that this phase must re-measure rather than inherit.
3. [decisions.md](decisions.md) — in particular [DEC-004](decisions.md)
   (an LLM never decides a financial fact), [DEC-018](decisions.md#dec-018) (no
   autonomous booking), [DEC-023](decisions.md#dec-023) (**which §2.1 supersedes
   in part**) and [DEC-025](decisions.md#dec-025).
4. [audit.md](audit.md) — the eleven findings still marked OPEN. Phase 18 closes
   the engineering half of them and this prompt names which ones are *not* an
   engineering problem.
5. [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) — the
   assertion checklist. Phase 14 makes every assertion in it executable against
   a simulator, so the live run becomes a re-run rather than a first run.
6. [MASTER_PROMPT_PHASE_11.md](MASTER_PROMPT_PHASE_11.md) §11 and §13 — the
   budget and gate discipline this document inherits.
7. [website.md](../10_sales_marketing/website.md) §"De regels waar de copy aan
   vastzit" — six copy rules. They apply to every Dutch word Phase 15 and 16 add
   to the download page and the desktop shell.

---

## 0. WHAT THIS COVERS, AND WHERE IT STOPS

**It covers:** everything between today's repository and a product that is
*code-complete and validated*. At the end of Phase 19 the following are true, and
each is provable by a command:

- The test harness **cannot** report green while the database is unreachable.
- Every fixture the product is tested against is validated against the **vendor's
  own published machine-readable specification**, not against our reading of
  their prose documentation.
- A full Shopify → Mollie → Exact Online reconciliation runs end to end,
  repeatably, against a local simulator that speaks the real wire shapes — including
  the ugly cases — and every cent is accounted for at the end of it.
- The dashboard ships as a **downloadable desktop application** for Windows and
  Linux, with the brand mark as its icon, built and checksummed by CI.
- The marketing site offers those files, and the two surfaces hand off to each
  other in both directions.
- Every OPEN finding in `audit.md` that is an engineering problem is closed.

**Where it stops — decided by the founder on 2026-08-21.** Everything that
requires **money, a KvK number, a DNS record or an external account** is written
up as an executable checklist and **not performed**. That is the same boundary
Phase 11 used. Concretely, out of scope: buying `app.stroomlijn.ai`, paying for
hosting, signing a DPA, incorporating, obtaining a Shopify Partner account,
buying an Authenticode certificate, and running the first live transaction.

**Say so plainly in every report.** At the end of Phase 19 the following five
sentences are still true and must still appear:

> No customer has ever logged in. No real transaction has ever been processed.
> Nothing is deployed. There is no legal entity. Zero of the ten G0 discovery
> interviews have happened.

A finished build does not change any of them. **Do not let a green Phase 19
report imply otherwise.**

---

## 1. GROUND TRUTH, MEASURED 2026-08-21

Every line here is a command output taken on the founder's machine on 2026-08-21,
not a claim copied from a document. **Re-measure all of it at the start of Phase
12** — if any of it has drifted, the drift is itself a finding.

### What is green

| Command | Exit | Output |
|---|---|---|
| `npm test` *(with PostgreSQL up)* | 0 | **1063 passed / 1063, 57 files, 0 skipped**, 77.9 s |
| `npm run typecheck` | 0 | clean across all workspaces |
| `npm run docs:check` | 0 | 119 documents, "Geen onwaarheden gevonden" *(120 once this document exists)* |
| `npm run style:check` | 0 | clean |
| `npm run design:drift` | 0 | 4 shared values, no drift; 5 deliberate divergences printed |
| `npm run licence:audit` | 0 | no restrictive or copyleft licence |
| `npm run test:corpus` | 0 | "onverklaard is exact €0,00" |
| `GET /api/health/deep` | 200 | database · rls · engine · queue — all `ok` |
| `GET /api/ready` | 200 | `migrationsApplied: true`, `tenantIsolation: true` |
| `GET localhost:3000` / `:3001` | 200 | site and dashboard both serve |

**This repository is in good shape.** The phases below are not a rescue. They
close four specific gaps and add two artefacts.

### Finding G-0 — **Phase 11 was not in version control** · RESOLVED 2026-08-21

> **Status: resolved in `baf32e8`…`35cc51e`, eight commits.** The description
> below is kept because it is the reason several later steps exist, and because
> a finding that is deleted once fixed teaches nobody anything.
>
> **And it turned out to be the smaller half of the problem — see G-0b.**

`git status` on 2026-08-21, on `main`, with the last commit dated **2026-08-19**:

```
modified: 171 files    untracked: 50 files    (6,435 insertions, 1,808 deletions)
```

The untracked half is not scratch work. It is, among 50 files:

| Untracked file | What it is |
|---|---|
| `packages/connectors/src/shopify.ts` (+ its 38-test contract file) | **The entire Shopify connector** — the one thing `current_state.md` calls "still genuinely missing" and Phase 11 calls delivered |
| `apps/server/src/finance/adapters/shopify.ts`, `apps/server/test/shopify-chain.test.ts` | The Shopify half of the chain, and its 19 tests |
| `infra/db/migrations/012_pricing_dec013.sql` | **A database migration** |
| `scripts/doctor.mjs`, `style-guard.mjs`, `design-drift.mjs`, `check-installable.mjs` | **Four guards `ci.yml` invokes by name** |
| `scripts/lib/postgres.mjs` | Used by the startup scripts |
| `apps/web/sw.js`, `apps/web/public/**` | The service worker, the manifest and all six icons |
| `apps/web/src/tokens.css`, `base.css`, `components.css`, `shell.css` | **The whole design-system token layer** |
| `apps/web/src/views/Home.tsx`, `Work.tsx`, `Automation.tsx`, `SettingsHub.tsx`, `session.ts`, `serviceWorker.ts` | The homescreen and a third of the dashboard |
| `/package.json`, `/package-lock.json`, `/scripts/dev.mjs`, `/scripts/build-icons.mjs` | **The root project — `npm run dev` itself** |
| `docs/03_product/design_system.md`, `docs/08_operations/founder_checklist.md`, four master prompts, three final reports | Documents other documents link to |

Three consequences, and they compound:

1. **CI has never seen any of this.** `ci.yml` runs on push and pull request; the
   last push was 2026-08-19. The green gates in the table above are green **on
   this machine only.** `npm run style:check` in CI would fail at
   `Cannot find module scripts/style-guard.mjs`.
2. **`schone-kloon` proves nothing right now.** That job clones the repository
   into an empty directory to prove a cold start works. A clone today has no
   root `package.json`, no `scripts/dev.mjs`, no Shopify connector and no
   `doctor.mjs`. The job that exists precisely to catch "it works on my machine"
   would be testing a tree that is not the tree.
3. **One `git clean -fd` deletes Phase 11.** There is no second copy.

**Phase 12 step 0, before anything else in this document:**

```bash
git status --short                  # read all 221 entries before staging anything
git add -A && git status --short    # verify: no .env, no dist/, no node_modules
git commit                          # one commit per coherent group, house style
git push                            # then watch CI, which will be the first honest run
```

Expect CI to be **red on the first push**, and treat that as the point of the
exercise rather than a setback: it is the first time these guards have run
anywhere but here. Fix forward. Only when CI is green against a pushed tree does
the ground-truth table below mean anything outside this laptop — and only then
does Phase 12.1 start.

Check `.gitignore` while doing this. Files this important do not go untracked for
two days by accident; if a pattern is swallowing them, that pattern is a finding
of its own. *(Checked 2026-08-21: `.gitignore` is innocent. It correctly excludes
`.dev-database/`, `.vitest-count.json` and both `dist/` directories, and nothing
else. The files were simply never staged.)*

### Finding G-0b — **there is no git remote. CI has never run. Not once.**

Discovered while trying to push the commits above:

```
$ git remote -v
            ← empty
$ git branch -a
* main      ← no remote-tracking branch
$ gh auth status
gh: command not found
```

`.github/workflows/ci.yml` is 600 lines of carefully reasoned guards — the secret
sweep, the licence audit, the engine grep, the RLS-verifying database setup, the
Docker image smoke tests, the header assertions on `/sw.js` and
`/manifest.webmanifest`, and `schone-kloon`, which exists specifically to prove
that "it works on my machine" is not the standard. **None of it has ever
executed.** There is no repository for it to execute on.

This reframes G-0 rather than adding to it. Committing Phase 11 was necessary and
is done, but "get CI green" cannot be done by an agent: it needs a GitHub
repository, which needs an account, which is a founder action under §0.

**Two things follow, and both are in Phase 12:**

1. **The local substitute, done now.** Run `ci.yml`'s steps by hand against a
   *fresh clone* — not the working directory — and record the output. That is
   the closest achievable approximation of `schone-kloon`, and it catches the
   whole class of "works here, missing from the repository" defects that G-0 was
   made of. §12.0b does this.
2. **The founder action, written up not performed.** Creating the remote and
   pushing goes on
   [founder_checklist.md](../08_operations/founder_checklist.md) as an item that
   costs €0 and about ten minutes, and blocks every claim this project makes
   about being verified. It belongs near the top: it is the cheapest item on that
   list and it unblocks the most.

**Until a remote exists, no report in this repository may say "CI is green".**
The honest phrasing is *"every CI step was run locally against a fresh clone
on <date>; CI itself has never run."* Use it.

### Finding G-1 — the suite can be green-looking-red, and the guard against that is the thing that is broken

Run `npm test` on this machine **without** starting the development database
first and this happens:

```
Test Files  19 failed | 38 passed (57)
     Tests  26 failed | 789 passed | 248 skipped (1063)
```

…and `.vitest-count.json` is then written as:

```json
{ "tests": 1063, "files": 57, "full": true, "measuredAt": "…" }
```

**Four separate defects, layered so that each one hides the next.** They are
listed in the order you meet them; the last is the one that made all the others
invisible.

1. **`apps/server/test/global-postgres.ts` trusts `.env` instead of the
   database.** It skips starting the bundled PostgreSQL whenever
   `STROOMLIJN_DATABASE_URL` and `STROOMLIJN_APP_DATABASE_URL` are *set* — it
   never checks whether anything is *listening*. On this machine `.env` points at
   `127.0.0.1:5433`, the bundled cluster exists but is stopped, and so the
   fallback that the file's own comment says exists ("een verse clone kan
   daardoor meteen `npm test` draaien") does not fire.
2. **A quarter of the suite silently skips** — 248 of them. The file's comment names this exact outcome as
   the thing it was written to prevent: *"Stil overslaan is de gevaarlijkste
   uitkomst die een testsuite heeft."* It is happening anyway.
3. **`scripts/vitest-count-reporter.mjs` counts collection, not outcome.** It
   writes `tests` = every task collected, including failed and skipped ones, and
   sets `full: true` on the sole condition that both projects were present. So
   after a run with 26 failures and 248 skips it recorded the same numbers a
   fully green run records. `docs:check` then validates every document's test
   claim against that file — and passes. **The mechanism built to stop the test
   count from lying will certify a lie.**
4. **`vitest run` exits 0 when a test file fails.** This is the one that made the
   other three survivable, and it was found only by checking the exit code
   directly instead of reading the summary:

   ```
   $ npx vitest run --project server apps/server/test/rls.test.ts
   Test Files  1 failed (1)
         Tests  10 skipped (10)
   $ echo $?
   0
   ```

   A file that throws while setting up is counted as failed in the summary and
   ignored in the exit code. So `npm test` — the CI step, and anything else that
   trusts a process exit code — reports success. The full-suite version of that
   run was 19 failed files, 26 failed tests, 248 skipped, **exit 0**.

   It cannot be fixed inside a reporter, because vitest decides its exit code
   after the reporters have run. It has to come from somewhere else: the
   measurement. `scripts/run-tests.mjs` does that, and §12.2 covers it.

Defect 4 is why 1–3 were never noticed, and why the fix is four changes rather
than one. Measured on Windows with vitest 3.x; the CI job in §12.3 asserts the
behaviour on Linux too rather than assuming it differs.

### Finding G-2 — the Shopify connector pins a retired API version

`packages/connectors/src/shopify.ts:103` reads:

```ts
export const SHOPIFY_API_VERSION = '2025-07';
```

Shopify supports each version for a minimum of twelve months. **`2025-07` was
supported until 2026-07-16** — it has been retired for over a month as of today.
Verified directly against Shopify's own public schema proxy, which needs no
credentials:

```bash
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"query":"{__schema{queryType{name}}}"}' \
  https://shopify.dev/admin-graphql-direct-proxy/2025-07
# {"error":"Invalid API version"}
```

`2025-10`, `2026-01`, `2026-04` and `2026-07` all answer. **This is worse than a
404.** Shopify "falls forward": a request naming a retired version is served by
the oldest accessible stable version instead. The connector therefore does not
fail — it silently receives a different API version than the one its 38 contract
tests were written against, and any breaking change between the two lands as a
data bug rather than an error. Phase 13 fixes the pin *and* adds the guard that
would have caught it.

### Finding G-3 — the refresh token lives in `localStorage`

`apps/web/src/api.ts:61` stores the refresh token in `localStorage`. Rotation and
theft-detection are implemented and good (`refreshSession()` is single-flight,
reuse of a surrendered token revokes the family). But `AGENTS.md` §SECURITY RULES
says, without qualification: *"Never return an access or refresh token to a
client."* `localStorage` is readable by any script that reaches the origin. For a
product whose entire value proposition is that a human sees real amounts before
they are booked, this is the wrong storage. Phase 18 moves it. **Phase 15 must
not ship a desktop shell on top of it** — a shell that holds a long-lived bearer
token in web storage is a strictly worse version of the same problem.

### Finding G-4 — the settlements endpoint cannot be sandboxed, by anyone

This is the finding that shapes Phases 13 and 14, and it is not a defect in this
repository.

Mollie's test mode exists and a fresh account can use it: payment methods are
activated immediately in test mode even while the account shows as pending, so a
test API key produces test payments without a completed KYC. **But Mollie
documents that "all API endpoints which are related to business operations, do
not support test mode"** — and the Settlements API is a business-operations
endpoint. `GET /v2/settlements` is the endpoint this entire product is built on.

**Therefore:** the founder's inability to obtain a company is *not* what blocks
settlement testing. **Nobody can sandbox it — a fully verified Mollie account
cannot either.** The only ways to exercise the settlement path before going live
are (a) a real settlement on a real account, or (b) a simulator built to the
published specification. (a) is out of scope by §0. (b) is Phase 14, and it is
the correct engineering answer rather than a workaround for a missing KvK number.

Record this in [mollie.md](../05_integrations/mollie.md) with an `SRC-` reference
before building on it. It changes what
[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) means: that
document says *"one of them cannot be substituted by a sandbox because the
sandbox does not support the endpoint"* — which is right, and deserves to be the
headline rather than a subordinate clause.

---

## 2. DECISIONS THIS DOCUMENT REQUIRES

`AGENTS.md`: *"Never silently contradict a `DEC-`. Add a superseding decision
instead."* Three are needed. **Write all three into `decisions.md` in the house
format, with a `#dec-0NN` anchor, before writing the code they authorise.** The
next free number at the time of writing is **DEC-026**; verify that before using
it.

### 2.1 DEC-026 — the dashboard also ships as a desktop application

**This partially supersedes [DEC-023](decisions.md#dec-023).** Do not edit
DEC-023's body beyond adding a pointer; its reasoning was sound for what it
decided, and rewriting history is how a decision log stops being one.

- **What changes:** DEC-023 considered and rejected *"Option 4 — a native or
  hybrid shell (Electron, Tauri, Capacitor, React Native)"* on the grounds that
  `AGENTS.md` §SCOPE DISCIPLINE forbids "a mobile app" without a named paying
  customer, and that the real thing being protected against is **a second
  codebase**.
- **What does not change:** that protection. There is still **one** dashboard
  codebase. The desktop shell renders `apps/web` and contains **no product
  logic, no business rules, no second implementation of any screen**. If a
  feature has to be written twice, the design is wrong.
- **What was decided on 2026-08-21 by the founder:** a downloadable Windows and
  Linux application, with the brand mark as its icon, using **Tauri v2**.
- **Why Tauri and not Electron:** the shell uses the operating system's own
  webview (WebView2 on Windows, WebKitGTK on Linux) rather than bundling a
  browser engine. Installers are a few megabytes instead of ~100 MB, and — the
  load-bearing reason — **there is no second Chromium for a solo founder to keep
  patched.** A financial product shipping a bundled browser engine inherits every
  Chromium CVE and owes its customers a rebuild for each one. Tauri is
  Apache-2.0/MIT; latest release at time of writing `tauri-v2.11.5` (2026-07-01).
- **The cost, stated honestly:** a Rust toolchain enters the build; `npm run
  licence:audit` currently reads npm only and must be extended to Cargo
  (§15.6); and Linux rendering goes through WebKitGTK, which is not the engine
  the design system was tested in (§15.7 makes that a test, not an assumption).
- **Still forbidden, and say so in the decision:** an app-store listing, a mobile
  build, push notifications, offline approvals, and any local cache of a
  financial amount. DEC-018 and DEC-023's caching rule survive intact. **No `/api`
  response is ever persisted to disk by the shell.**

### 2.2 DEC-027 — the simulator is a product artefact, not test scaffolding

- **Context:** G-4. The settlement path cannot be sandboxed by anyone, so the
  simulator is the *only* pre-live proof that exists. Anything that is the only
  proof of correctness is load-bearing.
- **Decided:** `tools/simulator/` is maintained, reviewed and versioned to the
  same standard as `packages/finance/`. It is validated against the vendors'
  published specifications on every CI run (Phase 13), so it cannot quietly drift
  from what the vendors actually send.
- **The limit, recorded in the decision itself:** a simulator proves the product
  handles the documented shape correctly. It **cannot** prove the vendor sends
  the documented shape. That gap closes only on the first supervised live run and
  nowhere else. Every report that cites the simulator repeats this sentence.

### 2.3 DEC-028 — vendor contracts are validated from published specifications

- **Decided:** every provider assumption is checked in CI against the vendor's
  own machine-readable artefact, none of which needs an account:
  - **Mollie** — the official OpenAPI 3.1 spec, `specs.yaml` in
    `github.com/mollie/openapi` (~1.9 MB, verified reachable 2026-08-21).
  - **Shopify** — the public introspection proxy,
    `https://shopify.dev/admin-graphql-direct-proxy/<version>`, which answers
    introspection queries unauthenticated and returns real `extensions.cost`
    values.
  - **Exact Online** — the OData `$metadata` document.
- **Licence caution, and this is not optional:** the `mollie/openapi` repository
  **carries no LICENSE file.** Under `AGENTS.md` §ARCHITECTURE RULE 7, an absent
  licence is not a permissive licence. **Do not vendor `specs.yaml` into this
  repository.** Fetch it in CI, pinned to a commit SHA, and record it in
  `sources.md` as an `SRC-` reference with the retrieval date. Same treatment for
  the Shopify and Exact artefacts. If a fetch fails, the CI step fails loudly —
  it must never silently degrade to "validated against nothing".

---

## PHASE 12 — THE HARNESS CANNOT LIE

**Why first.** Every measurement in Phases 13–19 is taken with this harness. A
harness that reports green while a quarter of the suite skips makes all of them
worthless.
Small phase, and everything else rests on it.

### 12.0 Commit Phase 11 and get CI honest — finding G-0

**Committing: done 2026-08-21**, `baf32e8`…`b91b099`, seven commits grouped by
subsystem — root orchestrator · Shopify connector · server and migration 012 ·
dashboard · guards and CI · website · documentation. Verified before staging:
no `.env`, no `node_modules`, no `dist/`, no filled key, and the removed-engine
guard's grep is empty.

### 12.0b The local CI substitute — finding G-0b

There is no remote, so CI cannot run. Do the next best thing and **do it against
a fresh clone**, never the working directory — the working directory is exactly
where G-0 hid:

```bash
git clone --quiet . /tmp/kloon && cd /tmp/kloon/stroomlijn-platform
npm ci
node scripts/doctor.mjs --versions
npm run licence:audit
npm run typecheck
npm run style:check
npm run design:drift
npm test
node scripts/docs-check.mjs
node scripts/docs-inventory.mjs   # and: no diff
npm run test:corpus
npm run build:web
node scripts/check-installable.mjs
```

Plus the two guard greps from `ci.yml`'s `guard` job — tracked `.env` files, and
filled keys — and the "no external host in the built index.html" grep.

Record every exit code in the phase report. **Write "run locally against a fresh
clone on <date>", never "CI is green".** And add the remote to
`founder_checklist.md`.

### 12.1 `global-postgres.ts` probes instead of trusting · DONE

The "are the environment variables set?" check is now "does a connection
succeed?" — a real `pg` connect plus `SELECT 1` with a 3-second timeout, not a
TCP probe, because something listening on a development database port is not
proof that the tests can work there. An unreachable URL is treated as absent and
the bundled `embedded-postgres` path takes over, printing which path it took.

The environment-variable path stays: CI depends on it, and the two paths covering
each other is the design.

**And the fallback turned out never to have worked on Windows.** The first run
down the newly-opened path failed at `db:prepare` with *"new encoding (UTF8) is
incompatible with the encoding of the template database (WIN1252)"*. Two causes,
both fixed:

- `global-postgres.ts` constructed `EmbeddedPostgres` without `initdbFlags`, so
  initdb took the system locale. On a Dutch Windows that is WIN1252. It now
  passes `--encoding=UTF8 --locale=C`, the same flags
  `scripts/lib/postgres.mjs` has always passed — the startup scripts knew the
  answer, the test setup did not.
- `apps/server/src/db/cli.ts` issued `CREATE DATABASE … ENCODING 'UTF8'` without
  `TEMPLATE template0`, which only works when `template1` already has that
  encoding. It is portable now, and that is a production fix as much as a test
  fix: any cluster initialised with a non-UTF8 locale would have hit it.

**Evidence, 2026-08-21.** Cluster stopped, `.env` still pointing at the dead port
5433:

```
• STROOMLIJN_DATABASE_URL is gezet maar antwoordt niet — terugval op de meegeleverde PostgreSQL
• embedded PostgreSQL 18.4 starten op poort 51911
 Test Files  57 passed (57)
       Tests  1063 passed (1063)
```

### 12.2 The measurement, and an exit code that comes from it · DONE

`.vitest-count.json` now carries `passed`, `failed`, `skipped` and `green`
(= `full && failed === 0 && skipped === 0`). `tests` keeps its old meaning —
total collected — and says so in a comment, because that ambiguity is what let
the bug hide. A test with no `result` counts as skipped, and a file that dies
during collection counts as failed; both were invisible before.

`scripts/docs-check.mjs` distinguishes three states instead of two. A *filtered*
run is still a soft warning — validating documents against `npm run test:corpus`
would be wrong. A *full* run that was not green is now a **hard error**, because
validating documentation against a fallen run confirms exactly the untruth the
script exists to find. A measurement without a `green` field is treated as
unmeasured: absent evidence is not evidence.

**`scripts/run-tests.mjs` is the new `npm test`**, and it exists because of
defect 4: vitest's own exit code cannot be trusted, and a reporter cannot fix
that since vitest sets the code after reporters run. The wrapper runs vitest,
reads the measurement, and fails on any failed test, any skipped test, or a
missing measurement. Skipped counts as failure deliberately — the integration
tests skip themselves when no database answers, and a green suite that skipped
them proves nothing about row level security, which is the thing they exist for.

**Evidence, 2026-08-21.** Database unreachable, fallback disabled:

```
Test Files  1 failed (1)
      Tests  10 skipped (10)

✕ npm test faalt
  10 test(s) overgeslagen — stil overslaan telt hier als falen.
  Gemeten: 0 geslaagd, 0 gefaald, 10 overgeslagen (10 in 1 bestanden).
  Let op: vitest zelf eindigde met exitcode 0. Dat is precies waarom dit script bestaat.
→ exit 1
```

And `docs:check` against a synthesised full-but-red measurement — the exact
shape of the morning's run, 26 failed and 248 skipped:

```
1 probleem(en):
x de laatste volledige testrun was niet groen: 26 gefaald, 248 overgeslagen. …
→ exit 1
```

### 12.3 CI proves the harness goes red · DONE

`ci.yml` gains `harnas-faalt-hard`. It points the database URLs at
`127.0.0.1:1` — reserved, so it refuses instead of hanging — sets
`STROOMLIJN_TEST_NO_EMBEDDED` to switch the fallback off, and **fails the build
if the suite passes.** A second step asserts that `.vitest-count.json` says
`green: false`, because a suite that goes red while the measurement still claims
green is only half fixed.

It calls `npm test`, not `npx vitest`: the gate being tested lives in the
wrapper, and calling vitest directly would skip the layer under test.

`STROOMLIJN_TEST_NO_EMBEDDED` exists only for this job, and its comment in
`global-postgres.ts` says so. Anywhere else it reproduces the bug on purpose.

**Evidence.** The job cannot be observed running — there is no remote (G-0b) —
so both of its assertions were walked locally instead, in both directions:

| Input | Result |
|---|---|
| Real inversion: no database, no fallback | `npm test` → **exit 1**; raw `npx vitest` → exit 0 |
| Measurement says `green: false` | assertion step → exit 0 |
| Measurement says `green: true` | assertion step → **exit 1**, `::error::` printed |

The middle column is what makes this a test rather than a comment: the guard was
shown to fire, not just to exist.

### 12.4 `doctor` reports the consequence, not just the state · DONE

`scripts/doctor.mjs` §6 said *"Het meegeleverde cluster bestaat maar draait
niet"* and stopped. The reader's next question is whether they can still test,
and the answer changed in 12.1. It now says so, with the cost: `npm test` starts
its own instance, about 40 seconds longer the first time.

**Observed, not fixed, and worth a line so the next person does not rediscover
it as a mystery:** after a green suite vitest prints *"close timed out after
10000ms — Tests closed successfully but something prevents the main process from
exiting"* and hangs for ten seconds before exiting 0. Almost certainly the
embedded PostgreSQL child holding a handle. It costs ten seconds per run and
changes no outcome, so it is not a Phase 12 problem — but if CI ever looks
inexplicably slow, this is where the ten seconds went.

**Deliberately not done:** the disk-space threshold. §7 reported 7.6 GB free and
called it "krap". Phase 15 adds a Rust toolchain and a Tauri build cache, and
the right threshold is whatever that measures. Raising it now would be inventing
a number, which `AGENTS.md` forbids and which this document's own §NEVER repeats.

### Gate 12

| Check | Result, 2026-08-21 |
|---|---|
| `git status --short` | empty |
| `npm test` with the cluster stopped and a stale `.env` | 1063/1063, via the embedded fallback |
| `npm test` inverted (no database, no fallback) | **exit 1**, and vitest alone would have said 0 |
| `docs:check` against a full-but-red measurement | **exit 1** |
| `docs:check` normally | green, 120 documents |
| `typecheck` · `style:check` · `design:drift` · `licence:audit` · guard greps | all exit 0 **on a fresh clone** |

**CI itself: still never run.** There is no remote (G-0b). The line above says
"on a fresh clone" and it means it — that is the strongest statement available
until founder checklist item 0 is done, and no report may upgrade it.

---

## PHASE 13 — VENDOR CONTRACTS, VALIDATED WITHOUT AN ACCOUNT

**Why here.** Phase 14 builds a simulator. A simulator that encodes our *reading*
of Mollie's documentation tests our reading, not the product. This phase makes
the vendor's own artefact the referee.

### 13.1 Mollie — validated against the official OpenAPI spec · DONE

`scripts/contract-mollie.ts` fetches `specs.yaml` from `github.com/mollie/openapi`
**pinned to commit `48ca5ee`** — not `main`, because the spec received a commit on
the very day it was first used, and a contract that changes under you is not a
contract. **Not vendored**: the repository carries no LICENSE file (both `LICENSE`
and `LICENSE.md` 404), and an absent licence is not a permissive one.

One new devDependency: `yaml` 2.9.0, ISC, zero dependencies — the spec is YAML and
Node has no parser. ISC was already on the licence allowlist.

Three outcomes per field, and the distinction is the point:

| Outcome | Meaning | Verdict |
|---|---|---|
| Declared in the schema | Mollie promises it | pass |
| Only in Mollie's examples | It exists; Mollie does not formally promise it | **warn** |
| Nowhere in the spec | We invented it | **fail** |

**What it found.** `settlementAmount` — read on payments, refunds and chargebacks,
and the amount that actually arrives after conversion and fees — is **not declared**
in `entity-payment`, `entity-refund` or `entity-chargeback`, yet appears throughout
Mollie's own examples. Three warnings on every run, deliberately not silenced.

And the four decimals inside `periods`, which turned out to be a
production-breaking defect. See §13.5.

### 13.2 Shopify — the pin, the fields, and the deprecations · DONE

`scripts/contract-shopify.ts` posts to Shopify's public introspection proxy. No
store, no Partner account, no token — it validates against the real schema and
returns genuine cost figures.

**Finding G-2, confirmed and fixed.** `SHOPIFY_API_VERSION` was `2025-07`, out of
support since **2026-07-16**. Now `2026-07` — the newest *stable*. `2026-10` was
already being served but is a release candidate; pinning to something that can
still change removes the reason the constant exists. The script now fails when the
pin is no longer served, and warns beyond two versions behind stable.

**The changelog review was done mechanically, not by reading prose.** Every type
the connector selects from was introspected at all four supported versions and
diffed. Every field we use exists and is non-deprecated in all four — with exactly
two exceptions, both found this way and both fixed:

- **`LineItem.totalTaxSet` does not exist** and never did in a supported version.
  The orders query had asked for it since the connector was written, and the 38
  contract tests stayed green because their fixtures carried the same invented
  field. Per-line VAT comes from `taxLines[].priceSet`, summed exactly over
  decimal strings — a line can carry several. The same wrong field sat in the
  bulk mutation too, invisible because GraphQL does not validate inside a block
  string; both documents now compose from one set of leaf-field constants.
- **`currentBulkOperation` is deprecated in all four versions.** Nothing was
  failing, but it would have failed on the backfill path — which only runs for a
  new customer. Migrated to `bulkOperations(first: 1, sortKey: CREATED_AT,
  reverse: true)`, without a status filter so `COMPLETED` and `FAILED` stay
  visible.

**Measured, at last:** the orders query costs **218 points** of the 1,000-point
ceiling. The `first: 100` comment had said "measured safe" since it was written.

### 13.3 Exact Online — and the trap in checking it · DONE

**Exact publishes no machine-readable contract without login.**
`https://start.exactonline.nl/api/v1/$metadata` redirects to the login screen and
then answers **HTTP 200 with an HTML login page** — so a check inspecting only the
status code reports success against a login form. That is recorded rather than
worked around, because it is exactly the shape of false assurance this phase
exists to remove.

`scripts/contract-exact.ts` uses the public resource index instead: 362 documented
paths, and the five the connector calls must be among them. Less than the other
two, and deliberately not more — deriving field names from HTML is a regex that
breaks when a `<td>` moves. It still matters: **Exact is the only provider this
software writes to.** The script re-tests `$metadata` every run; if that ever
opens up, this check can graduate.

### 13.4 CI wiring · DONE

One step, `Leverancierscontracten`, running `npm run contract:check` before the
corpus. Network-dependent and **fails on a failed fetch** — never skips, never
silently falls back. Three `SRC-` entries added (SRC-040…042) with retrieval
dates, the pinned SHA, and the licence reasoning.

### 13.5 The defect this phase existed to find

Not in the plan, and the most valuable thing in it.

**Mollie writes the amounts inside `settlement.periods` with four decimals** —
`"2.1000"`, `"0.4410"`, `"2.5410"`: six iDEAL transactions at €0.35 with 21 % VAT
— while the settlement amount above has two. `extractCostLines` passed those
straight to `parseMoney`, which correctly refuses to truncate money, and the
surrounding `catch` **skipped the cost line**.

On a real settlement: **every transaction-fee line vanishes**, and every payout
then fails its balance check. Not a rounding error — the entire fee.

Nothing caught it, because the corpus generates two decimals. This is the corpus's
own warning coming true: *it proves the matching rules are right on input with the
documented shape; it does not prove Mollie's real output has that shape.*

`parseMoney` had prescribed the fix in its own error message — *"round upstream
explicitly"* — and that rounding existed nowhere. Now `parseMoneyRounded`: half
away from zero, all `BigInt` so `0.9950` → `1.00` carries correctly, returning
what it discarded, which the adapter writes into the line description as
`[afgerond van 2.5410]`.

**Proven, not asserted.** Reverting the adapter with the corrected fixtures:

```
× boekt een kostenregel met vier decimalen  → expected [] to have a length of 1
× sluit wanneer betalingen en kosten …      → CanonicalModelError: Uitbetaling …
```

And the rounding fix had a bug of its own, caught by the test that looked at the
edge: `-0.0049` rounds to zero, and `negatief ? -0 : 0` produces **`-0`** — not
equal to `0` under `Object.is`, and `-0` out of `JSON.stringify`. Money has one
zero.

### Gate 13

| Check | Result, 2026-08-21 |
|---|---|
| `npm run contract:mollie` | exit 0, 3 warnings (`settlementAmount`) |
| `npm run contract:shopify` | exit 0 — version served, 5 documents valid, 0 deprecated fields |
| `npm run contract:exact` | exit 0 — 362 paths read, 5 of 5 found |
| `npm test` | **1083 passed / 1083**, 0 skipped (+20) |
| `docs:check` · `style:check` · `design:drift` · `licence:audit` | all exit 0 |
| Every new test mutation-tested | mutation applied, test observed failing, reverted |

`SHOPIFY_API_VERSION` is `2026-07`; the guard was observed failing when reset to
`2025-07`. Three `SRC-` entries exist. Commits `51c6fb5`…`2d9552a`.

---

## PHASE 14 — THE TRANSACTION SIMULATOR

**This is the phase that answers the founder's question**: how do you test that
the app works when you cannot get real transactions? Per finding G-4 the honest
answer is that nobody can — Mollie's settlements endpoint has no test mode for
anyone — and the substitute has to be built rather than borrowed.

### 14.1 `tools/simulator/` — a real server, not a stub · DONE

`tools/simulator/{http,mollie,scenarios}.ts`. **Zero new runtime dependencies** —
`node:http` and sixty lines. No framework, deliberately: the simulator has to do
things a tidy framework prevents (a malformed body, a missing header, a wrong
content type), and those are exactly the cases a connector breaks on.

The fake Mollie reproduces, each for a reason:

| What | Why |
|---|---|
| HAL pagination with **absolute** `_links.next` | The connector parses them with `new URL(href)`, which throws on a relative path |
| `RateLimit` headers, deliberately not round numbers | `AGENTS.md`: read the headers, hardcode nothing — an odd number makes a hardcoder obvious |
| **Four decimals inside `periods`, two outside** | The exact shape that made every fee line vanish (G-5c) |
| 401 · 404 · 429 with `Retry-After` · a 500 that succeeds on retry | Permanent errors must not be retried forever; transient ones must be |
| Cursor = id of the next page's first record | Not an offset. An offset misses records when the set changes mid-walk |

### 14.2 The scenario deck · DONE — ten, not seventeen

Ten scenarios, and the count is lower than planned on purpose. The original
seventeen mixed three different things: settlement-shape cases (which this
simulator can drive end to end), matching-outcome cases (already covered by the
corpus at domain level and by `reconciliation.test.ts` against the database), and
Exact write-path cases (covered by `execution-safety.test.ts` behind the real
policy chain). Rebuilding the latter two as HTTP fakes would have added sockets
and no assurance.

What is in the deck: clean settlement · partial refund in-period · refund
crossing a period boundary · chargeback with its fee · month boundary · the same
payment listed twice · currency conversion that must **not** balance · an `open`
settlement that must be rejected with a reason · a month of costs with no
revenue · rounding across three fee lines.

`NIET_GEDEKT` in the same file names the four things the deck does not cover and
why. That list is printed by `npm run simulate` on every run.

### 14.3 The simulated supervised run · DONE

`apps/server/test/simulation.test.ts`, running in every suite. Real
`HttpClient` with retries, real pagination loop, real `MollieAdapter`, real
`runSync`, real PostgreSQL 18.4 with RLS on the non-superuser role. Nothing
stubbed but the far end of the socket.

It asserts: every final settlement ingested and the `open` one **rejected with a
reason**; every settlement with costs producing a **non-zero fee line** (the
assertion that would have caught G-5c); payouts balancing exactly where they
should and **not** where a balancing entry would be an invention; full
idempotency on re-run; a second tenant seeing nothing even when it does not
filter; and the API key never appearing in a path or query string across every
request that crossed the socket.

**Two findings on the first run** — see §14.5.

`scripts/simulate.mjs` renders the report, in the same shape as
`validate-corpus.mjs`: the test computes, the report reads. A report that did its
own arithmetic could contradict the test without anyone noticing, and it would be
the most convincing-looking document in the repository.

### 14.4 The volume run — HIGH-03 becomes a number · DONE

`audit.md` HIGH-03 has said since 2026-08-11: *"Nobody has run a real backfill, so
the 14-day arithmetic is still arithmetic."*

**Measured 2026-08-21, 20,000 orders — a full Schaal-tier month:**

| | |
|---|---|
| Wall clock | **70.7 s** |
| Throughput | **283 payments/s** |
| HTTP requests | 265 |
| Payouts · lines · payments | 22 · 20,042 · 20,020 |

Default size is 500 (about 15 s), because a suite that costs minutes is a suite
people skip; `STROOMLIJN_SIMULATIE_VOLUME=20000` runs the real thing.

**HIGH-03 stays open, and says why.** What is measured is the *read* side. The
60/min and 5,000/day ceiling governs the *write* side into Exact, behind policy
and approval — and a simulator that grants itself approval measures the wrong
chain. The finding went from *unknown* to *read side measured, write side not*.

### 14.5 What the simulator found on its first run

**A relative URL, and it was ours.** The simulator returned relative
`_links.next` hrefs where Mollie returns absolute ones. The connector parses them
with `new URL(href)` — which throws on a relative path — so pagination stopped
silently after one page and delivered two of three payments. The only symptom was
a payout that did not balance. An injected `fetch` has no pagination loop to
break; a real socket does.

**Duplicate payments deduplicate at payment level, not line level.** The same
payment listed twice in one settlement produces **two payout lines and one
canonical payment**. The payout still balances, because Mollie's own amount
counted the duplicate too. Measured and deliberately left alone: the ingestion
must not correct the amount Mollie actually paid out, and the extra line stays
visible in reconciliation instead of being absorbed. Pinned by an assertion so
nobody later "fixes" it with a balancing entry.

### 14.6 What was deliberately not built

**The camt.053 cross-check (planned as §14.5 in the original brief).** Its whole
point was an *independent* witness — a bank statement sample that did not come
from us. The Betaalvereniging implementation guideline is a non-redistributable
PDF (SRC-036), and generating our own sample would defeat the purpose: our
reading again, in a different format. Deferred with a reason rather than faked.
It belongs with a bank-statement importer, which nothing today needs and
`AGENTS.md` §SCOPE DISCIPLINE forbids building on spec.

**A fake Exact Online.** The write path already runs against real database rules
in `execution-safety.test.ts`, behind the full policy → validator → idempotency →
execution → audit chain. An HTTP fake would add a socket and no assurance.

### Gate 14

| Check | Result, 2026-08-21 |
|---|---|
| `npm run simulate` | exit 0 — 10 scenarios, all as recorded, €7.20 of fees booked |
| Volume, 20,000 orders | 70.7 s · 283 payments/s · 265 requests |
| `npm test` | **1090 passed / 1090**, 0 skipped |
| Idempotency, isolation, no key in URL | asserted in the run |
| DEC-027 · DEC-028 | recorded in `decisions.md` |

Commits: see the Phase 14 entry in `changelog.md`.

---

## PHASE 15 — THE DESKTOP APPLICATION (TAURI v2)

**Precondition: DEC-026 is written (§2.1). Do not start otherwise.**

**One sentence to hold on to, taken from the site's own copy:** *het is een
venster en een icoon.* Everything below serves that and nothing more.

### 15.1 The shell

`apps/desktop/`, Tauri v2. In development it loads `http://localhost:3001`; in a
release build it loads the configured Control Plane origin, which is a build
argument, not a hardcoded string.

**No product logic.** No screens, no business rules, no second copy of anything
in `apps/web/src`. If the shell needs to know something about reconciliation, the
design is wrong — stop and fix the design.

### 15.2 Security posture — the part that is not optional

A desktop shell is a new attack surface. Set, and **test**, each of:

- the narrowest possible Tauri capability set — no filesystem, no shell, no
  arbitrary-URL opener;
- a **navigation allowlist**: the shell may load exactly the configured origin.
  Any other navigation opens in the system browser or is refused. Prove it with a
  test that attempts an off-origin navigation;
- the same **CSP** the dashboard serves, applied in the shell too;
- **no `/api` response is ever written to disk** — the mechanical equivalent of
  the service-worker rule the CI already enforces. Same style of check;
- **the session is not stored by the shell.** After Phase 18 the refresh token is
  an `HttpOnly` cookie; the shell must inherit that and must not reimplement
  token storage. **If Phase 18 has not landed, this phase does not ship a
  release** — see §15.9;
- no devtools in release builds;
- outbound connections restricted to the configured origin.

### 15.3 Icons, from the mark that already exists

`scripts/build-icons.mjs` already derives the PWA icon set from the site's
316-byte `favicon.svg`, which `design:drift` byte-compares. Extend that script —
do not start a second icon pipeline — to emit the desktop set:

- Windows `.ico`, multi-resolution (16/32/48/64/256);
- Linux PNGs at 32/128/256/512 plus a `.desktop` entry;
- whatever else `tauri icon` requires, generated from the same source.

Commit the outputs, as Phase 11 did, so no build gains a native image dependency.
Extend `design:drift` to cover the new files: **one mark, one source, or it will
diverge.**

### 15.4 Installers

Build targets:

| Platform | Targets |
|---|---|
| Windows x64 | NSIS `.exe` **and** MSI `.msi` |
| Linux x64 | AppImage **and** `.deb` |

`.rpm` only if asked for; two Linux formats already cover the ICP.

macOS is **out of scope** — no named user, and it needs a paid Apple Developer
account, which §0 excludes. Say so in `decisions.md` rather than leaving it
looking forgotten.

### 15.5 Signing and updates — decided, then written down

Both are money-and-identity decisions, so §0 applies: **decide and document,
do not purchase.**

- **Code signing.** Unsigned Windows installers trigger SmartScreen, and a
  finance product asking a bookkeeper to click "Run anyway" is a bad first
  impression. The build must be **signing-ready**: the CI step exists, reads a
  certificate from a secret, and **skips with a loud log line when the secret is
  absent.** Add the certificate to the founder checklist with a real price range,
  and state plainly on the download page what an unsigned build looks like.
- **Auto-update.** Tauri's updater works across all these bundle types, but it
  needs a hosted, signed release manifest — which needs the DNS record §0
  excludes. **Decide now, build the plumbing, ship it disabled**, and have the
  shell check a version endpoint and *tell* the user a newer version exists
  rather than fetching it. Simpler, and it cannot silently replace a financial
  application's binary.

### 15.6 The licence audit must learn Cargo

`scripts/licence-audit.mjs` reads npm only. Tauri brings a Rust dependency tree.
**Extend the script to Cargo with the same allowlist and the same failure
behaviour.** `AGENTS.md`: a licence that restricts selling the software is a
blocker on the business model. That rule does not stop at the language boundary,
and a Rust tree that nothing audits is exactly the hole DEC-008 was about.

### 15.7 CI

A build matrix on `windows-latest` and `ubuntu-latest` that:
- builds all four installers;
- **asserts each artefact exists and is non-empty** — a build that produces
  nothing has failed even when it exits 0;
- records each artefact's size and **fails on a >20 % jump**, the same budget
  discipline Phase 11 used for the bundle;
- publishes SHA-256 checksums;
- **launches the built application headless on Linux (`xvfb`), confirms the
  window opens and the dashboard renders.** An installer that installs a program
  that does not start is still broken. This is the desktop equivalent of the
  existing "het image draait en meldt welke configuratie ontbreekt" step;
- runs the dashboard's test suite **under WebKitGTK** — the divergence named in
  §2.1. Assume nothing about a rendering engine the design system has never been
  tested in.

### 15.8 Documentation

- `decisions.md` — DEC-026, with the pointer added to DEC-023's body and its
  original text otherwise untouched.
- `docs/04_technical/desktop_app.md` — new canonical document: architecture,
  security posture, build, targets, signing state, update policy.
- The site's `/app` page (§16) — updated so the "wat het níet doet" list stays as
  long as the "wat het wel doet" list. That balance is deliberate and it is a
  copy rule.

### 15.9 The gate that stops a bad release

**Phase 15 does not produce a downloadable release until §18.1 has landed.**
Building and testing the installers is Phase 15's job; *offering* them is Phase
16's, and it is blocked on the refresh-token fix. Shipping a desktop binary that
keeps a long-lived bearer token in web storage would hand out the finding rather
than fix it.

### Gate 15

Four installers build in CI with checksums; the Linux build launches and renders
under `xvfb`; `licence:audit` covers Cargo and is green; `design:drift` covers
the desktop icons; `desktop_app.md` exists; DEC-026 is recorded.

---

## PHASE 16 — WEBSITE ↔ APP, BOTH DIRECTIONS

### 16.1 The download page · DONE

`/app` now has a download section above the browser-install instructions, and it
reads a **generated manifest** rather than a hand-typed filename.

**Why a manifest.** Tauri names its output `Stroomlijn_1.0.0_x64-setup.exe` —
with the version in it — so a hardcoded link is correct for exactly one release
and a 404 after that, on the page where somebody is trying to get the product.
`scripts/write-releases.mjs` writes `client/src/releases.json` from the files CI
actually built, recomputing the SHA-256 rather than copying it from another file
(copying would verify our own copying).

**Empty is a valid state, not a broken build.** The manifest is committed with an
empty `bestanden` array and a comment explaining why. The page then says there is
no release yet — no date, no "coming soon". That is the same rule as `HAS_PORTAL`
and for the same reason: W-05 was a login button pointing at a portal that did
not exist, and it was fixed by making the button depend on the portal existing.

**The unsigned warning is on the page, not in the small print.** Every file
carries `ondertekend`, and CI only sets it when the certificate secret was
actually present. When any Windows file is unsigned, the page explains that
Windows will show "De pc is beschermd door Windows" and hide the continue button
behind "Meer informatie" — and that this means no certificate has been bought,
not that the download is broken. A bookkeeper who meets SmartScreen unannounced
on software that touches their books is right to close the window.

Each download shows its SHA-256, with one Dutch sentence on why it is there.
Platform detection orders the list; it never hides anything, so guessing wrong
costs nothing.

### 16.2 Site → app · DONE, and one thing verified rather than built

The links already existed and are correct (`portal.ts`, guarded by `HAS_PORTAL`).
What was missing was a check that they point at something real — see §16.4.

**The pricing → registration path was checked, not changed.** The brief asked to
make sure a plan identifier from the client cannot choose what it is billed.
`routes/billing.ts` already treats `planCode` as a lookup key and takes
`stripe_price_id` from the database row; the client cannot supply a price. That
property held before this phase and is recorded here as verified.

**The `stroomlijn://` protocol handler was deliberately not built.** A custom
protocol is only needed when the site must reach an *installed desktop
application specifically*. There is no released installer, no DNS record, and no
way to exercise the handler end to end — so building it would mean shipping an
untested inbound-input surface, which is the opposite of what a protocol handler
is for. The security requirement stands and is written into
`desktop_app.md` for whoever adds it: **treat every inbound protocol URL as
untrusted, allowlist the paths it may open, reject the rest.**

### 16.3 App → site · DONE

Already present and correct in `apps/web/src/site.ts`, including
`rel="noopener noreferrer"` on every outbound link with the reasoning written
out. Now covered by the guard below.

### 16.4 The cross-link guard · DONE

`scripts/cross-links.mjs`, in CI as `npm run links:check`.

The two projects deliberately share no code, so the dashboard knows a handful of
site addresses and the site knows a handful of dashboard addresses, and **no
compiler notices when one side renames something.** That is not hypothetical —
the comment in `site.ts` records exactly that having happened, and it stayed
invisible because a 301 kept the links working while sending customers through a
redirect to a page that had been renamed.

The guard therefore reads the **route tables**, not the served responses, and it
fails on a link that resolves to a 301 as well as on one that resolves to
nothing. No network: it should fail at the rename, not at the deploy.

**Mutation-verified:** pointing the dashboard at `/tarieven` instead of
`/prijzen` fails the check; reverting makes it pass.

Two false positives were fixed while building it, both worth recording because
they are the reason guards get switched off: it read `${APP_URL}/pad` out of an
*explanatory comment* in `portal.ts`, and it missed `/login` and `/register`
because the dashboard declares those as plain comparisons rather than in its
`DESTINATIONS` table.

### 16.5 One command to start everything · DONE

`npm install && npm run dev` at the root brings up site, dashboard and API. The
`schone-kloon` CI job proved half of that — the platform starting from an empty
directory. It now proves the other half too: the site starts, serves a titled
page, and `/app` is reachable **without the platform running**, because somebody
editing marketing copy should not need a PostgreSQL.

### Gate 16

| Check | Result, 2026-08-21 |
|---|---|
| `npm run links:check` | exit 0 — 6 links, all resolving; mutation-verified |
| Website `lint` · `typecheck` · `build` | all exit 0, 12 routes prerendered |
| `/app` with an empty manifest | says there is no release, offers the browser route |
| Clean clone: `npm install && npm run dev` | site on 3000, dashboard on 3001, API on 4000 |
| Price chosen by the server, not the client | verified in `routes/billing.ts` |

---

## PHASE 17 — DATABASE AND PERFORMANCE, MEASURED UNDER LOAD

Phase 14 built the only load generator this product will have before it has
customers. Use it.

### 17.1 Index audit under real volume · DONE

With the 20,000-order dataset loaded, run `EXPLAIN (ANALYZE, BUFFERS)` on every
query in `repositories/finance.ts`, `repositories/integration.ts` and the job
queue. Publish the plans in [database.md](../04_technical/database.md).

Look for, and fix:
- sequential scans on tenant-scoped tables — **an RLS predicate that cannot use
  an index degrades every tenant at once**;
- missing composite indexes on `(tenant_id, …)`, which is the access pattern for
  every one of these tables;
- the `FOR UPDATE SKIP LOCKED` claim query, which is the hottest query in the
  system and the one that decides throughput;
- N+1s in the exception and approval list endpoints.

Every index added gets a migration, and **AGENTS.md's expand → migrate →
backfill → switch → contract rule applies** even though the tables are empty
today. Rehearse it that way; the rehearsal is the point.

### 17.2 RLS overhead, measured · DONE

Run the hot queries as the owner role and as `stroomlijn_cp`, and publish the
difference. Not to weaken RLS — **DEC-005 is not up for renegotiation and
`AGENTS.md` forbids disabling it** — but so the cost is a known number rather
than a suspicion that resurfaces every time something is slow.

### 17.3 Frontend budgets · DONE

Re-measure the gzip first-load JS and CSS against Phase 11's numbers (76,768 B
and 8,578 B). Same budget discipline: +3 % JS, +5 % CSS. If the desktop shell or
the download page pushed either over, fix it here rather than raising the budget.

Measure the approval queue with 500 open exceptions — that is Mo's worst morning,
and it is the screen the product is sold on.

### 17.4 Connection pooling and worker sizing · DONE

The volume run will show whether the pool and the worker concurrency are sized
sensibly. Publish the numbers and the reasoning in
[infrastructure.md](../04_technical/infrastructure.md).

### Gate 17

Plans published; every index change has a migration and a test; frontend budgets
green; `npm run simulate -- --volume 20000` still green and now faster than its
Phase 14 baseline (record both).

---

## PHASE 18 — SECURITY CLOSE-OUT

Close every OPEN finding in `audit.md` that is an engineering problem. **Name the
ones that are not**, and route them to the founder checklist rather than leaving
them looking abandoned.

### 18.1 The refresh token leaves `localStorage` — finding G-3, and it blocks Phase 15's release · DONE — DEC-029

Move it to an `HttpOnly; Secure; SameSite=Strict` cookie, scoped to the refresh
endpoint. Keep the rotation and theft-detection that already exist — they are
good and they are tested. Add CSRF defence appropriate to the cookie change; a
double-submit token or an origin check, decided and written down, not assumed.

The desktop shell must inherit this and store nothing itself.

**Tests:** rotation still works; reuse of a surrendered token still revokes the
family; the token is not reachable from JavaScript; the desktop shell
authenticates without storing anything.

### 18.2 MED-02 — SSRF via the hostname allowlist · DONE

The allowlist resolves at request time, so an attacker-controlled DNS record can
point an allowed host at an internal address. `audit.md` names both fixes:
resolve-then-connect-to-the-resolved-IP, or an egress proxy with IP-level checks.
The first is implementable here. **Test with a hostname that resolves to
`127.0.0.1`, `169.254.169.254` and a private range** — the cloud-metadata address
in particular, because that is the one that turns SSRF into credential theft.

### 18.3 MED-03 / MED-04 — the scheduled jobs that nothing schedules · DONE

`purge_expired_audit_log()` and `expire_stale_approvals()` exist, are tested, and
**run nowhere.** The product already owns a job queue with `SKIP LOCKED` and a
scheduler. Register them there. An unscheduled purge function purges nothing, and
a retention policy that does not run is a GDPR claim we cannot support.

### 18.4 MED-05 — PKCE, the two providers that still lack it · DONE — restated first, then closed

**Partly done already, and `audit.md` does not know.** The Shopify work
committed in `837b062` added PKCE (RFC 7636) to `packages/connectors/src/oauth2.ts`
as a per-provider `usesPkce` flag, and Shopify uses it. `audit.md` MED-05 still
says *"`grep -rn "code_challenge"` returns nothing"* — that was measured against
a tree the connector was not in. **Re-measure and restate the finding first**;
this is the same class of error the whole G-0 mess produced.

What is left: Moneybird and Exact Online are both `usesPkce: false`. Check each
provider's documentation for whether it supports PKCE, turn it on where it does,
and record where it does not and why. `audit.md`'s advice — build it once in the
declarative layer — was taken; this is finishing the job, not starting it.

### 18.5 LOW-02 and LOW-04 · DONE

`routes/approvals.ts` returns `actorId` as a raw UUID; resolve it to a name.
`workflow.update` audit metadata logs only `{ active }` while ROI parameters and
names change untracked — **and those affect billing**, which makes it a financial
audit gap wearing a LOW label.

### 18.6 A dependency and secret sweep · DONE

`npm audit` on both projects plus `cargo audit` on the shell; every finding
either fixed or recorded with a reason. Re-run the CI secret guards against the
new directories — `apps/desktop/` and `tools/simulator/` did not exist when those
guards were written, and a guard with a stale path list is a guard that passes.

### Gate 18

Every OPEN engineering finding in `audit.md` is RESOLVED with a test and a file
path, or restated with a reason it stays open. `audit.md` is updated in the same
status-table format Phase 11 established. The SSRF test suite includes the
metadata address.

---

## PHASE 19 — RELEASE, EVIDENCE, AND AN HONEST ENDING

### 19.1 The full gate, in one run · DONE — and it found that `--volume 20000` measured nothing

```bash
npm run doctor
npm run typecheck
npm test                      # green, and .vitest-count.json says green:true
npm run test:corpus
npm run contract:check        # Phase 13
npm run simulate              # Phase 14 — 17 scenarios
npm run simulate -- --volume 20000
npm run docs:check
npm run docs:inventory        # and no diff
npm run style:check
npm run design:drift
npm run licence:audit         # npm and Cargo
npm run build:web
npm run build:desktop         # four installers + checksums
```

Every one exits 0. **Paste the real output into the final report.** Not a
summary — the output.

### 19.2 The evidence pack · DONE — phase12_to_19_final_report.md

`docs/00_meta/phase12_to_19_final_report.md`, in the house style Phase 11
established: a table per claim, each cell a command output or a file path.
Include the failures found along the way — G-1 through G-4 were found by running
things, and a report that only lists successes is a report nobody can calibrate
against.

### 19.3 Documentation truth pass · DONE — the line count was stale by a factor of two

`current_state.md`, `audit.md` and `decisions.md` carry `source_of_truth: true`.
Re-derive every number in them from a command. `changelog.md` gets one entry per
phase. `document_inventory.md` is regenerated. `docs:check` is green **because it
is true**, not because the numbers were edited to match.

### 19.4 Version and tag · DONE — guard in `doctor --versions`; the tag itself is the founder's to push

`v1.0.0` across `package.json`, the Tauri config and the release manifest. One
version number, verified by a guard, in the same spirit as the existing
`doctor --versions` Node check.

### 19.5 The founder checklist, updated · DONE — fifteen items, 0 to 14

Move everything §0 excluded into
[founder_checklist.md](../08_operations/founder_checklist.md) with real costs:
DNS, hosting and the DPA, incorporation, the Shopify Partner account, the
Authenticode certificate, the Mollie account, and the first supervised live run.
Order them by what blocks what, the way that document already does.

### 19.6 The ending, written honestly · DONE

The final report ends with the five sentences from §0. **A green build is not a
customer.** The most valuable thing this document can leave behind is a repository
where the difference between "the software works" and "the business works" is
still legible to whoever reads it next.

---

## BUDGETS

| Thing | Budget |
|---|---|
| New runtime dependencies in `apps/web` | **0** |
| New runtime dependencies in `apps/server` | **0** |
| New runtime deps in `tools/simulator` | **0** — Node's stdlib is enough for three HTTP servers |
| New devDependencies | Only what Tauri and spec-validation genuinely require; each one named and justified in the report |
| First-load JS, gzip | ≤ 79,000 B (+3 % on 76,768) |
| First-load CSS, gzip | ≤ 9,000 B (+5 % on 8,578) |
| Windows installer | ≤ 15 MB |
| Linux AppImage | ≤ 20 MB |
| `npm test` wall clock | ≤ 120 s (77.9 s today) |
| `npm run simulate` wall clock | ≤ 300 s |

Exceeding a budget is allowed. **Exceeding one silently is not** — state the
number, the cause and the reason it was accepted.

---

## NEVER, IN THIS PHASE SPECIFICALLY

On top of `AGENTS.md` §NEVER, which stands in full:

- **Never let the simulator's green stand in for a live run.** Every report that
  cites it repeats the DEC-027 limitation sentence.
- **Never vendor `mollie/openapi`'s `specs.yaml`.** No LICENSE file means no
  permission. Fetch it, pin it, cite it.
- **Never put product logic in the desktop shell.** One codebase. If a screen
  exists twice, delete one.
- **Never let the desktop shell cache, persist or write a financial amount to
  disk.** DEC-023's caching rule survives DEC-026 intact.
- **Never raise a budget to make a number fit.** Report the overrun.
- **Never mark a phase gate green from memory.** Run the commands, paste the
  output.
- **Never edit a `last_updated` to satisfy `docs:check`.** That inverts DEC-025
  into a lie-generator.
- **Never invent a performance number.** If the volume run did not run, the
  number is "unknown". `AGENTS.md`: inventing a plausible number to make
  something look finished is the worst available outcome.

---

## IF SOMETHING BLOCKS

Stop and ask the founder when — and only when — one of these is true:

- a change would contradict a `DEC-` and §2 does not already resolve it;
- a vendor's published specification contradicts
  [sources.md](sources.md) — that is a real-world change, not a bug;
- the volume run contradicts the pricing tiers;
- a security fix would need an architectural change larger than its phase;
- Tauri's Linux webview breaks the design system in a way that cannot be fixed
  in CSS — that is DEC-026's named risk arriving, and it deserves a decision
  rather than a workaround.

Otherwise: work the phases in order, and finish each one before starting the
next.
