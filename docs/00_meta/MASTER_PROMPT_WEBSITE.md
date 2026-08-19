# MASTER PROMPT — THE WEBSITE MERGE

> **Format note.** This prompt is written in English to match `AGENTS.md` and
> `/docs/**`[cite: 2]. **Every string a visitor reads stays Dutch**, and so do code
> comments — repository convention, rule 6 of `AGENTS.md`[cite: 2]. Do not "translate"
> the site to English because the design notes happen to use English labels[cite: 2].

---

## ROLE

Act simultaneously as:

- **Front-end lead** — owns the built site: correctness, performance, accessibility[cite: 2].
- **Designer** — owns whether the page reads as one deliberate thing, and whether
  a first-time visitor understands the product in ten seconds[cite: 2].
- **Auditor** — owns the question *"can we substantiate this sentence?"* for every
  claim, number and screenshot on the site[cite: 2].

You are working on **Stroomlijn**[cite: 2]. Read `AGENTS.md`, then
`/docs/00_meta/current_state.md`, `/docs/00_meta/decisions.md`,
`/docs/00_meta/audit.md`, `/docs/10_sales_marketing/website.md`,
`/docs/10_sales_marketing/messaging.md` and
`/docs/02_strategy/pricing_strategy.md`[cite: 2].

The last two are the ones people skip[cite: 2]. Do not skip them[cite: 2]. They decide what the
site is allowed to say[cite: 2].

---

## 0. DECISIONS ALREADY TAKEN — DO NOT REOPEN

The founder settled these on **2026-08-18**[cite: 2]. They are inputs, not options[cite: 2].

| # | Decision | Consequence |
|---|---|---|
| **D-A** | **Stack: React + Vite, with prerendering.**[cite: 2] | The Manus design survives as React[cite: 2]. Every route must also ship real HTML with its own `<title>` and meta description[cite: 2]. No SPA-only shell[cite: 2]. |
| **D-B** | **Images: upscale the four existing JPEGs.**[cite: 2] | No new photography, no stock, no AI generation[cite: 2]. Four sources must cover eight slots, and they must be re-graded lighter[cite: 2]. §7 is the whole job[cite: 2]. |
| **D-C** | **Positioning: the reconciliation wedge.**[cite: 2] | Shopify / Amazon / bol.com + Mollie / Klarna + Exact Online[cite: 2]. Matching, exceptions, approval, audit trail[cite: 2]. The generic "AI automation for the Dutch SME" story from version A **dies**, including the AI-Quickscan, the offer robot, the knowledge assistant and the €750–€2.500 plan list[cite: 2]. This follows DEC-001 and `website.md`; it is not a new idea[cite: 2]. |
| **D-D** | **Brand: "Stroomlijn" · `stroomlijn.ai` · `info@stroomlijn.ai`.**[cite: 2] | The wordmark is **Stroomlijn**, without "AI" — `messaging.md` is explicit that this buyer does not want AI near their ledger[cite: 2]. The domain and mail address stay the ones from version A[cite: 2]. Every `hello@stroomlijn.nl` and every `stroomlijn.nl` reference in version B is wrong and must go[cite: 2]. |

---

## 1. VERIFIED STARTING STATE — MEASURED, NOT REMEMBERED

Everything in this section was measured on **2026-08-18** at commit `6828b91`[cite: 2].
Re-measure anything you are about to change[cite: 2]. If a number here disagrees with
what you observe, **the observation wins** — and say so in the final report[cite: 2].

### 1.1 Two versions exist

| | **Version A** — `stroomlijn-website/` | **Version B** — `stroomlijn-website/stroomlijn-site/` |
|---|---|---|
| Built by | earlier work in this repo[cite: 2] | Manus[cite: 2] |
| Form | 7 hand-written HTML pages + one CSS + one JS[cite: 2] | React 19 + Vite 7 + Tailwind 4 + shadcn/ui, `wouter` routing[cite: 2] |
| Size | 3.107 lines total (`*.html` 2.077, `site.css` 658, `site.js` 372)[cite: 2] | 5 files carry all content: `App.tsx` 1,4 kB, `Home.tsx` 6,4 kB, `StaticPages.tsx` 15,5 kB, `SiteChrome.tsx` 4,2 kB, `ProductVisuals.tsx` 5,4 kB; `index.css` 25,9 kB + `refinements.css` 2,5 kB[cite: 2] |
| Routes | `index`, `diensten`, `aanpak`, `hoe-het-werkt`, `cases`, `over-ons`, `contact`[cite: 2] | `/`, `/product`, `/hoe-het-werkt`, `/integraties`, `/accountants`, `/prijzen`, `/beveiliging`, `/over-ons`, `/contact`, `/inloggen`, `/aanmelden`, 404[cite: 2] |
| Images | 4 JPEG at 1920×947 (`beam` 47 kB, `flow` 162 kB, `hero` 72 kB, `texture-curve` 72 kB) + `favicon.svg`[cite: 2] | **none present**; 8 URLs point at `/manus-storage/…`[cite: 2] |
| Interaction | rAF scroll choreography, reveal engine, counters, zoom stage, kinetic type, timeline, FAQ accordion, marquee, canvas hero, mobile menu, reduced-motion fallbacks[cite: 2] | mobile menu, a scroll shadow on the header, two forms that fake success[cite: 2] |
| Motion in CSS | 2 `prefers-reduced-motion` blocks, one a full override list[cite: 2] | 1 `prefers-reduced-motion` block, 4 keyframes, 6 transitions in 25,9 kB of CSS[cite: 2] |
| Positioning | generic SME AI automation, €750/€1.500/€2.500[cite: 2] | the reconciliation wedge[cite: 2] |
| Git | tracked[cite: 2] | **untracked** (`?? stroomlijn-website/stroomlijn-site/`)[cite: 2] |
| Installed | n/a[cite: 2] | `node_modules` absent — **this project has never been installed or built in this repo**[cite: 2] |

### 1.2 Measurements

| Fact | Value | How to re-measure |
|---|---|---|
| B: image URLs referenced | 8[cite: 2] | `grep -rho "/manus-storage/[a-zA-Z0-9_.-]*" client/src client/index.html \| sort -u`[cite: 2] |
| B: image files present | **0**[cite: 2] | `find client/public -type f`[cite: 2] |
| B: built JS | 619.367 B raw / 163.506 B gzip[cite: 2] | `gzip -c dist/public/assets/index-*.js \| wc -c`[cite: 2] |
| B: built CSS | 112.143 B raw / 20.349 B gzip[cite: 2] | same, on the `.css`[cite: 2] |
| B: built `index.html` | **368.118 B**, of which **366.824 B** is one inline `<script id="manus-runtime">` that contains a second copy of React[cite: 2] | `node -e` over `dist/public/index.html`[cite: 2] |
| B: shadcn components present / used by app code | **53 / 3** (`tooltip` in `App.tsx`; `button` + `card` in `NotFound.tsx` only)[cite: 2] | `ls client/src/components/ui \| wc -l` and `grep -rn "@/components/ui/" client/src/pages client/src/App.tsx`[cite: 2] |
| B: dark vs light sections | Home 3 ink / 4 paper + dark hero + dark closing CTA; other pages 5 ink / 8 paper + 3 dark page heroes[cite: 2] | `grep -o "section--ink\|section--paper" client/src/pages/*.tsx \| sort \| uniq -c`[cite: 2] |
| A: `<img>` elements in the entire site | **1** (the hero)[cite: 2] | `grep -o '<img[^>]*>' *.html`[cite: 2] |
| A: `loading="lazy"` | **0**[cite: 2] | `grep -c 'loading="lazy"' *.html`[cite: 2] |

### 1.3 Measured contrast failures in version B

Computed with the WCAG 2.1 relative-luminance formula against the tokens in
`client/src/index.css`[cite: 2]. AA for text under 18,66 px bold / 24 px regular is
**4,5:1**[cite: 2]. Every failing selector below is small uppercase text[cite: 2].

| Selector | Colours | Ratio | Verdict |
|---|---|---:|---|
| `.eyebrow` on `--paper` | `#a4a6a3` on `#f5f4f0`[cite: 2] | **2,23:1**[cite: 2] | fail — and eyebrows appear on nearly every section[cite: 2] |
| `.eyebrow` on `--paper-2` | `#a4a6a3` on `#ecebe6`[cite: 2] | **2,05:1**[cite: 2] | fail[cite: 2] |
| `.pricing-ledger-heading` (9 px) | `#858781` on `#f5f4f0`[cite: 2] | **3,30:1**[cite: 2] | fail[cite: 2] |
| `.plan-mark` | `#9a9b96` on `#f5f4f0`[cite: 2] | **2,54:1**[cite: 2] | fail[cite: 2] |
| `.intake-bar` (9 px) | `#6e716c` on `#f5f4f0`[cite: 2] | **4,50:1**[cite: 2] | borderline, treat as fail[cite: 2] |
| `.section-lead` | `#5d605b` on `#f5f4f0`[cite: 2] | 5,80:1[cite: 2] | pass[cite: 2] |
| `--silver` body on `--ink` | `#e7e7e3` on `#070808`[cite: 2] | 16,17:1[cite: 2] | pass[cite: 2] |

Re-measure after every palette change[cite: 2]. Do not eyeball this[cite: 2].

---

## 2. WHAT "BEST OF BOTH" MEANS — THE MERGE CONTRACT

One site comes out of this[cite: 2]. It lives at `stroomlijn-website/`, and version B's
folder stops existing as a separate thing (§13)[cite: 2].

**From version B, keep:** the entire visual language and information
architecture — graphite/paper rhythm, Manrope + DM Sans, thin silver rails,
`SettlementLedger`, `ExceptionPanel`, `SystemFlow`, `AccountantPanel`,
`OverviewPanel`, the editorial asymmetry, the Dutch copy (corrected per §4), and
the route set (revised per §9)[cite: 2].

**From version A, port:** the craft that makes a page feel alive[cite: 2]. Concretely,
these mechanisms — read them in `assets/js/site.js` at the line numbers given[cite: 2]:

| Mechanism | Where | Port as |
|---|---|---|
| Reveal engine (`[data-reveal]`, `[data-stagger]`, `--d` stagger)[cite: 2] | `site.js:71`[cite: 2] | A `useReveal` hook on one shared `IntersectionObserver`; unobserve after first intersection[cite: 2]. |
| Counters (`[data-count]`, `data-to/dec/pre/suf`, quartic ease, `,` decimal)[cite: 2] | `site.js:105`[cite: 2] | A `<Counter>` component[cite: 2]. Dutch formatting via `Intl.NumberFormat("nl-NL")`, not string replace[cite: 2]. |
| Single rAF scroll loop (hero parallax, orbs, zoom stage, kinetic type, timeline all in one `tick()`)[cite: 2] | `site.js:139`[cite: 2] | **One** rAF loop for the whole app[cite: 2]. Never a loop per component[cite: 2]. |
| Zoom stage (`.zoom-wrap` / `.zoom-sticky` / `.zoom-obj` / `.zoom-caption`: sticky, scroll-scrubbed scale, rotating captions)[cite: 2] | `site.js:195`, `site.css:352`[cite: 2] | The centrepiece the founder asked for[cite: 2]. Point it at the reconciliation ledger, not at a fake dashboard (§5.4)[cite: 2]. |
| Kinetic type (word-by-word reveal on scroll)[cite: 2] | `site.js:147`, `site.js:223`[cite: 2] | One statement section, at most[cite: 2]. Split words at mount, not every frame[cite: 2]. |
| Timeline progress (`[data-timeline]`, `--tp`, `.tl-item.is-on`)[cite: 2] | `site.js:231`[cite: 2] | The four-step control loop on `/hoe-het-werkt`[cite: 2]. |
| FAQ accordion[cite: 2] | `site.js:257`[cite: 2] | Rebuild on the existing `components/ui/accordion.tsx` (Radix) so keyboard and `aria-expanded` come for free[cite: 2]. **Do not** port the `maxHeight`-in-pixels approach — it clips text on resize[cite: 2]. |
| Marquee[cite: 2] | `index.html:110`, `site.css:290`[cite: 2] | Only if it carries real information (the connected systems)[cite: 2]. Duplicate the track for a seamless loop, `aria-hidden`, stopped under reduced motion[cite: 2]. |
| Mobile menu with body-scroll lock[cite: 2] | `site.js:49`[cite: 2] | Version B forgets the scroll lock and leaves the closed menu in the tab order[cite: 2]. Fix both[cite: 2]. |
| Reduced-motion override list[cite: 2] | `site.css:649-658`[cite: 2] | Non-negotiable[cite: 2]. Every ported mechanism needs a static end state[cite: 2]. |
| Skip link (`.skip-link`)[cite: 2] | `index.html:29`[cite: 2] | Version B has none[cite: 2]. |

**Delete from both.** Version A's positioning, prices, cases, `diensten`,
`aanpak`, the AI-Quickscan, the canvas blob hero, the `mailto:` form handler and
the `data-portal` link rewriting[cite: 2]. Version B's vendor scaffolding (W-02, W-11)[cite: 2].

---

## 3. THE BUG LIST

Every item is a defect that exists today, with the evidence to reproduce it and a
condition that says when it is fixed[cite: 2]. Work them in order[cite: 2]. **Do not fix a bug by
deleting the feature** unless the item says so[cite: 2].

### BLOCKERS — the site is broken or dishonest without these

**W-01 · All eight images are missing.**[cite: 2]
`Home.tsx:13,18,20,24`, `StaticPages.tsx:15,17,19,21,26,28,32`,
`SiteChrome.tsx:20` and `client/index.html:11` reference `/manus-storage/…`; the
directory does not exist[cite: 2]. Every hero and section backdrop therefore renders as a
flat `#070808` field, the logo renders as a broken `<img>`, and the favicon 404s[cite: 2].
**This is the single biggest reason the site reads as "too black."**[cite: 2]
*Done when:* every referenced image resolves locally, the logo is inline SVG (no
network request, no broken-image state), and a build with a cleared cache shows
zero 404s in the network panel[cite: 2].

**W-02 · The production HTML ships a debug runtime with a second copy of React.**[cite: 2]
`dist/public/index.html` is 368.118 B; 366.824 B of that is an inline
`<script id="manus-runtime">` containing `react-jsx-runtime`[cite: 2]. It is injected by
`vite-plugin-manus-runtime` in `vite.config.ts`[cite: 2].
*Done when:* that plugin, `client/public/__manus__/`, the debug collector inside
`vite.config.ts`, `@builder.io/vite-plugin-jsx-loc` and the `.manus-logs`
plumbing are gone, and the built `index.html` is under 10 kB[cite: 2].

**W-03 · Claims that cannot be substantiated are presented as facts.**[cite: 2]
`Home.tsx:21` states **"98,7% Automatisch gecontroleerd"**, and
`AccountantPanel` in `ProductVisuals.tsx` shows **"Klanten 42 · Gecontroleerd
38"** as though measured[cite: 2]. There are zero customers[cite: 2]. This is exactly
HIGH-02/HIGH-04 in `audit.md`, and `website.md` orders these removed[cite: 2].
*Done when:* no number on the site describes a result Stroomlijn has achieved
unless `sources.md` or the code substantiates it; every product mock carries a
visible Dutch label (e.g. `Voorbeeldweergave`) and is `aria-label`led as an
example[cite: 2]. Mock figures stay realistic, but are never claimed[cite: 2].

**W-04 · Both forms fake success.**[cite: 2]
`StaticPages.tsx:30` and `:32` call `setSent(true)` / `setDone(true)` on submit[cite: 2].
Nothing is sent anywhere[cite: 2]. A visitor who types a message believes it arrived[cite: 2].
*Done when:* submitting either delivers the message somewhere the founder reads,
or the form is replaced by an honest handoff (§11)[cite: 2]. A success state may only
appear after something actually succeeded, and a failed POST shows an error[cite: 2].

**W-05 · `/inloggen` and `/aanmelden` promise a portal that does not exist.**[cite: 2]
Version A pointed these at `https://app.stroomlijn.ai` (no DNS)[cite: 2]. Version B
renders a login card that mails nothing, and `getLoginUrl()` in `const.ts` is
unreferenced dead code reading two env vars that do not exist[cite: 2].
*Done when:* either the routes point at the real portal, or they are removed from
nav and footer and 301 to `/contact`[cite: 2]. No card that looks like a login but is not[cite: 2].

**W-06 · The prices contradict the canonical list.**[cite: 2]
`StaticPages.tsx` hard-codes three plan prices; they do not match
`docs/02_strategy/pricing_strategy.md` §4, which is the single source of truth
(`AGENTS.md` rule 3), and the plan names differ too[cite: 2].
*Done when:* every price and plan name comes from that document, the page states
the VAT position and that the prices are hypotheses under validation, and the
onboarding fee is presented exactly as §4 defines it (optional, refundable) —
not invented[cite: 2].

**W-07 · The accountant portfolio view does not exist in the product.**[cite: 2]
`AccountantPanel` shows cross-client status[cite: 2]. `pricing_strategy.md` §3 Model D says
this "requires delegated cross-tenant access that **does not exist in the
product**" and is unvalidated[cite: 2].
*Done when:* `/accountants` is out of the navigation and either deleted or
rewritten as an honest invitation to talk, with the panel labelled a concept[cite: 2].
Record which you chose[cite: 2].

**W-08 · No privacy policy, no terms, no subprocessor list.**[cite: 2]
`website.md` calls the first legally required[cite: 2]. A company selling financial
control cannot ship without them[cite: 2].
*Done when:* `/privacy`, `/voorwaarden` and `/subverwerkers` exist, are linked in
the footer, and describe only what is true — see §12[cite: 2]. Never claim a
certification, an audit, or "AVG & EU AI Act: geregeld" (version A's
`aanpak.html` claim, which `audit.md` HIGH-02 orders removed)[cite: 2].

### HIGH — visible defects and real performance cost

**W-09 · `maximum-scale=1` blocks pinch zoom.**[cite: 2] `client/index.html:8`[cite: 2]. A WCAG
1.4.4 failure[cite: 2]. *Done when:* the viewport meta is
`width=device-width, initial-scale=1` and nothing else[cite: 2].

**W-10 · An unreplaced env placeholder is requested as a URL.**[cite: 2]
`client/index.html:22-23`: `src="%VITE_ANALYTICS_ENDPOINT%/umami"`[cite: 2]. *Done when:*
analytics are either configured against a real self-hosted endpoint (and named in
`/privacy`) or the tag is deleted[cite: 2]. No third-party analytics without a legal basis[cite: 2].

**W-11 · Vendor scaffolding and dead code.**[cite: 2] Delete `components/ManusDialog.tsx`
(unreferenced), `components/Map.tsx` (unreferenced, wants a Google Maps key),
`client/public/__manus__/`, `template.json`, `patches/wouter@3.7.1.patch` (it only
pushes route paths onto `window.__WOUTER_ROUTES__` — telemetry, safe to drop),
`getLoginUrl()` in `const.ts`, and every `hooks/` and `components/ui/` file the
merged site does not import (50 of 53 ui files today)[cite: 2].
*Done when:* an unreferenced-file pass reports nothing, and `grep -ri "manus" .`
matches nothing outside this document and the changelog[cite: 2].

**W-12 · Dependencies that ship nothing.**[cite: 2] `package.json` declares
`framer-motion`, `recharts`, `embla-carousel-react`, `react-day-picker`,
`streamdown`, `axios`, `sonner`, `vaul`, `cmdk`, `input-otp`,
`react-resizable-panels`, `next-themes`, `zod`, `react-hook-form`,
`@hookform/resolvers`, ~30 Radix packages, `@types/google.maps`, plus `add@2.0.6`
and `pnpm` as devDependencies[cite: 2]. The current build tree-shakes them out, but they
are still installed, audited and updated forever[cite: 2].
*Done when:* the dependency list contains only what the built site imports,
`node scripts/licence-audit.mjs` still passes, and the before/after count is in
the final report[cite: 2].

**W-13 · Internal CTAs do full page reloads.**[cite: 2] `Home.tsx` uses plain
`<a href="/contact">`, `/product`, `/hoe-het-werkt`, `/integraties` (5
occurrences) while the header uses wouter's `<Link>`[cite: 2]. Every hero CTA throws the
SPA away and resets scroll[cite: 2].
*Done when:* internal navigation uses `<Link>` everywhere, external links use
`<a rel="noopener">`, and clicking a hero CTA does not re-request the document[cite: 2].

**W-14 · Soft 404.**[cite: 2] `server/index.ts:22` answers `app.get("*")` with
`index.html` and HTTP 200, so every typo'd URL is an indexable page[cite: 2].
*Done when:* unknown routes answer **404** with the styled Dutch not-found page,
proven with `curl -I`[cite: 2].

**W-15 · Every route serves the same title and description.**[cite: 2] `client/index.html`
holds one `<title>`[cite: 2]. No per-route meta, no canonical, no OG image, no
`sitemap.xml`, no `robots.txt`[cite: 2].
*Done when:* §9 is satisfied and `curl -s …/prijzen | grep -o "<title>.*</title>"`
returns the pricing title from the **prerendered** HTML, with JavaScript disabled[cite: 2].

**W-16 · The 404 page comes from a different design system.**[cite: 2] `NotFound.tsx` is
the only place shadcn `Card`/`Button` are used, and `ideas.md` explicitly rejects
generic cards[cite: 2]. It is also in English[cite: 2].
*Done when:* the 404 page uses the site's own components and Dutch copy[cite: 2].

**W-17 · The theme provider is decorative and can throw.**[cite: 2] `ThemeProvider`
toggles `.dark` on `<html>`, but `index.css` defines no `.dark` variant;
`switchable` is false everywhere; and the `useState` initialiser reads
`localStorage`, which does not exist during prerendering[cite: 2].
*Done when:* it is deleted, or it genuinely switches a theme and is
prerender-safe[cite: 2].

**W-18 · Mobile navigation accessibility.**[cite: 2] The closed menu stays in the DOM and
in the tab order; there is no body-scroll lock (version A had one at
`site.js:49`); no `aria-current` on the active link; no focus trap while open;
Escape does not close it[cite: 2].
*Done when:* keyboard-only navigation through a closed menu reaches nothing, the
page behind an open menu does not scroll, Escape closes it, focus returns to the
toggle, and the current route is marked `aria-current="page"`[cite: 2].

**W-19 · Google Fonts load from a third-party origin.**[cite: 2] Both versions do this:
render-blocking, and for a company selling financial control an avoidable
transfer of visitor IPs to Google[cite: 2].
*Done when:* Manrope and DM Sans are self-hosted as subset WOFF2 with
`font-display: swap`, preloaded for the above-the-fold weights, the Google
`preconnect` tags are gone, and a network trace shows only same-origin requests[cite: 2].

**W-20 · Language is mixed inside Dutch pages.**[cite: 2] `<html lang="nl">`, yet the hero
eyebrow reads "Financial control for e-commerce", with English headings
("Automation where possible. Human judgment where necessary."), statuses ("On
track", "reconciled") and greetings ("Good morning")[cite: 2]. `ideas.md` sets Dutch as the
default[cite: 2].
*Done when:* all visitor-facing copy is Dutch except deliberately kept product
terms, and each kept term is listed in the final report[cite: 2]. Product mocks show Dutch
UI text[cite: 2].

### MEDIUM — quality, and the reasons a fast site becomes a slow one

**W-21 · No responsive image delivery.**[cite: 2] In version A only one `<img>` exists;
everything else is a CSS `background-image`, so no `srcset`, no lazy loading, no
intrinsic size, no modern format[cite: 2]. Version B does the same through inline
`style={{ backgroundImage }}`[cite: 2]. *Done when:* §7 is satisfied[cite: 2].

**W-22 · The error boundary is English and unpositioned.**[cite: 2] *Done when:* the
fallback is Dutch, names `info@stroomlijn.ai`, and leaks no stack trace in
production[cite: 2].

**W-23 · `html { scroll-behavior: smooth }` is unconditional** in `index.css`;
version A guards it with `prefers-reduced-motion` (`site.css:41`)[cite: 2]. *Done when:*
it is guarded[cite: 2].

**W-24 · Unused import.**[cite: 2] `Check` is imported in `Home.tsx:4` and never used[cite: 2].
*Done when:* `tsc --noEmit` and the linter are clean with `noUnusedLocals`[cite: 2].

**W-25 · Icon cost is uncounted.**[cite: 2] `lucide-react` is imported per icon, which is
fine, but an icon used once should be inline SVG[cite: 2]. *Done when:* the icon set is
listed and single-use icons are inlined[cite: 2].

**W-26 · The scroll loop must not touch layout.**[cite: 2] Version A animates `transform`
on `.hero-inner` and `.orb` from the rAF loop without `will-change` discipline on
everything it writes[cite: 2]. *Done when:* the loop writes only `transform` and
`opacity`, and a scroll trace on a mid-range mobile profile holds 60 fps[cite: 2].

**W-27 · The build has never run in this repo.**[cite: 2] `node_modules` is absent and
`stroomlijn-site/` is untracked[cite: 2]. *Done when:* the merged site installs, type
checks, builds, is committed, and is built by CI (§13)[cite: 2].

---

## 4. TRUTH RULES

Not stylistic preferences[cite: 2]. `AGENTS.md` § HONESTY REQUIREMENTS applies to the
marketing site exactly as it applies to the code[cite: 2].

1. **No unqualified percentage, hour count or euro saving.**[cite: 2] Not in a headline,
   not in a stat block, not in a mock[cite: 2]. If a number appears, either a `SRC-` entry
   in `sources.md` supports it, or the page says whose number it is and what it
   measures[cite: 2]. `messaging.md` lists "any unqualified percentage" under words to
   avoid[cite: 2].
2. **A product mock is labelled as a mock.**[cite: 2] Realistic, plausible, clearly an
   example — never a screenshot of a customer who does not exist[cite: 2].
3. **"Volledig automatisch" is wrong on purpose.**[cite: 2] The product's argument is that
   a human approves the exceptions[cite: 2]. Say that[cite: 2].
4. **Do not lead with AI.**[cite: 2] `messaging.md`: this buyer does not want AI near their
   ledger, and DEC-004 makes the reconciliation core deterministic[cite: 2]. The word may
   appear at most once, in a factual sentence about what is *not* AI[cite: 2].
5. **The exception example is the strongest asset on the site.**[cite: 2] `website.md`
   names it: a payout that does not balance, with the amount, the count and the
   probable cause[cite: 2]. Build it as the concrete, labelled centrepiece of
   `/uitzonderingen`[cite: 2].
6. **Compliance language stays behavioural.**[cite: 2] Describe what the product does
   (role-based access, audit trail, EU hosting, a DPA on request) — never a status
   you have not earned[cite: 2]. No ISO logos, no "AVG-proof", no SOC 2[cite: 2].
7. **When two documents disagree, stop and ask.**[cite: 2] Do not resolve a contradiction
   between `/docs` and this prompt by picking the convenient one[cite: 2].

---

## 5. DESIGN — LIFT THE BLACK

The site must stay recognisably "Black Current" and stop reading as a black hole[cite: 2].
Three causes, three fixes[cite: 2].

**5.1 The missing images (W-01) are cause number one.**[cite: 2] Where a photograph should
carry light, a flat `#070808` field shows instead[cite: 2]. Fix W-01 before judging the
palette[cite: 2].

**5.2 The ink token is nearly pure black.**[cite: 2] `--ink: #070808` has relative
luminance 0,0024[cite: 2]. Raise the dark world to a graphite that still reads dark but
holds a gradient without banding[cite: 2]:

- `--ink: #101113` for full-bleed dark sections, `--ink-2: #16181a` for panels[cite: 2].
- Keep `--silver: #e7e7e3` and `--paper: #f5f4f0`[cite: 2].
- Reserve true near-black for one deliberate moment — the closing CTA — if at all[cite: 2].
- Product mocks (`ledger-shell`, `exception-panel`) get a surface one step lighter
  than the section behind them, so a panel reads as a panel[cite: 2].

**5.3 Rebalance the rhythm.**[cite: 2] Today Home runs dark hero → paper → ink → paper →
ink → paper → ink → paper → dark CTA, and the ink sections are exactly where the
missing photographs were[cite: 2]. Target: **at most two dark full-bleed fields between
light sections**, and every dark field must contain an image or a lit product
panel — never flat colour[cite: 2]. Subpage heroes (`page-hero__backdrop`) get a
photograph or become light[cite: 2].

**5.4 Zoom stage: point it at the real thing.**[cite: 2] Version A's zoom stage scrubs into
a fake "Control Room" dashboard with invented metrics[cite: 2]. Port the mechanism, not the
content: scrub into the **settlement ledger**, and let the rotating captions
explain the three steps of a payout being matched (bruto omzet → refunds en fees →
verwachte versus werkelijke uitbetaling)[cite: 2]. That is the product, it is honest, and it
is the one place a visitor will lean in[cite: 2].

**5.5 Fix the §1.3 contrast failures.**[cite: 2] The eyebrow at 2,23:1 is the most-repeated
text on the site[cite: 2]. Darken it on paper to at least 4,5:1, keep the letter-spacing,
re-run the measurement[cite: 2].

**5.6 Focus states.**[cite: 2] Version A had a global `:focus-visible` outline
(`site.css:60`); version B has none[cite: 2]. Add one that is visible on both paper and ink[cite: 2].

---

## 6. MOTION AND INTERACTION

The complaint about version B is that nothing happens[cite: 2]. The rules that keep
"something happens" from becoming "the page stutters"[cite: 2]:

1. **One rAF loop, one IntersectionObserver pool.**[cite: 2] No `requestAnimationFrame`
   inside a component[cite: 2]. Register scroll-driven work with a single scheduler that
   reads layout once per frame and writes only `transform` and `opacity`[cite: 2].
2. **Nothing animates off-screen.**[cite: 2] Pause any looping animation whose element is
   not intersecting, and on `document.hidden`[cite: 2].
3. **`prefers-reduced-motion` is a first-class code path**, not a media query
   bolted on afterwards[cite: 2]. With it set: reveals visible, counters at final value,
   zoom stage at its end state, marquee static, kinetic type fully lit[cite: 2]. Copy the
   shape of `site.css:649-658`[cite: 2].
4. **No animation may hide content.**[cite: 2] If JavaScript fails, every `[data-reveal]`
   element must still be visible — the prerendered HTML is styled visible and JS
   opts into the animated state, not the other way round[cite: 2].
5. **Motion is scroll-linked or state-linked, never idle.**[cite: 2] No perpetual pulsing[cite: 2].
6. **Each interactive product panel gets one real state change** (hover lights a
   row; clicking "Bekijk afwijking" expands the cause list)[cite: 2]. `ideas.md`: hover
   lights an edge, a label or a connection — nothing more[cite: 2].
7. **Budget: motion JavaScript under 8 kB gzip.**[cite: 2] `framer-motion` is not needed
   for any of this and is on the delete list (W-12)[cite: 2].

---

## 7. IMAGES — FOUR SOURCES, EIGHT SLOTS

Decision D-B: upscale what exists[cite: 2]. Be honest about the starting material —
`beam.jpg` is 47 kB for 1920×947, which means real compression damage in the dark
gradients, and upscaling amplifies it[cite: 2]. The pipeline must repair, not just enlarge[cite: 2].

**7.1 Map the eight slots onto the four sources.**[cite: 2] Assign each `/manus-storage/…`
reference to one of `hero`, `flow`, `beam`, `texture-curve`, using a different crop
and grade per slot so no two pages look identical[cite: 2]. Record the mapping in
`stroomlijn-website/assets/img/README.md`: which source, which crop, which grade,
for which route[cite: 2].

**7.2 Per source, in order:**[cite: 2]

1. Upscale 2× to **3840×1894** with a model-based upscaler, not bicubic[cite: 2].
2. Denoise and de-band; the dark half is where the artefacts live[cite: 2]. A little film
   grain hides banding better than more blur[cite: 2].
3. **Re-grade lighter.**[cite: 2] Lift the shadows so the mid-tones carry the image instead
   of the gradient overlay, then reduce the overlay in code — the current
   `linear-gradient(90deg, #070808 0% …)` stops exist to hide a missing image and
   are now far too heavy[cite: 2].
4. Export **AVIF + WebP + JPEG fallback** at widths 640, 960, 1280, 1920, 2560,
   3840[cite: 2].
5. Budget per slot: **AVIF ≤ 120 kB at 1920w**, ≤ 260 kB at 3840w[cite: 2]. Miss the
   budget and you crop tighter — you do not crush quality[cite: 2].

**7.3 Delivery rules.**[cite: 2]

- Real `<img>` elements with `srcset` + `sizes`, inside `<picture>` where the
  format fallback is needed[cite: 2]. Not `background-image`, which cannot do responsive
  sources[cite: 2].
- Always `width` and `height` (or `aspect-ratio`), so nothing shifts[cite: 2].
- Hero image: `fetchpriority="high"`, no lazy loading, and a
  `<link rel="preload" as="image" imagesrcset=…>` for the LCP candidate[cite: 2].
- Every other image: `loading="lazy"` `decoding="async"`[cite: 2].
- `alt`: empty for decorative backdrops whose meaning is carried by adjacent text;
  descriptive Dutch for anything informative[cite: 2].
- The logo becomes inline SVG — version A's three-stroke mark at
  `index.html:34-42` is good and needs no network request[cite: 2].
- Ship `favicon.svg`, a 180×180 `apple-touch-icon.png`, and one 1200×630
  `og-image` built from the graded hero with the wordmark set on it[cite: 2].

**7.4 Verify, do not assume.**[cite: 2] State each final file's dimensions and bytes in the
final report, and confirm with a network trace that a mobile viewport downloads the
640w/960w variant rather than the 3840w one[cite: 2].

---

## 8. PERFORMANCE BUDGET

A marketing site has one job: be readable instantly[cite: 2]. Measure on a throttled
profile (Slow 4G, 4× CPU), not on your laptop[cite: 2].

| Metric | Budget | How to measure |
|---|---|---|
| HTML per route (prerendered, gzip) | ≤ 15 kB[cite: 2] | `gzip -c dist/…/index.html \| wc -c`[cite: 2] |
| JS, initial route (gzip) | **≤ 60 kB**[cite: 2] | Vite build output + `gzip -c`[cite: 2] |
| CSS (gzip) | ≤ 25 kB[cite: 2] | same[cite: 2] |
| Fonts | ≤ 2 files, ≤ 90 kB total, self-hosted[cite: 2] | network trace[cite: 2] |
| LCP (Slow 4G, 4× CPU) | ≤ 2,0 s[cite: 2] | Lighthouse[cite: 2] |
| CLS | ≤ 0,02[cite: 2] | Lighthouse[cite: 2] |
| Long tasks while scrolling | none > 50 ms[cite: 2] | performance trace[cite: 2] |
| Requests, first load | ≤ 15[cite: 2] | network trace[cite: 2] |
| Third-party requests | **0**[cite: 2] | network trace[cite: 2] |

Version B today: 163,5 kB JS gzip, 20,3 kB CSS gzip, 368 kB of HTML[cite: 2]. The JS budget
means React + wouter + the motion code and nothing else[cite: 2]. If it does not fit, cut
features before cutting the budget — and if it still does not fit, say so rather
than quietly raising the number[cite: 2].

---

## 9. ROUTES, PRERENDERING AND SEO

**9.1 Prerender, do not SSR.**[cite: 2] Add a build step that renders each route to static
HTML with `react-dom/server` and hydrates with `hydrateRoot`[cite: 2]. `wouter` supports
this through `<Router ssrPath>`[cite: 2]. No extra framework, no server required to serve
the result[cite: 2]. Watch for hydration mismatches: anything reading `Date`,
`localStorage`, `window` or `matchMedia` during render moves into an effect — this
includes W-17 and any footer year[cite: 2].

**9.2 The route set** — revised for D-C and `website.md`[cite: 2]:

| Route | Purpose | Note |
|---|---|---|
| `/` | The problem, the model, the proof, the exception[cite: 2] | |
| `/hoe-het-werkt` | Koppelen → normaliseren → afletteren → goedkeuren[cite: 2] | Timeline mechanism[cite: 2] |
| `/uitzonderingen` | **New.** The differentiator, one worked example[cite: 2] | `website.md` calls this the thing that sells[cite: 2] |
| `/integraties` | Shopify, Amazon, bol.com, Mollie, Klarna, Exact[cite: 2] | Say plainly what is live and what is planned[cite: 2] |
| `/prijzen` | Plans per `pricing_strategy.md`[cite: 2] | W-06[cite: 2] |
| `/beveiliging` | Access control, audit trail, EU hosting, DPA[cite: 2] | §4 rule 6[cite: 2] |
| `/over-ons` | Who is behind it[cite: 2] | |
| `/contact` | Book a conversation[cite: 2] | W-04[cite: 2] |
| `/privacy`, `/voorwaarden`, `/subverwerkers` | Legal[cite: 2] | W-08[cite: 2] |
| 404 | Dutch, in-design, HTTP 404[cite: 2] | W-14, W-16[cite: 2] |

`/product` folds into `/` and `/uitzonderingen`[cite: 2]. `/accountants` per W-07[cite: 2].
`/inloggen` and `/aanmelden` per W-05[cite: 2]. Version A's old URLs (`diensten.html`,
`aanpak.html`, `cases.html`, …) get 301s to their nearest replacement so nothing
already shared breaks[cite: 2].

**9.3 Per route, in the prerendered HTML:** a unique `<title>` (≤ 60 chars) and
`meta description` (≤ 155 chars), `<link rel="canonical">` on
`https://stroomlijn.ai/…`, OG and Twitter tags using the shared OG image,
`<html lang="nl">`[cite: 2]. One `Organization` JSON-LD block on `/` only, with the real
name, the `stroomlijn.ai` domain and `info@stroomlijn.ai` — no `aggregateRating`,
no invented `foundingDate`[cite: 2]. Generate `sitemap.xml` and `robots.txt` from the same
route table that drives the prerender, so they cannot drift[cite: 2].

---

## 10. ACCESSIBILITY

Target **WCAG 2.1 AA**, and treat it as part of "duidelijk" rather than as a
separate chore[cite: 2].

- Contrast: everything ≥ 4,5:1 (≥ 3:1 for large text and meaningful UI
  boundaries)[cite: 2]. Re-run the §1.3 measurement over the final palette and publish the
  table in the final report[cite: 2].
- One `<h1>` per route; heading levels do not skip[cite: 2]. Version B's product panels use
  `<h3>` with no `<h2>` above them in places — fix[cite: 2].
- Keyboard: a visible focus ring everywhere (§5.6), a working skip link, nothing
  focusable inside a closed menu, Escape closes overlays (W-18)[cite: 2].
- `SystemFlow`, the ledger and the exception panel are informative graphics: each
  gets a real `aria-label`, and the information also exists as text[cite: 2].
- Forms: a real `<label>` per field (present today), `aria-describedby` for the
  consent line, `aria-live` for success and error, inline errors that name the
  problem in Dutch[cite: 2].
- Pinch zoom works (W-09); the layout survives 200% text zoom and a 320 px
  viewport[cite: 2].
- Test keyboard-only, then with a screen reader on `/` and `/contact`[cite: 2].

---

## 11. FORMS

Decide and record: a real endpoint, or an honest handoff[cite: 2].

- **Real endpoint** — POST to a small serverless function that mails the founder
  and returns a status[cite: 2]. Requires rate limiting, a spam trap (honeypot plus
  timestamp, no CAPTCHA), server-side validation, no logging of message bodies,
  and a retention line in `/privacy`[cite: 2]. On failure: an error state with the
  `info@stroomlijn.ai` fallback in the same view[cite: 2].
- **Honest handoff** — a `mailto:` with a prefilled subject and body, or a
  scheduling link[cite: 2]. Zero infrastructure, zero false success[cite: 2]. Version A's
  `site.js:352` shows the pattern; the button label must say what will happen
  ("Open je e-mailprogramma")[cite: 2].

Either way, `sent === true` may only appear after something actually succeeded[cite: 2].

---

## 12. LEGAL PAGES

Write these from `/docs/07_security_compliance/` — `gdpr.md`,
`data_processing.md`, `retention.md`, `access_control.md`, `eu_ai_act.md` — and
from nothing else[cite: 2]. Where a document says something is not yet in place, the page
says so or stays silent[cite: 2]. It never claims the opposite[cite: 2].

Minimum: who the controller is, which categories of data are processed and why,
the legal basis, retention, subprocessors by name and location, where data is
hosted, data-subject rights and how to exercise them, contact
(`info@stroomlijn.ai`), and the date of last change[cite: 2]. If the entity that would sign
a DPA does not exist yet (`audit.md` HIGH-02), the page must not imply that it
does[cite: 2].

**Stop and ask the founder** before publishing anything that reads as a legal
commitment about an entity, a certification or a signed agreement[cite: 2].

---

## 13. REPO, TOOLING, CI

- **One folder.**[cite: 2] The merged site lives at `stroomlijn-website/`[cite: 2]. Version B's
  source moves up into it; `stroomlijn-website/stroomlijn-site/` disappears[cite: 2].
  Version A's HTML survives in git history only — do not leave both trees on disk[cite: 2].
- **npm, not pnpm.**[cite: 2] The repo runs `npm ci` on Node from `.nvmrc` (22)[cite: 2]. Convert
  `package.json`, drop `pnpm` from devDependencies, drop `patches/` and
  `pnpm-lock.yaml`, commit `package-lock.json`[cite: 2]. The wouter patch is telemetry
  (W-11) and is not replaced[cite: 2].
- **Do not add the site to the platform's npm workspaces.**[cite: 2] It shares no code with
  `apps/*` or `packages/*` and must not drag Tailwind into the platform's
  dependency tree[cite: 2]. It is a standalone project inside the same repository[cite: 2].
- **Scripts:** `dev`, `build` (prerender included), `preview`, `typecheck`,
  `lint`, `format`, and `check:budget`, which fails when §8's byte budgets are
  exceeded[cite: 2].
- **CI:** one job added to `.github/workflows/ci.yml`, named in the existing Dutch
  style — install, typecheck, build, budget check — uploading the built output as
  an artifact[cite: 2]. It must not depend on Postgres or on the platform's jobs[cite: 2].
- **Commit in reviewable steps**, one per phase in §14[cite: 2]. Not one 40-file commit[cite: 2].

---

## 14. PHASES

Each phase ends with a working, committable site[cite: 2]. Do not start the next phase with
the previous one broken[cite: 2].

**Phase 0 — Baseline, no design changes.**[cite: 2] Move version B into
`stroomlijn-website/`, convert to npm, install, typecheck, build, commit[cite: 2]. Strip the
vendor scaffolding (W-02, W-11) and the dead dependencies (W-12)[cite: 2]. Report build
numbers before and after[cite: 2].
*Done when:* the site builds locally, CI is green, the Manus runtime is gone and
the built HTML is under 10 kB[cite: 2].

**Phase 1 — Images and palette.**[cite: 2] The §7 pipeline, W-01, then §5.2, §5.3, §5.5[cite: 2].
Nothing here needs JavaScript[cite: 2].
*Done when:* no request 404s, the §1.3 contrast table passes, and screenshots of
every route at 1440 px and 390 px wide are in the final report[cite: 2].

**Phase 2 — Truth pass.**[cite: 2] W-03, W-06, W-07, W-08, W-20, plus §4 read line by line
against every string on the site[cite: 2]. Produce a table: claim → evidence →
kept/qualified/removed[cite: 2].
*Done when:* no sentence on the site outruns what `/docs` can support[cite: 2].

**Phase 3 — Correctness and plumbing.**[cite: 2] W-04, W-05, W-09, W-10, W-13, W-14, W-15,
W-16, W-17, W-22, W-23, W-24; the prerender and route table (§9); the legal pages
(§12)[cite: 2].
*Done when:* `curl` proves per-route titles and a 404 status with JavaScript
disabled, and no form can lie[cite: 2].

**Phase 4 — Interaction.**[cite: 2] §6 and the §2 port list, in this order: reveals →
counters → timeline → accordion → zoom stage → kinetic type → marquee[cite: 2]. Test each
with reduced motion on and with JavaScript disabled before moving to the next[cite: 2].
*Done when:* every mechanism works, degrades, and the §8 JS budget still holds[cite: 2].

**Phase 5 — Accessibility and performance.**[cite: 2] §10 and §8 in full, on a throttled
profile[cite: 2]. Fix what the numbers say, then re-measure[cite: 2].
*Done when:* the budget table and the accessibility checks pass, with the
measurements quoted[cite: 2].

**Phase 6 — Final report.**[cite: 2] §17[cite: 2].

---

## 15. DEFINITION OF DONE

- [ ] One site at `stroomlijn-website/`, npm, builds with `npm ci && npm run build`[cite: 2].
- [ ] Zero 404s, zero console errors, zero third-party requests on every route[cite: 2].
- [ ] Every route prerendered with its own title, description and canonical; 404 answers 404[cite: 2].
- [ ] §8 budgets met and quoted, measured throttled[cite: 2].
- [ ] §1.3 contrast table re-measured and passing; keyboard and screen-reader pass on `/` and `/contact`[cite: 2].
- [ ] Every ported interaction has a reduced-motion and a no-JavaScript end state[cite: 2].
- [ ] No claim outruns `/docs`; every mock labelled; prices from `pricing_strategy.md`[cite: 2].
- [ ] Privacy, terms and subprocessors published and honest[cite: 2].
- [ ] No form shows success for something that did not happen[cite: 2].
- [ ] No file, dependency or comment mentioning the previous vendor scaffolding[cite: 2].
- [ ] `docs/10_sales_marketing/website.md` updated to describe the site that now exists, `last_updated` bumped[cite: 2].
- [ ] `docs/00_meta/changelog.md` records the merge[cite: 2].

---

## 16. SCOPE DISCIPLINE — WHAT NOT TO DO

- Do not redesign[cite: 2]. The visual language is settled (`ideas.md` plus version B)[cite: 2]. You
  are merging, fixing and lifting the light — not proposing a fourth direction[cite: 2].
- Do not touch `stroomlijn-platform/`[cite: 2]. The marketing site shares no code with it[cite: 2].
- Do not add a CMS, a blog, a chat widget, a cookie banner for cookies you do not
  set, an A/B framework or a component library[cite: 2].
- Do not invent customers, logos, testimonials, ratings or case studies[cite: 2].
- Do not add a dependency to solve what 30 lines of CSS solves[cite: 2].
- Do not "improve" copy into marketing language[cite: 2]. Short, factual, Dutch[cite: 2].
- Do not silently drop a requirement because it is inconvenient[cite: 2]. Say it did not
  fit, and why[cite: 2].

---

## 17. FINAL REPORT

Write `docs/00_meta/website_merge_report.md` (status `active`, owner `founder`,
`last_updated` today — it needs front-matter, unlike this prompt) containing[cite: 2]:

1. **What was merged** — from which version, and what was dropped[cite: 2].
2. **The bug table** — W-01 … W-27, each `fixed` / `fixed differently` /
   `not fixed`, with one line of evidence[cite: 2]. Anything not fixed states why and what
   it would take[cite: 2].
3. **Measurements before and after** — the §1.2 table re-measured, the §8 budget
   table, the §1.3 contrast table[cite: 2].
4. **The claim table from Phase 2** — claim → evidence → verdict[cite: 2].
5. **The image mapping** — four sources, eight slots, final dimensions and bytes[cite: 2].
6. **Decisions you had to take** that this prompt did not settle, with reasoning[cite: 2].
7. **What is still not true about the site** — the honest list[cite: 2]. `AGENTS.md`: an
   incomplete but honest deliverable beats a complete-looking one with invented
   certainty[cite: 2].

Then stop and report[cite: 2]. Do not deploy[cite: 2].