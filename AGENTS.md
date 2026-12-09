# Repository Guidelines

## Project Overview

githubCache is a Manifest V3 browser extension (Chrome/Chromium, Firefox, Safari macOS) that reads the file tree of a GitHub repository, groups it into batches, and injects raw (`raw.githubusercontent.com`) file URLs into Google AI Mode / Gemini. It is plain JavaScript + HTML: **no framework, bundler, ES modules, or npm dependencies**.

Key product invariants:

- Max **10 raw URLs per message** (`CHUNK_SIZE = 10`) so the AI reads full file contents.
- Public-repo trees are fetched without consuming GitHub API quota by default; jsDelivr/ungh are tried first.
- Never injects into a non-Google tab; copied clipboard payload is the fallback.
- UI is bilingual English/Indonesian.

## Architecture & Data Flow

**Load order and global scope.**

`popup.html` loads the locale dictionaries, then five classic scripts, in this exact order:

```text
locale/en.js -> locale/id.js -> lib-config.js -> lib-fetch.js -> lib-google.js -> lib-render.js -> popup.js
```

There are no `import`/`export` statements or wrapper modules. Top-level `const`/`function` declarations share one global lexical scope; later files freely call earlier globals (`loadConfig`, `t`, `CHUNK_SIZE`, ...). `popup.js` ends with a bare `initExtension();`, which starts the popup. That final line is also the test harness's split point.

Cross-browser shim: `lib-config.js` declares `const ext = typeof browser !== "undefined" ? browser : chrome;`; later files use `const api = typeof browser !== "undefined" ? browser : ext;`.

**Modules.**

| File | Responsibility |
|---|---|
| `locale/*.js` | Locale dictionaries (`LOCALE_EN`, `LOCALE_ID`); English canonical, Indonesian optional |
| `lib-config.js` | Constants, `DEFAULT_CFG`, `loadConfig`/`saveConfig`, token persistence, i18n (`I18N`, `t`, `applyI18n`), cache keys, quota eviction, `parseOwnerRepo`, clipboard fallback |
| `lib-fetch.js` | Timeout wrapper, tree normalization, jsDelivr/ungh/GitHub API tree sources, branch detection and slash-branch resolution |
| `lib-google.js` | Google tab discovery, `scripting.executeScript` injection, payload formatting, chunked sending |
| `lib-render.js` | Status/source badge, category grouping, Part/Category/file-list rendering |
| `popup.js` | Orchestration: auto-detect, fetch on click, form bindings, reset, search debounce |

**End-to-end flow.**

1. **Popup load** — `initExtension()` loads config, binds inputs, applies i18n, renders cached categories, then silently calls `autoDetectFromActiveTab(true)`.
2. **Detect repo** — pick the active GitHub tab when present (otherwise the first GitHub tab), parse `owner/repo`, resolve branch from `/tree|blob/<ref>/...`, reuse the stored branch for the same repo, else `detectDefaultBranch`; default `"main"`. `saveConfig` derives `NAME`, `PROJECT`, and `BLOB_BASE`.
3. **Fetch tree** — `fetchProjectStructure()` calls `fetchRepoTree(owner, repo, branch)`, normalizes paths, groups categories, caches the grouped object per repo, and renders. `fetchRequestSeq` + repo-key re-check discard stale responses.
4. **Render** — `renderStaticGrids` creates Part buttons from the flat file list (`CHUNK_SIZE` slices, capped at `MAX_PART_BUTTONS`) and Category buttons; the search input (in `popup.js`) debounces `renderFileList` by 120 ms, and rows are capped at `MAX_RENDERED_FILES`.
5. **Send** — `sendFilesChunked` sends files in ≤10-file slices. `dispatchPayload` always copies the payload to the clipboard, then calls `syncToGoogleTab`, which injects a self-contained `injector` function into the best Google/Gemini tab; without one, only the clipboard path runs.
6. **Payload format** — `[githubCache] <title> (<n> files)` plus either full raw URLs or, in compact mode with >1 file, `BASE: <blobBase>` followed by relative paths. File contents are never fetched or sent.

**Fetch fallback order (deliberate).**

- **With `TOKEN`:** GitHub API → jsDelivr → ungh.
- **Without `TOKEN`:** jsDelivr → ungh → GitHub API (60 req/h per IP, last resort).

All attempts are **sequential `await`s, not `Promise.race`**: a stale edge cache answers fastest, so racing would select stale data over a slower fresh listing. Every extension fetch uses `cache: "no-store"`; freshness comes from the manual ETag/304 path on the GitHub API source only. Per-source ref encoding differs: CDN/ungh encode per path segment, GitHub APIs encode the whole ref (`%2F`).

## Key Directories

| Path | Purpose |
|---|---|
| `popup.html`, `popup.js`, `lib-config.js`, `lib-fetch.js`, `lib-google.js`, `lib-render.js` | **Source package files**; the build scripts enumerate and package these exact root files unchanged |
| `locale/en.js`, `locale/id.js` | **Source locale resources**: English canonical, Indonesian optional; packaged unchanged and loaded before `lib-config.js` |
| `manifest.json` | **Source manifest**; Chrome/Firefox/Windows builds write a transformed package copy, while Safari copies this source file unchanged |
| `app/`, `extension/` | **Native source** for the generated Safari app/appex; compiled and copied bundle files are outputs, not sources |
| `tests/` | `popup.test.js` (unit suite), `browser-smoke.mjs` (raw-CDP smoke) |
| `docs/` | `smoke-checklist.md` manual per-browser verification log |
| `build/` | **Generated copies only**, gitignored; never edit: `build/chrome/`, ZIPs under `build/firefox/` and `build/windows/`, and the Safari app/DMG. Safari package copies live below the generated appex's `Contents/Resources/` |

## Development Commands

Prerequisite: **Node >= 22** (`package.json` `engines`). Do not run `npm install`; there are no dependencies.

```bash
npm run check          # node --check syntax pass over all runtime + test JS files
npm test               # node --test tests/*.test.js (42 unit tests)
./build_chrome.sh      # required before the browser smoke test
npm run smoke:browser  # headless Chromium smoke against the built extension
```

Useful smoke variants:

```bash
CHROME_BIN=/path/to/chrome npm run smoke:browser   # explicit Chromium binary
SMOKE_HEADED=1 npm run smoke:browser               # visible browser
```

Build per platform:

```bash
./build_chrome.sh      # build/chrome/ (manifest strips browser_specific_settings)
./build_firefox.sh     # build/firefox/githubCache-firefox.zip (Gecko settings added in-zip)
./build_safari.sh      # macOS only: xmake + codesign; build/githubCache-safari.dmg
powershell -NoProfile -ExecutionPolicy Bypass -File build_windows.ps1  # or: pwsh build_windows.ps1 (PowerShell 7+)
```

On Windows, prefer `build_windows.ps1`. `.gitattributes` pins `*.sh` to LF; if an older checkout still has CRLF, `set -euo pipefail` fails and the script can print errors while still exiting 0.

`build_chrome.sh`, `build_firefox.sh`, and `build_windows.ps1` write a browser-specific manifest only into the generated package output; the repository-root `manifest.json` is never rewritten. `build_safari.sh` wipes `build/` and `.xmake/`, builds via `xmake`, registers the appex, then creates the DMG. In the Safari bundle, `Resources/` is a generated destination—not the repository's source `locale/` directory.

## Code Conventions & Common Patterns

- **Naming:** `camelCase` functions/variables, `UPPER_SNAKE` constants and storage keys. Current storage keys use the `ext_` prefix; legacy `navitune_auto_send`, `navitune_auto_close`, `navitune_compact` keys must not be renamed without migration.
- **Config model:** `DEFAULT_CFG` keys are `REPO_URL`, `BLOB_BASE`, `NAME`, `PROJECT`, `BRANCH`, `TOKEN`, `CONTEXT_TPL`. `syncDerivedFields` overwrites `NAME`/`PROJECT`/`BLOB_BASE` from `REPO_URL` + `BRANCH`; `BLOB_BASE` is derived, never independently editable. Inputs persist on every `input` event; there is no explicit Save.
- **Storage keys:** `ext_repo_config` (config), `ext_dynamic_categories:<owner>/<repo>@<branch>` (grouped tree cache), legacy `ext_dynamic_categories`, `ext_tree_etag:...` / `ext_tree_paths:...` (GitHub API only), `ext_lang`, `ext_token_session_mode` (localStorage), `ext_token_session_value` (sessionStorage), `ext_parts_open`.
- **Session-only token:** `saveConfig` writes `TOKEN: ""` to localStorage and keeps the token in `sessionStorage` plus an in-memory cache; `loadConfig` restores it. `getGhHeaders` adds `Authorization: Bearer ...` only when non-empty.
- **i18n:** English is the canonical locale in `locale/en.js`. Add new keys there only; add matching `locale/id.js` entries when translating — `t()` falls back to English for missing Indonesian keys. Use `{name}` placeholders. Static DOM elements use `data-i18n`, `data-i18n-ph`, `data-i18n-title`, or `data-i18n-aria`. Some strings are still hard-coded (Part labels, source badge values, Pengiriman summary) — match existing behavior rather than inventing a new i18n path.
- **Error handling:** storage/parse/branch failures use empty `catch {}` with silent fallbacks; fetch failures surface through `setStatus(..., "error")` with aggregated source errors; injection failures are `console.warn`ed per tab and the next tab is tried. Do not add user-facing error paths for impossible states.
- **Async:** `async/await` throughout. Keep fetch fallbacks and chunked sends sequential; ordering is part of correctness. Use the `fetchRequestSeq` guard for async fetch work that can outlive a config change.
- **DOM rendering:** build with `createElement` + `DocumentFragment` + `replaceChildren`. `innerHTML` is reserved for the trusted static `emptyPartsHtml` i18n string.
- **Google injector:** `syncToGoogleTab` serializes `injector` via `executeScript({ target: { tabId }, func: injector, args: [text, autoSend] })`. It cannot close over popup variables; keep every helper and selector inside the function. It appends to an existing draft rather than replacing it, and only reports `sent` after the tab's send action.
- **Constants are product behavior:** changing `CHUNK_SIZE`, `MAX_RENDERED_FILES`, `MAX_PART_BUTTONS`, `FETCH_TIMEOUT_MS`, or `SEARCH_DEBOUNCE_MS` changes documented UX and test expectations.

## Important Files

| File | Why it matters |
|---|---|
| `popup.html` | Script load order and key DOM ids the JS/tests depend on (`cfgRepoUrl`, `cfgBranch`, `cfgToken`, `cfgTokenSession`, `cfgContextTpl`, `searchFile`, `btnClearSearch`, `chkAutoSend`, `chkCompact`, `fileList`, `batchGrid`, `catGrid`, ...) |
| `locale/en.js`, `locale/id.js` | UI strings; add new keys to English first, Indonesian optional |
| `popup.js` | Startup, GitHub tab detection, fetch orchestration, form bindings, reset |
| `lib-fetch.js` | Source priority, ETag handling, URL encoding, branch resolution |
| `lib-google.js` | Tab selection, page injector, payload/chunk formatting |
| `lib-render.js` | Category grouping and all rendering/caps |
| `manifest.json` | MV3 permissions/host permissions; no `content_scripts` or background worker |
| `tests/popup.test.js` | Unit harness and 42 behavioral tests |
| `tests/browser-smoke.mjs` | End-to-end golden path in real Chromium |
| `docs/smoke-checklist.md` | Manual per-browser checklist and historical results |
| `xmake.lua` | Safari app/appex assembly; copies repository-root files and `locale/*.js` into the generated appex `Contents/Resources/` |

Terminology: repository-root files and `locale/*.js` are authored packaged **source files**. Files under `build/`, inside ZIPs, or below a generated Safari `Contents/Resources/` are disposable **package copies**; never edit them.

When adding a packaged source file, update every enumerating list: `popup.html` (for scripts), `build_chrome.sh`, `build_firefox.sh`, both root-file loops and both locale `Copy-Item` operations in `build_windows.ps1`, both `os.cp` lists in `xmake.lua`, the test concatenation, and `package.json`'s `check` script for JavaScript. Chrome's `copytree("locale", ...)` picks up new files under `locale/` automatically; Firefox, Windows, and Safari enumerate locale files explicitly.

## Runtime/Tooling Preferences

- **Node >= 22** with built-in `node:test`, global `fetch`, and `WebSocket` (smoke). Zero runtime or dev dependencies.
- **Browser API style:** promise-returning `chrome.*` / `browser.*` (`tabs.query`, `scripting.executeScript`). No background service worker, no content scripts. The popup context dies on close; `dispatchPayload` copies the payload before injection, and Auto-Close schedules `window.close()` only when insertion succeeds.
- **Safari build:** macOS with `xmake`, Xcode Command Line Tools, `codesign`, `xattr`, `ditto`, `pluginkit`; ad-hoc signing (`-`). The build assembles the generated `githubCache.app`, embeds the handler appex, copies packaged source files into its generated `Contents/Resources/`, then signs both binaries using entitlements from the source `app/` and `extension/` directories.
- **Versions:** keep `manifest.json` and `package.json` at the same version. Safari's `app/Info.plist` and `extension/Info.plist` versions are separate and currently `1.0`/`1`. The Gecko ID and `strict_min_version` are duplicated in `manifest.json`, `build_firefox.sh`, and `build_windows.ps1`; change all three together.
- **Gitignored:** `build/`, `*.zip`, `*.xpi`, `.xmake/*`.

## Testing & QA

**Unit tests (`npm test`).**

- Built-in `node:test` + `node:assert/strict`; no jsdom, external mocking library, or coverage tooling.
- The harness concatenates the source files in popup order (locale dictionaries first), strips the trailing `initExtension();`, and runs them in a `node:vm` context with a hand-rolled `FakeNode` DOM, `Map`-backed `localStorage`, and per-test `chrome`/`fetch` stubs.
- Tests monkey-patch globals after load (`ctx.fetchTreeFromCdn`, `ctx.getActiveCategories`, ...), so cross-calls must keep resolving through the global scope.
- Hard constraints for changes:
  - Keep the popup script load order (locale files before `lib-config.js`) and the exact trailing `initExtension();` (the strip regex anchors at EOF).
  - Do not convert sources to modules or rename exported-by-usage globals.
  - Keep DOM ids/classes stable; unit tests register their own ids, so an HTML-only rename can pass units and fail smoke.
  - Match hard-coded expectations: 10-file chunks, 500 file rows, 250 Part buttons, 120 ms debounce (tests wait 250 ms), and Indonesian status/empty-state strings.
  - Add any new source file to the test concatenation list.
- Coverage is logic-level. Real HTTP response parsing, ETag/304 reuse, rate-limit errors, abort behavior, `copyText`'s textarea/`execCommand` fallback, `sessionStorage` persistence, the Firefox `browser.*` branch, and real Google-page injection (the injector is unit-tested against a stub DOM, not a serialized `executeScript`) are **not** covered by unit tests.

**Browser smoke (`npm run smoke:browser`).**

- Requires `./build_chrome.sh` first and a full Chromium/Chrome for Testing binary (headless-shell does not support extensions). Binary resolution order: `CHROME_BIN`, puppeteer caches, system paths. `SMOKE_HEADED=1` shows the browser.
- Loads `build/chrome/`, opens the popup, and asserts against live `github.com/octocat/Hello-World` (`master`): auto-detect, fetch, file rows, clipboard fallback, debounced search/clear, reset.
- Needs network access; it is not part of `npm test`. Real Google-tab injection remains manual (`docs/smoke-checklist.md`).

**Manual QA policy.**

`docs/smoke-checklist.md` is the per-browser record. Run the Chrome/Chromium smoke script locally; Firefox and Safari have no automated runner in this repo and need a real browser session. The checklist contains stale checkboxes and test counts relative to its own Notes — trust the latest Notes/Results entries, and update the file when re-running. Record browser + version and note any deviation; never mark a box for a step that was not actually observed.
