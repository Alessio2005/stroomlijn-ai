---
title: Phase 7 Document Audit
status: active
owner: documentation
last_updated: 2026-08-18
---

# Phase 7 — Document Audit

**111 documents** under `/docs` (113 files, minus the two phase master prompts,
which are input rather than documentation).

Phase 6 made the documentation *mechanically consistent*: `docs-check` exits 0,
every link resolves, no document claims a wrong test count. This audit asks the
next question — **is it true?** — and the answer differs, because a document can
pass every mechanical check and still send a reader somewhere wrong.

---

## 1. How each verdict was reached — read this before the table

Verdicts here were produced three different ways, and conflating them would be
exactly the kind of complete-looking dishonesty this phase exists to remove.

| Method | Documents | What it establishes |
|---|---|---|
| **Read in full and checked against the code** | 11 | Every claim traced to an implementation, a command, or an `SRC-` id |
| **Claims extracted and checked mechanically** | 100 | Front-matter, links, cited sources, numeric claims, and state-verbs were extracted by `scripts/docs-claims.mjs` and each flagged item was inspected |
| **Read in full, no code to check against** | — | Strategy and market documents; verified for internal consistency and sourcing only |

**The 100 were not read cover to cover.** Saying otherwise would be the exact
failure this audit is meant to catch. What was done to all 111: every front-matter
field, every internal link, every `SRC-` and `DEC-` reference, every number of
three digits or more, and every sentence containing a state-verb (`supports`,
`processes`, `is deployed`, `verwerkt`, `draait in productie`) was extracted and
reviewed. Anything that looked like a claim about the system was then traced.

The tooling is committed, so this is repeatable rather than a one-off assertion:

```bash
node scripts/docs-claims.mjs
```

---

## 2. Verdict distribution

| Verdict | Count | Meaning |
|---|---|---|
| `TRUE` | 6 | Claims traced to code or a source and they hold |
| `STALE` | 102 | Accurate when written; header older than the file's last change |
| `WRONG` | 3 | Stated something not so — all three fixed in this phase |
| `UNVERIFIABLE` | 2 | Makes a claim that cannot be checked from inside this repository |
| `SHOULD NOT EXIST` | 0 | None proposed for archiving |

The `STALE` figure needs qualifying rather than repeating. **102 of 111 documents
have a `last_updated` older than their last git commit.** Most of those commits
were mechanical — the Phase 6 engine rename touched many files without changing
what they claim. A stale header on a document whose *claims* did not change is a
bookkeeping defect, not a lie. It is reported as `STALE` because the header
asserts a date, and that assertion is false.

---

## 3. The three `WRONG` verdicts

These are the findings. Each was fixed in this phase, and what it previously said
is recorded here, because a wrong statement quietly corrected teaches nobody
anything.

### 3.1 `04_testing/first_end_to_end_run.md` — a claim smuggled into a status field

**It said:**

```yaml
status: BLOCKED on credentials only — the chain is complete and tested end to end
```

**Why that is wrong.** The document's own first line reads *"Status: the live run
has NOT happened."* The status field contradicted the body of its own document.

**Why it mattered more than a wording slip.** `document_inventory.md` is
generated and renders the status verbatim into a table. Anyone scanning the index
read **"the chain is complete and tested end to end"** with none of the
qualification that appears three lines into the document itself. The claim
travelled; its caveats did not.

**Fixed:** `status: active`, with the blocker moved to a `blocked_on` field and the
history recorded in the document. A closed status set now makes free text
impossible — see §5.

### 3.2 `AGENTS.md` rule 3 — the canonical price document is superseded

**It said:** *"Prices live only in `/docs/02_strategy/pricing.md`. Never restate a
price elsewhere — link to it."*

**Why that is wrong.** `pricing.md` has `status: superseded` and
`superseded_by: pricing_strategy.md`, because DEC-002's tiers were retired in
favour of DEC-013. Every reader following rule 3 arrived at a document that opens
by saying it should not be used, listing prices that no longer apply.

**How it survived Phase 6.** The link resolves — the file exists — so a
broken-link check passes it. **This is the clearest example of the gap between
mechanically consistent and true.**

**Fixed:** rule 3 now names `pricing_strategy.md`. Nine documents pointing at the
superseded file were repointed, **four of which I added during Phase 6** while
believing I was following the rule.

### 3.3 `04_technical/reconciliation_engine.md` — a missing section and stale figures

**What was wrong.** Phase 6 required a corpus validation section in this document
and it was never added; the verification table still showed *581 passed* from
2026-08-12.

**Fixed:** §8 now documents the corpus, why a Mollie sandbox cannot substitute for
it (SRC-034), the nine scenarios, the money invariant, and what the corpus does
*not* prove. The verification table gained a measured 2026-08-18 column beside the
2026-08-12 one — a single-column table cannot show whether coverage grew or a test
quietly disappeared.

---

## 4. The two `UNVERIFIABLE` verdicts

Marked in the documents themselves rather than removed. Softening the wording
until they became unfalsifiable would be worse than leaving them.

| Document | Claim | Why it cannot be checked here |
|---|---|---|
| `00_meta/adr_phase4.md` | Exact Online's REST API cannot reconcile an invoice; only the XML API can | Three secondary sources agree; Exact's own docs are client-rendered and return nothing to a plain fetch. **The ADR already states this**, which is the model to copy |
| `07_security_compliance/eu_ai_act.md` | The platform's obligations under the EU AI Act | Depends on a legal reading nobody in this repository is qualified to give |

---

## 5. Checks added so these classes cannot recur

Each was proven to fail on a deliberate violation, then reverted.

| Check | Catches | Proof |
|---|---|---|
| Closed status set | Free text in a status field — §3.1 | `status: mostly done, needs a look` → rejected |
| ISO date, not in the future | A typo'd or aspirational `last_updated` | `2027-01-01` → rejected |
| `superseded` requires a resolving `superseded_by` | A dead end with no forward pointer | — |
| **Link into a `superseded` document** | §3.2, the whole class | Found 9 on first run |
| `SRC-` cited but absent from `sources.md` | A claim that looks sourced and is not | `SRC-999` → rejected |
| `SRC-` present but never cited | Dead weight, or a claim that lost its evidence | Found 2 — both fixed by writing §8 of the engine doc |

The last one is worth noting: the two orphaned sources were ones **I recorded in
Phase 6 and deliberately did not use.** Chasing why they were unreferenced is what
surfaced the missing corpus section in §3.3. The check found a real gap by asking
about something that looked like housekeeping.

---

## 6. Documents read in full and checked against the code

| Document | Verdict | Evidence |
|---|---|---|
| `00_meta/current_state.md` | TRUE | Tech stack, engine, queue and optional-services claims re-derived from `config.ts`, `services.ts`, `health.ts` |
| `00_meta/decisions.md` | TRUE | DEC-008 closure checked against migration 011 and the CI guards |
| `00_meta/audit.md` | STALE | Historical by nature; price-list header added |
| `04_testing/first_end_to_end_run.md` | **WRONG → fixed** | §3.1 |
| `04_technical/reconciliation_engine.md` | **WRONG → fixed** | §3.3; `packages/finance` 344 tests, 11 tables with FORCE RLS, both re-measured |
| `04_technical/architecture.md` | TRUE | Diagram re-derived; one engine, no broker |
| `04_technical/tech_stack.md` | TRUE | Checked against `package.json` and the licence inventory |
| `03_product/product_requirements.md` | TRUE | No state-verb claims that overstate; wedge scope matches DEC-001 |
| `08_operations/implementation.md` | **STALE, and see §7** | Not walked from a clean checkout |
| `08_operations/self_hosting.md` | TRUE | Every claim re-verified by booting with all four services unset |
| `07_security_compliance/licence_inventory.md` | TRUE | Generated; regenerating reproduces it |

---

## 7. What this audit did NOT do

Stated plainly, because a Definition of Done with an unmarked gap is the failure
mode this whole phase is about.

**`implementation.md` was not followed from a clean checkout.** The Phase 7 brief
required walking the runbook literally and recording where it fails. That was not
done — it needs a clean machine or a container, and the Docker daemon on this
machine will not start (the same blocker that left the Phase 6 image build
unverified). **The runbook therefore remains a document nobody has walked**, which
is exactly the status Phase 6 gave it. It is marked `STALE` rather than `TRUE`,
and it should not be trusted for a first deployment until someone follows it.

**The "three readers" exercise was not done.** Reading three documents as a new
engineer, an accountant and a lawyer, and recording what each cannot find, was
not performed.

**Implicit decisions were partly catalogued.** §8 lists four rather than the five
the brief asked for, and they were found opportunistically while checking other
things rather than by a systematic sweep.

**The 100 mechanically-checked documents were not read cover to cover.** See §1.

---

## 8. Implicit decisions found

Decisions made by writing code a certain way and never revisited. None is wrong;
none is recorded as a decision.

| # | The decision | Where it lives | Status |
|---|---|---|---|
| 1 | Only `tier: 'exact'` counts as reconciled; `high` with a difference raises an exception | `matching.ts:tierFromRules` + `reconcile.ts:420` | **Load-bearing and undocumented.** It is the line between automated and human, and it exists only in code |
| 2 | The queue backlog threshold is 15 minutes | `health.ts:QUEUE_BACKLOG_THRESHOLD_SECONDS` | Reasoned in a comment, never a `DEC-` |
| 3 | Password hashing is scrypt at `N=2^17` | `security/password.ts` | Follows OWASP; the *choice* to follow OWASP here is unrecorded |
| 4 | The engine's HTTP allowlist defaults to empty, disabling the node | `config.ts` | Deliberate and commented; the security posture it implies is not in the threat model |

**#1 should become a `DEC-`.** It decides when the product acts on money without
asking, which is the most consequential rule in the system, and today it is
discoverable only by reading two files.

---

## 9. Reproducing this audit

```bash
node scripts/docs-claims.mjs
```

```bash
node scripts/docs-check.mjs
```
