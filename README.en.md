# githubCache

Cross-platform browser extension (**Safari macOS**, **Chrome / Chromium**, & **Firefox Linux/Desktop**) that fetches the directory structure of any GitHub repository and injects raw file (`raw github`) URLs, neatly batched, into a Google AI / Gemini interface in one click.

## Main Features

- **Repository Auto-Detect**: Automatically detects `REPO_URL` and the branch from the currently open GitHub tab.
- **Automatic Batching (Max 10 Files)**: Splits all repository files into `Part 1/N`, `Part 2/N` packages, plus automatic grouping by folder/category.
- **Dynamic Work Context**: The initial prompt template can be edited directly in the extension UI with automatic variables (`{REPO_URL}`, `{BLOB_BASE}`, `{NAME}`, `{PROJECT}`, `{BRANCH}`).
- **Auto-Send & Compact Mode**: Supports automatic message sending to the AI input box, plus a character-saving mode for multi-file batches.
- **GitHub API Rate-Limit Free**: Public repo file structures are fetched **sequentially** via the jsDelivr Data API, then ungh.cc (both use 0 GitHub API quota). Sequential, not raced: a stale edge cache answers fastest, so a race would always pick the old listing. If `GITHUB_TOKEN` is set, the GitHub API becomes the primary source (5,000 req/hour + ETag cache) and only falls back to jsDelivr/ungh on failure; without a token it is the last resort. All tree requests use `cache: no-store` so old listings are never served from the browser HTTP cache.
- **Bilingual Interface**: Popup UI in English or Indonesian; auto-detected from your browser language, switchable in Configuration (`cfgLang`). Your choice is remembered.

> Private repo? Enter `GITHUB_TOKEN` in Configuration. Check "Session only" if the token must not be stored permanently (it then lives only for this popup session). Without a token, `api.github.com` quota is only 60 req/hour per IP, but it's hardly ever touched because the two free sources above handle public repos (including big ones like `torvalds/linux`).

---

## Build & Installation

### 1. Google Chrome / Brave / Edge (Chromium)

Generate a clean loadable Chrome package in `build/chrome/` from the authored popup, root scripts, and `locale/` source files (no Objective-C/xmake files or Firefox manifest warnings):

```bash
./build_chrome.sh
```

To install (only **once**, permanent unless the browser is removed):
1. Open `chrome://extensions` and enable **Developer mode** at the top right.
2. Click **Load unpacked** and pick the **`build/chrome`** folder.
3. When updating, just run `./build_chrome.sh` again and click **Reload (↻)** on the extension card.

### 2. macOS (Safari Web Extension)

Requires `xmake` and Xcode Command Line Tools:

```bash
./build_safari.sh
```

After the build:
1. Open **Safari → Settings → Extensions** (enable *Develop → Allow Unsigned Extensions* if needed).
   Note: "Allow Unsigned Extensions" resets every time Safari is relaunched — turn it on again in the Develop menu if the extension button disappears from the toolbar.
2. Check **githubCache** and pick **Always Allow on Every Website** so injection into the Google AI tab works smoothly.
The build also produces `build/githubCache-safari.dmg` (drag-to-Applications DMG: drag the generated `githubCache.app` onto the Applications folder) for distribution. The DMG contains generated package copies below `Contents/Resources/`; edit the repository-root and `locale/` sources and rebuild instead of editing that bundle.

### 3. Linux / Ubuntu (Firefox)

Package the extension with the Firefox build script:

```bash
./build_firefox.sh
```

Output goes to `build/firefox/githubCache-firefox.zip`:
- **Temporary Trial**: Unzip `build/firefox/githubCache-firefox.zip`, open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on...** → pick `manifest.json` inside the extracted folder.
- **Permanent (Self-Distribution)**: Upload `build/firefox/githubCache-firefox.zip` to **addons.mozilla.org (AMO Developer Hub)** with the **"On your own"** (*unlisted*) option, then install the Mozilla-signed `.xpi` via `about:addons` → **Install Add-on From File...**.

---

## Development & Testing

Prerequisite: Node >= 22 (see `engines` in `package.json`).

```bash
npm run check          # syntax checks for all JS files
npm test                # unit tests (node --test)
npm run smoke:browser   # headless Chromium smoke (requires ./build_chrome.sh + Chromium; set CHROME_BIN if needed)
```

Per-browser smoke results are recorded in `docs/smoke-checklist.md`.

---

## Project Structure

```text
githubCache/
├── app/                  # macOS host app wrapper source (Cocoa)
├── extension/            # Safari Web Extension handler source (Objective-C)
├── manifest.json         # Source manifest; Chrome/Firefox/Windows builders write package-specific copies, Safari copies it unchanged
├── popup.html            # Extension popup interface
├── popup.js              # Entry point popup: auto-detect repo, fetch structure, init UI
├── locale/               # Source UI strings: en.js (canonical), id.js (optional overlay)
├── lib-config.js         # Constants, config, localStorage cache (quota-safe), i18n helpers
├── lib-fetch.js          # Fetch repo structure (jsDelivr / ungh / GitHub API)
├── lib-google.js         # Inject messages into Google / Gemini tab
├── lib-render.js         # Render file list, Part & category buttons
├── tests/                # node --test (npm test)
├── build/                # Generated package copies (gitignored; do not edit)
├── build_chrome.sh       # Clean build folder for Chrome/Chromium
├── build_firefox.sh      # Firefox package (.zip), source manifest untouched
├── build_safari.sh       # Build & register macOS appex (xmake) + DMG
├── build_windows.ps1     # Windows PowerShell equivalent of Chrome/Firefox builds
└── xmake.lua             # Native macOS build config
```

---

🇮🇩 Versi Bahasa Indonesia: [README.md](README.md)
