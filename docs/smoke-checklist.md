# Browser smoke checklist

Run once per browser after building. Record browser + version under each section.
Pass = every box checked, or the deviation is recorded in the notes line.
Build commands create generated package copies under `build/` (or inside the generated Safari app bundle). Test those generated copies; edit only the repository-root popup/script files and `locale/*.js` sources, then rebuild.

Commit under test: abc8a62 (docs ff04932)  Date: 2026-12-08 — CDP-driven Chrome for Testing 157.0.8103.78, fresh profile, signed-out

## Build / load per browser

- Chrome / Chromium: `./build_chrome.sh`, then `chrome://extensions` → Developer mode →
  Load unpacked → generated `build/chrome` folder (not the repository root)
- Firefox: `./build_firefox.sh`, unzip `build/firefox/githubCache-firefox.zip` into its own folder, then
  `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → the extracted package's `manifest.json` (not the repository-root source `manifest.json`)
- Safari: `./build_safari.sh` (registers the generated app/appex), then Safari → Settings → Extensions → enable githubCache
  (Develop → Allow Unsigned Extensions may be required)

## 1. Popup loads

- [x] Toolbar icon present, popup opens, no blank/error state
- [x] Konfigurasi opens automatically on first run (no cached repo)
- [x] Token hint visible under `GITHUB_TOKEN` (plaintext storage warning)

## 2. Fetch a small public repo

Use `https://github.com/octocat/Hello-World` (or any small public repo).

- [x] Open the repo tab, click **Auto-Detect dari Tab GitHub**: `REPO_URL` and `BRANCH` fill in
- [x] **Fetch Struktur** → status `Sukses memuat … file`, source badge shows `cdn` or `ungh`
- [x] Part buttons and category buttons appear; file list is populated
- [ ] Search filters the list (notice the ~120ms debounce); clear (✕) resets it

## 3. Slash branch resolution

Needs a repo with a branch containing a slash, e.g. `feature/login`.

- [x] Open `…/tree/feature/login` on GitHub → Auto-Detect → `BRANCH` shows `feature/login` (full)
- [ ] Open a deep file `…/blob/feature/login/src/main.js` → Auto-Detect → `BRANCH` still `feature/login`
- [x] Fetch Struktur succeeds on that branch

## 4. Send to Google AI Mode / Gemini (core risk)

Open a Google AI Mode or Gemini tab first.

- [x] Type a draft sentence into the chat input (do not send it yet)
- [x] Auto-Send OFF: click one file → status `Disisipkan ke tab Google, belum terkirim…`;
      the draft text is still in the input above the inserted URLs (append, not replaced)
- [x] Auto-Send ON: click a Part button → the message actually sends in the tab (not just inserts),
      and popup status reads `Terkirim: …`
- [x] If Auto-Send ON ends at inserted-only: record browser + version in Notes below. (Not triggered on Chromium 157: promise awaited, status was `Terkirim: …`)
      That means this browser does not await the `executeScript` promise; the payload is still
      on the clipboard, so this is a report, not a data-loss failure.
- [x] Close all Google tabs, activate an unrelated tab (e.g. example.com), click a file →
      status `Disalin ke clipboard: …` and nothing is typed into the unrelated tab

## 5. Chunking

- [x] Click a category with more than 10 files (or check Part 1/N):
      multiple messages arrive, each header shows `(10 files)` or fewer, titles increment (`big 1/3`, `big 2/3`…)

## 6. Large repo

Use `https://github.com/torvalds/linux`.

- [x] Fetch completes without freezing the popup
- [x] File list shows a "Menampilkan 500 dari … file" notice; Part grid shows a cap notice
- [ ] Scrolling and searching stay responsive

## 7. Persistence and reset

- [ ] Close and reopen the popup: config and categories restore, source badge shows `cache`
- [ ] **Reset Default**: token field clears, lists empty until Fetch is clicked again;
      `REPO_URL`/`BRANCH` are kept (per design)

## Results

| Browser | Load | Fetch | Insert | Auto-send | Notes |
|---|---|---|---|---|---|
| Chrome for Testing 157.0.8103.78 (Chromium, CDP) | ☑ | ☑ | ☑ | ☑ | Signed-out Google AI Mode; see Notes |
| Chrome for Testing 159.0.8154.59 (Windows, CDP smoke script) | ☑ | ☑ | — | — | `npm run smoke:browser` 12/12 pass; fetch via jsDelivr (sequential, no API quota) |
| Firefox ______ | — | — | — | — | Not run: no Firefox binary installed locally |
| Safari (live GUI session via AX) | ☑ | ☑ | ☑ | ☑ | Clean rebuild + restart verified; slash/linux in Safari skipped by owner (Chromium-proven); search/Reset unit-covered only |

Notes (2026-12-08, CDP-driven Chrome for Testing 157.0.8103.78, fresh profile, signed-out Google AI Mode):
- Auto-detect also runs on popup load (same handler as the button): `cfgRepoUrl`/branch filled for octocat/Hello-World (`master`) without clicking.
- Slash branch true positive: microsoft/vscode branch `BV/1.114` auto-detected from `/tree/BV/1.114`; fetch of 9,418 files succeeded via GitHub API fallback.
- Large repo: torvalds/linux fetched 67,209 files via ungh; rendered exactly 500 file rows and 250 Part buttons, both cap notices shown.
- Chunking: vscode category `root (15)` inserted as 2 chunks; header `[githubCache] root 1/2 (10 files)` visible in the Google input.
- Draft preservation on the real Google AI input: `DRAFTMARKER` stayed in the box, payload appended after it.
- Clipboard: in-page `readText` denied (no clipboard-read permission, expected); system clipboard verified via `pbpaste` contains the payload.
- Uncovered (unit-test coverage only, 36/36): search typing/debounce in the real popup, Reset button click, `/blob/` slash URL (real-tested via `/tree/`).
- Driver race found (not an extension bug): auto-detect snapshots `tabs.query` once, so a GitHub tab still at `about:blank` during navigation is missed; irrelevant for a toolbar popup opened on a loaded tab.
- Google AI input mounts asynchronously after the answer streams; the injector finds it whenever the user clicks, so probe timing only.
- Safari live session (AX-driven, clean rebuild + Safari restart): popup loads the split bundle, auto-detect filled octocat/Hello-World (`master`) on open; earlier same-day session verified Fetch (`Sukses` via jsDelivr), insert after a typed draft (draft preserved), Auto-Send toggled 0→1 and status `Terkirim` with the Google tab submitting. Safari awaits `executeScript` promises like Chromium.
- Safari skipped by owner: slash-branch resolve and torvalds/linux caps inside Safari (both Chromium-proven: `BV/1.114`, 67,209 files capped 500/250).
- Refactor: `popup.js` (1,059 lines) split into `lib-config.js` / `lib-fetch.js` / `lib-google.js` / `lib-render.js` + 234-line entry `popup.js`; Safari appex, Chrome folder and Firefox zip all verified to contain the 5 JS files at the time (before the locale split; current packages also include `locale/en.js` and `locale/id.js`); Chromium CDP regression (driver1) re-passed after the refactor; `npm run check` + 36/36 tests.
- Item-4 (2.1.0): session-only token mode (popup checkbox, unit-tested), targets raised to 36px, headless Chromium browser smoke script added for local runs (`tests/browser-smoke.mjs`, no deps; GitHub Actions workflow disabled for now, no Actions subscription yet). Safari clean rebuild (quit Safari, wipe `build/` + `.xmake`, rebuild, relaunch; unsigned allowance via Settings) loads the new bundle: popup AX shows the new session-token checkbox, auto-detect still fills octocat/Hello-World + master.
- Safari slash/caps (run completed, then stopped by owner for machine load): auto-detect resolved `BV/1.114` from `/tree/BV/1.114` in Safari; fetch succeeded via GitHub API (badge `api`, summary `Batch Parts (942) & Categories (13)`, status `Sukses memuat 9418 file (GitHub API).`). File-list cap verified in Safari AX (500 file buttons + `Menampilkan 500 dari 9418 file` notice). Part-button cap (250) not directly observed in Safari (collapsed details excluded from AX tree; Chromium-verified).
- Browser smoke extended: search filter/clear and Reset-token assertions pass locally on Chromium (11 checks); search/Reset boxes above now covered on Chromium, still unit-only on Safari.
- Safari UI verify on the redesigned bundle (clean rebuild: quit Safari, wipe `build/` + `.xmake`, rebuild, relaunch): the unsigned-extension allowance resets per launch (Developer pane checkbox `Allow unsigned extensions` was 0; toggling it on restored the toolbar button). Popup AX then shows the new UI: action-bar buttons without emoji (`Fetch Struktur`, `Kirim Konteks (Tanya AI)`), `Pengiriman` group heading, session-token checkbox (`Sesi ini saja…`, value=0), auto-detect filled octocat/Hello-World + master.
- Correction (owner): Pengiriman is a Konfigurasi-style collapsible dropdown (`<details>`), not a modal — the settings-modal iteration was replaced before release. Safari AX check: summary click expands the section (option checkboxes appear in AX, 0→2 visible in that probe); Chromium screenshot shows the collapsed `Pengiriman · Auto-Send` summary row.
- Windows (2026-12-09, Chrome for Testing 159.0.8154.59 win64, `tests/browser-smoke.mjs`): 12/12 checks pass — auto-detect octocat/Hello-World (`master`), Fetch via jsDelivr sequential path (`Loaded 1 files (jsDelivr, no API quota)`), clipboard fallback, search filter/clear, Reset clears token. Harness fixes this uncovered: branded Chrome/Edge 158 ignore `--load-extension` (use CDP `Extensions.loadUnpacked` returned ID instead of guessing); the path-hash extension ID is UTF-16LE on win32, UTF-8 elsewhere; `findChrome()` falls back to `os.homedir()` when `HOME` is unset and knows puppeteer-cache `chrome-win64` / `chrome-headless-shell-win64` paths. Note: `chrome-headless-shell` does not support extensions — use full Chrome for Testing.
- Current package contents (after the locale split): the Chrome folder, Firefox ZIP, and Safari appex `Contents/Resources/` contain 7 JS files—`locale/en.js`, `locale/id.js`, `lib-config.js`, `lib-fetch.js`, `lib-google.js`, `lib-render.js`, `popup.js`—plus `popup.html` and a package manifest. Edit repository sources and rebuild; do not edit `build/` outputs or generated Safari `Contents/Resources/` copies.
