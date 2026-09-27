---
title: Desktop application — a window and an icon
status: active
owner: engineering
last_updated: 2026-09-27
---

# Desktop application

> **One sentence to hold on to, taken from the site's own copy:**
> *het is een venster en een icoon.*
>
> Everything below serves that and nothing more.

Authorised by [DEC-026](../00_meta/decisions.md#dec-026), which partially
supersedes [DEC-023](../00_meta/decisions.md#dec-023). Read that pair before
changing anything here: DEC-023's reasoning was sound, and what it protected —
**one codebase, no second implementation, and no financial amount cached
anywhere** — is carried over intact.

---

## What it is

`apps/desktop/` — a Tauri v2 shell that renders `apps/web` over the network.

`src-tauri/src/main.rs` is about a hundred lines: a window, an origin check, and
a link handler. **There is no product logic in it.** If anything in that file
ever needs to know what a reconciliation is, the design is wrong and the
knowledge belongs in `apps/web`.

There is no bundled dashboard either. `src-tauri/../dist/index.html` exists only
because Tauri requires a `frontendDist`, and it says so in a comment. Shipping a
built dashboard inside the installer would give the application its own version,
which starts lagging the server the first time anyone deploys.

## Why Tauri and not Electron

The shell uses the operating system's own webview: **WebView2** on Windows,
**WebKitGTK** on Linux. Installers are single-digit megabytes rather than around
a hundred.

Size is the visible reason. The load-bearing one is that **there is no second
Chromium for a solo founder to keep patched.** A financial product that bundles a
browser engine inherits every Chromium CVE and owes its customers a rebuild for
each one. That is a maintenance commitment this company cannot honestly make.

**The cost, stated rather than glossed:** a Rust toolchain enters the build, the
licence audit had to learn Cargo, and Linux rendering goes through an engine the
design system was never tested in. The last one is a named risk in DEC-026, and
CI runs the dashboard suite under WebKitGTK rather than assuming.

## Security posture — the part that is not optional

A desktop shell is a new attack surface, not a new window. Six rules, each with
its reason:

| Rule | Why |
|---|---|
| **Navigation is limited to the configured origin** | A dashboard that can navigate anywhere is a browser with an application's permissions. A phishing link in an exception description would open *inside* the trusted window |
| **Compared on scheme, host and port — never on a string prefix** | `https://app.stroomlijn.ai@kwaad.nl/` has `kwaad.nl` as its real host and looks like us in an address bar. A prefix check against the configured string accepts it |
| **External links open in the system browser** | Where the address bar is visible and this application has no permissions |
| **The capability set is three entries** | `core:default` plus `opener:allow-open-url`. No filesystem, no shell, no arbitrary opener. Tauri's permission model is deny-by-default and it is left that way |
| **No `/api` response is ever written to disk** | DEC-023's rule, carried over by DEC-026. An approved amount that came from a cache is an amount nobody saw |
| **No devtools in a release build** | An inspector on a screen showing a customer's amounts does not belong there. The crate feature is absent, not merely disabled |

The origin check is tested **in Rust**, because the rule lives in Rust. The cases
are the shapes this gets attacked in: a longer domain that starts with ours
(`app.stroomlijn.ai.kwaad.nl`), our name used as a **username**
(`app.stroomlijn.ai@kwaad.nl`, where the real host is `kwaad.nl` and which looks
most like us in an address bar), the same with a password, our whole origin in a
fragment, a subdomain, a protocol downgrade to `http`, and — for development —
the port, where `localhost:3000` is the marketing site and must not load inside
the window.

**Verified by mutation, not by reading.** Three plausible wrong implementations
were substituted in turn and the tests were watched failing:

| Mutation | Caught by |
|---|---|
| `as_str().starts_with(APP_URL)` on the raw constant | the origin test |
| host only, ignoring scheme and port | the `http` downgrade *and* the port test |
| scheme and host, ignoring port | the port test |

That exercise also corrected an overclaim in the code comment. It had said a
prefix check would accept `app.stroomlijn.ai.kwaad.nl`; on the *parsed* string it
would not, because `Url` normalises the allowed origin to a trailing slash. The
exploitable form is a prefix check against the **raw** constant, and the comment
now says that instead.

## Where the dashboard comes from

`STROOMLIJN_APP_URL`, set at build time. Not hardcoded: `app.stroomlijn.ai` has
no DNS record yet (founder checklist item 6), and a shell pointing at an address
that does not exist is a shell that cannot be tested. The development default is
`http://localhost:3001` — the same address `npm run dev` brings up.

`option_env!` rather than `env!`, so a missing variable falls back instead of
failing the build. A build that refuses to compile because there is no production
address would block exactly the version you would want to test with.

## Icons — one mark, one source

The desktop icon set is generated by `scripts/build-icons.mjs`, the **same
script** that generates the web icons, from the **same** 316-byte
`favicon.svg` the marketing site uses. There is deliberately no second icon
pipeline: one company, one mark, and a mark derived in two places diverges the
day somebody updates one of them.

| File | Purpose |
|---|---|
| `icon.ico` | Windows, five resolutions in one container: 16 (title bar), 32 (taskbar), 48 (Explorer), 64, 256 (large icons and the installer) |
| `32x32.png` · `128x128.png` | Linux `.desktop` launchers |
| `256x256.png` · `512x512.png` | Linux application overviews |
| `icon.png` | The Linux window icon (256 px) |

Total for the whole set, web and desktop together: **39,536 bytes**, against a
budget of 120 kB. `design:drift` byte-compares the source, and
`build-icons.mjs --check` fails if any output no longer matches what the source
produces.

### The desktop icons are RGBA, the web icons are not — and a real build had to say so

The web icons use `palette: true, colours: 32`. Every browser reads that, and it
is a third the size. **Tauri's icon decoder does not**, and it said so in two
steps, neither of which was visible by looking at the file:

```
failed to decode icon icons/icon.ico: Unsupported PNG bit depth: Four
failed to decode icon icons/icon.ico: Unsupported PNG color type: Indexed
```

It wants true-colour RGBA — colour type 6, eight bits per channel. `palette:
false` produces that, at 11,339 instead of 3,039 bytes for the 512 px file.
Comfortably inside the budget, and the alternative is a build that stops.

This is the concrete reason Phase 15 needed a compiler rather than a
well-read documentation page.

## Build targets

| Platform | Bundles |
|---|---|
| Windows x64 | NSIS `.exe` and MSI `.msi` |
| Linux x64 | AppImage and `.deb` |

`.rpm` only when someone asks; two Linux formats already cover the ICP.

**macOS is out of scope** — no named user, and it needs a paid Apple Developer
account. Recorded in DEC-026 so it reads as a decision rather than an oversight.

## Signing and updates — decided, not purchased

**Code signing.** The CI step exists, reads a certificate from a secret, and
**skips with a loud warning when the secret is absent**. Unsigned Windows
installers trigger SmartScreen, and a finance product asking a bookkeeper to
click "Run anyway" is a bad first impression — so the download page says so
plainly instead of hoping nobody notices. The certificate is a founder action
with a price tag; see [founder_checklist.md](../08_operations/founder_checklist.md).

**Auto-update is deliberately off.** `createUpdaterArtifacts` is `false`. A
working updater needs a hosted, signed release manifest, which needs the DNS
record that does not exist. When it is turned on, the shell will *tell* the user
a newer version exists rather than fetching it: simpler, and it cannot silently
replace a financial application's binary.

## Building it

```bash
npm run desktop:check      # type-check the Rust, no linker needed
npm run build:desktop      # the installers, needs a full toolchain
```

**Requirements, and what happens without them.**

| Platform | Needs |
|---|---|
| Windows | Rust (MSVC toolchain) **and a Windows SDK** — the MSVC compiler alone cannot link. WebView2 runtime for running |
| Linux | Rust, `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `patchelf`, `librsvg2-dev` |

> **Not yet built on the founder's machine, and this is why.** As of 2026-08-21
> that machine has Visual Studio 2022 with the MSVC compiler but **no Windows
> SDK** — `kernel32.lib` is nowhere on disk — so the MSVC linker cannot produce a
> binary. Installing the SDK needs the Visual Studio Installer, administrator
> rights and several gigabytes, which is a bigger change to somebody's machine
> than a build step should make on its own.
>
> The Rust source is therefore **verified rather than assumed**. A
> `x86_64-pc-windows-gnu` toolchain (rustc 1.98.0, with a user-scope MinGW-w64
> for its linker) was installed on 2026-08-21, and against it:
>
> | Check | Result |
> |---|---|
> | `cargo check` | clean — compiles against the real Tauri 2 API |
> | `cargo test` | 2 passed — the origin guard |
> | `licence-audit-cargo.mjs` | 231 crates, none restrictive |
>
> **What has not happened locally is the link-and-bundle step.** It has
> happened in CI. On 2026-09-27 the matrix ran on GitHub for the first time
> (run `36339408709`):
>
> | Runner | Result |
> |---|---|
> | `ubuntu-22.04` | `.deb` 1.8 MB and `.AppImage` 77 MB built; `cargo test` 2 passed; `cargo audit` 0 vulnerabilities over 471 crates (7 warnings, see LOW-06); the window stayed open 15 s under `xvfb`. 540 s |
> | `windows-latest` | NSIS `.exe` 1.1 MB and `.msi` 1.5 MB built; `cargo test` 2 passed; 260 crates, none restrictive; unsigned, and the step says so. 837 s. The MSI came out as `en-US`, the WiX default, while the NSIS installer carries Dutch and English. Whether that matters under DEC-006 is open |
>
> These are CI artefacts, kept three days, not a release. A release is a
> `vX.Y.Z` tag; see [ci_cd.md](../08_operations/ci_cd.md). The Windows
> installers remain **unsigned** (founder checklist item 14).
>
> One local quirk worth knowing: `windres` fails on a path containing a space,
> and this repository lives in `…\Ai Automate\…`. Setting `CARGO_TARGET_DIR` to
> a space-free directory works around it. It does not affect CI.

## What this application does not do

The same list the website's `/app` page gives a customer, and for the same
reasons:

- **It does not work offline.** The shell opens without a connection and then
  says there is no connection. Amounts, exceptions and approvals always come from
  the server; nothing financial is stored on the device. That is a choice —
  an approved amount that came from a cache is an amount you did not see.
- **It sends no notifications.** You open it when you want; it does not interrupt.
- **It is not a second programme.** The same application as in your browser, in
  its own window with its own icon. There is no separate version that can do
  something different, and there is nothing to fetch from an app store.
