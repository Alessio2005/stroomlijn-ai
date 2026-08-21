---
title: Phase 8 Final Report — Production Readiness, part 1
status: active
owner: engineering
last_updated: 2026-08-21
---

# Phase 8 — what was done, what was not, and what it proves

Brief: [MASTER_PROMPT_PHASE_8.md](MASTER_PROMPT_PHASE_8.md). This report covers
**Workstream A (startup)** and most of **Workstream B (first run and
findability)**. Workstreams C, D and E were **not attempted**; §6 says why, and
what each would need.

Everything below was executed and observed on 2026-08-19 on the founder's Windows
11 machine. Where something was verified in a browser or a terminal, the
observation is quoted rather than summarised.

---

## 1. The headline

**The platform could not be started on the machine it is developed on, and that
had nothing to do with the platform.**

`scripts/start-platform.mjs` required either something already listening on the
database port or a working container runtime. Probed at the start of this phase:

```
--- docker:  /c/Users/algul/AppData/Local/Programs/DockerDesktop/resources/bin/docker
             docker NIET beschikbaar/niet draaiend
--- poorten: 3000 vrij · 4000 vrij · 5433 vrij
```

The binary is on the path and the daemon does not answer — the same blocker that
left the container images unbuilt in Phase 6 and the runbook unwalked in Phase 7.
`commandExists('docker')` returned true, the script proceeded, and
`docker compose up -d` failed.

It now starts. Verified end to end, from a cold machine state:

```
[2] PostgreSQL starten
    · geen werkende containerruntime — ik gebruik de meegeleverde PostgreSQL
    · cluster aanmaken (eenmalig, ongeveer een halve minuut)
    ✓ PostgreSQL luistert op 127.0.0.1:5433 (meegeleverd cluster in .dev-database/)
[3] Database van het Control Plane voorbereiden
      ✓ eigenaarsrol stroomlijn aangemaakt
      ✓ applicatierol stroomlijn_cp aangemaakt
      ✓ database stroomlijn_control aangemaakt (eigenaar stroomlijn)
      → 001 … 011                          ✓ 11 migratie(s) toegepast
      ✓ row level security is actief op de applicatierol
[4] ✓ luistert op http://127.0.0.1:4000
[5] ✓ luistert op http://localhost:3000
[6] ✓ database, row level security en de executiemotor zijn in orde
```

---

## 2. Workstream A — startup

### A1 · The bundled database

The capability already existed and was used in exactly one place:
`apps/server/test/global-postgres.ts` starts a real PostgreSQL 18.4 from
`embedded-postgres`, with bundled binaries and no container. `dev:start` now uses
the same source through `scripts/lib/postgres.mjs`.

Order of preference, printed on every run: **already running → container runtime
→ bundled cluster → fail with instructions.**

Two decisions inside that are not obvious:

- **`pg_ctl` is driven directly rather than through the `EmbeddedPostgres`
  class.** That class registers an exit hook that stops the cluster when the
  importing process exits. Correct for a test run; wrong here, because the
  database is meant to survive `Ctrl+C` on the start script — which is the
  contract `dev:stop` exists to fulfil.
- **The configuration decides the password, not the database.** A fresh cluster
  is created with the password `apps/server/.env` already names. The reverse
  produces `password authentication failed` next to a perfectly good `.env` — a
  failure that costs an hour because it presents as something else. The container
  path now gets the same password passed through.

### A2 · A blocker this exposed, which was never about Docker

`bootstrap()` in `apps/server/src/db/cli.ts` stated in its own docblock that it
creates *"de database, de eigenaarsrol en — cruciaal — de aparte applicatierol"*.
It created the database and the application role. **It never created the owner
role.**

Consequence: any genuinely fresh database — a new container volume, a new
cluster, a new server — failed on `role "stroomlijn" does not exist`. CI worked
around it with a `psql` step; the test harness worked around it in TypeScript;
`README.md` documented the gap as intended behaviour. Nothing fixed it, so a
first deployment would have hit it too.

It is now created where the docblock always said it was, `NOSUPERUSER
NOBYPASSRLS NOCREATEROLE`. The owner does not need to bypass RLS — it owns the
tables, so policies do not apply to it anyway — and formally holding that right
would weaken the only remaining check on a misconfigured application role.

### A3 · `npm run doctor`

Reports and changes nothing. Real output on this machine:

```
[1] Node       ! Node v24.18.0, terwijl .nvmrc 22 noemt.
[2] Afhankelijkheden  ✓ meegeleverde PostgreSQL beschikbaar (win32-x64)
[3] Configuratie      ✓ apps/server/.env compleet (21 sleutels)
[4] Poorten           · 3000/4000/5433 bezet — het platform draait al
[5] Containerruntime  · het commando bestaat maar de dienst antwoordt niet — geen blokkade meer
[6] Database          ✓ verbonden; 11 migratie(s) toegepast
[7] Schijfruimte      ! 7.4 GB vrij — krap
```

Every failure prints cause and the command that fixes it — the same shape the
financial exceptions use. Exit code 1 when something blocks.

The disk warning is real and worth acting on independently: the drive holding the
repository is at 97%.

### A4 · The restart matrix

Each cell was executed, not reasoned about.

| Scenario | Result |
|---|---|
| `dev:start` twice in a row | Detects API, dashboard and database; exits with *"Alles draaide al; dit venster kan dicht"* |
| `dev:stop` | Stops both processes and the cluster; ports 3000, 4000 and 5433 all free afterwards |
| `dev:stop` → `dev:start` | Cold start in ~20 s, no `initdb`, migrations already applied, data preserved |
| Kill the API process only | `dev:start` restarts it and reports the dashboard as already running |
| Database stopped under a running API | `/api/health/deep` returns **503** with per-component detail; the API keeps listening and does not crash-loop |

**Not executed:** `Ctrl+C` followed by a restart (needs an interactive terminal),
and two simultaneous `dev:start` runs. Both remain unverified.

### A5 · `--no-container`, and the CI job that uses it

A GitHub runner always has a container runtime, so a clean-clone job without a
flag would test the path that already worked. `npm run dev:start -- --no-container`
forces the bundled path.

The new `schone-kloon` job clones into an empty directory, `npm ci`, starts with
`--no-open --no-container`, requires every required health component `ok` **and**
the dashboard to serve a page, then requires `dev:stop` to leave nothing
listening. The start log is kept as an artifact.

**It has not run yet.** The YAML parses and the job is registered; the first real
execution is on the next push. Until then this is an untested check, and it is
listed as such in §5.

### A6 · Not done

Linux/Windows parity was not separately reviewed. The startup path was exercised
on Windows only; the CI job will be the first Linux run.

---

## 3. Workstream B — first run and findability

### What a new tenant actually saw

Registered `Fase 8 Testwinkel` against the running platform and read the page.
Before any change, the first screen after login was: four statistics reading
`€ 0,00`, `0`, `0 van 0`, `alles liep door`; fourteen equally weighted menu
entries; *"2 van de 7 koppelingen actief"*; and *"Het platform handelt op dit
moment alles zelfstandig af."*

Nowhere did it say *connect Mollie and Exact*. The server had computed exactly
that list all along — `nextSteps` in `/api/reconciliation/setup` — and only the
screen you find once you already know it exists was showing it.

### What changed

**Aan de slag** on the overview, from that same server state. Six steps (the five
the server returns plus *Synchronisatie aanzetten*, because `sync_enabled`
defaults to false per tenant and a checklist reading 5/5 next to a product that
does nothing is worse than no checklist). Only the first incomplete step carries
a button. It is derived, so it disappears on its own and cannot be dismissed by
accident. It renders nothing at all when the server refuses the route — a viewer
without `credentials:read` gets silence, not an error about a screen they may not
open.

**Navigation grouped** into *Dagelijks werk* · *Inrichten* · *Beheer*
([DEC-019](decisions.md#dec-019)). Two new icons, because `IconLink` and
`IconCheck` were each used twice and two destinations that look identical cannot
be found by shape. *Executies* is labelled **Verwerkingen**; the route is
unchanged.

### Three things that were quietly wrong

1. **"2 van de 7 koppelingen actief"** in an environment where nothing was
   connected. KVK and VIES are `kind: 'platform'` — Stroomlijn supplies that
   access and the customer does nothing — so they always read as connected. The
   counter now counts only what the customer connects. It reads *"0 van de 5"*.
2. **"Het platform handelt op dit moment alles zelfstandig af."** Nothing was
   being handled, and the sentence implies autonomous booking, which
   [DEC-018](decisions.md#dec-018) explicitly forbids.
3. **`bootstrap` printed the application role's password** even when the password
   came from the environment, sending it to the terminal history, the start log
   and every CI run. It now prints it only when it generated it, which is the one
   case where the value would otherwise be lost.

### Accessibility

Three gaps, each at zero occurrences beforehand.

| Gap | Before | After |
|---|---|---|
| Visible keyboard focus | none anywhere in `styles.css` | `:focus-visible` ring; measured live after `Tab`: `solid 2px rgb(207,207,214)`, offset 2px |
| `prefers-reduced-motion` | not handled | animations reduced, background orbs hidden |
| `--faint` text contrast | `#5a5a62` ≈ **2.9:1** on 11px hints, field hints and placeholders | `#8a8a94`, **measured 5.79:1 in the running page** |

`--muted` (~7.7:1) and `--muted-2` (~5.9:1) were already compliant and were left
alone.

### Resilience

There was **no error boundary anywhere** in `apps/web/src`. One render error gave
a blank page with no message and no way back — the worst possible outcome in an
application where someone approves money and cannot tell whether their action
landed.

There is one per screen now, placed *inside* the shell so the menu, header and
sign-out survive a broken view. It distinguishes a genuine fault (states what
broke, what it means for the customer's data, offers retry) from a stale lazy
chunk after a deploy (says a new version exists and offers a reload). Twelve
views are lazily loaded, so the second case is not hypothetical.

---

## 4. Evidence

Measured after the work, on 2026-08-19:

| Check | Result |
|---|---|
| `npm test` | **996 passing / 54 files / 0 skipped** (was 985 / 52) |
| `npm run typecheck` | clean, 5 workspaces |
| `npm run docs:check` | no untruths found |
| `npm run licence:audit` | no restrictive licences |
| Deep health, all four components | `ok` |

The eleven new tests are the two things a claim was made about: the checklist
(one action at a time, correct step, progress, disappears when done, silent when
refused) and the error boundary (fault versus stale chunk, retry, healthy screen
untouched).

---

## 5. Gates from the brief

| # | Gate | State |
|---|---|---|
| G1 | Clean clone starts without a container runtime | **Locally proven**; the CI job exists but has not run |
| G2 | Restart matrix | **5 of 7 cells executed and passing**; `Ctrl+C` and concurrent starts not tested |
| G3 | Every startup failure names cause and fix | **Partly.** The database, `.env` and port paths do. Not every exit path was deliberately triggered |
| G4 | A new tenant reaches a working setup unaided | **Not closed.** The checklist exists and was verified in the browser; nobody who did not build it has walked it |
| G5 | Approve/reject completable by keyboard alone | **Not closed.** Focus is visible and the nav is traversable; the approval flow has no rows to traverse until a live run produces exceptions |
| G6 | No serious/critical accessibility violations | **Not closed.** No automated axe pass was run |
| G7 | Contrast passes AA on all text tokens | **Closed for the failing token**, measured at 5.79:1. Not every token pair was enumerated |
| G8 | A render error does not blank the app | **Closed**, with tests |
| G9–G20 | Workstreams C and D | **Not attempted** |

---

## 6. What was not done, and why

**Workstream C (the missing product path) was not attempted.** The sales-channel
decision (DEC-009) is the founder's, not engineering's, and the live run needs
real Mollie and Exact credentials that do not exist in this environment.
Everything downstream — the Exact rate budget, the Stripe usage mode, mail
deliverability — either depends on that decision or on an account only the
founder can reach.

**Workstream D (deployment) was not attempted.** There is no server, no DNS for
`app.stroomlijn.ai`, and the container runtime on this machine does not start.
Walking [implementation.md](../08_operations/implementation.md) needs a clean
host. This remains, as Phase 7 recorded, **a runbook nobody has walked**.

**Fonts still load from a third-party CDN.** `apps/web/index.html` fetches Inter
and JetBrains Mono from Google's servers on every load of a logged-in financial
dashboard. Self-hosting means downloading and committing font binaries, which is
a deliberate decision about what enters the repository — the founder's call, not
a change to make quietly mid-task. The work is small once decided.

**Two UI items from the brief were skipped:** the search across the queue (B3) and
skeleton loading states (B8). Both are improvements to screens that no customer
has ever loaded with real data in them; doing them before the live run would be
designing against imagined content.

---

## 7. The sentence this phase has to answer

> *"A merchant cannot yet be onboarded, because there is no production
> environment, no sales-channel decision, and no transaction has ever been
> processed — but the platform now starts reliably on a machine with nothing
> installed but Node, and a new tenant who logs in is told what to do first."*

That is the honest version. The first half is unchanged from Phase 7 and will
stay that way until someone runs [first_end_to_end_run.md](../04_testing/first_end_to_end_run.md)
with real credentials.

---

## 8. Reproducing this

```bash
npm run doctor
```

```bash
npm run dev:start -- --no-container
```

```bash
npm test && npm run typecheck && npm run docs:check && npm run licence:audit
```
