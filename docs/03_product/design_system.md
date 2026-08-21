---
title: Design System — the dashboard's layout and visual language
status: active
owner: product
last_updated: 2026-08-20
---

# Design System

This describes what the dashboard is made of, and why. It is the reference for
anyone changing `stroomlijn-platform/apps/web`.

Two rules make everything else follow:

> **1. Apple decides where things are and how they behave. Stroomlijn decides
> what they are made of.**
>
> **2. A value that is not in `tokens.css` is a defect.**
> `npm run style:check` fails the build on the second one.

---

## 1. Phase 10 — from graphite to paper

Phase 9 made the dashboard dark, and made it dark *on purpose*: `--surface-0`
was literally the `--ink` of stroomlijn.ai, down to the hex. That answered the
question that mattered then — site and dashboard are one company.

Phase 10 answers a different question, and it wins: **this is a workbench.**
Someone opens it every morning and spends an hour in it, reading tables,
comparing amounts and approving payments. Dark surfaces need weight to create
hierarchy, and that weight fills exactly the space that makes reading easy.
Light does the same job with white and air.

So the split changed:

**From Apple's HIG** — the structure: a sidebar that reads as chrome, the scroll
edge effect on the top bar, a title that collapses into that bar, grouped
settings lists, a segmented control, a closed set of materials, a named type
scale, and sheets for decisions that should not cost you your place in a queue.

**From Stroomlijn** — the material that still carries the brand: the two
self-hosted typefaces, the motion curve, and the rule that colour only ever
carries meaning and is never decoration.

### What site and dashboard still share

`npm run design:drift` enforces exactly this, and nothing more:

| Shared | Why |
|---|---|
| `manrope-latin.woff2`, `dm-sans-latin.woff2` | compared **byte for byte**; a site on one version beside a dashboard on another is immediately visible, and nobody replacing one would think to update the other |
| `--ease-out` | both projects move the same way |

### What deliberately diverges

Recorded rather than quietly done. The drift script prints this list on every
run so nobody can claim they did not know.

| Site | Dashboard | Why |
|---|---|---|
| `--ink` `#101113` | `--surface-0` `#f5f5f7` | the canvas became paper |
| `--silver` `#e7e7e3` | `--text-1` `#1d1d1f` | dark text on light |
| `--green-soft` | `--accent` `#007aff` | the dashboard needs an interaction colour the site does not have |
| `--radius` `4px` | `10px` / `16px` | a light surface without a corner reads as a table cell, not a card |
| `--focus` green | `--focus` blue | the focus ring follows the interaction colour |

---

## 2. Tokens

All of them live in `apps/web/src/tokens.css`. The comments there carry the
reasoning; this is the summary.

### 2.1 Surfaces — four, no fifth

| Token | Value | Used for |
|---|---|---|
| `--surface-0` | `#f5f5f7` | the app canvas |
| `--surface-1` | `#ffffff` | a card, a panel, a table |
| `--surface-2` | `#f2f2f7` | inset: grouped rows, hover, a track |
| `--surface-3` | `#e5e5ea` | deeper inset: a bar's track, an active fill |
| `--chrome` | `rgba(255,255,255,0.72)` | sidebar and top bar, with `backdrop-filter` |

White is a *level* here, not a background. On a grey canvas white means "this is
a thing"; on a white canvas it means nothing, and then you have to start drawing
borders to say the same thing.

**Glass appears twice** — the top bar and the sheet header — and nowhere else. It
has one job: making it felt that content is sliding underneath. The moment it
becomes decoration it is the most expensive decoration there is.

### 2.2 Lines

`--line: rgba(0,0,0,0.06)` inside a group, `--line-strong: rgba(0,0,0,0.12)`
around a group or a control. Black at low alpha, not grey: a grey line has a
colour of its own and clashes the moment it sits on a tinted surface.

### 2.3 Text, accent and status — measured, not assumed

Contrast computed from `tokens.css` on 2026-08-19 with the WCAG 2.1 formula.
AA asks 4.5:1 for body text and 3:1 for control edges.

| Token | Value | on `--surface-0` | on `--surface-1` | on `--surface-2` | on `--surface-3` |
|---|---|---|---|---|---|
| `--text-1` | `#1d1d1f` | 15.46 | 16.83 | 15.08 | 13.41 |
| `--text-2` | `#424245` | 9.20 | 10.01 | 8.97 | 7.98 |
| `--text-3` | `#6e6e73` | 4.66 | 5.07 | 4.54 | **4.04** |
| `--accent-text` | `#0057b8` | 6.31 | 6.87 | 6.16 | 5.47 |
| `--ok-text` | `#0e7a3d` | 4.98 | 5.43 | 4.86 | 4.32 |
| `--warn-text` | `#8a5300` | 5.81 | 6.33 | 5.67 | 5.04 |
| `--danger-text` | `#b3261e` | 6.00 | 6.54 | 5.86 | 5.21 |

Each status text also clears AA **on its own fill**: ok 4.91, warn 5.78, danger
5.72, accent 6.14. White on `--accent-strong` is 5.01.

Two things this table is telling you:

- **`--text-3` must not sit on `--surface-3`.** That cell is the only one under
  4.5, and it is why `.tab-count` uses `--text-2`. Everywhere else `--text-3`
  sits on white or on the canvas, where it clears.

  **Verified, not asserted — 2026-08-20.** Every leaf text node on all seventeen
  authenticated screens was measured in a real browser against its *computed*
  background (walking up the tree until something is not transparent), at
  1440 px. **`--text-3` on `--surface-3`: zero occurrences.** The assertion above
  is now a measurement.

  The same sweep found two combinations that were **not** in this table and were
  under AA, both since fixed:

  | Where | Was | Now |
  |---|---|---|
  | `.checklist li.current .checklist-mark` — the step number in *Aan de slag* | white on `--accent`, **4.02** | white on `--accent-strong`, **5.01** |
  | `.tile-flag` — *Meest gekozen* on the billing screen | white on `--accent`, **4.02** | white on `--accent-strong`, **5.01** |

  Both are 11 px, so the 4.5 threshold applies and 4.02 fails it. This document
  already said the right thing — *"`--accent-strong` (a surface carrying white
  text)"*, measured at 5.01 — and two components used `--accent` instead. A rule
  that is written down and not measured is a rule that is half kept.

  Two further findings from the same sweep, both deliberately **not** changed:

  - **Disabled controls** measure 2.05–2.31 (`--text-disabled` on `--surface-2`
    / `--surface-3`). WCAG 1.4.3 exempts inactive components explicitly, and a
    disabled button that does not *look* disabled is the worse defect.
  - **The `React Flow` attribution** in the editor measures 1.04. It is drawn by
    `@xyflow/react`, not by us, and the editor is frozen.
- **The brief's own palette does not pass, and was corrected.** `#86868B` as
  muted text is 3.62:1 on white; `#007AFF` as text is 4.02:1; all four Apple
  system status colours are between 2.2 and 3.6. Since §33 of the brief sets
  WCAG AA as the minimum, the brief resolves its own conflict: the system
  colours stay as **dots, fills and borders**, and a darkened sibling carries
  the text. That is why Apple ships two sets too.

**Colour is never the only carrier of state.** Every status badge has a tone
colour, a border, a Dutch word and a distinct mark: `✓` `!` `✕` `·`. The reason
is in the persona file: the accountant who checks the audit trail may be reading
a greyscale print-out.

Four blues, because one blue cannot do all four jobs: `--accent` (identity —
dots, active markers, progress; never text), `--accent-strong` (a surface
carrying white text), `--accent-hover`, `--accent-text` (blue as text).

### 2.4 Type — two families, eleven sizes

Manrope for chrome, labels, headings and numbers; DM Sans for prose. Both
self-hosted from `apps/web/public/fonts/`, licences beside them (SRC-038,
SRC-039 in [sources.md](../00_meta/sources.md)). No web font for monospace — the
system stack does that job, and it is one fewer request.

**The brief asked for Apple's system stack, and it is not the first choice
here.** Two reasons. It is the only brand marker site and dashboard still share;
and `-apple-system` on Windows — where these customers are — resolves to Segoe
UI, so you would trade a typeface of your own for somebody else's. The stack is
there as a *fallback*, so a Mac on a slow connection lands on SF and not on
Arial.

| Token | Size / line-height | For |
|---|---|---|
| `--type-title` | 28 / 34, 700, `-0.021em` | the page title |
| `--type-heading` | 19 / 25, 600 | section headings |
| `--type-subheading` | 15 / 20, 600 | card headings |
| `--type-body` | 14 / 21 | prose |
| `--type-body-lg` | 15 / 23 | the sentence under a page title |
| `--type-ui` | 13 / 18, 500 | controls, navigation, table cells |
| `--type-ui-strong` | 13 / 18, 600 | buttons, active nav, row titles |
| `--type-small` | 13 / 19 | secondary lines, hints |
| `--type-micro` | 11 / 14, 600, uppercase | group labels, counts |
| `--type-metric` | 32 / 36, 700, `-0.03em` | the four figures on Overzicht |
| `--type-metric-sm` | 22 / 26, 700 | the page title on mobile |

The uppercase micro label is **rationed**: it marks a group in a list, and
nothing else. Six of them stacked in a detail pane is a texture, not a hierarchy.

Note the shorthand: `font: var(--type-ui)` also resets `font-variant-numeric`, so
a rule that wants tabular figures must set them *after* the shorthand.

### 2.5 Space, edges, motion

Ten spacing steps on a 4-px grid, exactly the brief's scale: 4, 8, 12, 16, 20,
24, 32, 40, 48, 64. Ten sounds like a lot; the point is that nothing may sit
*between* them. Control heights are 28 / 34 / 40; a table row is 48 px; the
minimum touch target is 44 px.

Corners: `--radius-card` 16, `--radius-control` 10, `--radius-mark` 6,
`--radius-pill` for badges and progress bars only. **Not every element is a
pill** — if everything is, the pill says nothing.

Depth is two shadows, never one: a short one that sharpens the edge, a long one
that lifts the card. A single shadow ends up either too hard or too soft.
`--shadow-float` is reserved for what genuinely floats: menu, popover, sheet,
toast.

Motion: the site's `--ease-out`, three durations (120 / 180 / 220 ms). Nothing
loops; nothing bounces. `prefers-reduced-motion` is honoured in `base.css` and
every state stays reachable with it on — the sheet appears instantly rather than
sliding, it does not disappear.

---

## 3. Information architecture

The change with the largest effect in this phase, and the one that is not about
colour at all.

**Before:** fourteen destinations in the sidebar, in three groups, all weighted
the same. The daily work — the exception queue — sat between system status and
templates.

**After:** six destinations in four groups.

```
DAGELIJKS WERK      Overzicht                /
                    Verwerkingen & taken     /executies
AUTOMATISERING      Koppelingen              /koppelingen
                    Workflows                /workflows
FINANCIEEL          Reconciliatie            /reconciliatie
BEHEER              Instellingen             /instellingen
```

**Nothing was removed.** Eight screens moved one level down, onto the page where
they belong:

| Was a destination | Now |
|---|---|
| Uitzonderingen, Goedkeuringen | tabs on *Verwerkingen & taken* |
| Templates | a tab on *Workflows* |
| Geheimen, Webhooks | tabs on *Koppelingen* (they were stacked sections) |
| Team, Abonnement, Beveiliging, Activiteit, Systeemstatus | topics in the *Instellingen* two-column layout |

**Every tab keeps its own address.** `/uitzonderingen` in a bookmark or an email
still works and opens on the right tab; the back button walks between tabs. That
is why the tab strip is a `<nav>` with `aria-current` and *not* a
`role="tablist"`: arrow keys that jump between tabs would mean one keypress
leaves the page, and tab-then-enter is what people expect from a link.

A consequence worth naming: `Instellingen` used to be half a screen of links to
its neighbours. That list was the symptom, not the cause — a screen whose content
is pointers to adjacent screens exists because those screens are unfindable. With
them side by side, the list is gone.

---

## 4. The shell

`shell.css`. One frame on every authenticated screen; its job is to be
forgettable.

- **Sidebar** 248 px, `--chrome-solid`, one hairline. Four labelled groups
  ([DEC-019](../00_meta/decisions.md#dec-019)). The current item is a soft blue
  fill with blue text — not a dark bar. On a light canvas a dark marker is the
  heaviest thing on screen, and the menu should not be the heaviest thing.
- **A count beside a destination**, only for *Verwerkingen & taken*, and only
  for pending approvals — the one list where a person is personally up. A count
  that sums everything reads 47 within a week and is then ignored, which is worse
  than no count.
- **The account block sits at the bottom of the sidebar**, with website link,
  security and sign-out behind it. Those were two of the three things in the top
  bar, and you use both almost never.
- **Top bar** 56 px, translucent, and **no border while the content is at rest**.
  Past 4 px of scroll a hairline fades in. This is the scroll edge effect, and
  the difference with a permanent line is that it means something.
- **Title collapse.** The page title is an `<h1>` in the content. As it scrolls
  away, a copy fades into the bar. There is exactly one `<h1>` in the DOM; the
  bar's copy is `aria-hidden`. The frame *looks the `<h1>` up* rather than
  holding it, because each screen now draws its own page header.
- **Page header**: title, one sentence saying what this screen is, and the
  primary action on the right. That sentence is not decoration — it is the
  cheapest onboarding there is: always present, never stale, costs nobody a
  click. It lives in the destination table in `App.tsx`, so sidebar, top bar and
  `<h1>` cannot drift apart.
- **Content column** `max-width: 1180px`, centred; the editor keeps 1640 px.
- All of it is driven by **one passive scroll listener** that writes two data
  attributes, with the title height cached rather than measured per event.

### Responsive

| Width | Sidebar | Workbench | Settings |
|---|---|---|---|
| ≥1440 | 248 px | list + detail side by side | two columns |
| 1024–1439 | 248 px | list + detail side by side | two columns |
| 900–1023 | **64 px, icons only** | detail becomes a sheet | two columns |
| 768–899 | 64 px, icons only | sheet | stacked, topics scroll horizontally |
| <768 | **off-canvas**, opened from the bar | sheet | stacked |

**The collapsed sidebar keeps its labels in the accessibility tree.** They are
clipped, not `display: none` — the latter removes the name from every
destination, which turns the menu into a row of unnamed buttons for anyone using
a screen reader. Each item also carries a `title` for the mouse.

The off-canvas panel closes on Escape, on a click beside it and on navigation;
focus is trapped while it is open and returns to the toggle afterwards. That
behaviour is modelled on the website's menu and deliberately reimplemented rather
than imported.

---

## 5. The five page templates, and one variant

Every screen is one of these. A screen that fits none of them is a finding about
the screen.

**A — Overview (`Overzicht`).** Priority order, not layout preference: blocking
banner → *Aan de slag* → four KPI cards → what went wrong → waiting approvals →
connections → returns. The queue sits above the connection grid because that is
why Mo opened the page. The system-status pill sits beside the title, so "does it
still work?" is answered without navigating.

**A′ — Doorway (`/` without a session).** A variant of Template A and not a sixth
template: one centred column on the same `.login-page` canvas the login form
uses, with a capped width and generous vertical rhythm. Added 2026-08-20 under
[DEC-024](../00_meta/decisions.md#dec-024), because `app.stroomlijn.ai/` used to
render a password field to a stranger — and with `start_url: "/"` in the
manifest that would have been the first thing an installed icon opened.

Its content is fixed and short: the mark, the product name, **one sentence**
taken from the site's `/` route description, **three doors** (Inloggen ·
Omgeving aanmaken · Bekijk hoe het werkt), and the system-status pill — the same
pill as Template A, extracted to `components/ui.tsx` so there is one of it rather
than two that drift apart.

Why it is a variant rather than a template: it reuses A's canvas and A's status
pill, and it has no data of its own beyond `/api/health/deep`. Why it is written
down at all: because the temptation is to grow it. It sells nothing — no pricing,
no feature list, no claim, no customer logo, no statistic, no screenshot. Every
one of those is forbidden by the six copy rules in
[website.md](../10_sales_marketing/website.md), lives on stroomlijn.ai, and is
maintained there. The dashboard stays `noindex, nofollow`; a doorway is not a
landing page, and the moment it acquires a claim it has become the marketing page
DEC-024 rejected.

The three doors are `--target-min` (44 px) tall at **every** width, not only on
touch. This is the first action anyone performs in the product and the buttons
sit stacked, so there is room; measured 40 px before that rule and 44 px after.

**B — Hub (`Verwerkingen & taken`, `Koppelingen`, `Workflows`).** Page header,
tab strip, one panel. The tabs carry counts where something is waiting.

**C — Workbench (`Uitzonderingen`, `Goedkeuringen`).** A 380 px list beside a
detail pane. Selecting a row fills the detail; it does not navigate away and does
not lose your place. `↑`/`↓` move the selection and the focus, so the queue can be
cleared from the keyboard. The decision controls sit in a footer pinned to the
bottom of the detail — you never scroll to be able to decide. Below 1024 px the
detail becomes a sheet with the same footer.

**D — Settings (`Instellingen`).** Topics on the left, the topic on the right, in
the shape of macOS System Settings. Each topic keeps its own address, and each
loads lazily: renaming your organisation does not fetch the billing code.

**E — Canvas (the editor).** Palette, canvas, inspector — unchanged structure,
re-skinned. Its stylesheet is `editor.css`, imported by the view itself, so it
travels in the editor's lazy chunk instead of in the CSS every login pays for.

---

## 6. Components

`components.css`, one block per component with the reason above it.

| Component | Notes |
|---|---|
| `.btn` | four intents (`primary`, default, `quiet`, `tertiary`) × three sizes. `danger` is **red text, never a red fill** — a filled red surface is the loudest thing a screen has, and "Delete" should not be the loudest thing. |
| `.badge` | pill with a tone triple (text, border, fill) plus a per-tone mark |
| `.section` | white card, hairline, two-layer shadow. A card inside a card is a defect — use `.section.plain` or a group. |
| `.metric` | its own card in a grid, not four boxes sharing one border. `.attention` colours it, and only when the number is above zero. |
| `.delta` | direction + percentage + words; the tone is a separate property, because "up" is good for revenue and bad for failures |
| `.tabs` / `.tab` | the segmented control (template B) |
| `.toolbar` | filters, inside the card they filter — a control bar floating on the canvas belongs to nothing |
| `table` | 40 px header in micro caps, 48 px rows, horizontal hairlines only; `.sticky` pins the header; `td.numeric` is right-aligned and tabular |
| `.group` | label + rows + footnote (template D) |
| `.workbench` | list + detail + pinned footer (template C) |
| `.settings-layout` | topic list + pane (template D) |
| `.sheet` | Escape, focus trap, focus restored to the trigger, body scroll locked |
| `.empty` | mark, title, sentence, optional action |
| `.skeleton` | a loading shape with the same height as the answer, so the page does not jump under a cursor that was about to click |
| `ErrorState` | cause, consequence, action — in that order. "Something went wrong" only says the code knows and you do not. |
| `Checklist` | one shape for the onboarding steps, used by both screens that show them |

---

## 7. The money rules

These override any aesthetic preference on any screen showing an amount.

1. Amounts are right-aligned, tabular, never truncated.
2. `Intl.NumberFormat('nl-NL')` output is never restyled per part.
3. A negative amount is marked by a minus sign **and** a tone, never a tone alone.
4. **A figure that is zero because nothing has happened yet reads `—`, not
   `€ 0,00`.** A new tenant used to face four zeroes that looked like a measured
   result. On Overzicht only *Uitgevoerd* keeps its zero — that is the honest zero
   which explains the other three.
5. **A delta is computed, never estimated.** The "vs vorige 30 dagen" figure is
   `roi(60) − roi(30)`, which *is* the previous window. If that window was empty
   there is no denominator, so no percentage is shown — "+∞%" on a financial
   dashboard is worse than no figure.
6. An assumption behind a figure (the ROI hourly rate) is stated in the hint line
   in the same group, never in a tooltip.
7. Nothing may imply the platform books autonomously
   ([DEC-018](../00_meta/decisions.md#dec-018)). If a restyle makes an approval
   control look optional, the restyle is wrong.

---

## 8. Security-sensitive UI

Secrets are masked by default and there is **no reveal button**. That is not an
omission: the Control Plane does not return the value — not to an administrator,
not to us. A button suggesting otherwise would lie about the only property this
screen has to sell. What you can do is replace it.

---

## 9. How this stays one system

| Guard | What it prevents |
|---|---|
| `npm run style:check` | a colour, size, padding or radius outside the token layer; any inline `style={{}}` outside a named, documented exception |
| `npm run design:drift` | the two typefaces and the motion curve drifting apart, and it prints the deliberate divergences on every run |
| CI: *Het dashboard belt niemand* | a third-party host reappearing in the built `index.html` |

Two inline styles are allowed, both for the same reason — a computed percentage
cannot live in a stylesheet: the progress bar in `components/gettingStarted.tsx`
and the usage bar in `views/Billing.tsx`. If that list grows, a class is missing,
not a rule that is too strict.

---

## 10. Deviations from the Phase 10 brief, and why

Recorded here rather than quietly.

- **Not Tailwind, shadcn/ui or Next.js.** The brief names them "where already
  present in the project"; none of them are. The dashboard is React + Vite with
  a semantic class layer on top of CSS custom properties, and the token
  discipline that layer enforces is exactly what the brief asks for. Rewriting it
  would replace a guarded system with an unguarded one.
- **Not Lucide React.** Fourteen icons, one grid, one stroke width, in
  `components/icons.tsx`. A package here is a dependency to maintain and a bundle
  every login downloads, for a consistency that is already an agreement.
- **Manrope and DM Sans instead of the SF stack.** §2.4.
- **Darkened status and accent text.** §2.3 — the brief's literal values fail its
  own accessibility rule.
- **44 px applies to navigation, list rows and icon-only controls**, not to dense
  toolbar buttons, which are 34 px. Expanding every toolbar button to a 44 px
  target would create overlapping targets in wrapped rows — worse than the
  problem it solves. 34 px still clears the WCAG 2.2 AA target-size minimum.
- **Template D was applied where the content is a list of settings**, not to
  screens whose content is genuinely tabular (Team, billing usage, secrets).
  Forcing a members table into stacked rows loses the columnar comparison that
  makes it readable.
- **No greeting as the page title.** The brief opens Overzicht with
  "Goedemorgen". The `<h1>` stays "Overzicht" so that sidebar, top bar and title
  say the same word; the greeting moved into the sentence below it.
