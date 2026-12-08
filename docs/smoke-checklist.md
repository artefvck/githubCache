# Browser smoke checklist

Run once per browser after building. Record browser + version under each section.
Pass = every box checked, or the deviation is recorded in the notes line.

Commit under test: ______________  Date: ______________

## Build / load per browser

- Chrome / Chromium: `./build_chrome.sh`, then `chrome://extensions` → Developer mode →
  Load unpacked → `build/chrome`
- Firefox: `./build_firefox.sh`, unzip `build/firefox/githubCache-firefox.zip`, then
  `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → the unzipped `manifest.json`
- Safari: `./build_safari.sh`, then Safari → Settings → Extensions → enable githubCache
  (Develop → Allow Unsigned Extensions may be required)

## 1. Popup loads

- [ ] Toolbar icon present, popup opens, no blank/error state
- [ ] Konfigurasi opens automatically on first run (no cached repo)
- [ ] Token hint visible under `GITHUB_TOKEN` (plaintext storage warning)

## 2. Fetch a small public repo

Use `https://github.com/octocat/Hello-World` (or any small public repo).

- [ ] Open the repo tab, click **Auto-Detect dari Tab GitHub**: `REPO_URL` and `BRANCH` fill in
- [ ] **Fetch Struktur** → status `Sukses memuat … file`, source badge shows `cdn` or `ungh`
- [ ] Part buttons and category buttons appear; file list is populated
- [ ] Search filters the list (notice the ~120ms debounce); clear (✕) resets it

## 3. Slash branch resolution

Needs a repo with a branch containing a slash, e.g. `feature/login`.

- [ ] Open `…/tree/feature/login` on GitHub → Auto-Detect → `BRANCH` shows `feature/login` (full)
- [ ] Open a deep file `…/blob/feature/login/src/main.js` → Auto-Detect → `BRANCH` still `feature/login`
- [ ] Fetch Struktur succeeds on that branch

## 4. Send to Google AI Mode / Gemini (core risk)

Open a Google AI Mode or Gemini tab first.

- [ ] Type a draft sentence into the chat input (do not send it yet)
- [ ] Auto-Send OFF: click one file → status `Disisipkan ke tab Google, belum terkirim…`;
      the draft text is still in the input above the inserted URLs (append, not replaced)
- [ ] Auto-Send ON: click a Part button → the message actually sends in the tab (not just inserts),
      and popup status reads `Terkirim: …`
- [ ] If Auto-Send ON ends at inserted-only: record browser + version in Notes below.
      That means this browser does not await the `executeScript` promise; the payload is still
      on the clipboard, so this is a report, not a data-loss failure.
- [ ] Close all Google tabs, activate an unrelated tab (e.g. example.com), click a file →
      status `Disalin ke clipboard: …` and nothing is typed into the unrelated tab

## 5. Chunking

- [ ] Click a category with more than 10 files (or check Part 1/N):
      multiple messages arrive, each header shows `(10 files)` or fewer, titles increment (`big 1/3`, `big 2/3`…)

## 6. Large repo

Use `https://github.com/torvalds/linux`.

- [ ] Fetch completes without freezing the popup
- [ ] File list shows a "Menampilkan 500 dari … file" notice; Part grid shows a cap notice
- [ ] Scrolling and searching stay responsive

## 7. Persistence and reset

- [ ] Close and reopen the popup: config and categories restore, source badge shows `cache`
- [ ] **Reset Default**: token field clears, lists empty until Fetch is clicked again;
      `REPO_URL`/`BRANCH` are kept (per design)

## Results

| Browser | Load | Fetch | Insert | Auto-send | Notes |
|---|---|---|---|---|---|
| Chrome ______ | ☐ | ☐ | ☐ | ☐ | |
| Firefox ______ | ☐ | ☐ | ☐ | ☐ | |
| Safari ______ | ☐ | ☐ | ☐ | ☐ | |

Notes: ______________________________________________________________
