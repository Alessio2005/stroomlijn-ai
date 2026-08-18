---
title: Phase 7 Final Report
status: active
owner: founder
last_updated: 2026-08-18
---

# Phase 7 — Final Report

**Date:** 2026-08-18 · **Branch:** `main`

The one-sentence version: **Phase 6 made the documentation consistent; this phase
found that three of its statements were false anyway, and one of them was sending
every reader to a retired price list.**

---

## 1. The three worst inaccuracies, and what they would have caused

### 1.1 A claim smuggled into a status field

`first_end_to_end_run.md` carried:

```yaml
status: BLOCKED on credentials only — the chain is complete and tested end to end
```

Its own first line reads *"Status: the live run has NOT happened."* The header
contradicted the body of its own document.

**What it would have caused.** `document_inventory.md` is generated and renders
the status verbatim. Anyone scanning the index — an investor, an accountant
evaluating the product, the founder at speed — read *"complete and tested end to
end"* with none of the qualification. The claim travelled into a summary table;
its caveats stayed behind.

This is the single most consequential documentation defect in the repository,
because the one thing the knowledge base is careful about everywhere else is not
overstating readiness.

### 1.2 `AGENTS.md` rule 3 pointed at a superseded document

Rule 3 said prices live only in `pricing.md`. That document has
`status: superseded` and `superseded_by: pricing_strategy.md` — the DEC-002 tiers
were retired in favour of DEC-013.

**What it would have caused.** Every author following the rule linked readers to
retired prices. Nine documents did. **Four of those links I added myself during
Phase 6**, while believing I was following the rule.

**Why Phase 6 missed it.** The link resolves — the file exists — so a broken-link
check passes it. This is the clearest available example of the gap between
*mechanically consistent* and *true*, and it is why this phase was worth running.

### 1.3 A missing section and a stale verification table

`reconciliation_engine.md` never got the corpus section Phase 6 required, and its
verification table still showed *581 passed* from 2026-08-12.

**What it would have caused.** The document describing how the product works had
no account of how it is validated, and quoted a figure 40% below reality. A reader
would have concluded the engine was less tested than it is — and would have found
nothing explaining why a Mollie sandbox cannot substitute for the corpus.

---

## 2. Verdict distribution across 111 documents

| Verdict | Count |
|---|---|
| `TRUE` | 6 |
| `STALE` | 102 |
| `WRONG` | 3 — all fixed |
| `UNVERIFIABLE` | 2 — labelled in place |
| `SHOULD NOT EXIST` | 0 |

**The 102 needs qualifying rather than repeating.** It means the `last_updated`
header is older than the file's last git commit. Most of those commits were
mechanical — Phase 6's engine rename touched many files without changing what
they claim. A stale header on a document whose claims did not change is a
bookkeeping defect, not a lie. It is counted as `STALE` because the header
asserts a date and that assertion is false.

Full per-document table and method: [phase7_document_audit.md](phase7_document_audit.md).

---

## 3. Checks added

Each was proven to fail on a deliberate violation, then reverted.

| Check | Catches |
|---|---|
| Closed status set | Free text in a status field — §1.1 |
| ISO date, not in the future | A typo'd or aspirational `last_updated` |
| `superseded` requires a resolving `superseded_by` | A dead end with no forward pointer |
| **Link into a `superseded` document** | §1.2 — found 9 on first run |
| `SRC-` cited but absent from `sources.md` | A claim that looks sourced and is not |
| `SRC-` present but never cited | Dead weight, or a claim that lost its evidence |
| `DEC-` both decided and listed as open | A settled question someone is still working on |

### Three of these checks were wrong first, and that is the useful part

- **The count check trusted whatever the last vitest run wrote.** Running one test
  file then `docs-check` reported that every document lied about its test count.
  The reporter now records `full: true` only when both projects ran, and the check
  ignores anything else. A check that is right only when you happen to have run
  the full suite is worse than no check, because it is right *sometimes*.
- **The `SRC-` check flagged its own documentation.** The audit document names a
  deliberately non-existent id to show what rejection looks like. Inline code
  spans are now excluded — but **not** fenced blocks, because
  `pricing_research.md` puts real citations in an aligned table inside one, and
  excluding those made two genuine sources look orphaned.
- **The count check could not tell a subset from a total.** "344 tests in
  `packages/finance`" is true alongside "985 tests". Forcing an author to avoid
  that sentence makes the documentation poorer, not more accurate.

---

## 4. What the checks found by accident

The two orphaned-source warnings were for sources **I recorded in Phase 6 and
deliberately did not use**. Chasing why they were unreferenced is what surfaced
the missing corpus section in §1.3.

A check asking a housekeeping question found a substantive gap. That is worth
remembering when deciding whether a low-severity warning is worth acting on.

---

## 5. An implicit decision promoted

The audit found four decisions made by writing code a certain way and never
revisiting. One was promoted immediately:

**[DEC-018](decisions.md#dec-018) — only an exact match is acted on without a
human.** It has governed every automated booking since Phase 3, lived in two
files, and was written down nowhere. It decides when the product moves money
without asking, which makes it the most consequential rule in the system.

`matching.ts` now points at it, so the next reader of that function finds the
reasoning rather than reconstructing it.

The other three (the 15-minute queue threshold, the scrypt cost, the empty HTTP
allowlist) are catalogued in the audit and remain unrecorded as decisions.

---

## 6. A determinism bug this phase introduced and fixed

Setting `STROOMLIJN_SCHEDULER_ENABLED=true` for local development — correct, since
otherwise the product's core loop never runs locally — made three tests fail,
because the suite inherited the setting from a developer's `.env`.

**A test outcome that depends on a file not in version control is not a test
outcome.** `testConfig()` now pins it off; tests that want the engine running turn
it on explicitly.

---

## 7. What remains unverifiable, and why

### Not done in this phase, stated plainly

**`implementation.md` was not followed from a clean checkout.** The brief required
walking the runbook literally and recording where it fails. It needs a clean
machine or a container, and the Docker daemon on this machine will not start —
the same blocker that left Phase 6's image build unverified. **The runbook remains
a document nobody has walked.** It should not be trusted for a first deployment.

**The "three readers" exercise was not done.** Reading three documents as a new
engineer, an accountant and a lawyer was not performed.

**Four implicit decisions were found, not five**, and opportunistically rather than
by a systematic sweep.

**100 of the 111 documents were not read cover to cover.** Every front-matter
field, link, `SRC-`/`DEC-` reference, three-digit number and state-verb sentence
was extracted and reviewed, and anything resembling a claim was traced. That is a
real method with a real limit, and calling it a full read would be the exact
dishonesty this phase exists to remove.

### Genuinely unverifiable from inside this repository

| Claim | Why |
|---|---|
| Exact Online's REST API cannot reconcile an invoice | Three secondary sources agree; Exact's own docs are client-rendered and return nothing to a plain fetch. ADR-P4-002 already says so — the model to copy |
| The platform's obligations under the EU AI Act | A legal reading nobody here is qualified to give |
| That Mollie's real output matches its documentation | Settlements has no test mode (SRC-034). Closes with the live run, not with more testing |

### Still true, and still the only thing that matters

**Nothing has processed a real transaction.** No document now implies otherwise —
that was the point of §1.1. Every roadmap item in `/docs` remains downstream of one
supervised run with real credentials.

---

## 8. Reproducing this

```bash
npm test && npm run docs:check
```

```bash
npm run docs:claims
```
