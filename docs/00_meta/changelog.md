---
title: Documentation Changelog
status: active
owner: documentation
last_updated: 2026-08-19
---

# Changelog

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
