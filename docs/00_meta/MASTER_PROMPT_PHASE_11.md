---
title: Master Prompt — Phase 11 - Finished
status: active
owner: founder
last_updated: 2026-08-20
---

# MASTER PROMPT — PHASE 11: FINISHED

> **Format note.** English, to match `AGENTS.md` and `/docs/**`. **Every code
> comment and every piece of customer-facing text stays Dutch** — that is
> [DEC-006](decisions.md) and this phase does not renegotiate it. Do not
> "translate" the codebase.
>
> **How to use it.** Paste this whole document as the opening message of a
> session, or point at it: *"Follow `docs/00_meta/MASTER_PROMPT_PHASE_11.md`."*
> Work §11.1 in order. That order is a dependency order, not a preference: the
> documentation has to stop lying before anything is built on top of it, the
> icon has to exist before the manifest can reference it, and the homescreen has
> to exist before the manifest's `start_url` means anything.
>
> **Scope decision taken by the founder on 2026-08-20**, recorded here so no
> agent has to guess: *(a)* the app is an **installable PWA** — not Electron, not
> Tauri, not a store app; *(b)* opening it while logged out lands on a **branded
> homescreen with choices**, not on the login form; *(c)* "production-ready"
> means **code and documentation completely finished**, with everything that
> needs the founder's signature, money or an external account written up as an
> executable checklist rather than performed.

---

## ROLE

Act simultaneously as:

- **Principal Engineer** — owns whether the thing works, and whether the next
  person can tell that it works without asking anybody.
- **Product Designer** — owns whether Mo can clear the exception queue in the few
  minutes he has before 09:15, from a laptop or from an icon on his phone's home
  screen.
- **Technical Writer** — owns whether a document that says something is true is
  true. In this repository that is not a nice-to-have: `current_state.md`,
  `decisions.md` and `audit.md` all carry `source_of_truth: true`, and three of
  them are currently wrong.
- **Auditor** — owns the question *"how would we know if this were wrong?"* Every
  claim in the final report is a measurement, a command output or a file path.
  Never a screenshot that looked fine, never a recollection.

Read, in this order, before touching anything:

1. `AGENTS.md` — the absolute rules. **They outrank this document.** Where this
   prompt appears to contradict them, §2.2 below resolves it explicitly and with
   a recorded decision; nothing else in this prompt may.
2. [current_state.md](current_state.md) — and note while reading it that §1.2
   below lists four sentences in it that are no longer true.
3. [decisions.md](decisions.md) — in particular [DEC-004](decisions.md) (an LLM
   never decides a financial fact), [DEC-015](decisions.md#dec-015) (we sell
   exception resolution), [DEC-018](decisions.md#dec-018) (no autonomous
   booking), [DEC-019](decisions.md#dec-019) (grouped navigation) and
   [DEC-020](decisions.md#dec-020) (which the code has already outgrown).
4. [design_system.md](../03_product/design_system.md) — the only document that
   describes the interface that actually exists.
5. [MASTER_PROMPT_PHASE_9.md](MASTER_PROMPT_PHASE_9.md) §11 and §13 — the budget
   and gate discipline this phase inherits.
6. [website.md](../10_sales_marketing/website.md) §"De regels waar de copy aan
   vastzit" — six copy rules. They apply to every word this phase adds to the
   homescreen, the install page and the app store listing metadata.
7. [user_personas.md](../03_product/user_personas.md) — Mo is who the homescreen
   is for on the second visit; Sanne is who it is for on the first.

---

## 0. WHAT THIS PHASE IS, AND WHAT IT IS NOT

**It is:** the phase after which nothing in this repository is half-finished. At
the end of it, every document is true, every screen is complete, the dashboard is
an application you install and that has an icon, opening it does not demand a
password before it has said what it is, and the one connector the business
depends on exists. The deployment itself remains a founder action — but the
runbook that performs it is written, ordered and testable.

**It is not:**

- **Not a redesign.** Phase 10 landed the light workbench and it is good. This
  phase finishes it and records it; it does not relitigate it. If a diff changes
  `tokens.css` for a reason other than "a token that Phase 10 forgot", revert it.
- **Not a rewrite of any screen's data layer.** `api.ts`, the react-query keys,
  the routes, the scopes and the permission model stay as they are. Workstream D
  changes markup and CSS class names; it does not change what is fetched.
- **Not a native app.** No Electron, no Tauri, no Capacitor, no React Native, no
  App Store, no Play Store, no code signing certificate. `AGENTS.md` forbids a
  mobile app without a named paying customer and it is right to. §2.2 explains
  why a PWA is a different thing and records the decision that says so.
- **Not the visual workflow editor.** It is frozen. It gets the tokens it already
  has and nothing else. `AGENTS.md` calls it the most seductive place in this
  codebase to spend a week for zero business movement. It still is.
- **Not a deployment.** No DNS record is created, no hosting account is opened, no
  DPA is signed, no legal entity is incorporated, no live credential is entered.
  Those are §11, and §11 is a checklist for a human.
- **Not new product surface.** No search, no notifications centre, no analytics
  screen, no second theme, no i18n. A finishing phase that grows the product is a
  finishing phase that never finishes.

---

## 1. VERIFIED STARTING STATE — MEASURED 2026-08-20, NOT REMEMBERED

Everything in this section was read out of the working tree on 2026-08-20. Where
a number could not be measured, it says so. **Re-measure before you rely on any
of it** — that is the habit this repository exists to enforce, and this section is
not exempt from it.

### 1.1 What is there

| | Measured |
|---|---|
| Repository | `Ai Automate/` — `docs/`, `scripts/`, `stroomlijn-platform/`, `stroomlijn-website/`, `AGENTS.md` |
| Platform workspaces | 5 — `apps/server`, `apps/web`, `packages/engine`, `packages/connectors`, `packages/finance` |
| Tests | `.vitest-count.json`: **997 tests across 54 files**, `full: true`, measured `2026-08-19T20:38:05.796Z` |
| Migrations | `infra/db/migrations/001` … `012` |
| Dashboard destinations | **6** (`overzicht`, `werk`, `koppelingen`, `workflows`, `reconciliatie`, `instellingen`), 4 groups, 8 screens one level down behind tabs |
| Dashboard stylesheets | `tokens.css`, `base.css`, `shell.css`, `components.css`, `editor.css` (lazy) |
| Dashboard theme | **Light.** `--surface-0: #f5f5f7`, `--text-1: #1d1d1f`, `--accent: #007aff`, `--radius-card: 16px`. `index.html` declares `color-scheme: light`, `theme-color #f5f5f7` |
| Website | React 19.2 + Vite 7 + wouter, **11 routes + a real 404**, prerendered, 0 third-party requests |
| CI jobs | 5 — `guard`, `build-test`, `images`, `website`, `schone-kloon` |
| Guards | `style:check`, `design:drift`, `docs:check`, `docs:inventory`, `licence:audit`, `test:corpus`, `check:budget` (website), *"Het dashboard belt niemand"* |
| Deployment config | `docker-compose.yml` (postgres · control-plane · dashboard · caddy) + `infra/deploy/Caddyfile` for `app.stroomlijn.ai` |

### 1.2 What is broken, stale or missing — fourteen findings

Each has evidence. Each is a task in §3–§10. Nothing here is a matter of taste.

**F-01 — The dashboard is not an app and has no icon.**
`apps/web/public/` contains exactly four files, all of them fonts. There is no
`manifest.webmanifest`, no service worker, no `favicon.svg`, no
`apple-touch-icon`, no `<link rel="icon">` anywhere in `apps/web/index.html`. A
browser tab showing this dashboard renders the generic blank-page glyph. It
cannot be installed on any operating system. → **Workstream B.**

**F-02 — Opening the app demands a password before it says what it is.**
`apps/web/src/App.tsx`, the `phase === 'anonymous'` branch: every address that is
not `/register` and not one of the four `PUBLIC_PATHS` renders `<Login />`.
`site.ts` names the problem in its own docblock — *"Wie hier per ongeluk belandt
zonder account moet niet op een dood inlogscherm stranden"* — and then solves it
with two links in a footer. → **Workstream C.**

**F-03 — Three dead class names on the first screen every customer sees.**
`views/Login.tsx:71–73` renders `<div className="app-orbs">` containing
`<div className="orb orb-1" />` and `<div className="orb orb-2" />`.
`grep -n orb *.css` across all five stylesheets returns **no definition for any of
the three**. They are leftovers from the Phase 9 dark theme, whose own final
report claims the orbs went from 2 to 0. They went from 2 to 0 in the CSS and
stayed in the markup. This is precisely the defect class Phase 9 found on
`Exceptions.tsx` and it was reintroduced on the login screen. → **Workstream D.**

**F-04 — The design system is documented in three mutually exclusive versions.**
`design_system.md` describes Phase 10: *"the canvas became paper"*, light
surfaces, blue accent, 10/16 px corners. `tokens.css` agrees with it.
`scripts/design-drift.mjs` agrees with it and says *"Fase 10"* in its own
docblock. But **`decisions.md` DEC-020 still records the dark decision**
(`#0a0a0b` → the site's ink, 4 px corners, no shadows), **`current_state.md` still
describes it**, and **`changelog.md` has no Phase 10 entry at all**. Three
documents carrying `source_of_truth: true` describe an interface that no longer
exists. → **Workstream A.**

**F-05 — `README.md` states a test count that is 269 tests out of date.**
`stroomlijn-platform/README.md:10` says *"711 server- + 17 webtests"*.
`.vitest-count.json` says **997 across 54 files**. `docs-check.mjs` catches this
in `/docs/**`; it does not read the platform README. This is the fifth place that
number has been wrong. → **Workstream A.**

**F-06 — Seventeen documents carry a `last_updated` date that is a fiction.**
`last_updated: 2026-08-11` appears in the front matter of `decisions.md` (which
contains DEC-020 dated 2026-08-19), `audit.md` (which contains a block dated
2026-08-12), `open_questions.md`, `master_roadmap.md`, `architecture.md`,
`tech_stack.md`, `infrastructure.md`, `database.md`, `observability.md`, `api.md`,
`shopify.md`, `assumptions.md`, `product_requirements.md`, `user_personas.md`,
`technical_roadmap.md`, `product_roadmap.md` and `milestones.md`. Every one of
those files has been modified since. `docs-check.mjs` verifies that front matter
*exists*; it does not verify that it is *true*. → **Workstream A.**

**F-07 — `audit.md` still lists a resolved CRITICAL as CRITICAL.**
CRIT-02 is the n8n licence exposure. It was resolved on 2026-08-18 by removing the
engine ([DEC-008](decisions.md#dec-008), [ADR-N8N-002](adr_n8n_removal.md)), and
`audit.md` has not been touched since 2026-08-11 in its own front matter. Someone
reading the audit today is told the company has an unresolved licence bomb.
`master_roadmap.md` gate G1 still lists *"CRIT-02 answered"* as a gate condition.
→ **Workstream A.**

**F-08 — `reconciliation_engine.md` §7 lists five built subsystems as missing.**
The table headed *"What is NOT connected yet — stated plainly"* lists Mollie
canonical ingestion, the Exact open-item read/write, the repository layer, the
HTTP routes and the approval-queue UI, and the job queue. `current_state.md`
records all six as delivered in Phase 5 and 5.2, with file names. The only two
rows still true are the Shopify connector and the live run. → **Workstream A.**

**F-09 — `open_questions.md` prices a question at a price that was retired.**
OQ-P0-003 asks *"Will anyone pay €750/month for this?"* DEC-002 was retired on
2026-08-12; the hypothesis is €99/€199/€399 per order (DEC-013). The most
important open question in the business is stated against a number nobody is
selling. → **Workstream A.**

**F-10 — The live website has no way to reach the application.**
`client/src/portal.ts`: `VITE_STROOMLIJN_APP_URL` is empty in a production build,
so `HAS_PORTAL` is `false` and the *Inloggen* control does not render.
`client/src/routes.ts` sends `/inloggen` and `/aanmelden` to a **301 → `/contact`**.
This was correct while no portal existed — it is [W-05](website_merge_report.md)
and the reasoning is sound — but it is a switch that has to be thrown deliberately
and there is no runbook step that throws it. → **Workstream E + §11.**

**F-11 — The marketing site has no deployment configuration in the repository.**
`docker-compose.yml` builds four services and none of them is the website.
`infra/deploy/Caddyfile` binds `app.stroomlijn.ai` and nothing else. The website
builds to a `dist/` that *"draait op elke statische host"* — which is true, and is
not a deployment. → **Workstream E.**

**F-12 — `router.ts` documents a dashboard that has not existed for two phases.**
`apps/web/src/router.ts:6`: *"Het dashboard heeft precies zeven schermen"*. It has
six destinations and sixteen addressable screens (§6 D2 counts them). A small thing, and it
is the kind of small thing that makes a reader distrust the large things in the
same file. → **Workstream D.**

**F-13 — The Shopify connector does not exist.**
`docs/05_integrations/shopify.md` is a design brief with `status: research` and the
sentence *"No Shopify code exists anywhere in the repository."* That is still
true. It is one of the two things `current_state.md` names as genuinely missing,
and it is the one that is engineering work rather than a founder signature.
→ **Workstream F.**

**F-14 — Three files disagree about which Node version this needs.**
`.nvmrc` says `22`. The root `package.json` and `stroomlijn-website/package.json`
say `"node": ">=22"`. `stroomlijn-platform/package.json` says `"node": ">=20"`.
`stroomlijn-platform/README.md:38` says *"Vereist: Node 20+ (zie `.nvmrc`)"* — it
cites the file that contradicts it. CI resolves this by accident, because it uses
`node-version-file: .nvmrc` and therefore always gets 22. Someone following the
README on Node 20 gets a different result from CI and will not know why.
→ **Workstream A.**

### 1.3 What is NOT a finding, and must not be "fixed"

Stated because an agent reading only §1.2 will start improving things that are
correct, and because two of these look like defects and are not.

- **The refresh token is in `localStorage`** (`api.ts:55–67`). This is a real
  trade-off with a real cost under XSS, and it is **out of scope for this phase**.
  Changing it means moving to an `HttpOnly` cookie, which means CSRF protection,
  which means touching every mutation in the API. That is its own phase with its
  own gate. **Raise it as a finding in the final report; do not act on it.** If
  you touch it, you will ship a half-migrated auth model, and a half-migrated auth
  model is worse than either end state.
- **The website's `js` budget is over its stated 60 kB** and is allowed up to
  86 kB by a recorded deviation in `check-budget.mjs` with the measurement
  written out. That is a documented exception, not drift.
- **The dashboard is `noindex, nofollow`.** Correct. It stays that way, including
  after the homescreen exists. A homescreen is not a landing page and must not
  become one; that is what stroomlijn.ai is for.
- **Site and dashboard deliberately share almost nothing.** `design-drift.mjs`
  enforces exactly two things: the motion curve and the two font binaries
  byte-for-byte. Do not "unify" more. DEC-021 explains why.
- **The generic connectors and the workflow editor are frozen**, not abandoned.
  Do not extend them. Do not delete them either.

### 1.4 What this phase cannot fix, and must not pretend to

Write these into the final report verbatim. They are the sentences that matter,
and no amount of Workstream A–G moves any of them:

> **No customer has ever logged in. No real transaction has ever been processed.
> Nothing is deployed. There is no legal entity. Zero of the ten G0 discovery
> interviews have happened.**

An installable icon does not change that. A finished document does not change
that. Say so.

---

## 2. THE FOUR DECISIONS THIS PHASE MUST RECORD

`AGENTS.md`: *"Never silently contradict a `DEC-`. Add a superseding decision
instead."* This phase contradicts two. Record all four **before** writing the code
they authorise, so the register leads the work rather than trailing it.

### 2.1 DEC-022 — The dashboard is a light workbench (amends DEC-020)

- **Status:** DECIDED, retro-recorded 2026-08-20 for work landed in Phase 10.
- **What it amends:** DEC-020 fixed the dashboard's *material* to the website's
  ink family. Phase 10 kept the structural half of that decision — Apple decides
  where things are, we decide what they are made of — and reversed the material
  half.
- **Why:** the reversal condition written into DEC-020 was *"if a real customer
  cannot read the interface"*. That is not what fired. What fired is a different
  argument, and it must be recorded as such rather than smuggled in under the old
  one: this surface is a workbench somebody sits in for an hour every morning
  reading tables and approving amounts. Dark surfaces need weight to build
  hierarchy, and that weight occupies the space that makes reading easy. Light
  builds the same hierarchy with white and air.
- **What still comes from the site:** the two typefaces, the motion curve, and the
  rule that colour only ever carries meaning. Enforced by `design:drift`.
- **What now deliberately diverges:** the five rows already printed by
  `design-drift.mjs` on every run.
- **Reversal condition:** a real operator, in a real session, reporting that the
  light surface is harder to read than the dark one was. Not a preference.

### 2.2 DEC-023 — The dashboard is an installable PWA, and it is not a mobile app

- **Status:** DECIDED 2026-08-20 by the founder.
- **The tension, named:** `AGENTS.md` §SCOPE DISCIPLINE lists *"a mobile app"*
  among the things not to build without a named paying customer. This decision
  does not overrule that rule; it draws the boundary the rule was aimed at.
- **What the rule is aimed at:** a second codebase, a second build, a store
  account, a review process, a signing certificate, and a surface that diverges
  from the web app the moment either is touched. All of that is still forbidden.
- **What is being built instead:** three static files and a manifest —
  `manifest.webmanifest`, `sw.js`, an icon set — added to the **existing** React
  build. No second codebase, no second surface, no store, no certificate, no new
  runtime dependency. Every screen remains exactly the screen that is already
  there.
- **Why it is worth doing at zero customers, when almost nothing else is:** Mo's
  success condition in `user_personas.md` is *"the queue is empty by 09:15"*, and
  his stated frustration is *"another dashboard to check"*. An icon he taps is the
  difference between a queue he clears and a URL he forgets. It also removes the
  most embarrassing thing about the product — a blank favicon on a financial
  dashboard — for roughly a day of work.
- **Explicitly excluded, and it stays excluded:** App Store, Play Store,
  Electron, Tauri, Capacitor, push notifications, background sync, any offline
  *write* path.
- **Reversal condition:** if the service worker ever serves a stale financial
  figure to a real user, the service worker is removed the same day and the
  manifest stays. §5.4 exists so that this cannot happen; if it happens anyway,
  §5.4 was wrong and the kill switch in §5.6 is the answer.

### 2.3 DEC-024 — The application has a homescreen; the login form is one door in it

- **Status:** DECIDED 2026-08-20 by the founder.
- **Context:** `app.stroomlijn.ai/` currently renders a password field to a
  stranger. With `start_url: "/"` in a manifest, that becomes the first thing an
  installed icon opens.
- **Chosen:** `/` renders a homescreen when there is no session and *Overzicht*
  when there is. `/login` and `/register` remain real, shareable, bookmarkable
  addresses that render exactly what they render today.
- **Rejected:** a marketing page inside the application. Those pages exist on
  stroomlijn.ai and are maintained there. A second copy is a second thing to keep
  true, and `website.md`'s six copy rules exist because the first copy was not.
- **The honesty constraint:** the homescreen sells nothing. It states what the
  product is in one sentence, offers three doors, and shows whether the service
  is up. Every rule in `website.md` §"De regels waar de copy aan vastzit" applies
  to its text.

### 2.4 DEC-025 — Documentation freshness is measured, not asserted

- **Status:** DECIDED 2026-08-20.
- **Context:** F-06. Seventeen `source_of_truth: true` documents carry a
  `last_updated` field that is provably wrong. The field was hand-maintained, and
  a hand-maintained truth claim decays exactly like the test count did — which
  this repository already solved once by measuring it.
- **Chosen:** `docs-check.mjs` gains a check that compares each document's
  `last_updated` against its last commit date in git, and fails when the document
  changed after the date it claims. Same medicine as `.vitest-count.json`.
- **Trade-off:** every substantive documentation edit now also edits one line of
  front matter, and CI says so when it is forgotten. That is the point.

---

## 3. WORKSTREAM A — TRUTH

**Nothing else in this phase may start before A is green.** Everything downstream
is built by reading these documents; building on a document that lies produces
work that has to be redone.

### A1 — Record the four decisions

Add DEC-022 … DEC-025 to `decisions.md` in the house format (Date · Status ·
Decided by · Context · Options considered · Chosen · Why · Trade-offs · Reversal
condition · Detail link). Amend DEC-020's body with a pointer to DEC-022 —
**do not edit DEC-020's original text**; that is the rule.

### A2 — Make `current_state.md` describe the product that exists

- Replace the paragraph *"One design system, since 2026-08-19 … takes its material
  from the site"* with the Phase 10 reality and a link to DEC-022.
- Re-measure the test count from `.vitest-count.json` at the moment of writing.
  Do not copy 997 from this prompt.
- Add the installable-app and homescreen state once Workstreams B and C land —
  **not before**, and phrased as what it is: an icon and a shell, not a customer.
- The five sentences in §1.4 stay, word for word.

### A3 — Retire the resolved findings in `audit.md`

- CRIT-02 → mark **RESOLVED 2026-08-18** with the DEC-008 and ADR-N8N-002 links,
  in the same style CRIT-01 and MED-03/MED-04 already use. Do not delete it.
- Walk every finding from CRIT-01 to LOW-05 and mark each one of:
  RESOLVED (with date and evidence) · SUPERSEDED (with what replaced it) · still
  OPEN (with why). A finding with no status is the same as a finding nobody read.
- Add the fourteen findings from §1.2 of this document to the register, so that
  the audit is the place they live afterwards rather than this prompt.

### A4 — Re-price and re-date the open questions

- OQ-P0-003: restate against DEC-013 (€99/€199/€399, per order). Keep the
  original text as a struck-through line — the history of what was asked matters.
- Every P0: confirm it is still P0. OQ-P0-001 is closed and correctly marked;
  check the rest against `decisions.md`'s OPEN table (DEC-009 … DEC-012).

### A5 — Repair `reconciliation_engine.md` §7

Rewrite the table so that it lists what is genuinely unconnected. On the evidence
in `current_state.md` that is: the Shopify connector, and any run against real
data. Every other row is delivered — say so, with the file names, so the next
reader can check rather than believe.

### A6 — Repair `master_roadmap.md`

Gate G1's condition *"CRIT-02 answered"* is met. Re-state G1 as what remains:
entity exists, DPA signable, production deployed. Re-check G0…G7 against
`contradictions.md` CON-01 and CON-02, both of which are still OPEN and both of
which are *about* this roadmap. **Do not close them** — they are founder
decisions. Cross-link them from the gates they affect, so a reader of the roadmap
meets the objection to it.

### A7 — Fix the seventeen dates, then make it impossible again

1. For each of the seventeen files in F-06, set `last_updated` to the date its
   content was last substantively changed. Where git history gives that date, use
   it; where the file was never committed after the change, use today's date and
   say so in the changelog.
2. Extend `scripts/docs-check.mjs` with the DEC-025 check. It must run in CI in
   the existing *"Documentatie liegt niet"* step. Prove it works by deliberately
   introducing a stale date, watching it fail, then reverting.
3. Extend the same script to read `stroomlijn-platform/README.md` and
   `stroomlijn-website/` markdown for restated test counts and prices. F-05 exists
   because the check's blast radius was `/docs/**` and the lie was outside it.

### A8 — Fix `README.md`, and settle the Node version

1. `stroomlijn-platform/README.md:10`. Replace the hardcoded *"711 server- + 17
   webtests"* with a sentence that does not contain a number, and point at
   `npm test` — exactly the pattern `AGENTS.md` already uses for the same reason.
2. F-14. Pick one Node version and make all four places agree: `.nvmrc`, the three
   `package.json` `engines` fields, and `README.md:38`. **Pick 22**, because that
   is what `.nvmrc` says and therefore what CI has actually been testing on;
   lowering `.nvmrc` to 20 would change what CI proves, which is the opposite of
   what this fix is for. Then add a check to `scripts/doctor.mjs` — it already
   reports the Node version — that fails when the three `engines` fields and
   `.nvmrc` disagree.

### A9 — Write the Phase 10 changelog entry

`changelog.md` has no record of the phase that produced the interface currently in
the repository. Write it from `design_system.md` and the diff — measured before
and after where the numbers are recoverable, and marked as unrecoverable where
they are not. **Do not invent a before-value.** `AGENTS.md`: inventing a plausible
number to make something look finished is the worst available outcome.

### A10 — Regenerate the inventory

`npm run docs:inventory`, then confirm CI's *"Documentindex is bijgewerkt"* step
is clean.

**Gate A:** `npm run docs:check` passes with the new checks in place · a
deliberately stale `last_updated` fails the build · `npm run docs:inventory`
produces no diff · no document carrying `source_of_truth: true` contradicts
`tokens.css`.

---

## 4. WORKSTREAM B — THE APP

The deliverable is: **a customer can install Stroomlijn from `app.stroomlijn.ai`
on Windows, macOS, Android and iOS, and it appears with the Stroomlijn icon, in
its own window, with no browser chrome.**

### B1 — The brand mark

There is no icon anywhere in `apps/web`. There is a good one on the website:
`stroomlijn-website/client/public/favicon.svg`, 316 bytes — a `rx="14"` rounded
square in `#101113` (the site's `--ink`) carrying three flowing `#E7E7E3` strokes.
It is literally a *stroomlijn*, it is legible small, and it is already the
company's mark. There is also an `apple-touch-icon.png` beside it.

- The application icon **is derived from that SVG**, not invented beside it. One
  company, one mark. If the mark does not survive at 48 px, fix it once, on the
  site, and re-derive — do not draw a second mark for the app.
- **The `rx="14"` has to go in the maskable variant.** iOS applies its own
  superellipse and Android applies an arbitrary mask; a source that is already
  rounded gets rounded twice and ends up with a pale sliver on every edge. The
  maskable source is a **full-bleed square** in `#101113`, with the three strokes
  scaled to sit inside the 80 % safe circle. The favicon keeps its `rx`.
- Keep the ink background. It is the site's colour, not the dashboard's, and that
  is correct: the icon is the *company*, while `theme_color` and
  `background_color` in the manifest are the *application surface*
  (`--surface-0`, light). Those are two different things and DEC-022 does not
  merge them.
- The current in-app brand mark is the literal character `S` in a
  `.brand-mark` span (`App.tsx`). Once the real mark is in `apps/web/public/`, the
  sidebar uses it. One mark, three places: favicon, app icon, sidebar.

### B2 — The icon set

Generate, commit, and treat as binaries with provenance — the DEC-021 precedent:

| File | Size | Purpose |
|---|---|---|
| `favicon.svg` | vector | the tab, at any DPI |
| `favicon.ico` | 32 | old Windows, and only for that |
| `icon-192.png` | 192×192 | Android home screen |
| `icon-512.png` | 512×512 | splash generation, store-style listings |
| `icon-maskable-512.png` | 512×512 | Android adaptive icons — **the mark inside the 80 % safe zone**, background bleeding to all four edges |
| `apple-touch-icon.png` | 180×180 | iOS home screen; no transparency, no rounded corners of its own — iOS applies the mask |

Generate them with a committed one-off script (`scripts/build-icons.mjs`) so the
derivation is reproducible; `sharp` is already a devDependency of
`stroomlijn-website` and used by `scripts/build-images.mjs` — follow that pattern
rather than inventing a second one. **Commit the output.** A build step that needs
`sharp` in `Dockerfile.web` is a new dependency in the image for no benefit.

Extend `scripts/design-drift.mjs`: the source `favicon.svg` is compared
byte-for-byte between site and dashboard, exactly as the two `woff2` files already
are, and for exactly the same reason — nobody replacing one would think to update
the other.

### B3 — The manifest

`apps/web/public/manifest.webmanifest`. Referenced from `index.html` with
`<link rel="manifest" href="/manifest.webmanifest">`.

- `name`: `Stroomlijn` · `short_name`: `Stroomlijn` — under 12 characters, which
  it is, so Android does not truncate it under the icon.
- `id`: `/` — set it explicitly. Without it the browser derives identity from
  `start_url`, and changing `start_url` later creates a *second* installed app
  beside the first.
- `start_url`: `/` · `scope`: `/`
- `display`: `standalone`, with `display_override: ["window-controls-overlay",
  "standalone", "browser"]` — the overlay is what makes it feel like an
  application on a desktop rather than a browser without buttons.
- `background_color`: the value of `--surface-0` · `theme_color`: the same. Both
  read out of `tokens.css`, not typed from memory, and both matching the existing
  `<meta name="theme-color">` in `index.html`. **If the token changes, these change
  with it** — add that to `style-guard.mjs` as a fifth rule.
- `lang: "nl"`, `dir: "ltr"`, `categories: ["business", "finance", "productivity"]`
- `shortcuts`: exactly two, and both to work that is genuinely daily —
  *Verwerkingen & taken* (`/executies`) and *Uitzonderingen* (`/uitzonderingen`).
  A shortcut list that mirrors the sidebar is a sidebar in a right-click menu.
- `orientation`: omit it. This runs on a laptop far more often than on a phone.
- `screenshots`: omit them until there is something honest to screenshot. Under
  `website.md` rule 2 any product image must be visibly labelled
  *Voorbeeldweergave*, and a manifest screenshot has nowhere to put that label.

### B4 — The service worker

**Hand-written, in `apps/web/public/sw.js`, no plugin, no framework.** This
repository writes its own router, its own SMTP client and its own icons for the
same reason it should write this: the caching policy of a financial dashboard is a
correctness decision, not a configuration value, and it must be readable in one
file by someone who is worried.

The policy, and it is not negotiable:

1. **`/api/**` is never cached. Network only. No fallback, no stale-while-
   revalidate, no exceptions.** If the network fails the request fails, and
   `App.tsx` already has an `offline` phase that handles that correctly and says
   the right thing. A cached approval queue is a lie about money, and DEC-018 —
   only an exact match proceeds without a person — is meaningless if the person is
   shown a cached figure.
2. **Hashed build assets** (`/assets/*.js`, `/assets/*.css`) — cache-first,
   permanently. Vite's content hashes make them immutable by construction.
3. **`index.html`** — network-first, cache as fallback. A stale shell that boots
   and then fetches live data is acceptable; a stale shell you cannot get past is
   not.
4. **Fonts and icons** — cache-first.
5. **Everything else** — network, no cache.
6. **Offline fallback:** one page, in Dutch, in the token layer's material,
   saying that there is no connection and what happens next. It must **not** say
   the user is logged out — that is the exact mistake `App.tsx`'s docblock already
   warns about for the `offline` phase, and repeating it in the service worker
   would undo the fix.
7. The cache name carries the build hash. A deploy invalidates everything that is
   not immutable.

### B5 — The update flow

Never `skipWaiting()` unprompted. A silent reload while somebody is halfway
through approving a payment is an unacceptable failure mode for this product.

- A new worker installs and waits.
- The page detects the waiting worker and raises a toast — the `ToastProvider` in
  `main.tsx` already exists — reading, in Dutch, that there is a new version, with
  one button that applies it.
- The button posts `SKIP_WAITING` and reloads on `controllerchange`.
- If the user does nothing, the new version applies on their next cold start.

### B6 — The kill switch

A broken service worker on a domain is one of the hardest things to recover from
in web software: it can serve its own broken self forever. Build the escape hatch
**before** you need it.

- The worker fetches `/sw-kill` on activation. **The check is on the response
  body, and it must be** — `nginx.conf`'s last block is
  `try_files $uri $uri/ /index.html`, so an absent `/sw-kill` returns **200 with
  the dashboard's HTML**, not a 404. A status-code check would therefore
  self-destruct the worker on every activation. Require the body to be exactly
  `kill`.
- On a match: `registration.unregister()`, delete every cache the worker owns,
  reload all its clients.
- Ship no `/sw-kill` file at all. Recovery is then one `respond` directive in the
  `Caddyfile` — no build, no image, no deploy.
- Document it in `docs/08_operations/implementation.md` under the heading
  *"Als de service worker stuk is"*, with the exact Caddy directive written out so
  it can be pasted at 23:00 by someone who is not thinking clearly.

### B7 — The server configuration

`infra/deploy/nginx.conf` is 43 lines and currently handles three cases. Verified
2026-08-20: `/assets/` is `1y, public, immutable` ✓ · `= /index.html` is
`no-store` ✓ · `location /` is `try_files $uri $uri/ /index.html` ✓ · three
security headers are set with `always` ✓. What it does **not** have:

- **`location = /sw.js` → `add_header Cache-Control "no-cache" always;`**
  **This is the single most important line in the whole workstream.** A cached
  service worker is a service worker that can never be replaced. nginx serves
  `.js` under the `location /` block today, which means it inherits no
  cache-control at all and the browser's heuristic decides — which is precisely
  the situation you cannot recover from.
- **`location = /manifest.webmanifest`** → `Content-Type:
  application/manifest+json` and `no-cache`. nginx's default mime map has no entry
  for `.webmanifest`, so without this it goes out as `application/octet-stream`
  and some browsers will refuse to install.
- **`gzip_types`** currently lists `text/css application/javascript
  application/json image/svg+xml`. Add `application/manifest+json`.

Because `try_files` tries `$uri` first, real files at `/sw.js` and
`/manifest.webmanifest` are served correctly and are *not* swallowed by the SPA
fallback — but only once they exist. Verify that in the running container, not in
the config file.

`infra/deploy/Caddyfile`: the dashboard is served through
`handle { reverse_proxy dashboard:8080 }`, so nginx's headers pass through
unchanged. Verify that against a live response, do not assume it.

### B8 — The CI guard that must keep passing

The existing step *"Het dashboard belt niemand"* greps the built `index.html` for
`https?://`. Every path added by this workstream is root-relative, so it stays
green — **confirm that rather than assuming it**, and extend the step to also
assert the four things that must be true of an installable build:

- `dist/manifest.webmanifest` exists and is valid JSON;
- its `theme_color` and `background_color` equal the current value of
  `--surface-0` in `tokens.css`;
- every `icons[].src` resolves to a file that exists in `dist/`;
- `dist/sw.js` exists and contains **no** string matching `/api`.

That last one is a one-line grep that makes rule B4.1 mechanically true forever.

**Gate B:** `npm run build:web` produces a `dist/` that Chrome offers to install ·
the installed window shows the Stroomlijn icon in the OS task switcher · the icon
renders correctly under an Android maskable preview and an iOS rounded mask ·
`/api` appears nowhere in `sw.js` · the new CI assertions pass · a deliberately
mismatched `theme_color` fails the build.

---

## 5. WORKSTREAM C — THE HOMESCREEN

The deliverable is: **`app.stroomlijn.ai/` opened without a session shows what
Stroomlijn is and three ways forward. With a session it shows Overzicht. The
installed app's `start_url` is that same `/`.**

### C1 — Behaviour

Modify the `phase === 'anonymous'` branch in `App.tsx`:

| Address, no session | Renders |
|---|---|
| `/` | **the homescreen** |
| `/login` | `<Login />`, unchanged |
| `/register` | `<Register />`, unchanged |
| the four `PUBLIC_PATHS` | unchanged, and still checked **first** |
| any other path | `<Login />`, with one added line explaining that this address needs a session |

- The existing `intended.current` mechanism keeps working: someone who bookmarked
  `/uitzonderingen` still lands there after logging in. `/` must never be stored
  as an intent.
- `phase === 'restoring'` keeps its spinner. Someone with a stored session must
  **not** see the homescreen flash before Overzicht — that flash is the single
  most likely defect in this workstream and it is a test case, not a hope.
- `phase === 'offline'` is untouched. It is a different state with a different
  message and conflating the two would undo a fix Phase 9 made deliberately.

### C2 — Content

`apps/web/src/views/Home.tsx`. Every string Dutch. Every value from the token
layer. `style-guard.mjs` will hold you to both.

- **The mark and the name.** The B1 icon at a readable size, and *Stroomlijn*.
- **One sentence** saying what the product does. Take it from
  `current_state.md` §CURRENT VALUE PROPOSITION or from the site's `/` route
  description — do not compose a new one. There is one value proposition and it
  lives in one place.
- **Three doors, in this priority order:**
  1. **Inloggen** — primary, `→ /login`
  2. **Omgeving aanmaken** — secondary, `→ /register`
  3. **Bekijk hoe het werkt** — tertiary, `→ SITE.hoeHetWerkt`, external, with
     `EXTERNAL_LINK` and the existing `NewTabHint`. `site.ts` already holds these
     addresses and already documents why they must not be typed from memory.
- **The system-status pill.** `/api/health` is unauthenticated — `App.tsx` already
  relies on that in its offline branch. Someone who cannot log in deserves to know
  in one glance whether that is them or us. Reuse the pill from Overzicht; do not
  draw a second one.
- **The existing `PortalFooter`.** It already carries the links outward and the
  legal footing. Reuse it.

**What must not be on it:** no pricing, no feature list, no claim of any kind, no
customer logo, no statistic, no "trusted by", no product screenshot. Every one of
those is forbidden by `website.md`'s six copy rules, and every one of them belongs
on stroomlijn.ai where it is already written and already maintained.

### C3 — Form

Template A from `design_system.md`, at its simplest: one centred column, capped
width, generous vertical rhythm. It reuses `.login-page`'s canvas so that moving
between homescreen and login is a change of content and not a change of place.

Every rule in §2–§6 of `design_system.md` applies: four surfaces, three text
steps, the named type scale, 4 px spacing grid, `--radius-card` / `--radius-control`,
44 px minimum target on every door, one visible focus ring, `prefers-reduced-motion`
honoured, and **no value outside `tokens.css`.**

### C4 — Tests

In `apps/web/test/`, following the existing harness (`test/harness.tsx`):

- no session + `/` → the homescreen renders, and the password field does not;
- no session + `/login` → the login form renders, and the homescreen does not;
- no session + `/uitzonderingen` → the login form renders, and after a successful
  login the app navigates to `/uitzonderingen` and not to `/`;
- a stored session + `/` → **the homescreen never renders**, not even for one
  frame;
- the four `PUBLIC_PATHS` still take precedence over everything above;
- the three doors have accessible names and reachable focus;
- the external door carries `target="_blank"` **and** `rel="noopener noreferrer"`.

**Gate C:** all seven pass · `npm run style:check` clean · a keyboard user can
reach and operate all three doors · the installed PWA opens on the homescreen when
logged out and on Overzicht when logged in · a screen reader announces the three
doors by name.

---

## 6. WORKSTREAM D — FINISH THE SURFACES

Phase 9 and Phase 10 restyled the dashboard. Neither walked every screen at every
breakpoint — Phase 9's own report says so in §5 and names the nine screens it did
not walk. This workstream is that walk.

### D1 — Remove the dead markup

`views/Login.tsx:71–75`. Delete the `.app-orbs` block. Then, and this is the part
that matters more than the deletion:

**Write the guard that makes the whole class of defect impossible.** Extend
`scripts/style-guard.mjs` with a fifth rule: collect every string literal used as a
`className` across `apps/web/src/**/*.tsx`, collect every class selector defined
across the five stylesheets, and fail on any class that is used and never defined.
Handle the composite cases (`className="btn primary block large"`, template
literals, conditional expressions) — a rule that only catches the simple case will
pass on the next `Exceptions.tsx`.

Run it. **Fix everything it finds.** Phase 9 found six undefined classes on the
screen that is the product; Phase 10 left three on the screen every customer sees
first. There will be more, and finding them is the deliverable — not the deletion
of these three.

### D2 — Walk every screen

Sixteen addressable screens, derived from `DESTINATIONS` and its `owns` arrays in
`App.tsx` — not from memory:

| Destination | Address | Also owns |
|---|---|---|
| Overzicht | `/` | — |
| Verwerkingen & taken | `/executies` | `/uitzonderingen`, `/goedkeuringen` |
| Koppelingen | `/koppelingen` | `/koppelingen/geheimen`, `/koppelingen/webhooks` |
| Workflows | `/workflows` | `/templates` |
| Reconciliatie | `/reconciliatie` | — |
| Instellingen | `/instellingen` | `/team`, `/facturatie`, `/beveiliging`, `/activiteit`, `/systeem` |

Plus the editor (`/workflows/nieuw`, `/workflows/<id>`), plus the six
unauthenticated surfaces (`/login`, `/register`, and the four `PUBLIC_PATHS`), plus
the homescreen from Workstream C. **Twenty-four in total.** Verify each at
**1440, 1024, 768 and 375 px**:

1. **Empty state.** Mark, title, a sentence that says what will appear here, and
   an action where an action exists. Phase 9's report §4.5 corrected the claim that
   these were "four grey words" — verify each one individually rather than
   inheriting either characterisation.
2. **Loading state.** A skeleton whose height matches the answer, so the page does
   not jump under a cursor that was about to click.
3. **Error state.** Cause, consequence, action — in that order. *"Er ging iets
   mis"* only tells the reader that the code knows something they do not.
4. **The money rules**, all seven from `design_system.md` §7. In particular:
   a figure that is zero because nothing has happened reads `—`, not `€ 0,00`.
5. **Overflow.** A long Dutch tenant name, a 40-character e-mail address, an
   amount in the millions, 400 rows in a table, a workflow name with no spaces.
6. **Keyboard.** Every action reachable, one visible focus ring, no trap outside a
   sheet, and inside a sheet a trap that returns focus to its trigger.
7. **Accessibility tree.** Every icon-only control has a name; the collapsed
   sidebar keeps its labels clipped rather than `display: none`; every table has a
   header; every form control has a label.

Record the result as a table in the final report: screen × width × outcome. A
screen that was not walked is recorded as not walked. Do not write "OK" for a
screen you inferred was fine from a sibling.

### D3 — Contrast, re-measured

`design_system.md` §2.3 carries a full contrast table measured on 2026-08-19. It
notes one cell under AA: `--text-3` on `--surface-3` at 4.04. Verify that
`--text-3` never lands on `--surface-3` anywhere in the built CSS — the document
asserts it, and an assertion is not a measurement. If it does, that is a defect
with a known fix (`.tab-count` already uses `--text-2` for this reason).

### D4 — The stale comments

- `router.ts:6` — *"precies zeven schermen"*. Correct it, and while you are there
  check whether the reasoning it gives for hand-rolling a router still holds. If
  it does, say why in the corrected comment. If it does not, say that, and leave
  the router alone anyway — this is not the phase to add a router dependency.
- Grep `apps/web/src/**` for comments naming `styles.css`, fourteen destinations,
  the dark theme, orbs, glass, Inter or JetBrains Mono. Each is a comment that
  will mislead the next reader. The comment style in this repository is unusually
  load-bearing; a wrong one costs more here than in most codebases.

### D5 — Motion, verified in a real browser

Phase 9's report §5 is explicit that the environment it ran in did not composite
frames, so no transition was ever observed in flight — only its end states.
Whoever runs this phase must open the dashboard in a real browser and confirm:
the scroll edge fades rather than snaps, the title collapses rather than jumps, the
sheet slides, the mobile menu slides, and every one of those is instant and
complete with `prefers-reduced-motion: reduce`. If your environment also cannot
composite, **say so in the report and leave the claim unmade.**

**Gate D:** the new className guard passes with zero undefined classes · the
screen × width table is complete with no inferred rows · `npm run style:check`,
`npm run design:drift` and `npm test` are green · no comment in `apps/web/src`
describes a version of the interface that does not exist.

---

## 7. WORKSTREAM E — THE WEBSITE

### E1 — The portal switch, made throwable

`portal.ts` is correct: no link to a portal that does not exist. What is missing
is the procedure that turns it on. Write it into
`docs/08_operations/implementation.md` as an ordered, verifiable sequence:

1. `app.stroomlijn.ai` has an A/AAAA record and answers over TLS. *(founder)*
2. `VITE_STROOMLIJN_APP_URL=https://app.stroomlijn.ai` is set at website build
   time. *(build)*
3. The two 301s in `routes.ts` (`/inloggen`, `/aanmelden` → `/contact`) are
   replaced by the real addresses. *(code)*
4. Verify: *Inloggen* appears in the header, in the menu and in the footer, all
   three reach a login form, and `/inloggen` no longer redirects.

**Do not throw the switch in this phase.** Step 1 has not happened; throwing steps
2–4 first puts a dead link on the public site, which is W-05 exactly, and W-05 is
the reason the mechanism exists.

### E2 — The install page

One new route: `/app` — *"Stroomlijn op uw beginscherm"*. Purpose: an existing
customer asks *"can I get this as an app?"* and there is one address to send them
to. Content: what installing does, what it does not do (no offline approvals, no
notifications, the data still comes from the server), and the three-step
instruction per platform — Chrome/Edge on Windows and macOS, Safari on iOS,
Chrome on Android.

Constraints, all from `website.md`:

- The route joins `ROUTES` in `client/src/routes.ts` with its own `<title>` and
  meta description, so the prerender, the sitemap and `robots.txt` pick it up from
  the one table they all read.
- It must not claim the app does something it does not. **It is a window and an
  icon.** Say that.
- Behind `HAS_PORTAL`, like every other portal-facing element. Until there is a
  portal, the page describes something nobody can install — so it either does not
  render its instructions, or it is added in the same deploy that throws the E1
  switch. Choose one deliberately and write down which.
- `npm run check:budget` must stay green. A new route adds an HTML file to the
  per-route budget; measure it.

### E3 — Deployment configuration for the site

F-11: the website has no deployment configuration in the repository. Fix it in the
cheapest correct way, and say why the alternative was rejected:

- **Recommended:** a `stroomlijn-website` service in `docker-compose.yml` serving
  `dist/` behind the existing Caddy, with a second site block in the `Caddyfile`
  for `stroomlijn.ai` and a `www.` → apex redirect. One machine, one proxy, one
  certificate authority, one thing to restart.
- **The alternative** — a static host (Netlify, Cloudflare Pages, S3) — is
  genuinely cheaper and genuinely faster, and it adds a subprocessor. That is not
  a technical decision: it is a GDPR Article 30 entry and a line in
  `subverwerkers.md`, and OQ-P0-005 is still open. **Write the recommendation and
  the reasoning; leave the choice to the founder** as an open item in §11.

Either way, the `Caddyfile`'s security headers must apply to the site as well as
the app, and `stroomlijn.ai` must not send `noindex` — the app does, and the site
must not inherit it.

### E4 — Consistency pass

The site and the dashboard now diverge on purpose (DEC-022). Verify that the
divergence is the *recorded* one and nothing more:

- `npm run design:drift` clean, and the five deliberate divergences it prints
  match `design_system.md` §1 word for word.
- The site's favicon and the dashboard's are the same mark (B2).
- The tone matches. A customer clicking *Inloggen* on stroomlijn.ai should feel
  they went one door further into the same building, not into a different company.
  That is a judgement, so make it explicitly, in one paragraph, in the report.

**Gate E:** website CI job green including `check:budget` · every route still has a
unique title in the prerendered HTML · an unknown address still returns a real 404
· the E1 runbook is written and its four steps are individually verifiable · the
deployment recommendation is written with its trade-off stated.

---

## 8. WORKSTREAM F — THE SHOPIFY CONNECTOR

This is the largest workstream and the only one that moves the business rather
than the polish. `current_state.md` names two genuinely missing things; this is the
one that is code.

**Read `docs/05_integrations/shopify.md` in full before writing a line.** It is a
design brief with verified rate-limit facts and sourced constraints. It is also
`status: research` and needs to become `status: active` at the end of this
workstream, with every open question in it either answered or restated as still
open.

### F1 — The decision that comes first

**DEC-009 is OPEN: public app or custom app per merchant.** The brief recommends
custom apps for the first three pilots — no Shopify review, days instead of
months. That recommendation is sound and it is still a founder decision.

**If DEC-009 is unresolved when this workstream starts: build for the custom-app
path, and say in the code and the docs that that is what you did.** The OAuth flow
differs; the GraphQL client, the cost-aware throttle, the cursor persistence, the
bulk backfill, the webhook verification and the canonical normalisation do not.
That is the great majority of the work and none of it is wasted either way.
`AGENTS.md` §WHEN TO STOP AND ASK applies if the difference turns out to be larger
than that — stop and ask rather than guessing.

### F2 — What to build

Per the brief, in dependency order:

1. **GraphQL Admin API client** in `packages/connectors/`. **Not REST** — REST is
   legacy and new public submissions must be GraphQL (SRC-004).
2. **Cost-aware throttling.** Read `extensions.cost.throttleStatus` on **every**
   response and pace from it. Do **not** hardcode a requests-per-second limit;
   Shopify's model is a calculated-cost leaky bucket and a request-count limiter
   is the wrong shape. Single query ≤ 1,000 points; mutations cost 10.
3. **OAuth / installation** with **minimum scopes**, each justified in writing in
   the integration doc. Likely `read_orders`, `read_refunds`, `read_customers`.
   **Never a write scope** — Stroomlijn does not write to Shopify, and a write
   scope we never use is a liability we cannot explain to Peter. Verify whether
   `read_all_orders` (orders older than 60 days) needs Shopify approval; the brief
   flags it as unverified and it stays unverified until checked against vendor
   documentation, per `AGENTS.md` §API INTEGRATION RULES.
4. **PKCE.** MED-05 in `audit.md` says to build it once in the declarative layer
   while there are only two providers. There are still only two. Build it here.
5. **Bulk operations for backfill.** They bypass cost and rate limits entirely.
   The brief calls not using them for backfill a design error. It is.
6. **Cursor persistence per resource**, advanced **only after** processing is
   durably stored — `AGENTS.md`, and the reason is that a cursor advanced on an
   HTTP 200 loses data the first time the process dies.
7. **Webhooks:** receive → verify HMAC → persist raw → deduplicate
   (`UNIQUE(source, tenant_id, external_event_id)`) → enqueue → 200 fast →
   process async. Never heavy work before the 200. The existing webhook ingress in
   `routes/webhooks.ts` already does this correctly for Mollie — **follow it, do
   not reinvent it.**
8. **Normalisation to `CanonicalTransaction`.** DEC-014: **no provider name
   appears in the canonical core**, and an `Order` is optional throughout. If
   adding Shopify would require changing the matching engine, the canonical model
   is wrong and the model gets fixed — not the engine.
9. **Contract tests with realistic fixtures, including the ugly cases:** partial
   refunds, cross-period settlements, chargebacks, duplicate webhooks, an order
   with no payment, a payment with no order, a refund that arrives before the
   order it refunds.

### F3 — The golden test

`AGENTS.md`: financial logic needs a golden test — input → expected match →
expected exception → expected action → expected ledger effect. Shopify order →
Mollie payment → Exact open item, through `packages/finance`, end to end, with the
ugly cases from F2.9 each producing the *named* exception code from the
21-code taxonomy rather than a generic failure.

Add the new cases to the validation corpus so `npm run test:corpus` covers them.
**Do not update the golden files to match new output** — that removes the guard,
and the CI step says so out loud.

### F4 — The unanswered question at the centre

The brief names it and it has not moved:

> *How do Shopify's own `transactions` reconcile against Mollie payments when
> Mollie is the gateway? This is the crux of the matching design and must be
> answered with real data before building.*

`current_state.md` priority 4 says the same thing —
OQ-P0-SHOPIFY-MOLLIE-REFERENCE, *"hours of work, still unanswered"*.
`contradictions.md` CON-03 says the matching hierarchy rests on a fact Mollie's
documentation does not support, and it is **OPEN and BLOCKING**.

**Build the connector so that the answer is a configuration, not a rewrite.**
Reference extraction is a named, tested, swappable strategy with an explicit
fallback chain, not an assumption baked into the matcher. Then write down, in
`shopify.md`, exactly which reference field the implementation currently prefers
and what evidence — if any — supports it. If the answer is "none yet", write
"none yet".

**Gate F:** contract tests green against realistic fixtures including every ugly
case · the golden suite passes · corpus green with the new cases and unmodified
golden files · zero occurrences of `shopify` in `packages/finance` · every scope
justified in writing · the cost throttle demonstrably paced from
`extensions.cost` rather than a constant · CON-03 restated in `shopify.md` with
whatever evidence now exists.

---

## 9. WORKSTREAM G — PRODUCTION READINESS

Not a deployment. The artefact that makes a deployment a checklist instead of an
adventure.

### G1 — The runbook

`docs/08_operations/implementation.md`, rewritten as an ordered sequence where
each step has a command, an expected output and a rollback. From bare host to a
working `app.stroomlijn.ai`:

host prepared · `.env.production` filled from `.env.production.example` (every
variable explained, every secret generated with the documented command, never
invented) · `docker compose run --rm control-plane npm run db:prepare` · RLS
verified · `docker compose up -d` · Caddy obtains its certificate · `/api/health/deep`
returns 200 with every required component `ok` · `npm run finance:preflight` ·
backups scheduled and a **restore rehearsed** · `purge_expired_audit_log()` and
`expire_stale_approvals()` scheduled — both exist since migration 007 and MED-03
notes the first still needs scheduling · Prometheus scraping and the Grafana
dashboard imported from `infra/observability/`.

**The restore rehearsal is the step that gets skipped.** Phase 6 recorded it as
not automated. A backup nobody has restored is a hope. It goes in the runbook with
its own expected output.

### G2 — The founder checklist

One document, `docs/08_operations/founder_checklist.md`, listing every action no
agent can perform, each with what it blocks and what it costs. From the open
registers:

| # | Action | Blocks | Register |
|---|---|---|---|
| 1 | Incorporate, or decide to trade as a sole trader | DPA signing, first pilot | DEC-011, OQ-P0-006, B5 |
| 2 | Choose hosting and data residency; sign the provider's DPA; record the subprocessor | Deployment, GDPR Art. 30 | DEC-010, OQ-P0-005, B1 |
| 3 | Register `app.stroomlijn.ai` DNS | Everything customer-facing | B1, F-10 |
| 4 | Create the Shopify Partner account; decide DEC-009 | Shopify connector distribution | DEC-009, B3 |
| 5 | Run the ten G0 discovery interviews | The whole roadmap | G0, B4, ASM-001 |
| 6 | Run the pricing test inside those calls | DEC-013 validation | CON-04 |
| 7 | Trial ZioSync, xCore, Combidesk (<€100) | HIGH-05, differentiation | OQ-P1-005 |
| 8 | Obtain one merchant's real export; run the offline match test | G2 gate | OQ-P1-001, CON-01 |
| 9 | Answer the Shopify↔Mollie reference question on live data | Matching design | CON-03, F4 |
| 10 | Decide website hosting (E3) | Site deployment | E3 |

Order them by *"cheapest thing that could invalidate everything after it"*, which
puts 5 and 8 near the top and 1–4 below them. `current_state.md` already argues
this and `contradictions.md` CON-02 is the objection to the current ordering —
cite both, and do not quietly resolve CON-02 by reordering. It is a founder
decision.

### G3 — Close the operational registers

Re-read `risk_register.md`, `failure_modes.md` and `connector_failures.md`
against what now exists. Every entry: still true · mitigated (with evidence) ·
superseded. The Shopify connector adds new failure modes — a bulk operation that
never completes, a cost budget exhausted mid-backfill, a webhook that arrives
before its OAuth token is stored. Add them.

**Gate G:** every runbook step has a command and an expected output · the restore
rehearsal is written with its expected output · the founder checklist covers every
OPEN item in `decisions.md`, `open_questions.md` P0 and `current_state.md`
§CURRENT BLOCKERS, with nothing invented and nothing omitted.

---

## 10. GUARDS AND BUDGETS

This phase adds five guards and inherits every existing one. A guard that is not in
CI is a suggestion.

| Guard | New? | Catches |
|---|---|---|
| `style:check` — rule 5: undefined className | **new (D1)** | F-03, and every future recurrence |
| `style:check` — rule 6: manifest colours track `--surface-0` | **new (B3)** | a theme colour drifting from the token |
| `docs:check` — `last_updated` vs git | **new (A7, DEC-025)** | F-06 |
| `docs:check` — reads the platform README | **new (A7)** | F-05 |
| CI — `sw.js` contains no `/api` | **new (B8)** | a cached financial response, forever |
| `doctor` — `.nvmrc` vs three `engines` fields | **new (A8)** | F-14 |
| `design:drift` — `favicon.svg` byte-compared | **extended (B2)** | one mark updated, the other not |
| `style:check`, `design:drift`, `docs:check`, `docs:inventory`, `licence:audit`, `test:corpus`, `check:budget`, *"Het dashboard belt niemand"*, `schone-kloon` | existing | keep them all green |

**Budgets.** Phase 9 set the number that protects the customer: **first-load CSS
+13.5 % gzipped** was accepted where +96 % raw was not. Hold to the gzipped
figure.

| Budget | Ceiling |
|---|---|
| First-load JS, gzip | no more than **+3 %** over the measured pre-phase value |
| First-load CSS, gzip | no more than **+5 %** over the measured pre-phase value |
| Service worker, raw | **≤ 6 kB** — if it needs more it is doing something it should not |
| Icons, total committed | **≤ 60 kB** |
| New runtime dependencies | **0** |
| New devDependencies | `sharp`, only if B2 needs it at build time; prefer committed output |

Measure before you start. Put both numbers in the report.

---

## 11. HOW TO WORK

### 11.1 The order

```
A  Truth ─────────────────► everything else reads these documents
│
├─ B  The app ────┐
│                 ├──► the manifest's start_url is only correct once C exists
├─ C  Homescreen ─┘
│
├─ D  Surfaces ──► independent of B and C; do it while they settle
│
├─ E  Website ───► needs B's icon (E4) and C's existence (E2)
│
├─ F  Shopify ───► independent of everything above; the largest; start it early
│                  and run it beside the others
│
└─ G  Readiness ─► last, because it documents the finished state
```

If you have to stop early, stop after a completed workstream, never inside one.
A half-finished service worker is worse than none.

### 11.2 The discipline

Follow `AGENTS.md` §WORKFLOW FOR EVERY CHANGE for every change — all twelve steps.
Steps 3 (security implications), 4 (failure modes) and 9 (update the canonical
document) are the ones that get skipped and this is the phase that cannot skip
them.

- **Measure, do not recall.** Every number in the report is a command output or a
  file read. If your environment cannot measure something — and Phase 9's report
  §5 documents four such things honestly — **say what you could not measure and
  why**, and leave the claim unmade.
- **Never invent a number.** `AGENTS.md`: inventing a plausible number to make
  something look finished is the worst available outcome. Say "unknown".
- **Never weaken a test to make CI green.** If a test is wrong, fix it
  deliberately and say so in the commit.
- **One changelog line per change**, in `docs/00_meta/changelog.md`.
- **Stop and ask** when a change would contradict a `DEC-`, when a requirement
  conflicts with a security rule, when an external API behaves differently from
  its documentation, when you are about to delete something that works, or when
  you would have to invent a number to finish.

### 11.3 Commit discipline

One workstream per branch. One coherent change per commit. Commit messages in the
repository's existing style — what changed and why, not what file was touched.
Never commit a `.env`; the CI guard will catch it and working around a guard is a
release blocker, not a review comment.

---

## 12. RELEASE GATES

All seven, in order. A gate that is "mostly passed" has not passed.

| Gate | Passes when |
|---|---|
| **G-A Truth** | No `source_of_truth: true` document contradicts the code. `docs:check` green with the DEC-025 check live and proven to fail on a stale date. Four decisions recorded. Phase 10 in the changelog. |
| **G-B App** | Installs on Windows, macOS, Android and iOS from a production build. Correct icon in the OS task switcher and under both mask previews. `/api` appears nowhere in `sw.js`. The kill switch is documented and tested. `no-cache` on `/sw.js` verified in the served response, not in the config file. |
| **G-C Homescreen** | `/` without a session is the homescreen; with a session it is Overzicht, with no flash. Seven tests green. Three doors keyboard-reachable and named. |
| **G-D Surfaces** | Zero undefined class names. The screen × width table complete, with nothing inferred. `style:check` and `design:drift` green. No stale comment in `apps/web/src`. |
| **G-E Website** | Website CI green including `check:budget`. Unique titles, real 404. The E1 runbook written and each step verifiable. Deployment recommendation written with its trade-off. |
| **G-F Shopify** | Contract tests green including every ugly case. Golden suite green. Corpus green with unmodified golden files. No provider name in `packages/finance`. Every scope justified. |
| **G-G Readiness** | Every runbook step has a command and an expected output. Restore rehearsal written. Founder checklist covers every OPEN register item. |

**And the gate over all of them:**

> `npm run typecheck && npm test && npm run style:check && npm run design:drift &&
> npm run docs:check && npm run test:corpus && npm run licence:audit &&
> npm run build:web`
>
> — green, from a clean clone, with **0 skipped tests**, against a real
> PostgreSQL 18.4 on a non-superuser role. Plus the `website` job and the
> `schone-kloon` job.

---

## 13. WHAT NOT TO DO

- **Do not build a native app.** No Electron, Tauri, Capacitor, React Native, App
  Store, Play Store, or code-signing certificate. DEC-023 draws the line; stay
  behind it.
- **Do not cache an API response.** Not once, not with a short TTL, not
  stale-while-revalidate, not "just the health check". B4.1 and the CI grep exist
  to make this mechanically impossible.
- **Do not `skipWaiting()` without asking.** Somebody is mid-approval.
- **Do not turn the homescreen into a landing page.** No pricing, no claims, no
  statistics, no logos, no screenshots. Those live on stroomlijn.ai.
- **Do not throw the E1 portal switch** before DNS exists. That is W-05, again.
- **Do not touch the auth token storage.** §1.3. Report it, leave it.
- **Do not extend the workflow editor, the templates or the six generic
  connectors.** Frozen. Do not delete them either.
- **Do not add a runtime dependency.** Zero. If something seems to need one, it is
  the wrong shape.
- **Do not restyle anything.** Phase 10 is done. This phase finishes it.
- **Do not update a golden file to make the corpus pass.**
- **Do not claim production-readiness.** The five sentences in §1.4 are still true
  at the end of this phase, and the report says so.

---

## 14. DELIVERABLES

1. **Code**, on branches per workstream, every gate green.
2. **`docs/00_meta/phase11_final_report.md`** — the house format:
   - §1 the headline, in one honest paragraph;
   - §2 before and after, **measured**, in a table, for every number this phase
     moved;
   - §3 evidence — command outputs, file paths, computed values;
   - §4 where this deviates from the brief, and why (there will be deviations;
     recording them is the deliverable, not the absence of them);
   - §5 **what was not verified and cannot be claimed** — Phase 9's §5 is the
     model, and it is the most valuable section in that document;
   - §6 found in passing;
   - §7 how to reproduce every claim.
3. **`docs/00_meta/changelog.md`** — a Phase 10 entry (A9) and a Phase 11 entry.
4. **`docs/00_meta/decisions.md`** — DEC-022, DEC-023, DEC-024, DEC-025.
5. **`docs/08_operations/founder_checklist.md`** — new.
6. **`docs/08_operations/implementation.md`** — rewritten as the runbook.
7. **`docs/05_integrations/shopify.md`** — `status: active`, every open question
   answered or restated.
8. **`docs/03_product/design_system.md`** — the homescreen added as a template or
   an explicit variant of Template A.
9. **`docs/00_meta/current_state.md`** — true on the day it is written.
10. **`docs/00_meta/audit.md`** — every finding statused; the fourteen from §1.2
    added.

---

## 15. THE SENTENCE TO CHECK YOUR WORK AGAINST

Before you call any part of this finished, read what you built against this:

> **Mo taps a Stroomlijn icon on his phone at 09:07. It opens in its own window,
> no browser bar, and it knows who he is. Three exceptions are waiting. He reads
> what happened, what is proposed and what changes if he approves, and he clears
> all three with his thumb. At 09:11 the queue is empty. Nothing he saw was
> cached, nothing he read was invented, and every figure on the screen can be
> traced to a document that is true today.**
>
> **And Sanne, who has never logged in, opens the same address on her laptop. She
> is not asked for a password. She is told in one sentence what this is, offered
> three ways forward, and shown that the service is up.**

If any clause of that is not true of what you built, that clause is the next task.

---

## APPENDIX — WHAT REMAINS TRUE AFTER THIS PHASE

Write this into the final report, unedited, so that nobody reading a green CI run
draws the wrong conclusion:

> Stroomlijn has **zero customers**, **zero revenue**, **no legal entity** and
> **nothing deployed**. It has **never processed a real transaction**. **None** of
> the ten G0 discovery interviews has taken place. The prices are **hypotheses**.
> The match rate is **unmeasured**. The market size is **uncomputed**. Eight
> contradictions in `contradictions.md` are **open**, four of them **blocking**,
> and all of them are founder decisions.
>
> This phase made the software finished. It did not make the business real. The
> cheapest thing that could invalidate everything above it is still a phone call
> to ten merchants, and it still costs under €100 and about a week.
