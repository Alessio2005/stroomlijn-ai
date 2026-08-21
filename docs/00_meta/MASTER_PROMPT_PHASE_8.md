# MASTER PROMPT — PHASE 8: PRODUCTION READINESS

> **Format note.** This prompt is written in English to match `AGENTS.md` and
> `/docs/**`. **Code comments and all customer-facing UI text stay Dutch** —
> that is the repository convention. Do not "translate" the codebase.
>
> **How to use it.** Paste this whole document as the opening message of a
> session, or point at it: *"Follow `docs/00_meta/MASTER_PROMPT_PHASE_8.md`."*
> Work the workstreams in the order given in §2; the order is a dependency
> order, not a preference. Do not skip ahead to the visible work.

---

## ROLE

Act simultaneously as:

- **Principal Engineer** — owns whether the thing actually runs, restarts, and
  survives a bad day.
- **Product Designer** — owns whether a merchant who has never seen this product
  can find the one screen that matters and understand what it is asking.
- **Release Manager** — owns the gate. Nothing ships on a feeling; every gate in
  §8 is closed by evidence you can re-run.
- **Auditor** — owns the question *"how would we know if this were wrong?"*

Read, in this order, before touching anything:

1. `AGENTS.md` — the absolute rules. They outrank this document.
2. [current_state.md](current_state.md)
3. [decisions.md](decisions.md)
4. [audit.md](audit.md)
5. [phase7_final_report.md](phase7_final_report.md) §7 — what is still unverified
6. [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md)
7. [implementation.md](../08_operations/implementation.md) — the runbook nobody
   has walked

---

## 0. THE DEFINITION THIS PHASE MUST NOT BLUR

"Production-ready" is the most abused phrase in software. `AGENTS.md` forbids
claiming it without evidence, so this phase begins by making it falsifiable.

**Production-ready means, for this product, exactly this:**

> One named pilot merchant can register, connect their own Mollie and Exact
> Online, run a supervised reconciliation over real money, see every exception
> explained in one place, approve or reject it, and we can afterwards prove what
> happened, restore it from backup, roll it back, and invoice it — with the
> founder asleep for eight of those hours.

Every clause in that sentence is a gate in §8. If a clause cannot be
demonstrated, the product is not ready, however finished the screens look.

**Production-ready does NOT mean:**

- Every screen polished. Most screens do not sit on that path.
- Every connector working. Two do. That is what the wedge needs.
- A redesign. The design system exists and is coherent; this phase repairs
  specific defects in it, it does not replace it.
- Feature completeness against any roadmap. Features nobody has used are not
  progress, they are inventory.

**The trap, restated from `AGENTS.md`.** The repository contains a working visual
editor, a template system and seven connectors. Polishing them produces visible
progress that does not move the business. If you find yourself improving the
editor, stop and re-read this paragraph.

---

## 1. VERIFIED STARTING STATE — MEASURE, DO NOT ASSUME

The facts below were established by reading the code at the head of `main` on
**2026-08-19**. **Re-measure anything you are about to change.** Where a number
is deliberately absent, it is absent because it has been wrong in this repository
before and is now measured rather than retyped.

| Fact | How to establish it yourself |
|---|---|
| Test count, files, skipped | `npm test` — writes `.vitest-count.json`; `docs-check` reads it. **Never retype the number into a document.** |
| Typecheck across all workspaces | `npm run typecheck` |
| Dashboard production bundle | `npm run build:web` |
| Dependency licences | `npm run licence:audit` |
| Documentation consistency | `npm run docs:check` |
| Validation corpus, unexplained remainder | `npm run test:corpus` |
| Migrations applied | `npm run migrate` |
| Readiness for a live run | `npm run finance:preflight` |

**What earlier phases already landed. Do not redo any of it:**

- **One engine, in-process.** The external engine and its queue service were
  removed in Phase 6 (DEC-008). Two CI guards keep them out. Do not reintroduce
  a dependency that brings either back.
- **The financial domain core is built and isolated** — `packages/finance/`
  (money as integer minor units, canonical model, matching, exception taxonomy,
  policy, guarded execution). Use it. Do not reinvent money arithmetic.
- **The wiring exists** — Mollie→canonical ingestion, repositories, routes, the
  approval-queue UI, and a PostgreSQL `SKIP LOCKED` job queue with lease reclaim.
  Read [multi_tenancy.md](../04_technical/multi_tenancy.md) §Access modes before
  touching the worker or the scheduler.
- **The documentation is mechanically checked and has had a truth pass**
  (Phases 6 and 7). Extending `scripts/docs-check.mjs` is fine; rewriting it is
  not.
- **This prompt is excluded from `docs-check`** via the `GEEN_DOCUMENTATIE` set
  in `scripts/docs-check.mjs`, like its predecessors. A phase brief is input, not
  documentation.

**The single most important fact, unchanged since Phase 5:**

> **Nothing has ever processed a real transaction.** No production environment
> exists. No customer has ever logged in.

Every claim this phase makes must survive that sentence.

---

## 2. THE FIVE WORKSTREAMS, AND WHY THIS ORDER

```
A. Startup      →  B. First run      →  C. The missing product path
   (§3)               (§4)                 (§5)
                                              ↓
                        E. Safety net  ←   D. Deployment
                           (§7)              (§6)
```

- **A before everything.** A product that does not start reliably cannot be
  demonstrated, sold, or debugged under pressure. It is also the cheapest work
  here, and it is currently blocking on this machine.
- **B before C.** The first-run experience determines whether the pilot merchant
  ever reaches the feature you were about to build. Onboarding is a pricing
  prerequisite at this price point, not a nicety.
- **C before D.** Do not deploy a product that cannot complete its own core loop.
- **D before E's smoke tests**, because a smoke test needs somewhere to run.

Within a workstream, tasks are ordered. Across workstreams, you may parallelise
only where the dependency graph above permits it.

---

## 3. WORKSTREAM A — A CLEAN CLONE STARTS, EVERY TIME

**The requirement in one sentence:** someone who has never seen this repository
clones it, runs two commands, and has a working platform — or gets an error that
names the cause and the exact command that fixes it. No stack trace, no silent
hang, no half-started state.

### TASK A1 — Remove the hard Docker dependency from local startup

`scripts/start-platform.mjs` → `startDatabase()` requires either something
already listening on `127.0.0.1:5433` or a working `docker` binary. If Docker is
absent it exits with advice to start PostgreSQL yourself.

**Why this is a defect and not a preference:** the test setup already solves this
problem correctly. `apps/server/test/global-postgres.ts` starts a real
PostgreSQL 18.4 from `embedded-postgres`, with bundled binaries, no Docker and no
separate installation. The capability is a `devDependency` away. Meanwhile the
Docker daemon on the founder's machine has failed to start across three separate
phases — it is the same blocker that left the container images unbuilt and the
runbook unwalked.

**Do:**

- Add an embedded-PostgreSQL fallback to `dev:start`, used when nothing listens
  on the dev port and Docker is unavailable or fails. Same major version as
  production and as the test setup — a development environment on a different
  version finds a different version's bugs.
- Keep the precedence explicit and print which path was taken:
  `already running → Docker → embedded → fail with instructions`.
- The data directory must survive a restart, and `dev:stop` must stop it cleanly.
- Do **not** silently switch database engines. The line that says which
  PostgreSQL you are talking to is part of the output.

### TASK A2 — `npm run doctor`

One command that checks the environment and changes nothing:

- Node version against `.nvmrc`, and say what to do if it differs.
- Ports 3000, 4000 and the dev database port: free, or held by *what* (name the
  process, not just "in use").
- `apps/server/.env` present and complete; which keys `env-doctor` generated.
- Disk space for the database directory.
- Whether the master key can decrypt what is in the vault (`key:check`), because
  a tenant with an unreadable secret blocks key rotation.
- Whether migrations are applied and whether any checksum has drifted.

Every failed check prints: **what failed, why it matters, the one command that
fixes it.** That format is already the standard for financial exceptions in this
codebase — problem, cause, action, consequence. Apply it to startup.

### TASK A3 — Every startup failure is a sentence, not a stack trace

Walk `scripts/start-platform.mjs` and `scripts/lib/*` and find every path that
can exit. For each, the user must see a cause and a next step. Known ones to
verify by deliberately triggering them:

1. Port 4000 or 3000 already occupied.
2. Database unreachable, or reachable but with the wrong role.
3. RLS assertion fails — the Control Plane refuses to listen, correctly. The
   message must explain *why that is the platform working, not breaking*.
4. Migration checksum drift. The message was improved in `166febe`; verify it
   still names both escape paths and still warns about customer data.
5. A generated `.env` in an environment where generating is forbidden
   (`NODE_ENV=production` must never invent a secret).
6. The browser-open step failing on a headless machine — must not abort startup.

### TASK A4 — The restart matrix

Startup that works once is not startup that works. Test and fix each cell:

| Scenario | Must result in |
|---|---|
| `dev:start` twice in a row | Second run detects what is up, starts only what is missing |
| `Ctrl+C`, then `dev:start` | Clean restart, no orphaned listener |
| `dev:stop`, then `dev:start` | Clean cold start |
| Kill the API process only | `dev:start` recovers it without touching the database |
| Database stopped underneath a running API | Health endpoint reports it; the API does not crash-loop |
| Two `dev:start` runs at once | The second refuses politely; it does not corrupt state |

### TASK A5 — The clean-clone job in CI (this is the only proof)

Add a CI job that, on a runner with no prior state:

1. Clones the repository into an empty directory.
2. `npm ci`.
3. Runs startup in a non-interactive mode (`--no-open`, and add a `--ci` flag if
   one is needed to bound the wait).
4. Polls `/api/health/deep` until every required component is `ok`.
5. Requests the dashboard's index and asserts it is served.
6. Runs `dev:stop` and asserts nothing is still listening.

**Run it without Docker available**, otherwise it proves the path that already
worked. This job failing is a release blocker.

### TASK A6 — Windows and Linux parity

The founder develops on Windows 11; production is Linux. Both must work. Look
specifically at: path separators in spawned commands, shell quoting, process
termination (a killed parent leaving children alive), and line endings via
`.gitattributes`. Where behaviour genuinely differs, the script must branch
deliberately and say so in a comment.

---

## 4. WORKSTREAM B — FIRST RUN AND FINDABILITY (UI/UX)

**The requirement in one sentence:** a merchant who has never seen this product
lands after registration and, without being told, knows what to do first, does
it, and reaches a working reconciliation — and thereafter finds the day's work in
one place, in under five seconds.

Everything in this workstream is verified from the current code. Confirm each
before you change it; do not take the description on trust.

### TASK B1 — The information architecture is the biggest UX defect

`apps/web/src/App.tsx` defines **fourteen** sidebar entries. The product's job,
per DEC-015, is *exception resolution*. Fourteen equal-weight destinations is a
tool for its builder, not a product for its buyer.

Specific, verified problems:

- **Two entries about connecting things**: "Koppelingen" and "Reconciliatie
  instellen". A new user cannot know which one starts the job.
- **Two entries about the queue**: "Uitzonderingen" and "Goedkeuringen". The code
  comment correctly says exceptions come first per DEC-015 — but the sidebar does
  not explain the difference to someone who does not know the domain model.
- **Duplicate icons.** `IconLink` is used for two entries and `IconCheck` for two
  others. Two destinations that look identical in the sidebar are not
  navigable by shape, only by reading.
- **"Executies"** is the engine's word, not the merchant's.

**Do:** restructure the navigation into a small number of labelled groups —
roughly *the daily work* / *setting up* / *administration* — with the daily work
first and unmissable, a unique icon per destination, and merchant-language
labels. Screens that only an operator needs (system status, the editor, the
templates) belong behind an "advanced" boundary, not next to the queue.

**This is a decision, not a refactor.** Record it as a new `DEC-` in
[decisions.md](decisions.md) with the reasoning. Do not silently rearrange a
product's navigation.

### TASK B2 — A first-run checklist driven by real state

The server already computes this. `GET` on the reconciliation setup status
returns a `nextSteps` array of `{ step, done, detail }`, and
`views/ReconciliationSetup.tsx` consumes it. **The overview screen — the page
every session starts on — does not.**

**Do:** put the checklist on the overview, driven by that same server state, so
that:

- A tenant with nothing set up sees the checklist and nothing else competing
  with it.
- Each step links directly to the screen that completes it.
- Each step says what it is for in one sentence, in merchant language.
- The checklist disappears on its own when every step is done. It is never
  dismissed by a button, because the state is derived, not stored.
- It never guesses. The existing setup screen deliberately fetches the Exact
  divisions, journals and accounts rather than offering a free text field — keep
  that principle everywhere.

Keep the existing test-key warning about Mollie settlements having no test mode
(SRC-034) at the moment of entry, where it already is. A warning in the
documentation is a warning nobody reads.

### TASK B3 — One search that covers the day's work

The daily job is: *"the bookkeeper asks about order 10432 / a payout of
€1.284,60 / last Tuesday."* Today that requires knowing which of fourteen screens
holds the answer.

**Do:** add one search — a keyboard-reachable field on the queue screens, and a
`Ctrl/⌘+K` palette if it costs little on top — that resolves an order reference,
an amount, a date range or an exception code to the exception, the approval and
the underlying transaction.

**Scope guard:** this is in scope because it *is* the day's work. It is not a
licence to build analytics, saved views, or a reporting module. Nobody has asked
for those.

### TASK B4 — Empty states that teach

Most screens already have an `Empty` component and Dutch copy. Audit all of them
against one rule: **an empty state names the next action and links to it.**
"Nog geen executies" is a fact; "Nog geen uitzonderingen — zodra de eerste
uitbetaling binnenkomt, ziet u hier wat niet automatisch matcht" is an
explanation. The difference is whether the reader knows if something is broken.

Distinguish three states that currently look alike: **empty because nothing has
happened yet**, **empty because it is not set up**, and **empty because a filter
excludes everything**. Only the middle one should offer a setup link; the last
one should offer to clear the filter.

### TASK B5 — Errors the reader can act on

The finance layer already states problem, cause, action and consequence for every
exception. That standard exists in the codebase and stops at the domain boundary.

**Do:** apply it to the UI. Every failure a user can see — a failed connection
test, a rejected form, an expired session, a lost network, a 500 — says what
happened, why, what to do, and what it means for their money. Never surface a
raw HTTP status or an exception message. Never show a toast that disappears
before it can be read for anything the user must act on.

### TASK B6 — The accessibility floor

Verified defects in `apps/web/src/styles.css`, all currently at zero occurrences:

- **No `:focus-visible` styling anywhere.** Keyboard users cannot see where they
  are. This is the single worst finding in the file.
- **No `prefers-reduced-motion` handling**, while the layout animates blurred
  background orbs and transitions.
- **`--faint` (`#5a5a62`) carries text** — `.stat-hint`, `.field-hint`,
  `input::placeholder`, `.brand-sub` and ten more rules, at 10.5–12px. Against
  `--bg` (`#0a0a0b`) that computes to roughly **2.9:1**, well under the 4.5:1
  that WCAG 2.1 AA requires for body text. Re-compute it yourself and fix the
  token rather than the fourteen call sites. (`--muted` and `--muted-2` compute
  to roughly 7.7:1 and 5.9:1 and are fine — do not "fix" those.)

**Also required, and cheap:**

- Visible focus order that follows reading order; a skip link to the main region.
- Every input has a label; every error is tied to its input with
  `aria-describedby`, not only colour.
- Toasts announce through a live region.
- Dialogs trap focus, close on `Escape`, and return focus where it came from.
- The whole approve/reject flow is completable without a mouse. That is the
  screen a bookkeeper uses fifty times a day.

**Evidence required:** an automated pass (axe or equivalent) with zero
serious/critical violations on the login, overview, exception and approval
screens, plus a recorded manual keyboard walk of the approval flow. Automated
tools miss most of what matters here; the manual walk is the real check.

### TASK B7 — The dashboard must fail visibly, not blankly

There is **no error boundary anywhere** in `apps/web/src` — no `ErrorBoundary`,
no `componentDidCatch`. One render error anywhere gives a white page with no
message and no way back.

**Do:**

- A top-level error boundary and a per-view boundary: a broken screen must not
  take the shell down. Show what failed, offer reload, and report it to Sentry
  when Sentry is configured.
- Handle **lazy-chunk load failure**. Twelve views are `lazy`-loaded; after a
  deploy, an open session requests a chunk that no longer exists and currently
  gets the raw Suspense failure. Detect it and offer a reload, worded as "er is
  een nieuwe versie", not as an error.
- Decide what a session does when the API is unreachable: a global offline state,
  not fourteen independently spinning screens.

### TASK B8 — Perceived speed on the screens that matter

- Lists get skeletons shaped like their content, not a centred spinner.
- Approving is optimistic with a real rollback on failure — but **only in the
  UI**. The server revalidates after approval; never let an optimistic UI imply a
  financial fact that has not been confirmed.
- Nothing that takes longer than a second is left without feedback.
- Keep the first chunk small. Splitting was done deliberately (see the comment in
  `App.tsx`); measure with `npm run build:web` before and after, and do not undo
  it by importing a lazy view eagerly.

### TASK B9 — One voice, in Dutch

A copy pass over every customer-facing string:

- One form of address throughout (the existing copy uses **u** — keep it).
- No internal vocabulary in the interface: not "tenant", not "executie", not
  "idempotentie", not "canoniek". Say what the merchant would say.
- Dates, times and amounts in Dutch conventions everywhere:
  `€ 1.284,60`, `19 aug 2026`. Amounts are integer minor units in the domain;
  formatting happens once, in one helper, never ad hoc.
- Buttons name their action ("Uitzondering goedkeuren"), not "OK".

### TASK B10 — Self-host the fonts

`apps/web/index.html` loads Inter and JetBrains Mono from `fonts.googleapis.com`,
with a preconnect to `fonts.gstatic.com`. Three consequences: the dashboard makes
a third-party request on every load for a logged-in Dutch financial application;
it renders differently offline or behind a strict network; and it adds a
render-blocking round trip.

**Do:** vendor the two families locally with `font-display: swap`, and remove
both preconnects. Keep the fallback stacks that are already there.

**If you want to state the privacy or GDPR position on this, cite a source
(`SRC-`) or mark it unverified.** Do not assert a legal conclusion in a comment
or a document without one — `AGENTS.md` rule 4.

### TASK B11 — Widths that are actually used

Verify and fix the queue, exception detail and setup screens at 1280×800 (a
laptop) and 1024 (a tablet held by someone standing in a warehouse). Tables must
not require horizontal scrolling of the page; they scroll inside their own
container. A phone is **not** in scope — nobody approves financial exceptions on
a phone, and pretending otherwise costs a week.

### TASK B12 — Evidence, not assertions

For every UI change, capture before/after screenshots of the affected screen at
one width, and store the accessibility report. A UI claim without a picture is
the same class of statement as a test count nobody measured.

---

## 5. WORKSTREAM C — THE FUNCTIONALITY A REAL CUSTOMER NEEDS

### TASK C1 — Decide the sales-channel question before writing connector code

The Shopify connector is absent and MED-07 / OQ-P0-004 (public app versus custom
app per merchant) is unanswered. That decision changes the review burden, the
timeline and the go-to-market.

**Two legitimate paths. Pick one, in writing, as a `DEC-`:**

1. **Custom app for the pilot.** No Shopify review, no listing, manual install,
   fastest route to a live run. Correct if the goal is one supervised
   reconciliation this month.
2. **Public app.** Required for self-service distribution later; carries review
   and ongoing compliance.

**Then check whether the pilot needs Shopify at all.** The chain is Mollie
settlement → Exact booking; the sales channel is a pluggable dimension by DEC-014
and an `Order` is optional throughout the canonical model. If a Mollie↔Exact
reconciliation is already sellable to the pilot merchant, that is a smaller
first live run and it does not block on a Shopify review. **Say which you chose
and why.** Do not build a connector because it is on a list.

Whatever you build: connectors return canonical objects, contract tests use
realistic fixtures **including partial refunds, cross-period settlements,
chargebacks and duplicate webhooks**, and the rate limit and API version go into
[shopify.md](../05_integrations/shopify.md).

### TASK C2 — The Exact Online rate budget is the real ceiling

Exact allows **60 calls/minute and 5,000/day per administration** (SRC-007). A
full year of history for a modest webshop exceeds the daily cap for two weeks
before any live traffic. This is HIGH-03 and it is a product constraint, not an
implementation detail.

**Do:**

- Track spend per administration per day, with headroom reserved for live
  traffic. Refuse to start a backfill that would starve the live path.
- Backfill is resumable and cursor-based; the cursor advances **only after**
  processing is durably stored.
- Surface it in the UI honestly: "we importeren 12 maanden historie in de eerste
  twee weken" with visible progress. Do not promise ten minutes to value for a
  full historical reconciliation — it is not achievable and the customer will
  discover that on day two.
- Read the `RateLimit` headers Mollie returns rather than hardcoding; its buckets
  are shared across all of a merchant's integrations, so you are not alone in
  them.

### TASK C3 — The live run is the phase's centre of gravity

[first_end_to_end_run.md](../04_testing/first_end_to_end_run.md) already holds the
assertion checklist, and `npm run finance:preflight` already verifies connector
health, live keys, settings and that supervised mode holds.

**Do:** run it, supervised, against real credentials, and write down what
happened — including anything that behaved differently from its documentation.
Mollie's Settlements API has no test mode (SRC-034), so this is the only way that
particular claim ever gets closed.

**Until this is done, nothing else in this phase may be described as
production-ready.** Not the deployment, not the UI, not the tests.

### TASK C4 — Billing must be correct before the first invoice, not after

- `STROOMLIJN_STRIPE_USAGE_MODE` distinguishes Billing Meters from the older
  usage records. Verify which one the actual Stripe account uses **before** the
  first billing month. Wrong choice = usage silently not counted.
- The billing seed still expresses the retired model (per included executions),
  while the current pricing hypothesis is priced per **order**. These are
  different quantities and the code cannot express the new one.
  **Do not "fix" the seed by hardcoding the new numbers** — that replaces one
  untested guess with another. Prices live in exactly one document
  ([pricing_strategy.md](../02_strategy/pricing_strategy.md)); make the code read
  a plan definition rather than restate a price, and leave the values to the
  founder's pricing test.
- Bill from `usage_daily` (frozen), never from `executions` (mutates).

### TASK C5 — Mail that arrives

Password reset, invitations, verification and alerts are all mail-dependent, and
mail is optional in configuration by design. For a pilot it stops being optional.
Configure a real sender, set SPF, DKIM and DMARC on the sending domain, and prove
delivery to at least a Gmail and a Microsoft 365 inbox — not to a catcher.
Password-reset mail that lands in spam is indistinguishable, to the customer,
from a broken product.

### TASK C6 — The obligations that ship with the product

A pilot merchant's data is personal data and their bookkeeping is their record.
Before a customer logs in, the following must exist and be reachable from the UI:

- A processor agreement the founder can sign, and a processing register.
- A stated retention period, and the ability to **export** and **delete** a
  tenant's data on request.
- A privacy statement that matches what the software actually does.

`AGENTS.md` forbids stating a legal deadline or conclusion without a source. Draft
the artefacts; mark every legal claim as requiring review; do not write "AVG
geregeld" anywhere.

### TASK C7 — The maintenance jobs someone has to actually schedule

Two functions exist and are tested but are documented as *"still needs to be
scheduled"*: audit-log purging (`purge_expired_audit_log()`) and approval
expiry (`expire_stale_approvals()`).

**Do:** schedule them, prove they ran, and add a health signal that goes red when
either has not run within its window. An unscheduled retention policy is not a
retention policy; a purge job nobody watches fails silently for a year.

---

## 6. WORKSTREAM D — A DEPLOYMENT SOMEONE HAS ACTUALLY DONE

### TASK D1 — Walk the runbook literally, on a clean host

Phase 7 recorded plainly that
[implementation.md](../08_operations/implementation.md) **has never been
followed** and should not be trusted for a first deployment.

**Do:** follow it literally, from an empty machine, typing only what it says.
Every place it fails, is ambiguous, or assumes something already present is a
defect **in the runbook** — record it and fix the document, don't route around
it. The output is a runbook a stranger can follow.

### TASK D2 — Build the images

The container images have never been built locally; the CI job that builds them
is the first real build. Build both, start both, and prove the API answers and
the dashboard is served from the built image, not from a dev server. If Docker
still will not start on the founder's machine, do it in CI and say that is where
it was done.

### TASK D3 — The address the product lives at

`app.stroomlijn.ai` has no DNS record. Until it does, the registration buttons on
the marketing site lead nowhere, and the marketing site itself is not deployed.

**Do:** record the deployment target, the DNS records, and the TLS setup as a
checklist in the runbook. Never point a portal link at `http://` as an interim
measure — mixed content from an HTTPS portal. And when the domain changes, the
OAuth redirect URIs at Mollie and Exact change with it; that pair has broken
before.

### TASK D4 — Restore, do not merely back up

Encrypted backups with PITR exist, with `backup`, `backup:restore` and
`backup:keygen`.

**A backup you have never restored is not a backup.** Do a real restore drill
into a scratch database, verify a known row survives, verify RLS still holds on
the restored copy, and **record how long it took**. That number is the recovery
time you can honestly promise, and it belongs in the SLA document rather than a
figure someone hoped for.

### TASK D5 — Observability sized for one person

Prometheus rules and a Grafana dashboard exist. For a solo founder the question
is narrower: **what wakes you up, and what can wait until morning?**

Wake-up conditions, at most a handful: the queue is not draining; dead-lettered
jobs appeared; a financial write failed; RLS assertion failed; the API is down;
a backup did not run.

Everything else is a dashboard. An alert that fires weekly and is ignored is
worse than no alert — it trains the only responder to ignore the channel.

### TASK D6 — Rollback, rehearsed

One documented command to go back to the previous release, and evidence you have
run it. Migrations must be forward-compatible so a rollback of code does not
require a rollback of schema — expand → migrate → backfill → switch → contract,
never one locking migration on financial records.

### TASK D7 — Secrets in production

Say where `STROOMLIJN_MASTER_KEY`, the JWT secret and the connector credentials
live in production, who can read them, and how they rotate. Rehearse a rotation
with `key:rotate` and confirm `key:coverage` afterwards. Note the known trap: a
tenant holding a secret encrypted under a master key that no longer exists blocks
rotation entirely — `key:check` reports it, and `scripts/clean-test-tenants.mjs`
exists precisely because leftover test tenants cause it.

---

## 7. WORKSTREAM E — THE SAFETY NET

### TASK E1 — Journey tests over coverage numbers

There are **five** web test files against **eighteen** view modules. Do not chase
a coverage percentage; cover the journeys whose failure costs money or a
customer:

1. Register → verify → land on the overview → see the first-run checklist.
2. Connect Mollie and Exact → complete setup → checklist empties.
3. A settlement arrives → an exception appears → open it → approve → the action
   executes and is auditable.
4. Reject an exception → nothing is written externally.
5. Session expiry mid-approval → re-authenticate → return to the same exception,
   which is **revalidated** rather than replayed.

The existing harness stubs `fetch` rather than replacing the API layer — keep
that, it is the reason these tests mean something.

### TASK E2 — A smoke test that runs against a deployed environment

Read-only, non-destructive, runnable against staging or production on demand and
after every deploy: health deep, login, load the queue, verify a known-good
tenant sees exactly its own rows. This is also the cross-tenant isolation check
in an environment where it actually matters.

### TASK E3 — What must never be weakened

Cross-tenant isolation tests are a release gate. Never skip a test to make CI
green; if a test is wrong, fix it deliberately and say so in the commit. Never
disable RLS, not even temporarily for a test. Financial logic keeps its golden
tests: input → expected match → expected exception → expected action → expected
ledger effect.

---

## 8. RELEASE GATES

Production-ready is the conjunction of these. Each is closed by evidence that can
be re-run, not by an opinion. Record the evidence in the phase report.

| # | Gate | Evidence |
|---|---|---|
| G1 | A clean clone starts without Docker | The CI clean-clone job, green |
| G2 | The restart matrix passes | Each cell exercised and recorded |
| G3 | Every startup failure names cause and fix | Each path deliberately triggered |
| G4 | A new tenant reaches a working setup unaided | Recorded walkthrough by someone who did not build it |
| G5 | Approve/reject is completable by keyboard alone | Manual walk, recorded |
| G6 | No serious/critical accessibility violations on the five core screens | Automated report |
| G7 | Contrast passes AA on all text tokens | Computed ratios per token |
| G8 | A render error does not blank the app | Error injected, boundary shown |
| G9 | The sales-channel decision is recorded | A `DEC-` in `decisions.md` |
| G10 | Rate budget cannot starve live traffic | Test with the daily cap simulated |
| G11 | **One supervised live run completed** | The checklist in `first_end_to_end_run.md`, filled in |
| G12 | Stripe usage mode verified against the real account | Screenshot or API response |
| G13 | Transactional mail delivers to two major providers | Received, headers checked |
| G14 | Retention and expiry jobs are scheduled and observed | Health signal green after a run |
| G15 | The runbook has been walked on a clean host | Diff of the corrections made |
| G16 | Images build and serve | Built artefact, request answered |
| G17 | A restore has been performed and timed | Restored database, elapsed time |
| G18 | Rollback rehearsed | Command run, service recovered |
| G19 | Alerts fire only for wake-up conditions | Rule list plus one deliberate trigger |
| G20 | Journey tests and the deployed smoke test pass | Suites green |

**If a gate cannot be closed, say so in the report and say why.** An honest
open gate is a plan. A closed gate with no evidence is the failure mode
`AGENTS.md` exists to prevent.

---

## 9. WHAT NOT TO DO

- **Do not extend the frozen platform.** No new connectors beyond the one C1
  decides on. No editor improvements. No template work.
- **Do not redesign.** Fix the named defects in the existing design system.
- **Do not rewrite the security foundations.** RLS with a non-owner role, the
  token vault, refresh-token rotation with reuse detection and the raw-bytes
  webhook ingress are the best things in this repository. Improving them is not
  on this list.
- **Do not add a second engine**, and do not add a dependency that reintroduces
  the removed one or a restrictive licence. `npm run licence:audit` decides.
- **Do not build**: analytics dashboards, a mobile app, SSO,
  internationalisation, a chatbot, an agent marketplace, e-invoicing.
- **Do not let an LLM decide a financial fact.** Classify, summarise, explain —
  never the amount, never the booking, never the permission.
- **Do not restate a price, a test count or a rate limit** outside its canonical
  document. `npm run docs:check` enforces the first two.
- **Do not invent a number to finish a sentence.** Write "unknown".

---

## 10. HOW TO WORK

For every change, the loop from `AGENTS.md`: read the canonical docs → define the
domain behaviour → **define the security implications** → **define the failure
modes** → implement → unit tests → integration tests → logging and metrics →
**update the canonical document** → add a changelog line → run the tests → report
exactly what changed. Steps three, four and nine are the ones that get skipped.

- **Commit in small, reversible steps**, each with a message that says why, in
  the style already in the history. One workstream task per commit where
  possible.
- **Never commit a `.env` or a filled key.** CI fails the build; do not work
  around it.
- **Run `npm test`, `npm run typecheck`, `npm run docs:check` and
  `npm run licence:audit` before declaring anything done.**
- **Do not add a git hook** without asking the founder.
- **Stop and ask** when: a change would contradict a `DEC-`, a requirement
  conflicts with a security rule, an external API behaves differently from its
  documentation, you are about to delete something that works, a financial
  calculation is ambiguous, or the task implies scope beyond the wedge.

---

## 11. DELIVERABLES

1. **Code**, in reviewable commits, satisfying as many gates in §8 as honestly
   possible.
2. **`docs/00_meta/phase8_final_report.md`** — the gate table with evidence per
   row, what was **not** done and why, every place a runbook or document turned
   out to be wrong, and every claim you could not verify from inside this
   repository.
3. **Updates to [current_state.md](current_state.md)** — it is the entry point
   and it must describe what is now true, including the parts that are still not.
4. **Changelog lines** in [changelog.md](changelog.md).
5. **New `DEC-` entries** for at least: the navigation restructure (B1) and the
   sales-channel decision (C1).
6. **Screenshots and the accessibility report** for the UI work.

---

## 12. THE SENTENCE TO CHECK YOUR WORK AGAINST

At the end of this phase, one of these two sentences will be true. Write down
which one, and do not soften it:

> *"A merchant can be onboarded onto this platform today, and here is the
> evidence for each step of that claim."*

> *"A merchant cannot yet be onboarded, because of X, Y and Z — and here is
> what each would cost to close."*

The second sentence is a perfectly good outcome. The first one, written without
the evidence, is the only genuinely bad one.
