# MASTER PROMPT — PHASE 6: LICENCE LIBERATION, VALIDATION CORPUS & PRODUCTION READINESS

> **Format note.** This prompt is written in English to match `AGENTS.md`, `/docs/**`
> and the existing master prompts. **Code comments and all customer-facing UI text
> stay Dutch** — that is the repository convention and rule 8 of `AGENTS.md`.
> Do not "translate" the codebase.

---

## ROLE

Act simultaneously as:

- **Principal Backend Architect** — owns the engine port, the domain core and the migration path.
- **Open-Source Licence Compliance Engineer** — owns the "can we legally sell this" question.
- **QA / Validation Engineer** — owns the fixture corpus and the proof that reconciliation is correct.
- **Technical Writer** — owns `/docs` and the promise that documentation never lies about the code.
- **Product Engineer** — owns the rule that every screen states *the problem* and *the action*.

You are working on **Stroomlijn AI**. Read `AGENTS.md` first, then
`/docs/00_meta/current_state.md`, `/docs/00_meta/decisions.md`,
`/docs/00_meta/adr_n8n_retention.md`, and
`/docs/04_testing/first_end_to_end_run.md`. Those are the ground truth. This
prompt supersedes `adr_n8n_retention.md` and you will rewrite it.

---

## 0. VERIFIED STARTING STATE — DO NOT RE-DERIVE THIS

Everything in this section was measured on **2026-08-15**, not assumed. Trust it,
but re-verify anything you are about to change.

### 0.1 Test and build baseline

| Fact | Value |
|---|---|
| Tests | **733 passing / 45 files / 0 skipped** (716 server + 17 web) |
| Engine under test | Real **PostgreSQL 18.4**, app connects as non-superuser `stroomlijn_cp`, RLS genuinely enforced |
| Typecheck | Clean across all 5 workspaces |
| `npm run build:web` | Succeeds |
| `docker compose config` | Valid, `NODE_ENV=production` passes through |
| HEAD | `8a391de` — *"feat(finance): complete Phase 5.2 reconciliation engine, exception bridge, and production readiness hardening"* |

**Phase 5.3 already landed** and changed things this prompt depends on:
`STROOMLIJN_N8N_API_KEY` is already **optional**; `health.ts` already reports
`ComponentStatus = 'ok' | 'failing' | 'not_configured'`; `embedded-postgres@18.4.0-beta.17`
is a declared devDependency and `apps/server/test/global-postgres.ts` boots a
cluster when no database is configured. **Do not redo any of that.**

### 0.2 The licence position — measured, not guessed

**A full licence scan of every installed npm package returned:**

```
232 MIT · 19 ISC · 18 Apache-2.0 · 8 BSD-3-Clause · 3 BSD-2-Clause · 1 MIT-0 · 1 CC-BY-4.0
Non-permissive / commercial / copyleft packages: ZERO
```

**The npm dependency tree is already completely clean.** The licence exposure is
*entirely* outside npm. There are exactly three items, and they are not equally urgent:

| # | Item | Licence | Reality | Verdict |
|---|---|---|---|---|
| 1 | **n8n** (pinned `n8n@2.33.4`, in `vendor/n8n`, run as an external process) | **Sustainable Use Licence** | Verified against n8n's `LICENSE.md`: use is limited to *"your own internal business purposes or non-commercial or personal use"*, and you may *"distribute the software or provide it to others only if you do so free of charge for non-commercial purposes."* **Providing n8n functionality to paying customers is prohibited without a commercial licence.** | **REMOVE COMPLETELY** |
| 2 | **Redis** | Redis 7.4+ = RSALv2/SSPL (not OSI-approved); Redis 8+ = AGPLv3 optional; **Valkey** = BSD-3 | **Redis is referenced in exactly one place in the entire codebase: a raw RESP health-ping in `health.ts`.** There is no Redis client library, no queue usage, and **no Redis service in `docker-compose.yml`.** It exists only because *n8n* needed a queue. The PostgreSQL `SKIP LOCKED` queue (migration 009) already does the real work. | **REMOVE ENTIRELY** (falls out with n8n) |
| 3 | Sentry / Postmark / Stripe | SDKs are MIT; the *services* are commercial SaaS | `@sentry/node` is MIT. Postmark and Stripe are reached through **hand-written HTTP clients**, not SDKs. These are **operating costs and vendor choices, not licence restrictions.** | **MAKE OPTIONAL + SELF-HOSTABLE** — do not delete |

> **Interpretation you must apply.** "Free of paid licences" means three different
> things and you will treat them differently:
> **(A) Restrictive software licences that forbid commercial resale → delete completely (n8n).**
> **(B) Licence-ambiguous infrastructure we do not actually use → delete (Redis).**
> **(C) Optional commercial SaaS reached over plain HTTP → keep the integration, remove the *dependency*: the product must boot, run and be sellable with all of them absent.**
> **(D) Mollie and Exact Online are NOT in scope.** They are the customer's own
> accounts and the entire reason the product exists. Never remove them.

### 0.3 The n8n footprint — 46 files

`grep -rl "n8n\|N8n\|N8N"` across `apps/`, `packages/`, `infra/`, `scripts/`
returns **46 files**. The load-bearing ones:

```
apps/server/src/n8n/client.ts              338 lines   DELETE
apps/server/src/engine/n8nEngine.ts         98 lines   DELETE
scripts/n8n-apikey.mjs                      98 lines   DELETE
infra/n8n/                                  whole dir  DELETE (Dockerfile, compose, PS1 scripts, loadgen)
vendor/n8n/                                 whole dir  DELETE (gitignored — never was in git)
apps/server/src/engine/index.ts             Engines.for() falls back to n8n
apps/server/src/config.ts                   4 config values
apps/server/src/services.ts                 constructs N8nClient
apps/server/src/index.ts                    startup probe
apps/server/src/health.ts                   engine component
infra/db/migrations/002_workflow_engine.sql FROZEN — engine DEFAULT 'n8n' + CHECK(engine IN ('n8n','stroomlijn'))
```

Plus 6 server test files (`engine`, `rls`, `platform`, `billing`, `oauth`, `setup`),
3 web files (`api.ts`, `Executions.tsx`, `SystemStatus.tsx`, `FlowNode.tsx`), and
`scripts/start-platform.mjs` / `stop-platform.mjs` / `lib/env-doctor.mjs`.

### 0.4 The validation blocker

**Verified against `https://docs.mollie.com/reference/testing`:** *"all API endpoints
which are related to business operations do not support test mode."* The
**Settlements API and Balances API do not exist in test mode.** The reconciliation
unit of this product **cannot be exercised end-to-end in a Mollie sandbox at all.**

This is why Phase 6 builds a **fixture corpus from public accounting standards**
instead of waiting for real money. See §2.

---

## 1. PHASE A — LICENCE LIBERATION

### TASK A1 — Migration 011: unfreeze the engine column

`infra/db/migrations/002_workflow_engine.sql` is **frozen** (`AGENTS.md`). You do
not edit it. You write `infra/db/migrations/011_engine_stroomlijn_only.sql`:

**There are TWO constraints on `engine`, not one. Both were read at
`infra/db/migrations/002_workflow_engine.sql:54-69` and both must be handled:**

```sql
-- Constraint 1 — INLINE and UNNAMED (PostgreSQL auto-named it, almost certainly
--                `workflows_engine_check`, but you MUST confirm, not assume):
ALTER TABLE workflows
  ADD COLUMN engine text NOT NULL DEFAULT 'n8n' CHECK (engine IN ('n8n', 'stroomlijn')),

-- Constraint 2 — NAMED, and it hard-codes 'n8n' in its logic:
ALTER TABLE workflows
  ADD CONSTRAINT workflows_engine_reference_present CHECK (
    (engine = 'n8n' AND engine_workflow_id IS NOT NULL)
    OR (engine = 'stroomlijn' AND graph IS NOT NULL)
  );
```

Write `infra/db/migrations/011_engine_stroomlijn_only.sql`:

```sql
-- 1. Backfill. A row on 'n8n' has an engine_workflow_id but may have NO graph,
--    so a naive UPDATE will violate constraint 2. Drop constraint 2 FIRST.
ALTER TABLE workflows DROP CONSTRAINT workflows_engine_reference_present;

-- 2. Resolve the auto-generated name of constraint 1 at runtime, do not hard-code it:
--    SELECT conname FROM pg_constraint
--     WHERE conrelid = 'workflows'::regclass AND contype = 'c'
--       AND pg_get_constraintdef(oid) LIKE '%engine%IN%';
--    then DROP it in a DO block, exactly as migration 002 already does at line 44.

-- 3. Backfill every remaining row to the own engine.
UPDATE workflows SET engine = 'stroomlijn' WHERE engine <> 'stroomlijn';

-- 4. New default and a single-value CHECK.
ALTER TABLE workflows ALTER COLUMN engine SET DEFAULT 'stroomlijn';
ALTER TABLE workflows ADD CONSTRAINT workflows_engine_check CHECK (engine = 'stroomlijn');

-- 5. Re-add the reference constraint WITHOUT the n8n branch.
ALTER TABLE workflows
  ADD CONSTRAINT workflows_engine_reference_present CHECK (graph IS NOT NULL);
```

**The trap in step 1 is the whole reason to read this carefully.** Any legacy row
with `engine = 'n8n'` has an `engine_workflow_id` but quite possibly a NULL
`graph`. Flipping it to `'stroomlijn'` while `workflows_engine_reference_present`
is still active makes the migration fail on exactly the customers who have legacy
data — the ones it matters most for. **Decide and document what happens to an
n8n row that has no graph:** either synthesise a minimal valid graph, or move the
row to an explicitly disabled state. Do **not** silently drop it, and do not
discover this on a production database.

**Rules:**
- Follow migration 002's own `DO` block pattern (line 44) for resolving generated
  constraint names. The precedent is already in the file.
- The migration must be **idempotent** and must not fail on an empty table.
- Log how many rows were backfilled — a silent `UPDATE 0` and a silent `UPDATE 4000`
  must not look identical.
- Drop `engine_workflow_id` **only** in a later migration, after a deprecation
  window. It is the only remaining audit trail of what used to run where.
- If any tenant-owned table is touched, the RLS policy goes in the **same**
  migration (`AGENTS.md` rule 6).
- Add migration tests asserting: `INSERT ... engine='n8n'` **fails**; a row with a
  NULL graph **fails**; and running migration 011 twice is a no-op.

### TASK A2 — Delete the n8n adapter and everything that reaches it

Delete outright:

```
apps/server/src/n8n/                 (whole directory)
apps/server/src/engine/n8nEngine.ts
scripts/n8n-apikey.mjs
infra/n8n/                           (whole directory)
vendor/n8n/                          (whole directory — gitignored, delete from disk)
```

Then repair every caller:

1. **`apps/server/src/engine/index.ts`** — `Engines.for()` must no longer fall back to n8n.
   A workflow row with an unknown engine is now a **typed error**, not a silent fallback.
   Legacy webhook endpoints that have a path but no workflow must return a clear
   `410 Gone` / `409 Conflict` with an actionable message, **not** a 500.
2. **`apps/server/src/config.ts`** — remove `n8nBaseUrl`, `n8nApiKey`, `n8nWebhookBaseUrl`,
   `n8nRequestTimeoutMs` from the `Config` interface and `loadConfig`.
3. **`apps/server/src/services.ts`** — remove the `N8nClient` construction and the
   `n8n` property from `Services`.
4. **`apps/server/src/index.ts`** — remove the startup engine probe (the Phase 5.3
   `not_configured` branch goes with it).
5. **`apps/server/src/health.ts`** — the `engine` component now reports on
   **`StroomlijnEngine`**: is the worker running, is the scheduler running, when
   did the queue last drain. Keep `ComponentStatus`. Keep the flat `engine` field
   for existing monitors but set `engine: 'stroomlijn'`.
6. **`scripts/start-platform.mjs` / `stop-platform.mjs` / `lib/env-doctor.mjs`** —
   remove all n8n orchestration. `UNGUESSABLE` in `env-doctor.mjs` becomes an empty
   set; delete the constant if nothing remains.
7. **Web:** `apps/web/src/api.ts`, `views/Executions.tsx`, `views/SystemStatus.tsx`,
   `editor/FlowNode.tsx` — remove n8n branches and the
   `"Controleer STROOMLIJN_N8N_API_KEY"` repair hint.
8. **`packages/engine/src/index.ts` / `nodes.ts`** and `packages/connectors/src/index.ts`,
   `oauth2.ts` — remove n8n-shaped types and comments.

### TASK A3 — Remove Redis completely

Because Redis exists **only** for n8n's queue:

- Delete `pingRedis()` and the `queue` component from `health.ts`.
- Delete `redisUrl` from `Config` and `loadConfig`.
- Delete `STROOMLIJN_REDIS_URL` from `.env.example` and every doc.
- **Replace the `queue` health component with a real one** that reports the
  **PostgreSQL job queue** (migration 009): pending jobs, leased jobs, oldest
  pending age, last successful drain. That component is genuinely load-bearing;
  Redis never was.
- Update `health.test.ts`: the `pingRedis` describe block goes; add tests for the
  new PostgreSQL queue component including a "queue is backed up" failing case.

### TASK A4 — Make every commercial SaaS optional and swappable

The product must **boot, run, reconcile and be sellable** with Sentry, Postmark
and Stripe all absent. Verify each:

| Service | Required behaviour when absent | Self-hosted escape hatch to document |
|---|---|---|
| **Sentry** | Already optional (`sentryDsn` is `optional()`). Verify boot with it unset and that `initSentry` is a clean no-op. | `@sentry/node` speaks the Sentry protocol, so **GlitchTip** (self-hostable) works by changing only the DSN. Document that. Do not add a dependency. |
| **Postmark** | Already optional (`LoggingMailer` fallback). **Add a generic SMTP mailer** so a customer can point at their own mail server. Implement it with `node:net`+STARTTLS or a single permissive dependency — justify the choice in a comment. | Any SMTP server. |
| **Stripe** | Already optional (`config.stripe`). Verify the scheduler runs and counts usage with Stripe absent, per the existing log line. | Document that billing can be exported and invoiced manually. |

Add a `docs/08_operations/self_hosting.md` stating, per service: what breaks when
it is absent, what the free/self-hosted replacement is, and the exact env vars.

### TASK A5 — Prove the licence position and keep it proven

1. Add `scripts/licence-audit.mjs` that walks `node_modules`, reads every
   `package.json`, and **fails with exit code 1** if any package's licence is not
   on an allowlist (`MIT`, `ISC`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`,
   `MIT-0`, `CC-BY-4.0`, `0BSD`, `Unlicense`, `BlueOak-1.0.0`, `Python-2.0`).
   Print a licence histogram on success.
2. Wire it into `.github/workflows/ci.yml` as a step in the existing **`guard`**
   job, named `Geen restrictieve licenties`.
3. Add a guard step that **fails if the string `n8n` reappears** anywhere in
   `apps/`, `packages/`, `infra/`, `scripts/` (allow `/docs/**` and `CHANGELOG`,
   which must discuss the removal historically).
4. Generate `docs/07_security_compliance/licence_inventory.md` from the audit
   script's output — a real table of every dependency and its licence, with the
   date it was generated.

### TASK A6 — Update the decision record

- **Rewrite `docs/00_meta/adr_n8n_retention.md`.** Do not delete it — supersede it.
  Retitle to make clear it is historical, set `status: superseded`, and add a
  header block pointing at the new ADR. The reasoning in it was correct *at the time*;
  the trigger it named ("the first paying customer is signed") is exactly what fired.
- **Write `docs/00_meta/adr_n8n_removal.md`** (ADR-N8N-002): the SUL quote, why
  internal-use no longer applies once customers pay, what was removed, migration
  011, and what replaced Redis.
- **Close `DEC-008`** in `decisions.md` with status **DECIDED**: the licence does
  not permit the architecture once customers pay, therefore n8n is removed. Close
  **OQ-P0-001** in `open_questions.md` and mark **Risk B2** resolved in
  `risk_register.md`.
- Update `AGENTS.md` rule 7 — it currently says n8n "is **not** removable". Replace
  with: the only engine is `StroomlijnEngine`; there is no second engine.

---

## 2. PHASE B — THE VALIDATION CORPUS

**The goal:** prove the reconciliation engine is correct against *realistic
accounting data* without waiting for a real Mollie payout. Today the engine is
tested against hand-written fixtures written by the same person who wrote the
engine — that proves internal consistency, not correctness.

### TASK B1 — Acquire public, licence-clean reference data

Download into `apps/server/test/corpus/` (or `packages/finance/test/corpus/`).
**Record every source in `docs/00_meta/sources.md` with an `SRC-` id, the URL, the
retrieval date and the licence.** If a licence does not permit redistribution, do
**not** commit the file — commit a fetch script and a checksum instead.

| Source | What it gives you | URL |
|---|---|---|
| **Dutch Payments Association — CAMT.053 IG v1.1** | The Dutch national implementation guideline for bank statements, **with example messages in Annex H**. This is the authority Dutch banks follow. | `https://www.betaalvereniging.nl/wp-content/uploads/2026/03/IG-Bank-to-Customer-Statement-CAMT-053-v1-1.pdf` |
| **OpenPEPPOL BIS Billing 3.0 examples** | Real UBL invoice XML covering allowances, charges, credit notes, multiple VAT categories. | `https://github.com/OpenPEPPOL/peppol-bis-invoice-3/tree/master/rules/examples` |
| **camt053-xsl** | Independent CAMT.053 samples + transforms, useful as a cross-check. | `https://github.com/dpocock/camt053-xsl` |
| **Mollie Settlements API reference** | The exact JSON schema of a settlement, including `periods`, `costs`, `revenue`. | `https://docs.mollie.com/reference/settlements-api` |
| **Mollie Settlement Report** | The CSV/report shape merchants actually reconcile against. | `https://docs.mollie.com/docs/settlement-report` |
| **Exact Online REST examples** | G/L account and bank entry payload shapes. | `https://support.exactonline.com/community/s/article/All-All-DNO-Content-restsamplecode` |

Also search for and evaluate (do not assume they exist — verify, and record the
result either way): Dutch **MT940** sample files from Rabobank/ING/Knab
documentation, and open Dutch bookkeeping exam material (e.g.
`https://www.examenbureaulsso.nl/wp-content/uploads/2015/06/pe_boekhouden.pdf`)
for realistic *proefbalans* / *grootboek* structures.

### TASK B2 — Build the synthetic settlement generator

Because Mollie settlements cannot be sandboxed, build
`packages/finance/test/corpus/generator.ts`:

- Generates settlements **strictly conforming to the documented Mollie schema**
  (integer minor units, ISO-4217, real period/cost/revenue structure).
- **Deterministic** — seeded, no `Math.random()` without a seed, so a failing case
  is reproducible from its seed alone.
- Parameterised across the scenarios the engine claims to handle:

| Scenario | Expected outcome | Proposal? |
|---|---|---|
| One payment ↔ one invoice, equal amount | `EXACT_MATCH` | yes — `book_bank_transaction` |
| Payment with no open item | `PAYMENT_WITHOUT_OPEN_ITEM` | yes |
| Two invoices, same amount, same debtor | `MULTIPLE_CANDIDATES` | **no** — choosing is a coin flip |
| Payment < invoice | `PARTIAL_PAYMENT` | **no** — owner decides |
| Payment > invoice | `OVERPAYMENT` | **no** |
| EUR payment ↔ USD invoice | `CURRENCY_MISMATCH` | **no** — needs a rate decision |
| Settlement fees / chargebacks / refunds | fees booked separately, never netted into the match | per policy |
| Rounding: 3 × €33.33 vs €100.00 | must **not** silently match | exception |

- Add **property-based tests**: for any generated settlement, the sum of matched
  amounts + unmatched amounts + fees must **exactly** equal the settlement total,
  in integer minor units, with **zero** floating-point arithmetic anywhere.

### TASK B3 — Golden-file regression tests

- Run the full corpus through `runReconciliation` and snapshot the outcome per case
  into `__golden__/`.
- A change in matching behaviour must show up as a **golden-file diff**, reviewed
  deliberately — never as a silently-updated snapshot. Do not auto-update goldens in CI.
- Add `npm run test:corpus` and wire it into CI as its own step.

### TASK B4 — A dry-run harness the founder can actually use

Extend `apps/server/src/finance/preflight.ts` (or add
`scripts/validate-corpus.mjs`) with a **`--corpus` mode** that runs the entire
corpus against a real database and prints a human-readable report:

```
✓ 47 settlements processed
✓ 31 exact matches      → 31 proposals generated
✓  9 exceptions         → 0 proposals (correct: needs a human)
✗  1 rounding mismatch  → see case seed 4471
  Total in  €184.221,55  ·  matched €172.410,10  ·  fees €1.811,45  ·  unexplained €0,00
```

**"Unexplained" must be exactly `€0,00`.** Any other value is a failing build —
money that the engine cannot account for is the single most dangerous defect this
product can have.

---

## 3. PHASE C — PRODUCTION READINESS & OPTIMISATION

### TASK C1 — Fix the deployment blocker found in Phase 5.3

`docker-compose.yml` loads `apps/server/.env` via `env_file`. That file contains
**`127.0.0.1` addresses** for the database. Inside the compose network that
resolves to the container itself, so the Control Plane will not reach the
`postgres` service.

- Create `apps/server/.env.production.example` with container-network hostnames
  (`postgresql://stroomlijn_cp:...@postgres:5432/stroomlijn_control`).
- Make `docker-compose.yml` read `${STROOMLIJN_ENV_FILE:-apps/server/.env.production}`.
- Add a **boot-time guard**: if `NODE_ENV=production` and any database/base URL
  points at `127.0.0.1` or `localhost`, **refuse to start** with a message naming
  the variable. This class of bug must be impossible to deploy.

### TASK C2 — Verify the images actually build

The Phase 5.3 verification could **not** build the Docker images (registry blocked
in that sandbox). You must actually run:

```
docker build -f Dockerfile.server -t stroomlijn-server:verify .
docker build -f Dockerfile.web    -t stroomlijn-dashboard:verify .
docker run --rm -e NODE_ENV=production stroomlijn-server:verify   # must reach config validation
```

Then remove the now-dead `.dockerignore` entries (`MIGRATION_REPORT.md`,
`NAAR_PRODUCTIE.md`) and confirm `packages/finance` is present in both images.

### TASK C3 — Performance work, measured not guessed

**Do not optimise anything you have not measured.** For each item: measure, change,
measure again, and record both numbers in `docs/04_technical/observability.md`.

1. **Web bundle** — currently **528 kB** (162 kB gzipped) in one chunk, and Vite
   warns about it. Route-level `React.lazy` code-splitting for the heavy views
   (editor, executions). Target: initial chunk **< 200 kB gzipped**.
2. **Database** — run `EXPLAIN (ANALYZE, BUFFERS)` on the hot reconciliation
   queries (`listUnreconciledPayouts`, `listExceptions`, the `SKIP LOCKED` claim).
   Add indexes only where a sequential scan is proven. Every new index goes in
   migration 012 **with** its RLS implications considered.
3. **Test suite** — currently ~96 s, dominated by `backup.test.ts` (**19 s**, a
   multi-megabyte dump round-trip). Reduce the fixture size or mark it as a
   separate slow suite. Target under 60 s without losing a single assertion.
4. **N+1 checks** — instrument the reconciliation run and assert a **bounded**
   number of queries per settlement. A run whose query count scales with payment
   count is a defect.

### TASK C4 — Operational completeness

- **Backups**: `infra/backup/` exists. Prove restore works: `backup → restore into
  a fresh embedded cluster → assert row counts and one decrypted secret`. Automate as a test.
- **Health**: `/api/health` (shallow, for the container) and `/api/health/deep`
  (components) already exist. Add `/api/ready` distinguishing *started* from
  *ready to accept work* (migrations applied, worker leased).
- **Graceful shutdown**: SIGTERM must drain in-flight jobs and release queue leases
  before exit. Test it.
- **Secrets**: confirm master-key rotation (`key:rotate`) still passes after the
  n8n removal, since the vault held n8n credentials.

---

## 4. PHASE D — DOCUMENTATION TRUTH PASS

**106 markdown files.** Rule: *documentation may lag the code, but it may never
lie about it.* After Phases A–C, much of `/docs` is wrong.

### TASK D1 — Mechanical correctness sweep

Write `scripts/docs-check.mjs` and wire it into CI. It must fail on:

1. **Broken internal links** — any `[...](...)` pointing at a non-existent file.
   (Phase 5.3 already found two dangling references to deleted docs.)
2. **Stale test counts** — any doc claiming a test count that does not match the
   actual `vitest` output. This number has been wrong **four times** already
   (235, 436, 452, 711). Make it mechanically impossible.
3. **Restated prices** — `AGENTS.md` rule 3 says prices live **only** in
   `/docs/02_strategy/pricing.md`. Fail on any `€` price elsewhere without a link.
4. **`n8n` mentions outside an allowlist** of historical documents.
5. **Missing front-matter** — every doc needs `title`, `status`, `owner`, `last_updated`.

### TASK D2 — Content rewrite

Update at minimum, and re-read each to confirm it is *true* rather than merely edited:

- `00_meta/current_state.md` — tech stack line (no n8n, no Redis), test counts, phase.
- `00_meta/decisions.md` — DEC-008 closed; new DEC for the removal.
- `00_meta/open_questions.md` — OQ-P0-001 closed.
- `00_meta/risk_register.md` — Risk B2 resolved.
- `00_meta/changelog.md` — Phase 6 entry.
- `00_meta/document_inventory.md` — regenerate.
- `04_technical/architecture.md` — engine section: one engine.
- `04_technical/tech_stack.md` — remove n8n and Redis.
- `04_technical/infrastructure.md` — compose file now has 4 services, no Redis.
- `04_technical/reconciliation_engine.md` — add the corpus validation section.
- `04_testing/first_end_to_end_run.md` — add what the corpus now proves and what
  still genuinely requires live credentials.
- `08_operations/implementation.md` — the production runbook, without n8n.
- `07_security_compliance/licence_inventory.md` — new, generated.
- `08_operations/self_hosting.md` — new.
- `README.md` — remove the "Over n8n" section entirely.

### TASK D3 — Regenerate the docs index

`docs/00_meta/document_inventory.md` must be **generated** by a script, not
maintained by hand, listing every file with its front-matter status and `last_updated`.

---

## 5. PHASE E — PRODUCT CLARITY: "THIS IS THE PROBLEM, THIS IS WHAT YOU DO"

This is the part that decides whether customers want it. Today the exception screen
can show a problem with no obvious action.

### TASK E1 — Every exception states problem, cause, action, consequence

For each exception type in `packages/finance/src/exceptions.ts`, the API must
return, and the UI must render, four fields **in Dutch, in plain language, with no
jargon and no internal identifiers**:

| Field | Rule |
|---|---|
| `probleem` | What is wrong, in one sentence a bookkeeper understands. |
| `oorzaak` | Why it happened, with the concrete amounts and dates involved. |
| `actie` | **The single thing the user should do next**, as a button where possible. |
| `gevolg` | What happens if they do nothing. Never leave this implicit. |

Worked example for `MULTIPLE_CANDIDATES`:

> **Probleem** — Betaling van €149,00 op 3 augustus past op twee openstaande facturen.
> **Oorzaak** — Factuur 2026-0412 en 2026-0417 staan allebei op €149,00 voor Jansen B.V.
> **Actie** — Kies welke factuur betaald is. *[Factuur 2026-0412] [Factuur 2026-0417]*
> **Gevolg** — Zolang je niets kiest blijven beide facturen openstaan en loopt je debiteurenoverzicht €149,00 te hoog.

**Forbidden:** raw enum names (`MULTIPLE_CANDIDATES`), stack traces, UUIDs, or
"Er is iets misgegaan". If the engine cannot say what to do, that is an engine
defect, not a UI limitation.

### TASK E2 — Make the empty states carry the product

- **Approval queue, empty** — not "Geen items". Say what that *means*:
  *"Alles is afgeletterd. 47 betalingen verwerkt deze week, €12.480,50 automatisch geboekt."*
- **Not yet connected** — a numbered setup path with exactly one next action, and
  a statement of what is still missing.
- **Setup incomplete** (no bank journal / suspense account) — this currently causes
  a *silent skip* of proposals. The UI must say so loudly: *"Er worden geen
  voorstellen gemaakt omdat het dagboek en de tussenrekening nog niet zijn ingesteld."*

### TASK E3 — First-run experience

Add a guided setup checklist that shows, per step, whether it is done and what
happens without it: connect Mollie → connect Exact → choose bank journal + suspense
account → run preflight → first supervised reconciliation. Reuse
`preflight.ts`'s existing checks as the source of truth so the checklist cannot
drift from reality.

### TASK E4 — Honesty about the afletteren limitation

Exact Online's REST API **cannot reconcile (afletteren)** — only the XML API can
(ADR-P4-002). A user who approves a proposal expecting the invoice to close would
be wrong and would find out weeks later. Surface this **in the approval UI at the
moment of approval**, not only in a document.

---

## 6. DEFINITION OF DONE

Every box must be **demonstrated with command output**, not asserted.

**Licences**
- [ ] `grep -ri "n8n" apps/ packages/ infra/ scripts/` returns **zero** results.
- [ ] `vendor/` and `infra/n8n/` no longer exist.
- [ ] `node scripts/licence-audit.mjs` exits 0 and prints the histogram.
- [ ] The CI `guard` job fails if either regresses (prove it with a deliberate temporary commit).
- [ ] No Redis anywhere: not in code, config, compose, `.env.example` or docs.
- [ ] Server boots and reconciles with `SENTRY_DSN`, Postmark and Stripe **all unset**.
- [ ] `docs/07_security_compliance/licence_inventory.md` generated and committed.

**Correctness**
- [ ] Migration 011 applies cleanly, is idempotent, and `engine='n8n'` is rejected.
- [ ] Full suite green, **0 skipped**, count stated exactly and matching CI.
- [ ] `npm run test:corpus` green; **unexplained total is exactly €0,00**.
- [ ] Golden files committed; a deliberate engine change produces a visible diff.
- [ ] Backup → restore round-trip test passes.

**Production**
- [ ] Both Docker images **actually build** and the server image reaches config validation.
- [ ] `NODE_ENV=production` + a `localhost` database URL is **refused at boot**.
- [ ] Initial web chunk < 200 kB gzipped; before/after recorded.
- [ ] Test suite under 60 s; before/after recorded.
- [ ] Graceful shutdown drains jobs and releases leases.

**Documentation**
- [ ] `node scripts/docs-check.mjs` exits 0.
- [ ] Test counts in docs match reality mechanically.
- [ ] DEC-008 closed, OQ-P0-001 closed, Risk B2 resolved, both ADRs in place.
- [ ] `AGENTS.md` rule 7 rewritten.

**Product**
- [ ] Every exception type returns `probleem` / `oorzaak` / `actie` / `gevolg`, all Dutch, all jargon-free.
- [ ] No raw enum name, UUID or stack trace is reachable in the UI.
- [ ] Empty states state meaning, not absence.
- [ ] The afletteren limitation is visible at the moment of approval.

**Final report** — produce `docs/00_meta/phase6_final_report.md` containing: what
was removed and why, the licence position with the SUL quote, corpus results,
before/after performance numbers, and an explicit list of **what is still not
proven** (the live Mollie run remains genuinely unproven — say so).

---

## 7. EXECUTION RULES — READ BEFORE THE FIRST EDIT

1. **Commit per phase, never one giant commit.** Suggested sequence:
   `feat(engine)!: remove n8n adapter and Redis, migrate to single engine` →
   `test(finance): add public-standard validation corpus` →
   `perf: split web bundle and index reconciliation queries` →
   `docs: truth pass after n8n removal`.
   The first is a **breaking change** — use `!` and explain the migration in the body.
2. **The suite stays green at every commit.** If a test must change, change it in
   the same commit as the code, and say in the message why the *old* assertion was wrong.
3. **Never weaken a test to make it pass.** Deleting an assertion to get green is
   the one unforgivable move here.
4. **Measure before you optimise.** No performance change lands without a before
   and after number.
5. **Do not touch frozen migrations 001–010.** Forward-only.
6. **Dutch stays Dutch.** Code comments, UI copy, error messages the user sees.
   Docs stay English.
7. **If you find that a premise in this prompt is wrong, stop and say so.** The
   Phase 5.2 audit was opened on a false premise about n8n and only survived
   because it measured first. Do the same. A wrong premise executed confidently is
   worse than a delayed phase.
8. **`git status` must be clean at the end**, with every change committed and the
   working tree free of scratch files.

## 8. WHAT NOT TO DO

- Do **not** remove Mollie or Exact Online. They are the product.
- Do **not** remove the Sentry/Postmark/Stripe *integrations* — make them optional.
- Do **not** rewrite `packages/finance/`. It is tested, isolated and correct. Use it.
- Do **not** build the Shopify connector in this phase. It is the next wedge, not this one.
- Do **not** edit migrations 001–010.
- Do **not** claim the live run happened. It has not, and no corpus makes it so.
