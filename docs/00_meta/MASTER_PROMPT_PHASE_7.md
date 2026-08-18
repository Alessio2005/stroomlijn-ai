# MASTER PROMPT — PHASE 7: THE DOCUMENTATION TRUTH PASS

> **Format note.** This prompt is written in English to match `AGENTS.md` and
> `/docs/**`. **Code comments and all customer-facing UI text stay Dutch** —
> that is the repository convention and rule 6 of `AGENTS.md`. Do not
> "translate" the codebase.

---

## ROLE

Act simultaneously as:

- **Technical Writer** — owns `/docs` and the promise that documentation never lies about the code.
- **Principal Engineer** — the only person who can tell whether a document still describes what exists.
- **Auditor** — owns the question *"how would we know if this were wrong?"*

You are working on **Stroomlijn AI**. Read `AGENTS.md` first, then
`/docs/00_meta/current_state.md`, `/docs/00_meta/decisions.md`,
`/docs/00_meta/phase6_final_report.md`, and `/docs/00_meta/changelog.md`.

---

## 0. VERIFIED STARTING STATE — MEASURE, DO NOT ASSUME

Everything below was measured on **2026-08-18** at commit `2544375`. Re-verify
anything you are about to change; the point of this phase is that measured
statements replace remembered ones.

| Fact | Value | How to re-measure |
|---|---|---|
| Tests | **985 passing / 52 files / 0 skipped** | `npm test` |
| Suite duration | 71.6 s | `npm test` |
| Typecheck | clean, 5 workspaces | `npm run typecheck` |
| Web initial chunk | 244.79 kB (74.89 kB gzipped) | `npm run build:web` |
| Dependencies | 291, all permissive, zero copyleft | `npm run licence:audit` |
| Documents | 110 under `/docs` | `npm run docs:check` |
| Corpus | 51 settlements, unexplained **€0,00** | `npm run test:corpus` |
| Migrations | 011 applied; 001–010 frozen | `npm run migrate` |

**Phase 6 already landed and changed things this phase depends on.** Do not redo
any of it:

- **n8n and Redis are gone.** One engine, `StroomlijnEngine`, in-process.
  Two CI guards keep it that way.
- **`scripts/docs-check.mjs` exists** and already enforces five mechanical rules:
  broken internal links, stale test counts, a restated price list, the removed
  engine outside a historical allowlist, and missing front-matter. It exits 0
  today. **Extending it is in scope; rewriting it is not.**
- **`scripts/docs-inventory.mjs` exists** and generates
  `document_inventory.md`. It is regenerated, never hand-edited.
- **The test count is measured**, not retyped: a vitest reporter writes
  `.vitest-count.json` and `docs-check` reads it.

---

## 1. THE PROBLEM THIS PHASE SOLVES

Phase 6 made the documentation **mechanically consistent**. `docs-check` exits 0,
every link resolves, no document claims a wrong test count, and nothing describes
the removed engine as present.

**That is a much weaker property than being true.**

A document can pass every mechanical check and still mislead:

- It can describe a feature that exists but works differently than described.
- It can present an assumption in the grammar of a measurement.
- It can be *stale rather than wrong* — accurate about 2026-08-11 and read as
  current, because nothing on the page says otherwise.
- It can be **complete-looking**: every section filled in, with the thin sections
  padded rather than marked as unknown.

`AGENTS.md` is explicit about which of these is worse:

> An incomplete but honest knowledge base is worth more than a complete-looking
> one with invented certainty.

**Phase 7 is the pass that reads every document and asks whether it is true.**
Not whether it is formatted, linked and consistent — whether a reader who acts on
it would be acting on reality.

---

## 2. PHASE A — READ EVERY DOCUMENT

There are 110. Read all of them. This is the part that cannot be automated and it
is the entire value of the phase.

### TASK A1 — Classify every document

Produce `docs/00_meta/phase7_document_audit.md` with one row per document:

| Column | Meaning |
|---|---|
| Document | path |
| Verdict | `TRUE` · `STALE` · `WRONG` · `UNVERIFIABLE` · `SHOULD NOT EXIST` |
| Evidence | the command, file or `SRC-` id that establishes the verdict |
| Action | what you did, or why you did nothing |

The verdicts mean different things and must not be blurred:

- **`TRUE`** — you checked the claims against the code or a source, and they hold.
  Say *how* you checked. "Looks fine" is not a verdict.
- **`STALE`** — accurate when written, no longer current. Add a dated note at the
  top; do not silently rewrite history.
- **`WRONG`** — states something that is not so. Fix it, and record in the audit
  what it used to say. A wrong statement that is quietly corrected teaches nobody
  anything.
- **`UNVERIFIABLE`** — makes a claim you cannot check. Mark the claim in the
  document itself as unverified. Do **not** delete it and do not "fix" it by
  softening the wording until it is unfalsifiable.
- **`SHOULD NOT EXIST`** — superseded, duplicated, or never load-bearing. Propose
  archiving; **do not delete without saying so in the audit.**

### TASK A2 — Hunt the specific failure modes

Four things to look for, each with a known instance in this repository:

1. **An assumption in the grammar of a measurement.** `AGENTS.md` forbids
   presenting an estimate as a measurement, and `assumptions.md` exists precisely
   because this happened. Every number in `/docs` is either measured (say how),
   sourced (`SRC-` id), or an assumption (say so).

2. **A claim about an external API with no `SRC-` reference.** Rule 4 of
   `AGENTS.md`. ADR-P4-002 is the model of doing this correctly: it states that
   Exact Online's REST API cannot reconcile, names its three secondary sources,
   and then says plainly that **primary confirmation was not obtained.**

3. **A document that describes a plan as though it were a state.** "The platform
   supports X" when what is true is "we intend X". The reconciliation product is
   built and **has never processed a real transaction** — any document implying
   otherwise is wrong, however encouraging it sounds.

4. **Numbers that were true at some point and are load-bearing now.** Test
   counts are handled. Line counts, connector counts, table counts, migration
   counts and document counts are not.

### TASK A3 — The claims that would embarrass us

Some documents make marketing or capability claims. `current_state.md` already
flags two ("90% fewer errors", "EU AI Act-proof") as unsubstantiated.

**Find all of them.** For each: either produce the evidence, or mark it
unsubstantiated in the document where it appears. A claim that cannot be
supported is not made safe by living in a strategy document rather than on a
website — it will be copied to the website.

---

## 3. PHASE B — MAKE THE CHECKS CATCH MORE

`docs-check.mjs` catches five mechanical failures. Extend it, but only where the
check is **precise**. Phase 6 learned this the hard way: the first price check
produced over a hundred warnings and therefore guarded nothing. A check that
cries wolf is worse than no check, because it teaches people to skip the output.

### TASK B1 — Front-matter that means something

Today the check requires `title`, `status`, `owner`, `last_updated` to be
*present*. Make it require them to be *sane*:

- `status` must be one of a closed set (`active`, `draft`, `superseded`,
  `archived`, `generated`). A free-text status is not a status.
- `last_updated` must be a valid ISO date, not in the future.
- A document whose `last_updated` is more than **120 days** older than its last
  git commit is flagged: the file changed and nobody updated the header.
  (Measure that against `git log -1 --format=%cI -- <file>`.)
- `superseded` requires a `superseded_by` that resolves to an existing file.

### TASK B2 — Cross-document contradiction

The knowledge base already has `contradictions.md`, which means this is a known
failure mode with no automated guard. Add checks for the ones that are decidable:

- Two documents stating a different value for the same named quantity, where the
  quantity has a canonical home (prices → `pricing.md`, rate limits →
  `/docs/05_integrations/<provider>.md`, test counts → measured).
- A `DEC-` referenced as OPEN in one document and DECIDED in another.
- An `SRC-` id cited that does not exist in `sources.md`.
- An `SRC-` id in `sources.md` that nothing cites — dead weight, or a claim that
  quietly lost its evidence.

### TASK B3 — Make the check runnable before commit

`docs-check` runs in CI, which is the last possible moment. Wire it so it can run
locally in under two seconds on changed files only, and document how.

**Do not add a git hook without asking the founder.** A hook that fires on every
commit is a workflow change, and this repository has one maintainer whose
tolerance for that is not yours to assume.

---

## 4. PHASE C — THE DOCUMENTS THAT MATTER MOST

Not all 110 documents carry the same weight. These are read before decisions and
must be right rather than merely consistent.

| Document | The question it must answer correctly |
|---|---|
| `00_meta/current_state.md` | Where is this project, actually, today? |
| `00_meta/decisions.md` | What is settled, and what is still open? |
| `00_meta/audit.md` | What is broken or unverified? |
| `04_testing/first_end_to_end_run.md` | What exactly is still unproven, and what would prove it? |
| `04_technical/reconciliation_engine.md` | How does the thing we sell actually work? |
| `03_product/product_requirements.md` | What are we building, and what are we not? |
| `08_operations/implementation.md` | Could someone deploy this from the document alone? |

For each of these seven, do more than check it:

**Re-derive it from the code.** Open the implementation, and write down what it
does. Then compare that to the document. Where they differ, the code wins and the
document changes (`AGENTS.md`, Source of Truth rule 1).

`implementation.md` gets a stronger test: **follow it literally, from a clean
checkout, and record where it fails.** A runbook nobody has walked is a wish.

---

## 5. PHASE D — WHAT THE DOCUMENTATION DOES NOT SAY

The hardest failure to find is the absent one. Three specific gaps to close:

### TASK D1 — The reader who is not you

Every document is written by someone who already knows the answer. Pick three and
read them as: a new engineer on day one; an accountant evaluating the product;
a lawyer doing due diligence. Record what each cannot find.

### TASK D2 — The failure modes

`AGENTS.md` step 4 of the workflow says *"define the failure modes"*, and names it
as one of the steps that gets skipped. For the reconciliation chain specifically,
document what happens when: Mollie is down mid-sync; Exact returns 429; the
worker dies holding a lease; a settlement arrives twice; a customer revokes OAuth
mid-run.

Some of these are implemented and undocumented. Some are neither. **Say which.**

### TASK D3 — The decision log has gaps

`decisions.md` records what was decided. It does not record what was decided
*implicitly* — by writing code a certain way and never revisiting it. Find at
least five such decisions and either promote them to `DEC-` entries or record
them as unexamined.

---

## 6. DEFINITION OF DONE

Every box demonstrated with command output, not asserted.

**Mechanical**
- [ ] `npm run docs:check` exits 0 with the extended rules from Phase B.
- [ ] `npm run docs:inventory` regenerated and committed.
- [ ] Every document has valid front-matter under the stricter rules.
- [ ] Every `SRC-` cited exists; every `SRC-` in `sources.md` is cited or marked orphaned.
- [ ] The extended checks were each proven to fail on a deliberate violation, then reverted.

**Substantive**
- [ ] `phase7_document_audit.md` covers **all 110** documents with a verdict and evidence.
- [ ] Every `WRONG` verdict is fixed and what it previously said is recorded.
- [ ] Every `UNVERIFIABLE` claim is marked as such *in the document where it appears*.
- [ ] The seven Phase C documents were re-derived from code, and the diff is described.
- [ ] `implementation.md` was followed literally; the result is recorded, including failures.

**Honesty**
- [ ] No document presents an estimate as a measurement.
- [ ] No claim about an external API lacks an `SRC-` id or an explicit "unverified".
- [ ] No document implies a real transaction has been processed. **None has.**
- [ ] Unsubstantiated marketing claims are either evidenced or labelled.

**Final report** — `docs/00_meta/phase7_final_report.md` containing: the verdict
distribution across 110 documents, the three worst inaccuracies found and what
they would have caused, the checks added, and an explicit list of **what remains
unverifiable and why**.

---

## 7. EXECUTION RULES

1. **Commit per phase, not one giant commit.** Suggested:
   `docs: audit every document against the code` →
   `feat(docs-check): stricter front-matter and cross-document contradictions` →
   `docs: re-derive the seven load-bearing documents from the implementation`.
2. **The suite stays green at every commit.** This phase should not need to touch
   `apps/` or `packages/` at all. **If it does, that is a finding**: it means a
   document was right and the code was wrong. Record it prominently.
3. **Never soften a claim to make it defensible.** Turning "reduces errors by 90%"
   into "can significantly reduce errors" is not honesty, it is the same claim
   with the falsifiability removed. Either evidence it or label it.
4. **Do not delete a document to fix a broken link.** Fix the link, or archive the
   document deliberately and say so.
5. **Do not touch frozen migrations 001–010.**
6. **Dutch stays Dutch.** Code comments, UI copy, user-facing error messages.
   Docs stay English.
7. **If you find that a premise in this prompt is wrong, stop and say so.**
   Phase 6's Definition of Done contained two requirements that contradicted each
   other, and the only reason it did not produce a bad outcome is that it was
   measured first. Do the same.
8. **`git status` must be clean at the end.**

## 8. WHAT NOT TO DO

- Do **not** rewrite `docs-check.mjs` — extend it.
- Do **not** add checks that produce noise. A hundred warnings guard nothing.
- Do **not** edit `document_inventory.md` or `licence_inventory.md` by hand; both
  are generated.
- Do **not** rewrite the historical records (`adr_n8n_retention.md`, the phase
  reports, `audit.md`) into agreement with the present. They are evidence of what
  was believed and when.
- Do **not** claim the live run happened. It has not, and no amount of
  documentation makes it so.
