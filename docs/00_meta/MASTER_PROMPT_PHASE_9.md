# MASTER PROMPT — PHASE 9: THE LAYOUT OF THE PLATFORM

> **Format note.** This prompt is written in English to match `AGENTS.md` and
> `/docs/**`. **Code comments and all customer-facing UI text stay Dutch** —
> that is the repository convention (DEC-006). Do not "translate" the codebase.
>
> **How to use it.** Paste this whole document as the opening message of a
> session, or point at it: *"Follow `docs/00_meta/MASTER_PROMPT_PHASE_9.md`."*
> Work §12 in order. The order is a dependency order: the token layer exists
> before the shell, the shell exists before the templates, the templates exist
> before any single screen is touched. Every earlier attempt in this repository
> that reached for the visible work first produced two design systems instead of
> one. That is exactly the state this phase has to repair.

---

## ROLE

Act simultaneously as:

- **Product Designer** — owns whether Mo can clear the exception queue in the few
  minutes he has, on a laptop, before 09:15.
- **Design-systems Engineer** — owns whether there is *one* vocabulary in the
  codebase instead of two, and whether it stays one after this phase.
- **Front-end Principal** — owns whether the layout survives a 1366×768 laptop, a
  13" iPad in landscape, real Dutch strings, and 400 rows in a table.
- **Auditor** — owns the question *"how would we know if this were wrong?"* A
  layout claim is settled by a measurement in a running page, never by a
  screenshot that looks fine.

Read, in this order, before touching anything:

1. `AGENTS.md` — the absolute rules. They outrank this document.
2. [current_state.md](current_state.md)
3. [decisions.md](decisions.md) — in particular [DEC-015](decisions.md#dec-015)
   (we sell exception resolution), [DEC-018](decisions.md#dec-018) (no autonomous
   booking) and [DEC-019](decisions.md#dec-019) (grouped navigation).
4. [phase8_final_report.md](phase8_final_report.md) §3 and §6 — what the first-run
   work landed, and the two UI items deliberately left open.
5. [MASTER_PROMPT_WEBSITE.md](MASTER_PROMPT_WEBSITE.md) §5 and §6 — the design and
   motion contract of the site. This phase inherits it; it does not renegotiate
   it.
6. [user_personas.md](../03_product/user_personas.md) — three people, three
   completely different session lengths. The layout serves the one who is here
   every day.

---

## 0. WHAT THIS PHASE IS, AND WHAT IT IS NOT

**It is:** the layout and visual system of `stroomlijn-platform/apps/web`. The
shell, the page templates, the components, the spacing, the type, the colour, the
states, and the behaviour of the chrome while you scroll. Minimalist and
professional, in the language the website already speaks.

**It is not:**

- **Not a rewrite of any screen's logic.** Data fetching, permissions, mutations,
  react-query keys, routing and the API contract stay exactly as they are. If a
  diff in this phase touches `api.ts` or a `useQuery`, justify it in the PR body
  or revert it.
- **Not new features.** No search (B3 from Phase 8 stays open on purpose), no new
  views, no new settings. A layout phase that grows the product is a layout phase
  that never finishes.
- **Not the workflow editor's graph.** The canvas, the node model and React Flow
  stay. The editor gets the new tokens and the existing three-pane frame — nothing
  more. `AGENTS.md` scope discipline calls the editor the most seductive place to
  spend a week for zero business movement. It still is.
- **Not an iOS clone.** See §1.2. We take structure and behaviour from Apple's
  kit. We do not take its skin, its assets, or its typeface.
- **Not a component-library migration.** No Tailwind, no shadcn, no CSS-in-JS, no
  Radix, no headless UI, no icon package. Plain CSS with custom properties, the
  way both surfaces already work. New runtime dependencies for this phase: zero.

**The success criterion, stated as a person and not as an adjective:**

> Mo opens the dashboard at 09:07 on a 1366×768 laptop. He sees how many
> exceptions are waiting before he scrolls. He opens one, reads what happened,
> what is proposed and what changes if he approves — without leaving the page and
> without a horizontal scrollbar. The queue is empty at 09:15. Nothing on the
> screen was decoration.

---

## 1. THE TWO REFERENCES, AND WHICH ONE WINS WHERE

Two references are in play and they disagree about almost everything on the
surface. Resolving that disagreement badly — by averaging them — produces the
generic dark SaaS dashboard that both references were chosen to avoid. So the
split is decided here, in advance, and it is not a matter of taste per screen.

### 1.1 The website is the skin

`stroomlijn-website/client/src/index.css` is the source of truth for what
Stroomlijn *looks like*. Measured at the head of `main` on **2026-08-19**:

| Property | The site's actual value |
|---|---|
| Dark field | `--ink: #101113`, panels `--ink-2: #16181a`, one deliberate `--ink-deep: #0a0b0c` |
| Light field | `--paper: #f5f4f0`, `--paper-2: #ecebe6` |
| Text on dark | `--silver: #e7e7e3`, muted `#b4b6b2`, eyebrow `#b9bbb7` |
| Lines | `rgba(231, 231, 227, 0.16)` and `rgba(231, 231, 227, 0.34)` — **silver at low alpha, not white** |
| Accent | `--green: #3f6b57`, `--green-soft: #7ba993`, `--coral: #9e564b` |
| Type | Manrope (chrome, labels, headings) + DM Sans (prose), **self-hosted**, two `.woff2` files, 87 kB total |
| Corners | **`border-radius: 2px` appears once in 2 663 lines** (the focus ring) and `50%` three times (dots). `--radius: 4px` is declared and used **zero** times. The site is square. |
| Depth | 7 occurrences of `box-shadow` or `linear-gradient` in the whole stylesheet, all of them image veils. No card shadows. No glass. |
| Container | `.shell { width: min(1240px, calc(100% - 56px)) }` |
| Focus | global `:focus-visible`, 2 px solid, offset 3 px, colour swapped on paper |

The stylesheet's own header states the intent in one line: *"Geen
afgeronde-SaaS-behandeling."* The dashboard currently is exactly that treatment.

### 1.2 iOS and iPadOS 27 is the structure

Reference: <https://www.figma.com/community/file/1651309003795292092/ios-and-ipados-27>
— Apple's official kit, last updated 12 August 2026. Its own description says it
contains *"components for all common controls and views, design templates, text
styles, color styles, and materials"*, and that it was overhauled for iOS 27
changes *"including updates to Liquid Glass, layout, sidebar colors, scroll edge
effects, and more"*.

**The licence boundary, before anyone opens the file.** The kit is published under
Apple's *License Agreement for Apple Design Resources*, and it depends on SF
Symbols. Therefore, in this repository:

- **Do not** ship any asset, symbol, icon or typeface from Apple. Not SF Pro, not
  SF Symbols, not exported shapes, not colour values lifted from the file.
- **Do** take patterns, proportions, hierarchy and interaction behaviour. Layout
  ideas are not the licensed material; the artwork is.
- The dashboard keeps its own hand-drawn SVG icons (`App.tsx`), redrawn on a
  consistent grid in §6.7. If you add an icon, draw it.
- Nothing from this reference gets committed. No screenshots, no extracted SVG.

**What we take, concretely:**

1. **Sidebar as the primary structure**, with labelled sections and a surface that
   reads as chrome rather than as content — already half-true here
   ([DEC-019](decisions.md#dec-019)) and finished in §4.1.
2. **The scroll edge effect.** The top bar has no border while the content is at
   rest at the top; the separation appears — as a hairline plus a short fade —
   only once content has scrolled under it. This is the single most valuable idea
   in the kit for this product, and the current top bar does the opposite: a
   permanent 1 px line whether it separates anything or not.
3. **Title collapse.** The page title starts as a large title in the content and
   collapses into the compact bar on scroll. It replaces the current duplicate: an
   `<h1>` in the bar and no heading in the page.
4. **Inset grouped lists** — rows in a bounded group, dividers inset to the text
   column, an uppercase section label above and an explanatory footnote below.
   This is a better fit for *Instellingen*, *Beveiliging*, *Koppelingen* and
   *Facturatie* than the current card-inside-card nesting.
5. **A closed set of materials.** Apple ships a handful of named materials. This
   codebase ships seventeen improvised white alphas (§2).
6. **A named type scale** with fixed leading, instead of fifteen font sizes.
7. **Control metrics**: one control height per size class, symmetric insets, and a
   44 CSS-px minimum interactive target.
8. **Sheets and popovers over navigation** for short decisions, so that approving
   an exception never costs you your place in the queue.

**What we refuse, explicitly:**

| Apple gives | We take instead |
|---|---|
| Liquid Glass, specular edges, layered blur | The site's flat graphite fields. One `backdrop-filter` survives, in the sheet scrim. |
| Large corner radii, pill everything | The site's square edges (§3.7) |
| SF Pro / SF Symbols | Manrope + DM Sans, own icons |
| System blue accents, vivid semantic colours | The site's green/coral family (§3.4) |
| Touch-first 44 px rhythm everywhere | 44 px as the *minimum target*, not as the row height. This is a desk tool. |
| Springy, bouncy transitions | The site's `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, 120–220 ms |

### 1.3 The split, in one sentence

> **Apple decides where things are and how they behave. The website decides what
> they are made of.**

When the two conflict on a specific pixel, the website wins on material (colour,
type, corner, line, shadow) and Apple wins on structure (placement, grouping,
scroll behaviour, states, hit targets).

### 1.4 The one thing neither reference can decide

Neither a marketing page nor a phone OS can tell you how dense a financial
workbench should be. That comes from
[user_personas.md](../03_product/user_personas.md): Mo lives in the queue daily
and needs to decide in seconds; Peter reads the audit trail twice a year and needs
to be able to prove what happened. So:

- **Rows are dense, prose is not.** Table rows target 40 px — not the site's
  editorial rhythm, and not an iPad's 60 px list row.
- **The site's display type does not come along.** `clamp(2.9rem, 6.1vw, 6.6rem)`
  is a headline for a stranger, not a heading for someone who is here every day.
  The scale in §3.5 tops out at 24 px.
- **The site's uppercase eyebrow is rationed.** It survives as the section label in
  grouped lists and nowhere else. Nine uppercase micro-labels on one screen is a
  texture, not a hierarchy.

---

## 2. VERIFIED STARTING STATE — MEASURED, NOT REMEMBERED

Measured by reading `stroomlijn-platform/apps/web` at the head of `main` on
**2026-08-19**. Re-measure anything you are about to change; the commands are in
§12.4.

| Measurement | Value today |
|---|---|
| Distinct `font-size` values in `styles.css` | **15** (9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 17, 20, 26 px) across 80 declarations |
| Distinct white-overlay alphas | **17** (`rgba(255,255,255,·)` from 0.02 to 0.34) |
| Distinct corner radii | **8** literal values (6, 7, 8, 9, 10, 12 px, 50 %, 999 px) plus `--radius: 12px` and `--radius-lg: 16px` |
| Distinct `padding` shorthands | **39** |
| Layout breakpoints | **2** (`1180px`, `820px`) |
| Inline `style={{…}}` in views/components | **96** |
| Web fonts | Inter + JetBrains Mono, **fetched from Google's CDN on every load** (`apps/web/index.html`) |
| Stylesheet | 703 lines, one file, no token/component separation |

**The five defects this phase exists to fix.**

**D-1 — There are two design systems in one product.** The site is graphite,
silver-lined, square, self-hosted and flat. The dashboard is blue-black
(`#0a0a0b`), white-lined, 12–16 px rounded, CDN-served and glassy, with two
blurred decorative orbs and a gradient primary button. A customer who clicks
through from stroomlijn.ai crosses a visible seam into what reads as a different
company's product.

**D-2 — There is no scale anywhere.** Fifteen font sizes, seventeen alphas,
thirty-nine paddings and 96 inline styles are not a design system; they are a
record of individual decisions. Nothing constrains the next one.

**D-3 — The screen that *is* the product is styled with a vocabulary that does not
exist.** `views/Exceptions.tsx` (432 lines, and per
[DEC-015](decisions.md#dec-015) the thing we sell) uses `btn-ghost`, `btn-primary`,
`numeric`, `definitions`, `timeline` and `row gap`. **None of those six selectors
exist in `styles.css`** — verified by grep, zero occurrences each. Consequences
that are visible right now: its buttons render as the base button, its money column
is **not right-aligned** (`.numeric` does nothing), and its cause list and history
render unstyled. Meanwhile the rest of the app uses `btn primary` / `btn small` /
`td.right`. Two naming conventions, one of them imaginary.

**D-4 — The responsive story ends at a breakpoint that laptops fall through.**
Between 820 px and 1180 px nothing adapts. Below 820 px the rail collapses to 62 px
by setting `.nav-item span { display: none }` — and because every icon is
`aria-hidden="true"`, **each of the fourteen navigation buttons loses its
accessible name entirely**. Phase 8 fixed three accessibility gaps; this one
survived because it only appears under 820 px.

**D-5 — Chrome that separates nothing, and decoration that means nothing.** The top
bar draws a hairline permanently, the two orbs (`.orb-1`, `.orb-2`, 480–560 px,
`blur(90px)`) carry no information, and the primary button is a three-stop silver
gradient in a product whose website contains no button gradients at all.

**What is already right, and must survive this phase.** Do not regress any of it
while re-skinning:

- The grouped navigation and its labels ([DEC-019](decisions.md#dec-019)).
- `components/gettingStarted.tsx` — derived from server state, only the first
  incomplete step carries a button, renders nothing for a viewer without
  `credentials:read`.
- `components/errorBoundary.tsx` — one per screen, *inside* the shell, and it
  distinguishes a real fault from a stale lazy chunk after a deploy.
- The `:focus-visible` ring and the `prefers-reduced-motion` block added in Phase
  8, and the corrected `--faint` contrast (measured 5.79:1).
- Twelve lazily loaded views. Do not collapse the split for styling convenience.
- Dutch status labels and `Intl` formatting in `components/ui.tsx`.

---

## 3. THE TOKEN LAYER — ONE FILE, NO SECOND VOCABULARY

Create `apps/web/src/tokens.css`, imported first by the stylesheet. Everything
below is a `:root` custom property. **After this phase, a literal colour, a literal
font size or a literal spacing value anywhere else in `apps/web/src` is a defect** —
see the guard in §11.3.

The values below are the starting point and the intended relationships. Every
contrast figure is a **gate to be measured in the running page** (§12.4), never a
number to be retyped. This repository has been burned four times by numbers that
were copied instead of measured.

### 3.1 Surfaces — four levels, derived from the site's ink family

```
--surface-0: #101113;   /* app canvas — literally the site's --ink       */
--surface-1: #16181a;   /* chrome: sidebar, top bar — the site's --ink-2 */
--surface-2: #1c1e20;   /* content surfaces: sections, table bodies      */
--surface-3: #232527;   /* raised: menus, popovers, hover rows, sheets   */
```

Four, and no fifth. The current `--glass`, `--glass-strong`, `--panel`, `--panel-2`
plus seventeen ad-hoc alphas collapse into these. The hue is the site's slightly
warm graphite, not the blue-black `#0a0a0b`; that single change does more to unify
the two surfaces than anything else in this phase.

`#0a0b0c` (the site's `--ink-deep`) has no role in the dashboard. It exists on the
site for one closing CTA. Do not import it.

### 3.2 Lines — silver, not white

```
--line:        rgba(231, 231, 227, 0.16);   /* the site's --line        */
--line-strong: rgba(231, 231, 227, 0.34);   /* the site's --line-strong */
```

Two weights. `--line` for dividers inside a group, `--line-strong` for the edge of
an interactive control and for the boundary of a group. Every `rgba(255,255,255,·)`
border in the current stylesheet maps onto one of these two. Hover and pressed
states use a *surface* step (§3.1), not a new alpha.

### 3.3 Text — three steps, all measured

```
--text-1: #e7e7e3;   /* the site's --silver: headings, values, primary rows */
--text-2: #b4b6b2;   /* the site's --muted-on-ink: secondary and body prose */
--text-3: #8f918c;   /* hints, placeholders, timestamps, column headers     */
```

`--text-3` replaces `--faint`. Phase 8 raised `--faint` to `#8a8a94` and measured
5.79:1 against `#0a0a0b`; the new background is lighter, so **re-measure against
both `--surface-0` and `--surface-2`** and raise the value until both clear 4.5:1.
Do not reuse the old number.

### 3.4 Status — the site's family, and never colour alone

The current `#4ade80` / `#fbbf24` / `#f87171` are stock framework colours and they
are the loudest thing on any screen. Replace with a family in the site's
temperature, built from `--green-soft: #7ba993` and `--coral: #9e564b`:

```
--ok-text:      #7ba993;   --ok-fill:      rgba(123, 169, 147, 0.14);
--warn-text:    <derive>;  --warn-fill:    <derived, alpha 0.14>;
--danger-text:  <derive from --coral, lightened for AA on --surface-2>;
--danger-fill:  rgba(158, 86, 75, 0.18);
--neutral-text: var(--text-3);   --neutral-fill: rgba(231, 231, 227, 0.08);
```

The site has no warning colour, so one must be derived: a muted ochre in the same
desaturation range as the green and the coral. Pick it, measure it, and record both
the value and the measurement in the design doc (§15). `#9e564b` itself will not
pass AA as text on `#1c1e20`; the *fill* keeps the site's coral, the *text* is a
lighter tint of it.

**Colour is never the only carrier of state** — a rule that matters more here than
anywhere else in the product, because Peter's objection to automation is that it
posts nonsense at volume. Every status badge carries a Dutch word
(`components/ui.tsx` already has the mapping) and a distinct mark. Give the four
tones four different glyphs, not four colours of the same dot.

### 3.5 Type — two families, seven sizes, fixed leading

Manrope for chrome, labels, numbers and headings; DM Sans for prose — exactly the
site's division. Both self-hosted (§10.2). Drop JetBrains Mono as a web font and
use the system mono stack for IDs and expressions: that is a monospace requirement,
not a brand requirement, and dropping it removes a network dependency.

| Token | Size / line-height | Weight | Used for |
|---|---|---|---|
| `--type-title` | 24 / 28 | 600 | the large page title before it collapses |
| `--type-heading` | 17 / 22 | 600 | section and group headings |
| `--type-body` | 14 / 20 | 400 | prose, cell content, form values |
| `--type-ui` | 13 / 18 | 500 | controls, navigation, table cells |
| `--type-small` | 12 / 16 | 400 | secondary lines, hints |
| `--type-micro` | 11 / 14 | 600, `0.06em`, uppercase | group labels only |
| `--type-metric` | 28 / 32, `tabular-nums`, `-0.02em` | 600 | the four figures on Overzicht |

Seven, replacing fifteen. Letter-spacing follows the site: `-0.02em` on anything
20 px and above, `0` below it, `0.06em` on the uppercase micro label only.

### 3.6 Space — a 4-px grid, six steps

```
--space-1: 4px;  --space-2: 8px;  --space-3: 12px;
--space-4: 16px; --space-5: 24px; --space-6: 32px;
```

Every gap, padding and margin is one of these six. The 39 padding shorthands
collapse into a handful of component rules. Density constants that follow from the
grid:

- Control heights: **28 px** small, **32 px** default, **40 px** large (forms).
- Table row: **40 px**; header row: **32 px**; cell inset: `--space-4`.
- Group/section inset: `--space-4` horizontal, `--space-3` vertical.
- Vertical rhythm between sections in the content column: `--space-5`.
- Minimum interactive target: **44 × 44 CSS px**, achieved with padding or a
  pseudo-element, never by inflating the visual row.

### 3.7 Edges and depth — the site is square, so the app is square

```
--radius-control: 4px;   /* buttons, inputs, selects, badges, chips */
--radius-surface: 4px;   /* sections, sheets, popovers, menus       */
--radius-mark:    2px;   /* small marks, focus ring                 */
```

The site applies a radius exactly once in 2 663 lines. A dashboard needs a little
more forgiveness than that, and 4 px is the site's own declared `--radius`, finally
used. **No pills.** The 999 px status badge becomes a 4 px chip built like the
site's `.chip` — which is square, 1 px bordered, and gives every tone a *triple*
(text colour, border colour, fill) rather than a tinted fill alone. Copy that
structure; the border is a second, non-hue signal for free. `border-radius: 50%`
survives only for actual dots and for the round step marks in the checklist.

**Depth is a line, not a shadow.** The site has no card shadows; the app has
`0 10px 30px rgba(0,0,0,0.45)` on toasts and `0 12px 34px` on menus. Exactly one
shadow token survives, for things that genuinely float above the page (menu,
popover, sheet, toast):

```
--shadow-float: 0 8px 24px rgba(0, 0, 0, 0.42);
```

Sections, cards, tiles and stats get a surface step and a hairline. Nothing else.

**Delete the orbs.** `.app-orbs`, `.orb`, `.orb-1`, `.orb-2` and the `<Orbs />`
component go. Two 500 px blurred gradients that mean nothing are the single most
"generic dark SaaS" element in the product, and the prototype they came from has
already been removed.

### 3.8 Motion

```
--ease-out:    cubic-bezier(0.23, 1, 0.32, 1);   /* the site's easing */
--dur-instant: 120ms;   /* hover, focus, colour                      */
--dur-quick:   180ms;   /* disclosure, badge change                  */
--dur-move:    220ms;   /* sheet, popover, title collapse            */
```

No other durations. No spring. Nothing loops. See §8.

---

## 4. THE SHELL

One frame, on every authenticated screen. Its job is to be forgettable.

### 4.1 The sidebar

- Width **248 px** on `≥1280px`. Surface `--surface-1`, right hairline `--line`.
- Structure unchanged ([DEC-019](decisions.md#dec-019)): brand block, three
  labelled groups, account footer. The group label is `--type-micro`.
- Item: 32 px tall, `--space-2` gap between icon and label, `--radius-control`,
  `--type-ui`. Rest `--text-2`; hover `--surface-2` with `--text-1`; current
  `--surface-3` with `--text-1` plus a **2 px leading marker** in `--ok-text`. A
  background alone is too weak to find at a glance, and it is the only wayfinding
  signal on the screen.
- The item is 32 px, but its hit area is 44 px via vertical padding.
- **The collapsed state (§4.4) must keep the accessible name.** Do not hide the
  label with `display: none`. Use a visually hidden span (`.sr-only` already
  exists) or `aria-label` on the button, plus a `title` for the mouse. This is D-4
  and it is a release gate.
- The footer keeps the e-mail and role. Truncate with an ellipsis and a `title`;
  Dutch business e-mail addresses are long.

### 4.2 The top bar and the scroll edge effect

This is the piece taken most directly from iPadOS 27, and it replaces the current
permanent border.

- Height **52 px**, surface `--surface-1`, aligned to the content column's gutter
  so the title sits directly above the content, not offset from it.
- **At rest (scrollTop = 0): no border, no shadow.** The bar and the canvas read as
  one field.
- **Once the content scrolls (scrollTop > 4 px):** the hairline `--line` fades in
  over `--dur-quick`, plus a 24 px gradient from `--surface-1` to transparent below
  the bar, so text passing underneath dissolves rather than being clipped by a hard
  line.
- Implement with **one** scroll listener on `.content`, `{ passive: true }`, writing
  a single class on the shell. No `requestAnimationFrame` inside a component (the
  site's motion rule 1, inherited).
- **Title collapse.** The page title renders as `--type-title` at the top of the
  content column. As it scrolls out, it fades into the bar at `--type-ui` weight
  600, over the same `scrollTop` range as the hairline. Only one of the two is
  visible at a time, and **there is exactly one `<h1>` in the DOM** — the one in the
  content; the bar's copy is `aria-hidden`. Today the bar holds the only `<h1>` and
  the page has no heading at all, which is why every screen reads as a body without
  a head.
- Bar actions on the right: *Website* and *Uitloggen* become 28 px quiet buttons. On
  `<1024px` they collapse into one overflow button that opens a popover.

### 4.3 The content column

- Padding `--space-5` on `≥1280px`, `--space-4` below it.
- **`max-width: 1120px`, centred** — narrower than today's 1180 px, and close to the
  site's 1240 px shell minus the sidebar. A 1440 px window then puts the work in the
  middle of the screen instead of stretching a five-column table to the window edge.
- The editor keeps its wide variant: `max-width: 1600px`.
- Vertical rhythm between sections: `--space-5`.
- **One scroll container.** `.content` scrolls; the shell does not. Nested scrollers
  are allowed only inside the editor's palette and inspector.

### 4.4 The responsive matrix

Four breakpoints, replacing two. Every row is a state someone will actually be in —
Mo on a laptop, Sanne on an iPad on the sofa, Peter with a spreadsheet beside the
browser.

| Width | Sidebar | Content | Tables | Workbench (§5.2) |
|---|---|---|---|---|
| `≥1440px` | 248 px, expanded | 1120 px centred | all columns | list + detail side by side |
| `1024–1439px` | 248 px, expanded | fluid, `--space-5` gutter | all columns | list + detail side by side, list 380 px |
| `768–1023px` | **collapsed to 56 px, icons + accessible name** | fluid, `--space-4` gutter | secondary columns drop to a second line inside the cell | list and detail stack; opening an item slides the detail in with a back control |
| `<768px` | **off-canvas**, opened from the bar, closes on `Escape`, on navigation and on backdrop click; focus trapped | fluid, `--space-4` | one column of stacked rows | detail is a full-screen sheet |

The off-canvas panel and its focus trap already exist, correct, in
`stroomlijn-website/client/src/components/SiteChrome.tsx` (Escape, scroll lock, tab
containment). Read it and reimplement the same behaviour here. Do not import it —
the two projects deliberately share no code (see the website's `package.json`
description) — and say so in a comment where you copy the shape.

### 4.5 What is removed from the shell

`Orbs`, `.app-orbs`, `.orb*`, every `backdrop-filter` except the sheet scrim,
`--glass`, `--glass-strong`, `--panel`, `--panel-2`, the `--silver` gradient, and
the permanent top-bar border.

---

## 5. THE FOUR PAGE TEMPLATES

Every screen is one of these four. If a screen does not fit, that is a finding about
the screen, and it goes in the final report — it is not permission for a fifth
template.

### 5.1 Template A — Overview (`Overzicht`)

Order, top to bottom. It is a priority order, not a layout preference:

1. **Attention band** — the existing `alert` elements (no plan chosen, failed runs),
   restyled as a full-width bar with a hairline and a tinted fill, one line of text,
   one action. Nothing here is dismissible.
2. **Aan de slag** — unchanged behaviour, restyled (§6.6). It disappears on its own
   when the six steps are done.
3. **The four metrics** — one row, `--type-metric`, `tabular-nums`, hairline
   separators between them rather than four bordered boxes. Four boxes on a canvas
   is the SaaS reflex; four figures in one bounded group is the site's `.figure-row`,
   which already exists and looks like Stroomlijn.
4. **Wachtende goedkeuringen** — the queue preview, because this is the reason Mo is
   here.
5. **Koppelingen** — status grid.
6. **Opbrengst per workflow** — the ROI table, last. It is the number Sanne checks
   monthly, not the thing Mo needs at 09:07.

### 5.2 Template B — Workbench, list plus detail

For `Uitzonderingen`, `Goedkeuringen` and `Verwerkingen`. This is the template that
decides whether the product feels fast.

- Two panes: a **list** (380 px on `≥1024px`) and a **detail**. Selecting a row fills
  the detail; it does not navigate away and does not lose scroll position.
- The list row is 56 px: title line (`--type-ui`, `--text-1`), a secondary line
  (`--type-small`, `--text-3`), the amount right-aligned and tabular, and the age as
  a chip. Selected row: `--surface-3` plus the 2 px leading marker.
- Keyboard is a first-class path, because the whole promise is "empty by 09:15":
  `↑`/`↓` move the selection, `Enter` opens the primary action, `Escape` closes the
  sheet. Document the keys in the empty state.
- The detail is a stack of labelled groups: *wat er gebeurde* → *wat het betekent* →
  *wat wij voorstellen* → *beslissen* → *geschiedenis*. That order is the one the
  persona doc asks for: what happened, what is proposed, what changes if he approves.
- **The decision controls sit in a footer bar pinned to the bottom of the detail
  pane**, always reachable without scrolling. Approve is the only filled button on
  the screen. Reject is quiet. Defer is a text button.
- Below 1024 px the detail becomes a sheet over the list, with the same footer.
- **Fix D-3 here.** `views/Exceptions.tsx` gets the real vocabulary: `btn-primary` →
  `btn primary`, `btn-ghost` → `btn quiet` (define `quiet` once in the component
  layer), `numeric` → the tabular right-aligned cell class, `definitions` and
  `timeline` → real, defined components. Grep for each of the six names afterwards
  and prove zero remain.

### 5.3 Template C — Inset grouped lists

For `Instellingen`, `Beveiliging`, `Team`, `Koppelingen` and `Facturatie`. This is
the iPadOS settings pattern, in Stroomlijn's material.

- A **group** = an uppercase `--type-micro` label, a bounded surface (`--surface-2`,
  hairline, `--radius-surface`), rows inside it, and an optional footnote below in
  `--type-small` `--text-3`.
- A **row** = label on the left, value or control on the right, 44 px minimum,
  `--space-4` inset, divider `--line` **inset to the start of the label text**, and
  no divider under the last row.
- The footnote is where the honest sentence goes — *"Nog geen transactie verwerkt"*,
  *"Deze koppeling is nog niet beschikbaar"* — instead of a separate info alert. It
  is quieter, and it is attached to the thing it is about.
- **This kills the card-in-card nesting.** A `Card` containing a `Card` is a defect
  after this phase.

### 5.4 Template D — Canvas (the editor)

Three panes: palette 214 px, canvas, inspector 340 px — the existing structure,
re-skinned only. Node styling moves to the tokens: `--surface-3` body,
`--line-strong` edge, the kind marker in `--ok-text` / `--warn-text`, 4 px corners.
Below 1180 px it already stacks; keep that. **Nothing else in the editor changes.**

---

## 6. THE COMPONENT INVENTORY

`styles.css` splits into `tokens.css` (§3), `base.css` (reset, type, focus),
`shell.css` (§4) and `components.css`. One component, one block, one comment saying
what it is for. The comment style of the existing file — a reason, not a description
— is the house style and it is good; keep writing that way, in Dutch.

**6.1 Button.** Three intents (`primary`, `default`, `quiet`) × three sizes
(28/32/40). Primary: `--text-1` fill, `--surface-0` label, **flat, no gradient**.
Default: transparent with `--line-strong`. Quiet: no border until hover. `danger` is
a modifier on default, never on primary. Pressed state: a surface step, not
`transform: scale()`.

**6.2 Status badge.** 4 px chip, `--type-small`, and the site's tone triple: text
colour, border colour, fill (`.chip--gebouwd` / `--aanbouw` / `--gepland` in
`index.css` is the model), plus a per-tone glyph. Note what the site does *not* do:
it never relies on the fill alone. Dutch labels stay in `components/ui.tsx`.

**6.3 Table.** Header 32 px, `--type-micro`, `--text-3`. Rows 40 px, divider
`--line`, hover `--surface-3`. Numeric columns right-aligned with
`font-variant-numeric: tabular-nums` — verify the shipped Manrope subset actually
carries `tnum`; if it does not, amounts fall back to the system mono stack rather
than to misaligned proportional digits. Money is never truncated. Long text columns
truncate with an ellipsis and a `title`. The horizontal scroller stays, scoped to
the table.

**6.4 Section** (the renamed `Card`). Header: title `--type-heading`, optional
subtitle `--type-small`, actions right. Body inset `--space-4`. `padded={false}`
survives for tables. No shadow.

**6.5 Form.** Label above, 40 px control, hint below in `--type-small` `--text-3`,
error in `--danger-text` **with a leading glyph**. Field spacing `--space-4`.
`.field-row` becomes a two-column grid that collapses at 768 px.

**6.6 Checklist (`Aan de slag`).** Keep every behaviour. Restyle: the progress bar
becomes a hairline track with an `--ok-text` fill; the current step keeps its border
(that decision is documented in the component and it is right); done steps lose the
strikethrough — a struck-through Dutch sentence at 62 % opacity is hard to read, and
the check mark already says it.

**6.7 Icons.** All fourteen navigation icons plus the inline ones get one grid: 16 ×
16, 1.3 stroke, `currentColor`, `aria-hidden` **only when a text label is present**
(see D-4). Two destinations must never share a shape — Phase 8 already fixed one such
collision; check the remaining twelve.

**6.8 Sheet and popover.** New, minimal: `--surface-3`, `--shadow-float`, 4 px,
Escape to close, focus trapped, focus returned to the trigger. Used by the workbench
detail below 1024 px and by the top-bar overflow. **Not** used for anything a full
page already does well.

**6.9 Empty states.** Phase 8 asked for empty states that teach and they are still
four grey words. Each gets: one sentence saying what will appear here, one saying
what to do now, and — where it exists — one action. In Dutch, in the product's
voice: plain, no exclamation marks, no "Oeps".

**6.10 Toast.** Keep the position and the behaviour, restyle to `--surface-3`, 4 px,
`--shadow-float`, tone border.

**6.11 Skeletons — do not build them.** Phase 8 deferred B8 deliberately: no screen
has ever been loaded with real data, so skeleton shapes would be guesses. The
existing spinner stays.

---

## 7. THE MONEY RULES

These override any aesthetic preference, on every screen that shows an amount.

1. Amounts are **right-aligned, tabular, and never truncated**.
2. `Intl.NumberFormat('nl-NL')` output is never restyled per part. `€ 1.234,56` with
   a thin space and a comma is what a Dutch bookkeeper expects.
3. A negative amount is marked by a minus sign **and** by tone — never by tone alone.
4. A figure that is zero because nothing has happened yet reads as `—`, not
   `€ 0,00`. Phase 8 found a new tenant staring at four zeroes that looked like a
   result. `—` plus the hint line is honest; a zero is a claim.
5. Any figure derived from an assumption (the ROI hourly rate) carries its
   assumption in the hint line, in the same visual group. Never in a tooltip.
6. Nothing on any screen may imply that the platform books autonomously
   ([DEC-018](decisions.md#dec-018)). If a restyle makes an approval control look
   optional or secondary, the restyle is wrong.

---

## 8. MOTION

Inherit [MASTER_PROMPT_WEBSITE.md](MASTER_PROMPT_WEBSITE.md) §6 wholesale. In this
codebase that means:

1. **One scroll listener** (the scroll edge, §4.2), passive, writing one class. No
   `requestAnimationFrame` in a component.
2. **Nothing idles.** No pulsing dots, no shimmer, no perpetual gradient. The spinner
   is the only continuous animation, and only while a request is open.
3. **`prefers-reduced-motion` is a code path, not a media query afterthought.** The
   block Phase 8 added stays; extend it to the new sheet and title collapse (both
   become instant state changes, not disabled features).
4. **Transitions carry meaning or they are removed**: a state change on a control, a
   sheet arriving, the scroll edge appearing, a row entering the queue.
5. Durations from §3.8. Nothing over 220 ms. Nothing bounces.

---

## 9. THE ACCESSIBILITY FLOOR

Non-negotiable, and each line is a gate with a measurement, not an opinion.

| Requirement | How it is proven |
|---|---|
| Every interactive element has an accessible name, **including the collapsed sidebar** (D-4) | Tab through at 800 px and read the accessibility tree |
| Contrast ≥ 4.5:1 for text, ≥ 3:1 for control edges and status marks | Measured on the running page against `--surface-0` and `--surface-2`; record the numbers |
| Visible `:focus-visible` on every focusable element, on all four surfaces | Tab through each template; read the computed outline |
| Minimum target 44 × 44 CSS px | Measure the smallest control on each template |
| One `<h1>` per screen; headings descend without gaps | Read the heading outline per template |
| Status never carried by colour alone | Grayscale screenshot of the workbench and Overzicht |
| Sheet and off-canvas trap focus, restore it, and close on `Escape` | Keyboard-only walk-through |
| Reduced motion honoured end to end | Toggle the OS setting and repeat the walk-through |
| Tables have real `<th scope>` and a caption or labelled region | Read the tree |

`AGENTS.md` allows no claim without evidence. "Accessible" is a claim.

---

## 10. THE SEAM BETWEEN SITE AND APP

A customer meets both surfaces within one minute. They must read as one company
without the two codebases sharing a build.

**10.1 The login page is the seam.** It is the only authenticated-adjacent screen a
stranger sees, and it should be the most site-like screen in the product: graphite
field, silver hairline, Manrope, square edges, the same brand mark and lockup as
`SiteChrome.tsx`, and the existing *"Terug naar stroomlijn.ai"* link. Remove the
silver gradient from the wordmark; the site's brand is flat.

**10.2 Self-host the fonts, and settle the licence while you are there.** Phase 8
left this open because committing binaries is the founder's call. It is now decided
by a fact: **`manrope-latin.woff2` (24.8 kB) and `dm-sans-latin.woff2` (62.7 kB) are
already committed** in `stroomlijn-website/client/public/fonts/`. The question was
never whether font binaries may enter the repository; they are in it. So:

- Copy those two files to `apps/web/public/fonts/` — a duplicated asset, not shared
  code. Comment why the duplication is deliberate.
- Copy the `@font-face` block from the site verbatim, including the `unicode-range`
  and `font-display: swap`.
- Remove the Google Fonts `<link>` and both `preconnect`s from
  `apps/web/index.html`. A logged-in financial dashboard must not phone a third
  party on every load; the site fixed this as W-19 and the app did not.
- Drop JetBrains Mono; system mono stack for IDs and expressions.
- **Neither font currently has a licence record anywhere in the repository** —
  verified: no licence file travels with the binaries, and `sources.md` has no entry
  for either family. Both are open-licensed, but "both are open-licensed" is exactly
  the kind of sentence `AGENTS.md` forbids without a source. Add the upstream licence
  text next to the binaries and one `sources.md` entry per family, citing the
  upstream project rather than a blog post. This closes a gap the website merge left.

**10.3 The links out are stale.** `apps/web/src/site.ts` points at `cases.html`,
`diensten.html`, `hoe-het-werkt.html` and `contact.html`. The merged site serves
clean paths and only reaches those through 301s in `REDIRECTS` (`/diensten.html` →
`/hoe-het-werkt`, `/cases.html` → `/uitzonderingen`). It works, but the dashboard is
shipping the previous site's URLs, and one label (*"Cases"*) for a page that is now
*Uitzonderingen*. Update `site.ts` to the current paths and labels from
`stroomlijn-website/client/src/routes.ts`.

**10.4 Keep the tokens from drifting.** Add `scripts/design-drift.mjs`: it reads the
shared token names out of the website's `index.css` and the app's `tokens.css` and
fails when a value that is declared as shared differs. Roughly a dozen values — the
ink family, the silver, the two lines, the green, the coral, the easing. Not a build
dependency, not a package: one script, run in CI beside `docs:check`. Without it the
two files drift within a month, exactly as they already did.

---

## 11. BUDGETS AND GUARDS

**11.1 CSS.** The four files together must not exceed the current 703-line stylesheet
by more than 40 %. Removing seventeen alphas, fifteen sizes and thirty-nine paddings
should pay for most of the new component blocks. Measure the built CSS before and
after with `npm run build:web`, and report both numbers.

**11.2 JavaScript.** Net new runtime dependencies: **zero**. The bundle must not
grow. The twelve lazy chunks stay split. Report the before/after from the same build.

**11.3 The guard that keeps this true.** Extend the CI job with a small check over
`apps/web/src`:

- no `style={{` (96 today → 0, with a documented allowlist if a single case genuinely
  needs a computed value, e.g. a progress width),
- no hex colour or `rgba(` outside `tokens.css`,
- no `font-size` or `padding` literal outside `tokens.css` and `components.css`,
- no `border-radius` literal at all.

A rule with no enforcement is a preference, and this repository has the scars to
prove it.

---

## 12. HOW TO WORK

### 12.1 Order

```
1. tokens.css + the file split          (no visual change intended)
2. the shell: sidebar, scroll edge, title collapse, responsive matrix
3. the component layer
4. template C (grouped lists)  — most screens, lowest risk
5. template A (Overzicht)
6. template B (the workbench)  — the product; do it once the system is proven
7. template D (editor re-skin only)
8. the seam: fonts, licences, site.ts, drift check
9. guards, evidence, docs
```

Step 1 is a refactor with no intended visual change, and it should be reviewable as
such: same screens, new plumbing. Everything after it is visible.

### 12.2 Commits and PRs

One PR per numbered step. Dutch commit subjects in the repository's existing voice
(read `git log` — they are sentences about intent, not `feat(ui): update css`).
Every PR body states what was measured, not what was improved.

### 12.3 Do not break the tests you inherit

`apps/web/test/` queries by role and by Dutch text. Restyling must not require
rewriting a single assertion; if it does, you changed behaviour or semantics, and
that is out of scope. Where a template genuinely changes structure (the workbench
gains a detail pane), add a test — do not weaken one.

### 12.4 Evidence

Re-measure, never retype:

```bash
npm test
```

```bash
npm run typecheck && npm run build:web && npm run docs:check
```

For the visual and behavioural claims, drive the dev server in a browser and capture:

- Screenshots of all four templates at **1440**, **1024** and **768** px, plus the
  workbench at **375** px.
- Computed styles proving: the top bar has no border at rest and a hairline after
  scrolling; the focus ring on each template; the collapsed sidebar's accessible
  names; the measured contrast of `--text-3`, `--warn-text` and `--danger-text` on
  `--surface-0` and `--surface-2`.
- A grayscale screenshot of the workbench, to prove state survives without hue.

Numbers go into the final report as measurements, with the command that produced
them. `AGENTS.md`: no claim without evidence.

---

## 13. RELEASE GATES

The phase is done when every line is closed by something you can re-run.

| # | Gate | Closed by |
|---|---|---|
| G1 | One vocabulary: zero hex/rgba/font-size/radius literals outside the token layer | the §11.3 check, in CI |
| G2 | The six undefined class names in `Exceptions.tsx` are gone | grep, zero occurrences |
| G3 | Zero `style={{` outside the documented allowlist | the §11.3 check |
| G4 | Every navigation item has an accessible name at every width | keyboard walk-through at 800 px |
| G5 | Contrast gates in §9 met, measured on the running page | recorded numbers per token |
| G6 | Scroll edge and title collapse behave as specified, with reduced motion honoured | computed styles + toggled OS setting |
| G7 | All four templates work at 1440 / 1024 / 768 / 375 with no horizontal page scroll | screenshots |
| G8 | No third-party network request on load | network log of a cold load of the dashboard |
| G9 | Both font families carry a licence file and a `sources.md` entry | the files exist |
| G10 | CSS within budget, JS bundle not larger, zero new dependencies | `npm run build:web`, before and after |
| G11 | `npm test`, `npm run typecheck`, `npm run docs:check` all green | command output |
| G12 | `scripts/design-drift.mjs` passes and runs in CI | CI log |
| G13 | Nothing in §2's "already right" list regressed | walk the list |

---

## 14. WHAT NOT TO DO

- **Do not average the two references.** A rounded, glassy, graphite hybrid is worse
  than either. §1.3 decides every conflict.
- **Do not import anything from Apple's file.** No assets, no symbols, no typeface,
  no committed screenshots. Patterns only.
- **Do not add a UI library, an icon package, or a CSS framework.**
- **Do not touch business logic, API calls, permissions or routes.** A restyle that
  changes what `/uitzonderingen` returns is not a restyle.
- **Do not redesign the workflow editor.** Re-skin, stop.
- **Do not build search or skeletons.** Both were deferred with a reason; the reason
  still holds.
- **Do not merge the site and the app into a shared package.** They are deliberately
  independent. Duplicate the dozen token values and check them with a script.
- **Do not restyle the checklist, error boundary or navigation grouping into
  something new.** They were designed against real findings on 2026-08-19.
- **Do not claim "modern", "polished" or "production-ready" anywhere.** Nothing here
  has processed a real transaction. A better layout does not change that sentence,
  and the site is CI-checked for exactly this kind of language.

---

## 15. DELIVERABLES

**Code**

- `apps/web/src/tokens.css`, `base.css`, `shell.css`, `components.css` (replacing the
  single `styles.css`)
- `apps/web/public/fonts/` + licence files; `index.html` without the CDN
- Shell, four templates, component layer, `site.ts` corrections
- `stroomlijn-platform/scripts/design-drift.mjs` + the §11.3 check, both wired into
  `.github/workflows/ci.yml`

**Documentation**

- **New:** `docs/03_product/design_system.md` — the token table with **measured**
  contrast figures, the four templates, the component inventory, and the §1.3 rule
  with its rationale. Front matter: `title`, `status: active`, `owner`,
  `last_updated` (docs-check requires all four).
- `docs/00_meta/decisions.md` — **DEC-020**: the dashboard adopts the website's
  visual language and iPadOS-style structure, with the split in §1.3 and the Apple
  licence boundary. **DEC-021**: fonts are self-hosted and duplicated per surface
  rather than shared through a package.
- `docs/00_meta/changelog.md` and `docs/00_meta/current_state.md` — updated.
- `docs/00_meta/sources.md` — one entry per font family, upstream only.
- `docs/00_meta/phase9_final_report.md` — what was measured, what changed, what was
  refused, and what is still ugly. Especially what is still ugly.
- This file is already excluded from `docs-check` via the `GEEN_DOCUMENTATIE` set in
  `scripts/docs-check.mjs`, like its four predecessors. A phase brief is input, not
  documentation.

---

## 16. THE SENTENCE TO CHECK YOUR WORK AGAINST

> **A visitor reads stroomlijn.ai, clicks through to the dashboard, and never notices
> the border. Mo opens the queue on a 1366-pixel laptop and clears it with the
> keyboard before his coffee is cold. Peter opens the audit trail on an iPad and it
> looks like something a professional built. And there is one stylesheet in the
> repository that can answer, for any pixel on the screen, the question "why that
> value?"**

If a change you are about to make does not serve that sentence, it belongs in a
different phase.
