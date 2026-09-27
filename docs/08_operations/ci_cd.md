---
title: CI/CD Pipeline
status: active
owner: engineering
last_updated: 2026-09-27
source_of_truth: true
---

# CI/CD pipeline

Where the code lives, what every change must pass, how a version is released,
and what is deliberately **not** automated yet. The workflows themselves carry
the detailed reasoning per step, in Dutch, next to the code they explain:
[`ci.yml`](../../.github/workflows/ci.yml) and
[`release.yml`](../../.github/workflows/release.yml). This document is the map.

**Status on 2026-09-27:** the remote exists and CI has run on GitHub for the
first time. That closes [G-0b](../00_meta/audit.md). Nothing is deployed, and
nothing in this pipeline deploys: where the product runs is
[DEC-010](../00_meta/decisions.md), which is open.

---

## Where the code lives

`github.com/Alessio2005/stroomlijn-ai`, **private**, created 2026-09-27.

Private because it is commercial source with no customer yet, and because the
history contains the business plan. Private → public is a settings change;
public → private cannot un-publish anything that was already cloned or cached.

The repository belongs to the account `gh` was signed in to (`Alessio2005`).
The commits carry the author name `Alessio9729`. If those are two different
GitHub accounts and the repository should live under the other one, that is
*Settings → Transfer*, not a re-push.

## Repository settings

| Setting | Value | Why |
|---|---|---|
| Visibility | private | See above |
| Wiki, Projects, Discussions | off | The knowledge base is `/docs`, versioned with the code. A wiki would be a second one |
| Merge methods | squash and rebase; **no merge commits** | Linear history, as the log has always been |
| Delete branch on merge | on | |
| Dependabot alerts and security updates | on | Opened six PRs within minutes of the first push. See [Dependabot](#dependabot) |
| Default workflow token | **read-only**; Actions may not approve PRs | Each job asks for what it needs. Only `release.yml` asks for `packages: write` and `contents: write` |
| Secret scanning and push protection | **not available** | HTTP 422 *"Secret scanning is not available for this repository"*. Compensated in CI; see below |
| Branch protection / rulesets | **not available** | HTTP 403 *"Upgrade to GitHub Pro or make this repository public"* |

### What GitHub Free does not give a private repository

Two gaps, both measured against the API on 2026-09-27:

- **Nothing protects `main`.** It can be force-pushed and deleted, and nothing
  enforces "PR plus green CI" before a merge. The discipline is procedural until
  the plan changes. With GitHub Pro, the first ruleset would block force-push
  and deletion on `main`, then require a PR with the CI jobs as required checks.
- **No secret scanning.** `scripts/secret-scan.mjs` covers the part that
  matters most. It checks the current tree, and also **every added line in the
  commits a push or PR brings in**. The tree check alone missed a key that was
  committed and removed again within one push. That key would still sit in the
  history on GitHub.

Deployment environments with required reviewers have the same restriction:
GitHub documents them for private repositories only on Pro and Team
([docs](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments),
read 2026-09-27). That matters once a deploy job exists.

### The plan's budget

From GitHub's own billing documentation, read 2026-09-27:

- **2,000 Actions minutes per month** for private repositories on Free.
  Windows runners cost more per minute than Linux ($0.010 against $0.006 on the
  same page).
- **500 MB storage, shared** between Actions artefacts and Packages.
- *"If your account does not have a valid payment method on file, usage is
  blocked once you use up your quota."* That includes the secret gate.
- Container registry (GHCR) storage and bandwidth: *"currently free"*.

Sources:
[Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions),
[Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages).

The account's actual usage is visible under *Settings → Billing* on GitHub. The
`gh` token in use cannot read it; that needs the `user` scope.

---

## CI — `ci.yml`

Runs on every push to `main`, every PR, by hand, and as the first stage of a
release (`workflow_call`).

| Job | What it proves |
|---|---|
| Poortwachter geheimen | No `.env`, no keys in the tree **or in the incoming commits**, no control characters in text files, the removed engine stays removed, the desktop shell stores nothing, every licence is permissive. Also decides whether the desktop job runs |
| Typecheck, tests en build | Typecheck, design-system and link guards, the database bootstrapped with RLS verified on the non-superuser role, the full suite against PostgreSQL 18, docs-check, vendor contracts, the validation corpus, the simulated supervised run, and the dashboard build |
| Het harnas valt hard om | The inverse: with the database unreachable, the suite **must** fail, and the measurement must record the failure |
| Marketingsite bouwen en meten | Site lint, build including the image pipeline, the budgets, a title and a real 404 per route |
| Schone kloon start zonder container | A fresh clone with no `.env`, no database and no container runtime reaches a green deep health check, and the site starts |
| Docker-images bouwen | Both images build; the Control Plane starts and reads its configuration; nginx serves the dashboard with the right headers |
| Desktopinstallers bouwen | Cargo licences and advisories, the shell's own tests, all four installers built and non-empty, and the Linux window stays open under `xvfb` |

### Cost controls

These exist because of the budget above. None of them skips a check without a
recorded reason.

- **Image pipeline cache.** On the first run the site's build step took 571 of
  the job's 589 seconds, nearly all of it image encoding. The cache key covers
  the source images, the recipe **and** `package-lock.json`, which is stricter
  than the pipeline's own fingerprint. Any change to sources, recipe or `sharp`
  re-renders from zero, so the pipeline is still tested whenever it can change.
  `schone-kloon` restores the same cache, and its step comment explains why that
  does not hollow out the test. GitHub scopes caches by branch: a PR can read
  what `main` saved, but not what another PR saved. So the first run on `main`
  after a cache-key change renders once, and every PR after it hits.
- **Desktop only when touched.** The desktop job (Rust from scratch, one of two
  runners on Windows) runs only when a PR or push changes `apps/desktop/`, the
  Cargo licence audit, `write-releases.mjs`, a workflow, or `.nvmrc`, or when
  the platform's `package.json` or lockfile changes **`@tauri-apps`**, the
  shell's only npm dependency. It always runs for a release and for a manual
  run. The guard job logs the decision and the paths that triggered it. The
  trade-off, stated in the workflow: an install failure that only happens on
  Windows surfaces at the next release rather than on the PR. The release
  still catches it before anything is published.
- **Artefacts kept three days**, down from seven to fourteen. The release reads
  them within the same run.

### What one run costs — measured 2026-09-27

Job wall-clock time on GitHub-hosted runners, from the first run that got all
the way through (`36339408709`).

| Job | Runner | Time |
|---|---|---|
| Poortwachter geheimen | Linux | 15 s |
| Typecheck, tests en build | Linux | 164 s (tests 85 s) |
| Het harnas valt hard om | Linux | 19 s |
| Marketingsite bouwen en meten | Linux | 21 s with the image cache; 589 s without |
| Schone kloon start zonder container | Linux | 29 s |
| Docker-images bouwen | Linux | 139 s |
| Desktopinstallers bouwen | Linux | 540 s |
| Desktopinstallers bouwen | **Windows** | 837 s (Rust tests 275 s, installers 501 s) |

Without the desktop job, the Linux jobs add up to **387 seconds, about 6½
minutes** of runner time. GitHub's current billing page does not say whether
jobs are rounded up to whole minutes, or how Windows minutes count against the
included 2,000. It only says Windows *"cost[s] more to run"*. Treat these figures
as a lower bound. The desktop job is most of the rest, which is why it only
runs when the shell is touched.

---

## CD — `release.yml`

### Releasing a version

1. Raise the product version in **all ten places**:
   `node scripts/doctor.mjs --versions` (in `stroomlijn-platform/`) lists them.
   They are eight `package.json` files, `tauri.conf.json` and the shell's
   `Cargo.toml`. CI runs that check, so a partial bump fails before anything
   is built. `release.yml` then checks the tag against the three the
   installers take their name from.
2. Merge that to `main`.
3. Tag the commit on `main` and push the tag:

   ```bash
   git tag v1.0.1 && git push origin v1.0.1
   ```

Only `vX.Y.Z`. MSI cannot carry a textual pre-release (`1.0.0-rc.1` breaks the
Windows build), so a trial is a *dry run*, not a tag.

### What a tag produces

1. **Preconditions, before anything is built.** The three desktop version files agree (CI checks all ten);
   the tag equals that version; the tagged commit is on `main`; no release with
   that name exists yet.
2. **The full CI on that exact commit.** `ci.yml` is called, not re-implemented,
   so a release cannot pass a gate a PR would fail. The desktop job always runs
   here.
3. **Both images in GHCR** as `ghcr.io/alessio2005/stroomlijn-control-plane`
   and `…/stroomlijn-dashboard`, tagged with the version and with
   `sha-<commit>`, and carrying an SBOM and build provenance. There is **no
   `latest`**: a deploy names an exact version, and ideally the digest.
4. **A GitHub release** with the four installers from step 2,
   `SHA256SUMS.txt`, `releases.json` (the manifest the download page reads),
   and the image digests in the notes.

The Windows installers are **unsigned**, and the release says so.
`tauri.conf.json` contains no signing configuration. The CI step now fails if
the certificate secret exists while that configuration is still missing.
Before this change, it reported that signing was happening.

### Dry run

*Actions → Release → Run workflow* runs everything except the two publishing
actions. No image is pushed and no release is created. What would have been
published is attached to the run as an artefact.

The first dry run (`36340523366`, 2026-09-27) passed. It ran the full CI, all
four installers and both images, and produced checksums, the manifest (four
files, none marked signed) and the notes. It also showed what a dry run cannot
prove: without a push, the image digests are empty. A real release now
**fails** if either digest is empty, rather than publishing notes that say
"deploy by digest" with nothing to deploy by. Do one after any change to
`release.yml`. There is deliberately no PR trigger, because it would start a
second full CI run on every push to such a PR.

### What is not automated: deployment

There is no deploy job. A job that deploys to a host that does not exist would
turn green and prove nothing. When [DEC-010](../00_meta/decisions.md) picks a
host, the job needs:

- the host's credentials as a secret, and ideally an environment with a
  required reviewer (Pro or Team; see above);
- to pull **by digest** from the release notes, not by tag;
- to run the migrations. The Control Plane image contains
  `infra/db/migrations`; see [implementation.md](implementation.md);
- to check `/api/health/deep` before switching traffic. Rollback is the
  previous release's digest.

Also not automated: code signing (founder checklist item 14), auto-update (off
by design; see [desktop_app.md](../04_technical/desktop_app.md)), and serving
the installers from the website (`/downloads` does not exist yet).

---

## Dependabot

`.github/dependabot.yml`: monthly version updates for both npm projects, Cargo,
the workflow actions and the Dockerfiles. **At most two PRs per ecosystem per
month:** one with every minor and patch update, one with every major. All
workflow actions move together, because `ci.yml` and `release.yml` pass
artefacts to each other. Node majors in the Docker images are ignored: they
move together with `.nvmrc` and the `engines` fields (F-14), as a decision.
Security updates are separate and immediate.

Every Dependabot PR goes through the same CI, including the licence audit.

**Why majors are grouped.** The first configuration gave each major its own PR.
The first round, on 2026-09-27, opened fourteen PRs between 18:24:55 and
18:27:07 UTC, on top of the security PRs already open. Nine were single majors:

- TypeScript 7, Vite 8 and `@types/node` 26 on the site;
- React 19, `@sentry/node` 11 and jest-dom 7 on the platform;
- plugin-react 6 twice, once per project;
- Node 26 for the images only.

Every one started a full CI run. Every platform PR also started a Windows
build, because the lockfile counted as a desktop path. The runs of the nine
major PRs were cancelled by hand. They can be re-run from the Actions tab, and
Dependabot regroups them on its next run.

The actions are pinned at `@v4`/`@v3`/`@v6`, several majors behind (checkout is
at v7 on 2026-09-27). The runner already warns that they target Node 20 and
forces them onto Node 24. The upgrade is left to Dependabot's grouped PR on
purpose: it gets its own CI run instead of being folded into this change.

---

## What the first run on GitHub found

The workflow had never executed. It had been written, reviewed and run by hand,
step by step, but never parsed by GitHub. The first push found:

| # | Finding | Fixed |
|---|---|---|
| 1 | **The whole workflow was unparseable.** Line 89 held a literal backspace (0x08) where the regex word boundary belonged. YAML forbids C0 control characters. GitHub rejected the file; the local Node parser accepted it silently. It was introduced in `6c4f23e` (2026-08-22), a day after the steps had last been run by hand. The same damage sat in `website_merge_report.md` | Both restored. A guard now fails on control characters in any text file |
| 2 | The harness step read `.vitest-count.json`, but a filtered run has written `.vitest-count.partial.json` since phase 19 | It reads the partial measurement, and requires it to *record* the failure. `green: false` alone is always true in a partial one |
| 3 | docs-check reported **122 documents** as changed today. The default checkout is shallow, and the check reads dates from `git log` | `build-test` fetches the full history |
| 4 | The site in `schone-kloon` was given 60 seconds. A fresh clone first renders the image pipeline, which takes minutes. Once past that, its `<title>` check could never pass: in dev mode the site has no title, because titles come from the prerender | A longer, watched wait, the image cache, and a check for the app shell. Titles are checked against the built output in the website job |
| 5 | **Latent:** the old key guard used `git grep -n`, which prints the whole matching line. A found key would have been written into the CI log | `secret-scan.mjs` reports the path and the kind of key only |
| 6 | **Latent:** with a certificate secret present, the signing step would have reported "signing happens" while nothing was signed | It fails in that state |
| 7 | **Latent, and only on a second day:** the document index was stamped with the clock. CI regenerates it and demands no diff, so from the day after generation it would have failed with nothing changed | The index takes the date of its newest document |
| 8 | A webhook test raced the worker: green on the first run, red on the second. It waited for "the latest trigger of the workflow", which an earlier test could already satisfy | Each test reads the trigger of its own execution id |

Finding 1 has a cause worth knowing. The tooling agents use to write files here
converted a typed backslash-b into 0x08 several times on 2026-09-27.
Verify the bytes after writing any regex through an agent tool. The
control-character guard catches it in every text file; before that guard, a
damaged regex in a `.ts` file would simply have stopped matching.
