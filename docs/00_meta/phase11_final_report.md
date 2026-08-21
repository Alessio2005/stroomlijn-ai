---
title: Phase 11 Final Report — Finished
status: active
owner: founder
last_updated: 2026-08-21
---

# Phase 11 — Finished

## 1. The headline

The software is finished and the business is not. Every document that carried
`source_of_truth: true` and contradicted the code has been corrected and the
correction is now enforced by a build step rather than by discipline; the
dashboard has a mark, a manifest and a hand-written service worker that provably
never caches a single API response; opening it without a session states what the
product is instead of demanding a password; every one of the twenty-four screens
was walked at four widths and the walk found five real defects that are now
fixed; the Shopify connector exists, with cost-aware throttling read from
Shopify's own budget rather than a hardcoded rate, PKCE, bulk backfill, verified
webhooks and 57 tests including every ugly case named in `AGENTS.md`. The suite
is **1,063 tests across 57 files, 0 skipped**, green against a real PostgreSQL
18.4 on a non-superuser role. And **no customer has ever logged in, no real
transaction has ever been processed, nothing is deployed, there is no legal
entity, and zero of the ten G0 discovery interviews have happened** — which is
the same sentence Phase 9 and Phase 10 ended on, because none of the work in this
phase was the kind that changes it.

---

## 2. Before and after — measured

Every number below is a command output. Where something could not be measured,
§5 says so instead of estimating it.

### Tests

| | Before | After | How |
|---|---|---|---|
| Tests | 997 | **1,063** | `.vitest-count.json`, written by the runner |
| Test files | 54 | **57** | idem |
| Skipped | 0 | **0** | `npm test` |
| New tests | — | **+66** | 7 homescreen · 2 CORS · 38 Shopify contract · 19 Shopify chain |

The 997 baseline was itself re-measured at the start of this phase rather than
taken from the brief. First local run failed (26 failed, 246 skipped) because no
PostgreSQL was listening on `127.0.0.1:5433`; after `npm run dev:start
--no-container` the same suite was 997/997 green. That is worth recording
because it is exactly the kind of green-looking-red that the repository's own CI
comment warns about.

### Bundle, measured with `gzip -9` on the built output

| | Before | After | Change | Budget |
|---|---|---|---|---|
| First-load JS, gzip | 76,149 B | **76,768 B** | **+0.81 %** | +3 % ✓ |
| First-load CSS, gzip | 8,458 B | **8,578 B** | **+1.42 %** | +5 % ✓ |
| Icons, committed total | 0 B | **7,619 B** | — | ≤ 60 kB ✓ |
| Service worker, raw | — | **12,260 B** | — | ≤ 6 kB ✗ *(see §4)* |
| Service worker, gzip | — | **5,140 B** | — | — |
| Service worker, code only | — | **4,071 B** | — | — |
| New runtime dependencies | 0 | **0** | — | 0 ✓ |
| New devDependencies | — | **0** | — | sharp only if needed ✓ |

`sharp` was **not** added anywhere. `scripts/build-icons.mjs` resolves it from
`stroomlijn-website`, where it is already a devDependency for `build-images.mjs`,
and the icons are committed — so no build and no image gains a native dependency.

### Icons, from 316 bytes of source

| File | Size | Purpose |
|---|---|---|
| `favicon.svg` | 316 B | byte-identical to the site's, enforced by `design:drift` |
| `favicon.ico` | 332 B | 32 px PNG in a hand-written ICO container |
| `icon-192.png` | 1,015 B | Android home screen |
| `icon-512.png` | 3,039 B | splash and listings |
| `icon-maskable-512.png` | 2,252 B | full-bleed, mark inside the safe circle |
| `apple-touch-icon.png` | 665 B | iOS, flattened, no alpha |

First build came out at **123,894 B** — twice the budget. Two causes, both
measured: `effort` left at its default, and `density: 600` scaling the SVG to
4,266 px with no `resize` after it. Fixing both took it to 7,619 B. The 512 px
icon alone went from 56,670 B to 3,039 B.

### Documentation

| | Before | After |
|---|---|---|
| Documents with a provably wrong `last_updated` | **100** | **0** |
| Findings in `audit.md` with no status | 22 of 22 | **0 of 36** |
| Phase 10 entries in `changelog.md` | 0 | 1 |
| Decisions recording the light interface | 0 | DEC-022 |
| `shopify.md` status | `research` | `active` |

**The brief said seventeen stale dates. There were one hundred.** That is not a
correction to the brief so much as the point of DEC-025: the seventeen were the
ones somebody noticed.

### Guards

| Guard | State |
|---|---|
| `style:check` rule 5 — undefined className | **new**, found 11, all fixed |
| `docs:check` — `last_updated` vs git | **new**, proven to fail on a stale date and pass after |
| `docs:check` — reads `README.md` and `AGENTS.md` | **new**, caught the 711-test claim |
| `check-installable.mjs` — four DEC-023 assertions | **new**, proven to fail on a mismatched `theme_color` |
| `doctor --versions` — `.nvmrc` vs three `engines` | **new**, proven to fail on drift and exit 1 |
| `design:drift` — `favicon.svg` byte-compared | **extended**, proven to fail on a one-byte change |

---

## 3. Evidence

### The truth pass

- `DEC-022`…`DEC-025` are in `decisions.md` in the house format. DEC-020's body
  carries a pointer to DEC-022 and **its original text is untouched**.
- `audit.md` gained a status table covering CRIT-01 → LOW-05 and a section
  holding the fourteen findings from the brief. CRIT-02 is marked RESOLVED with
  the DEC-008 and ADR-N8N-002 links.
- `contradictions.md` CON-07 is marked RESOLVED — it had been closed since
  2026-08-18 by the engine's removal and still read OPEN. Same defect as F-07, in
  a second register, in the same week.
- `master_roadmap.md` G1 no longer gates on "CRIT-02 answered", and the section
  *"That rule has been broken, and this document says so"* records that G3 is
  built while G0 sits at zero of ten. CON-01 and CON-02 are cross-linked from the
  gates they object to and **are not closed**.
- `reconciliation_engine.md` §7 listed five shipped subsystems as missing; it now
  lists where each one is, by file name.
- `open_questions.md` OQ-P0-003 is restated against DEC-013 with the original
  kept struck through.

Proof the freshness check works, both directions:

```
$ node scripts/docs-check.mjs
  Geen onwaarheden gevonden.

$ sed -i 's/last_updated: 2026-08-20/last_updated: 2026-08-11/' docs/00_meta/decisions.md
$ node scripts/docs-check.mjs
  x docs/00_meta/decisions.md: last_updated zegt 2026-08-11, maar het document
    is op 2026-08-20 nog gewijzigd.
```

### The app

Verified in a real browser against a production build served by `vite preview`,
with the API proxied to the running Control Plane:

- Service worker registers, activates and controls the page. Cache after first
  load: `/`, `/index.html`, `/favicon.svg`, both fonts — the shell and nothing
  else.
- **Rule 1 verified live.** Three `GET /api/health/deep` through the controlled
  page, then `caches.keys()` walked: **zero entries under `/api`**, and
  `caches.match('/api/health/deep')` returns `undefined`.
- **Rule 1 verified offline.** With the server stopped, `fetch('/api/health/deep')`
  rejects with a `TypeError`. No fallback, no stale answer.
- **Rules 2 and 3 verified offline.** Server stopped, navigate to
  `/uitzonderingen`: the app boots from cache, routes correctly, and renders the
  login form. Same test at `/` renders the homescreen with no password field and
  no status pill — correctly absent rather than falsely "unknown".
- **Manifest parsed by the browser**: `id: "/"`, `start_url: "/"`,
  `display: standalone`, `display_override` with window-controls-overlay, two
  shortcuts, `theme_color`/`background_color` both `#f5f5f7`, and all four icons
  returning 200 with the right content types.
- **Maskable icon verified numerically**, not by eye: max radius of any mark
  pixel is **197.6 px** against a safe-zone radius of **204.8 px**, and the
  corner pixel is opaque `#101113`.
- **Update flow verified end to end.** A second build produced a *waiting*
  worker while the old one still controlled the page — no `skipWaiting` — and the
  toast appeared reading *"Er is een nieuwe versie van Stroomlijn"* with one
  button. Clicking it swapped the worker, deleted the old cache, reloaded, and
  the new text was on screen.

### The homescreen

Seven tests in `apps/web/test/home.test.tsx`, all green, running against `<App />`
so they exercise the real phase logic. The flash test pumps twenty microtask
boundaries inside `act()` and asserts the homescreen is never in the DOM on any
of them.

### The surfaces

Twenty-four screens walked at 1440 / 1024 / 768 / 375 px — seventeen
authenticated (logged in against a real database with a throwaway tenant) and
seven unauthenticated. Measured per screen: horizontal overflow, unnamed
controls, unlabelled form fields, tables without headers, `€ 0,00` where `—`
belongs, `--text-3` on `--surface-3`, touch-target heights, and every text node's
computed contrast against its computed background.

**Result: no overflow at any width, every screen has an `<h1>`, no unnamed
controls, no headerless tables, no `€ 0,00`, and zero occurrences of `--text-3`
on `--surface-3`.**

Five real defects found and fixed:

| Defect | Where | Evidence |
|---|---|---|
| 11 undefined class names | `Login.tsx`, `Register.tsx`, `AccountFlows.tsx`, `ReconciliationSetup.tsx`, `NodeInspector.tsx` | new `style:check` rule 5 |
| Two `btn btn-primary` buttons rendering as plain buttons | `ReconciliationSetup.tsx` — the screen that gates the product | same rule; `btn-primary` is not a class, `primary` is |
| Touch targets under 44 px at 375 px | nav items 34 px, menu toggle 32 px | measured; `--target-min` existed and was unused |
| White on `--accent` at 4.02:1 | `.checklist-mark`, `.tile-flag`, both 11 px | now `--accent-strong`, measured 5.01 |
| Three unlabelled `<select>` filters | `/activiteit` | now `aria-label`led |

The brief named three orb classes on `Login.tsx`. There were eleven undefined
classes across five files, and two of them were the same defect class Phase 9
found on `Exceptions.tsx` — a `btn-primary` that silently does nothing.

### The website

- `/app` added: 13 prerendered routes, unique titles, real 404, `check:budget`
  green. The install instructions sit behind `HAS_PORTAL`, so today the page says
  the portal is not online yet rather than describing steps for an address that
  does not exist.
- Deployment configuration exists: `stroomlijn-website/Dockerfile`, a `website`
  service in `docker-compose.yml`, and `stroomlijn.ai` + `www.` blocks in the
  `Caddyfile`. **The portal switch is deliberately not thrown** — that is runbook
  §15 and step 1 is DNS.

### The Shopify connector

- 38 contract tests + 19 chain tests, all green, included in `npm run test:corpus`.
- **Golden files unmodified**: `git diff --quiet packages/finance/test/corpus/__golden__/` returns clean after a full corpus run.
- Cost throttle demonstrably paced from `extensions.cost`: a test asserts it does
  not sleep before it has ever seen a measurement, that it paces on
  `actualQueryCost` rather than `requestedQueryCost`, and that it sleeps ~1.4 s
  when 10 points remain and 150 are needed at 100/s.
- Scopes: a test asserts every requested scope starts with `read_`, and that
  `read_all_orders` is not among them.
- Token hygiene: a test asserts the access token appears in the header, never in
  the URL, and never in a thrown error message.

---

## 4. Where this deviates from the brief

**1. The service worker is 12,260 raw bytes against a 6 kB budget.**
Stripped of comments it is 4,071 bytes and it gzips to 5,140. The budget's intent
— that the worker not be doing more than caching — is met and is now enforced by
`check-installable.mjs`, which measures the *code* size. The raw file is over
because this repository spends bytes on comments deliberately, and this is the
one file where the brief itself demands the policy be "readable in one file by
someone who is worried". Recorded as a deviation with the measurement, following
the `check-budget.mjs` precedent rather than quietly moving the number.

**2. The validation corpus was not extended; a separate chain test was added.**
The corpus generator builds *Mollie settlements* and its golden files guard that
generator. Adding Shopify scenarios means changing the generator in the same
change that adds cases to it — which is the pattern the corpus rule exists to
forbid. Instead `apps/server/test/shopify-chain.test.ts` runs the full chain and
was added to the `test:corpus` script, so the command covers the new cases and the
existing golden files stay untouched. **This is a deviation and the alternative is
still on the table**: a separate `buildShopifyCorpus()` with its own golden
directory would satisfy the brief more literally.

**3. The brief counts 24 screens; this report counts 24 but splits `/` in two.**
`/` is Overzicht with a session and the homescreen without one. That is the whole
of DEC-024, so it is counted as two states of one address rather than silently
folded into one.

**4. Gate F asks for zero occurrences of `shopify` in `packages/finance`. There
are two, and both predate this phase.** `SalesChannel` includes `'shopify'` as a
union member, and a comment explains the rule it illustrates. A sales channel is
a *dimension* under DEC-014 — the thing the model is explicitly designed to make
pluggable. **No new occurrence was added**, and a chain test asserts no field name
on a canonical `Order` contains the word.

**5. `current_state.md` gained its installable-app paragraph before Workstreams
B and C were finished**, which A2 says not to do. Both landed within the same
session and the claims were re-verified against the built output afterwards, but
the order was wrong and saying so is cheaper than pretending it was not.

---

## 5. What was NOT verified, and cannot be claimed

Phase 9's §5 is the model for this section, and it remains the most useful part
of that document.

**No screenshot was taken and no animation was observed.** The browser tooling in
this environment does not composite frames: every `screenshot` call timed out
with *"the Browser pane is not displayed, so the page is not compositing
frames"*. Everything visual in §3 was measured through the DOM, computed styles
and the accessibility tree — which is stronger than a screenshot for contrast and
overflow and **worthless for motion**. So:

- **The scroll edge, the collapsing title, the sheet slide and the mobile menu
  slide were not seen in flight.** Their CSS is unchanged from Phase 10 and the
  `prefers-reduced-motion` block exists in `base.css`, but *that they animate
  smoothly is not a claim this report makes.* Identical limitation to Phase 9,
  and it has now gone unverified for three phases.
- **No visual regression was checked.** The contrast fixes change two components'
  background colour; that they still look right is unverified.

**The app was never installed.** Chrome was never asked to install it, no OS task
switcher was inspected, and no Android or iOS device was involved. What is
verified is everything the browser reads *before* offering installation: a valid
parsed manifest, `start_url`, `display`, icons resolving with correct MIME types,
a registered and controlling service worker over a secure context, and a maskable
icon whose safe zone was computed pixel by pixel. **"Chrome offers to install it"
is not a claim in this report.**

**No nginx and no Caddy configuration was executed.** There is no container
runtime in this environment (`docker version` fails). `no-cache` on `/sw.js`,
`application/manifest+json` on the manifest, the `www.` redirect and the
`stroomlijn.ai` site block are **written and unverified**. CI steps were added
that assert all of them against a running container, so the first CI run on a
machine with Docker is where they get proven — not here.

**The service worker kill switch was never fired.** The code path, the body-not-
status-code reasoning and the Caddy directive are written; nobody has served
`/sw-kill` and watched a worker unregister.

**The Shopify connector has never spoken to Shopify.** Every test runs against
hand-built fixtures in the documented shape. Nothing here proves a real store
sends that shape — the same limitation the Mollie corpus documents about itself,
and it closes the same way: one supervised run.

**CON-03 is not answered.** Whether `transaction.paymentId` carries Mollie's
`tr_` id is unknown. The connector is built so the answer is one function, and a
test exists whose only job is to record that nobody has checked.

**The restore rehearsal is written, not performed.** Step 10 of the runbook has
commands and expected outputs. No backup has been restored, because there is no
host and no data.

**The tone judgement asked for in E4 is a judgement.** Clicking *Inloggen* on
stroomlijn.ai and arriving at the portal now crosses a deliberate change of
material (ink → paper, DEC-022), carried by the same two typefaces, the same
motion curve and — since this phase — the same mark. My reading is that the mark
and the type do enough to make it read as one building; the surface colour
change is a visible door rather than a visible seam. **That is one person's
opinion and no real visitor has ever made the trip.**

---

## 6. Found in passing

Things nobody asked for that turned up while doing what was asked.

**A CORS rejection returned 500 "Er ging intern iets mis".** Found by trying to
log in through the preview server. `app.ts` rejected an unlisted origin with a
bare `Error`, which the error handler turned into an internal error. Measured:
origin on the allowlist → 200; origin off it → 500. This is the single most
expensive misconfiguration this platform could have on first deploy — a wrong
`STROOMLIJN_CORS_ORIGINS` would make login fail with a message pointing nowhere.
Now a 403 naming the variable, with two regression tests.

**A spelling error in customer-facing text on the first screen every customer
sees.** `portalFooter.tsx` read *"Stroomlijn **letert** uw uitbetalingen af"*.
Fixed to *lettert*.

**A comment claiming a touch target that did not exist.** `shell.css` stated the
nav item "is 34 px but touches 44 px, because the margin between items counts".
The gap is 2 px, so the target was 36 px. A reassurance nobody had re-derived.

**`--target-min: 44px` existed in `tokens.css` with a comment saying exactly what
it was for, and was used nowhere in the shell.** A documented intent with no
enforcement — the same shape of defect as the whole of Workstream A, in CSS.

**`icons.tsx` said "there are fourteen of them".** There are eighteen.

**`router.ts` explained why a hand-rolled router is right using an argument that
had expired** ("only seven screens"). The conclusion still holds; the reasoning
now given is the one that is actually true — no nested routes, no route
parameters beyond one `startsWith`, no data loading or guards hanging off the
router.

**The Vite plugin that stamps the service-worker cache name failed silently three
times** before working: `import.meta.dirname` undefined in the config context,
`writeBundle` running before `public/` is copied, and finally
`String.replace` with a string pattern replacing the **first** occurrence — which
was in the docblock, not the constant. The last one produced an output file with
a neatly substituted hash inside a sentence explaining that the hash gets
substituted, and the actual cache name still reading `stroomlijn-__BUILD__`. All
three are written into the code as comments, because each was invisible.

**Not acted on, deliberately:** the refresh token in `localStorage`
(`api.ts:55–67`). §1.3 of the brief is right that changing it means an
`HttpOnly` cookie, which means CSRF protection on every mutation. It is a real
trade-off with a real cost under XSS and it is its own phase.

---

## 7. How to reproduce every claim

From a clean clone, `stroomlijn-platform/`:

```bash
npm ci
npm run dev:start -- --no-open --no-container   # PostgreSQL 18.4, no Docker needed
npm run typecheck && npm test && npm run style:check && npm run design:drift \
  && npm run docs:check && npm run test:corpus && npm run licence:audit \
  && npm run build:web && node scripts/check-installable.mjs \
  && node scripts/doctor.mjs --versions
```

Individual claims:

| Claim | Command |
|---|---|
| Test count | `cat .vitest-count.json` |
| Bundle sizes | `gzip -9 -c apps/web/dist/assets/index-*.js \| wc -c` |
| Icons total | `wc -c apps/web/public/{favicon.svg,favicon.ico,icon-*.png,apple-touch-icon.png}` |
| Icons are reproducible | `node ../scripts/build-icons.mjs --check` |
| No `/api` in the worker | `grep -c '/api' apps/web/dist/sw.js` → `0` |
| Freshness check fails on a stale date | change one `last_updated` back, run `docs:check` |
| Version guard fails on drift | set platform `engines.node` to `>=20`, run `doctor --versions` |
| Colour guard fails on drift | change `theme_color` in `dist/manifest.webmanifest`, run `check-installable.mjs` |
| Mark guard fails on drift | append a byte to `apps/web/public/favicon.svg`, run `design:drift` |
| Golden files untouched | `npm run test:corpus && git diff --quiet -- packages/finance/test/corpus/__golden__/` |

The browser measurements in §3 were taken against `npx vite preview --port 3002`
in `apps/web` with the Control Plane running, using DOM and computed-style
queries. They are reproducible; they are not automated, and turning the screen ×
width walk into a test is the obvious next guard.

---

## Appendix — what remains true after this phase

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

One correction to that paragraph, in the interest of it being true: **seven of
the eight contradictions are open, not eight.** CON-07 closed on 2026-08-18 when
the engine was removed, and this phase is what noticed. Four of the seven are
still blocking, and all seven are still founder decisions.

And one sentence the appendix does not contain, which this phase earned the right
to add: **the roadmap says nothing after a gate starts before that gate passes,
and G3 is now built while G0 sits at zero of ten.** That is written into
`master_roadmap.md` and `risk_register.md` TEC-03 rather than smoothed over,
because the risk it describes has now been run, not removed.
