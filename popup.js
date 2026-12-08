const FETCH_TIMEOUT_MS = 12000;
const ext = typeof browser !== "undefined" ? browser : chrome;
const TREE_CACHE_KEY = "ext_dynamic_categories";
const CFG_KEY = "ext_repo_config";
const CHUNK_SIZE = 10;
const MAX_RENDERED_FILES = 500;
const MAX_PART_BUTTONS = 250;
const SEARCH_DEBOUNCE_MS = 120;
const API_BASE = "https://api.github.com";
const CDN_BASE = "https://data.jsdelivr.com/v1/packages/gh";
const UNGH_BASE = "https://ungh.cc/repos";
const ETAG_PREFIX = "ext_tree_etag";
const PATHS_PREFIX = "ext_tree_paths";
const GH_ACCEPT = "application/vnd.github+json";
const GH_API_VERSION = "2022-11-28";

const DEFAULT_CONTEXT_TPL = `REPO_URL: {REPO_URL}
BLOB_BASE: {BLOB_BASE}
NAME: {NAME}
PROJECT: {PROJECT}
BRANCH: {BRANCH}

Konteks Kerja:
1. Saya memakai ekstensi browser pribadi ([githubCache]) yang menyuntikkan URL mentah dari BLOB_BASE (maksimal 10 URL per pesan agar isi file terbaca penuh).
2. Berikan semua perbaikan kode dalam bentuk perintah patch python3 -c yang aman di root repositori.`;

const DEFAULT_CFG = {
  REPO_URL: "https" + "://github.com",
  BLOB_BASE: "https" + "://raw.githubusercontent.com",
  NAME: "",
  PROJECT: "",
  BRANCH: "",
  TOKEN: "",
  CONTEXT_TPL: DEFAULT_CONTEXT_TPL
};

function getGhHeaders(extra = {}) {
  const headers = { Accept: GH_ACCEPT, "X-GitHub-Api-Version": GH_API_VERSION, ...extra };
  const tok = (loadConfig().TOKEN || "").trim();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  return headers;
}
function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = options.signal;
  let onExternalAbort;
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else {
      onExternalAbort = () => controller.abort();
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  return fetch(url, { ...options, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (externalSignal && onExternalAbort) externalSignal.removeEventListener("abort", onExternalAbort);
  });
}


function setSourceBadge(mode) {
  const el = document.getElementById("sourceBadge");
  if (!el) return;
  if (mode === "cache") {
    el.textContent = "cache";
    el.style.color = "#34d399";
    el.style.borderColor = "#065f46";
  } else if (mode === "cdn") {
    el.textContent = "cdn";
    el.style.color = "#a78bfa";
    el.style.borderColor = "#5b21b6";
  } else if (mode === "ungh") {
    el.textContent = "ungh";
    el.style.color = "#fbbf24";
    el.style.borderColor = "#92400e";
  } else if (mode === "api") {
    el.textContent = "api";
    el.style.color = "#38bdf8";
    el.style.borderColor = "#0369a1";
  } else {
    el.textContent = "idle";
    el.style.color = "#a1a1aa";
    el.style.borderColor = "#3f3f46";
  }
}

function syncDerivedFields(cfg) {
  const parsed = parseOwnerRepo(cfg.REPO_URL || "");
  if (parsed) {
    cfg.NAME = parsed.owner;
    cfg.PROJECT = parsed.repo;
    const branch = (cfg.BRANCH || "main").trim();
    cfg.BLOB_BASE = "https" + "://raw.githubusercontent.com" + "/" + parsed.owner + "/" + parsed.repo + "/refs/heads/" + branch;
  }
  return cfg;
}

function loadConfig() {
  let merged = { ...DEFAULT_CFG };
  try {
    merged = { ...DEFAULT_CFG, ...JSON.parse(localStorage.getItem(CFG_KEY) || "{}") };
  } catch {}
  return syncDerivedFields(merged);
}

function saveConfig(cfg) {
  syncDerivedFields(cfg);
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  const titleEl = document.getElementById("appTitle");
  const badgeEl = document.getElementById("branchBadge");
  if (titleEl) {
    titleEl.textContent =
      cfg.NAME && cfg.PROJECT ? `${cfg.NAME}/${cfg.PROJECT}` : cfg.PROJECT || cfg.NAME || "Universal githubCache";
    titleEl.title = cfg.REPO_URL || titleEl.textContent;
  }
  if (badgeEl) badgeEl.textContent = cfg.BRANCH || "main";
}
function purgeTreeCaches(exceptKey = null) {
  const prefixes = [`${TREE_CACHE_KEY}:`, `${ETAG_PREFIX}:`, `${PATHS_PREFIX}:`];
  const stale = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k !== exceptKey && (k === TREE_CACHE_KEY || prefixes.some((p) => k.startsWith(p)))) stale.push(k);
  }
  stale.forEach((k) => { try { localStorage.removeItem(k); } catch {} });
}

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {}
  // Quota exceeded: evict other repos' tree caches (keep same-repo etag/paths), retry once.
  const suffixOf = (k) => (k.includes(":") ? k.slice(k.indexOf(":") + 1) : k);
  const suffix = suffixOf(key);
  const prefixes = [`${TREE_CACHE_KEY}:`, `${ETAG_PREFIX}:`, `${PATHS_PREFIX}:`];
  const stale = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || k === key || suffixOf(k) === suffix) continue;
    if (k === TREE_CACHE_KEY || prefixes.some((p) => k.startsWith(p))) stale.push(k);
  }
  stale.forEach((k) => { try { localStorage.removeItem(k); } catch {} });
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function groupFilesByCategory(paths) {
  const groups = {};
  for (const path of paths) {
    const parts = path.split("/");
    const p0 = parts.at(0);
    const p1 = parts.at(1);
    const catKey =
      parts.length === 1
        ? "root"
        : p0 === "src" && parts.length > 2
        ? p0 + "/" + p1
        : p0;

    if (!groups[catKey]) {
      groups[catKey] = [];
    }
    groups[catKey].push(path);
  }

  return Object.fromEntries(
    Object.entries(groups)
      .sort((a, b) => a.at(0).localeCompare(b.at(0)))
      .map(([key, files]) => [
        key,
        {
          label: key + " (" + files.length + ")",
          files: files.slice().sort()
        }
      ])
  );
}



function getRepoCacheKey(cfg = loadConfig()) {
  const parsed = parseOwnerRepo(cfg.REPO_URL || "");
  if (!parsed) return null;
  const branch = (cfg.BRANCH || "main").trim();
  return `${TREE_CACHE_KEY}:${parsed.owner}/${parsed.repo}@${branch}`;
}

function getActiveCategories() {
  try {
    const repoKey = getRepoCacheKey();
    if (repoKey) {
      const repoCached = JSON.parse(localStorage.getItem(repoKey) || "null");
      if (repoCached && Object.keys(repoCached).length > 0) return repoCached;
    }
    const legacy = JSON.parse(localStorage.getItem(TREE_CACHE_KEY) || "null");
    if (legacy && Object.keys(legacy).length > 0) return legacy;
    // Fallback: no valid repo config (e.g. after reset) — show last cached repo structure if one exists
    if (!repoKey) {
      const prefix = `${TREE_CACHE_KEY}:`;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        const cached = JSON.parse(localStorage.getItem(key) || "null");
        if (cached && Object.keys(cached).length > 0) return cached;
      }
    }
  } catch {}
  return {};
}

function copyText(text) {
  navigator.clipboard?.writeText(text).catch(() => {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  });
}

async function getGoogleTabs() {
  const api = typeof browser !== "undefined" ? browser : ext;
  let all = [];
  try {
    all = await api.tabs.query({});
  } catch {
    all = await api.tabs.query({ active: true, currentWindow: true });
  }

  const isGoogleHost = (urlStr) => {
    try {
      const h = new URL(urlStr || "").hostname;
      return (
        h === "google.com" ||
        h.endsWith(".google.com") ||
        h === "google.co.id" ||
        h.endsWith(".google.co.id")
      );
    } catch {
      return false;
    }
  };

  const isAiChatUrl = (urlStr) => {
    try {
      const u = new URL(urlStr || "");
      return isGoogleHost(u.href) && (u.search.includes("udm=50") || u.pathname.includes("/aimode"));
    } catch {
      return false;
    }
  };

  const matched = all.filter((t) => isGoogleHost(t.url));
  if (matched.length > 0) {
    return matched.sort((a, b) => {
      const aiDiff = (isAiChatUrl(b.url) ? 1 : 0) - (isAiChatUrl(a.url) ? 1 : 0);
      if (aiDiff !== 0) return aiDiff;
      return (b.active ? 1 : 0) - (a.active ? 1 : 0);
    });
  }
  // No Google tab open: never inject into an unrelated active tab.
  return [];
}

async function syncToGoogleTab(text, autoSend = false) {
  const api = typeof browser !== "undefined" ? browser : ext;
  const tabs = await getGoogleTabs();
  let synced = 0;
  let sent = false;

  const injector = (val, shouldSend) => {
    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 40 && rect.height > 15;
    };

    // Prioritaskan editor chat utama Google / Gemini / AI Mode; hindari kotak search biasa jika bukan mode AI
    const hn = location.hostname;
    const isAiPage =
      hn === "google.com" ||
      hn.endsWith(".google.com") ||
      hn === "google.co.id" ||
      hn.endsWith(".google.co.id") ||
      location.search.includes("udm=50") ||
      Boolean(document.querySelector("rich-textarea, [data-xid='aim-input'], [class*='aim-' i]"));

    const prioritySelectors = [
      'rich-textarea div[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      'textarea[aria-label*="Ask" i]',
      'textarea[aria-label*="Tanya" i]',
      'textarea[aria-label*="Prompt" i]',
      'textarea[aria-label*="Message" i]',
      'div[contenteditable="true"]',
      'textarea:not([name="q"])'
    ];
    if (isAiPage) {
      prioritySelectors.push('textarea[name="q"]');
    }

    let el = null;
    for (const sel of prioritySelectors) {
      const found = Array.from(document.querySelectorAll(sel)).filter(isVisible);
      if (found.length > 0) {
        el = found[0];
        break;
      }
    }
    if (!el) return false;

    el.focus();
    el.click();

    if (el instanceof HTMLTextAreaElement) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      const next = el.value ? `${el.value}\n\n${val}` : val;
      if (setter) setter.call(el, next);
      else el.value = next;
      el.selectionStart = el.selectionEnd = next.length;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: val, inputType: "insertText" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);

      const existing = el.textContent.trim();
      const toInsert = existing ? `\n\n${val}` : val;
      sel.collapseToEnd();
      const ok = document.execCommand("insertText", false, toInsert);
      if (!ok || !el.textContent.trim()) {
        el.innerText = existing ? `${el.innerText}\n\n${val}` : val;
      }
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          data: val,
          inputType: "insertText"
        })
      );
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    if (!shouldSend) return { inserted: true, sent: false };

    return new Promise((resolve) => {
      let attempts = 0;
      let settled = false;
      const done = (sent) => {
        if (settled) return;
        settled = true;
        resolve({ inserted: true, sent });
      };
      const trySend = () => {
        attempts++;
        const root =
          el.closest("form, rich-textarea, [role='search'], [class*='input' i]")?.parentElement ||
          document.body;

        const sendSelectors = [
          "button[aria-label*='Kirim' i]",
          "button[aria-label*='Send' i]",
          "button[aria-label*='Submit' i]",
          "button[aria-label*='Telusuri' i]",
          "button[aria-label*='Search' i]",
          "button[data-testid*='send' i]",
          "button.send-button",
          "button[type='submit']"
        ];

        let sendBtn = null;
        for (const s of sendSelectors) {
          const cand = Array.from(root.querySelectorAll(s)).find(
            (b) => isVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true"
          );
          if (cand) {
            sendBtn = cand;
            break;
          }
        }

        // Fallback: cari tombol aktif paling kanan di dalam kotak input
        if (!sendBtn) {
          const elRect = el.getBoundingClientRect();
          const rightButtons = Array.from(root.querySelectorAll("button")).filter((b) => {
            if (!isVisible(b) || b.disabled || b.getAttribute("aria-disabled") === "true") return false;
            const r = b.getBoundingClientRect();
            return r.left >= elRect.right - 60 && Math.abs(r.top - elRect.top) < 120;
          });
          if (rightButtons.length > 0) {
            sendBtn = rightButtons[rightButtons.length - 1];
          }
        }

        if (sendBtn) {
          sendBtn.focus();
          sendBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
          sendBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          sendBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
          sendBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          sendBtn.click();
          done(true);
          return;
        }

        if (attempts < 8) {
          setTimeout(trySend, 120);
          return;
        }

        // Fallback terakhir jika tombol tidak ditemukan: Enter dengan modifier lengkap
        const form = el.closest("form");
        if (form && typeof form.requestSubmit === "function") {
          form.requestSubmit();
          done(true);
        } else {
          // Synthetic Enter may trip page keydown handlers but is untrusted: report as not sent.
          ["keydown", "keypress", "keyup"].forEach((evtType) => {
            el.dispatchEvent(
              new KeyboardEvent(evtType, {
                key: "Enter",
                code: "Enter",
                keyCode: 13,
                which: 13,
                bubbles: true,
                cancelable: true
              })
            );
          });
          done(false);
        }
      };

      setTimeout(trySend, 180);
    });
  };

  for (const t of tabs) {
    if (!t.id) continue;
    try {
      const res = await api.scripting.executeScript({
        target: { tabId: t.id },
        func: injector,
        args: [text, autoSend]
      });
      const result = res && res[0] ? res[0].result : null;
      const inserted = result === true || Boolean(result && result.inserted);
      if (inserted) {
        synced++;
        sent = Boolean(result && result.sent);
        break;
      }
    } catch (err) {
      console.warn("[githubCache] Failed injecting into tab:", t.id, err);
    }
  }
  return { inserted: synced > 0, sent };
}

async function dispatchPayload(payload, statusTitle) {
  copyText(payload);
  const autoSend = Boolean(document.getElementById("chkAutoSend")?.checked);
  const { inserted, sent } = await syncToGoogleTab(payload, autoSend);
  const st = document.getElementById("status");
  if (st) {
    st.textContent = sent
      ? `Terkirim: ${statusTitle}`
      : inserted
        ? `Disisipkan ke tab Google, belum terkirim (klik Kirim di tab tujuan): ${statusTitle}`
        : `Disalin ke clipboard: ${statusTitle}`;
  }
  const autoClose = Boolean(document.getElementById("chkAutoClose")?.checked);
  if (inserted && autoClose) setTimeout(() => window.close(), autoSend ? 500 : 250);
}

async function sendFiles(files, title) {
  const cfg = loadConfig();
  const base = cfg.BLOB_BASE.replace(/\/+$/, "");
  const isCompact = Boolean(document.getElementById("chkCompact")?.checked) && files.length > 1;
const body = isCompact
  ? "BASE: " + base + "\n" + files.join("\n")
  : files.map(function (f) { return base + "/" + f; }).join("\n");

  const entry = `[githubCache] ${title} (${files.length} files)\n${body}`;
  await dispatchPayload(entry, title);
}

async function sendFilesChunked(files, title) {
  const chunks = Math.ceil(files.length / CHUNK_SIZE) || 1;
  for (let i = 0; i < chunks; i++) {
    const slice = files.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    await sendFiles(slice, chunks > 1 ? `${title} ${i + 1}/${chunks}` : title);
  }
}

let renderCache = { ready: false, entries: [], allFiles: [], totalChunks: 0 };

function renderStaticGrids(catsOverride) {
  const cats = catsOverride || getActiveCategories();
  const entries = Object.entries(cats).map(([key, cat]) => {
    const files = Array.isArray(cat.files) ? cat.files : [];
    return {
      key,
      label: cat.label || key,
      files,
      lowerFiles: files.map((file) => String(file).toLowerCase())
    };
  });
  const allFiles = entries.flatMap((entry) => entry.files);
  const totalChunks = Math.ceil(allFiles.length / CHUNK_SIZE);

  renderCache = { ready: true, entries, allFiles, totalChunks };

  const batchGrid = document.getElementById("batchGrid");
  const catGrid = document.getElementById("catGrid");
  const partsSummary = document.getElementById("partsSummary");

  if (partsSummary) {
    partsSummary.textContent =
      "📦 Batch Parts (" + totalChunks + ") & Categories (" + entries.length + ")";
  }

  if (batchGrid) {
    const fragment = document.createDocumentFragment();
    if (allFiles.length === 0) {
      const empty = document.createElement("div");
      empty.setAttribute(
        "style",
        "grid-column:span 2;font-size:11px;color:#a1a1aa;padding:4px 0;"
      );
      empty.innerHTML = "Klik <b>Fetch Struktur</b> di ⚙️ Konfigurasi untuk memuat Part &amp; Kategori.";
      fragment.appendChild(empty);
    } else {
      const shownChunks = Math.min(totalChunks, MAX_PART_BUTTONS);
      for (let i = 0; i < shownChunks; i++) {
        const slice = allFiles.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        const btn = document.createElement("button");
        btn.className = "primary";
        btn.textContent =
          "Part " + (i + 1) + "/" + totalChunks +
          " (" + (i * CHUNK_SIZE + 1) + "–" + (i * CHUNK_SIZE + slice.length) + ")";
        btn.onclick = () => sendFiles(slice, loadConfig().NAME + " Part " + (i + 1) + "/" + totalChunks);
        fragment.appendChild(btn);
      }
      if (totalChunks > shownChunks) {
        const notice = document.createElement("div");
        notice.className = "render-cap-notice";
        notice.setAttribute("style", "grid-column:span 2;font-size:11px;color:#a1a1aa;padding:4px 0;");
        notice.textContent = `Menampilkan ${shownChunks} dari ${totalChunks} part. Gunakan pencarian / kategori untuk lainnya.`;
        fragment.appendChild(notice);
      }
    }
    batchGrid.replaceChildren(fragment);
  }

  if (catGrid) {
    const fragment = document.createDocumentFragment();
    entries.forEach((entry) => {
      const btn = document.createElement("button");
      btn.textContent = entry.label;
      btn.title = entry.label;
      btn.onclick = () => sendFilesChunked(entry.files, `${entry.key}`);
      fragment.appendChild(btn);
    });
    catGrid.replaceChildren(fragment);
  }
}

function renderFileList(filterText = "") {
  const box = document.getElementById("fileList");
  if (!box) return;
  if (!renderCache.ready) renderStaticGrids();

  const rawFilter = String(filterText || "").trim();
  const q = rawFilter.toLowerCase();
  const fragment = document.createDocumentFragment();
  let shown = 0;

  if (renderCache.entries.length === 0) {
    const empty = document.createElement("div");
    empty.setAttribute("style", "padding:10px;font-size:11px;color:#a1a1aa;text-align:center;");
    empty.append("Belum ada struktur proyek. Buka ");
    const b1 = document.createElement("b");
    b1.textContent = "⚙️ Konfigurasi";
    empty.appendChild(b1);
    empty.append(" di atas lalu klik ");
    const b2 = document.createElement("b");
    b2.textContent = "Fetch Struktur Proyek";
    empty.appendChild(b2);
    empty.append(".");
    box.replaceChildren(empty);
    return;
  }

  let totalMatches = 0;
  for (const entry of renderCache.entries) {
    if (!q) totalMatches += entry.files.length;
    else for (const lf of entry.lowerFiles) if (lf.includes(q)) totalMatches++;
  }

  renderCache.entries.forEach((entry) => {
    const originalFiles = entry.files;
    let matchCount = originalFiles.length;
    if (q) {
      matchCount = 0;
      for (let i = 0; i < originalFiles.length; i++) {
        if (entry.lowerFiles[i].includes(q)) matchCount++;
      }
    }
    if (matchCount === 0) return;
    if (shown >= MAX_RENDERED_FILES) return;

    const header = document.createElement("div");
    header.className = "cat-header";
    header.textContent = q ? `${entry.key} (${matchCount})` : entry.label;
    fragment.appendChild(header);

    for (let i = 0; i < originalFiles.length; i++) {
      if (shown >= MAX_RENDERED_FILES) break;
      const file = originalFiles[i];
      if (q && !entry.lowerFiles[i].includes(q)) continue;
      const btn = document.createElement("button");
      btn.className = "file-item";
      btn.textContent = file;
      btn.title = file;
      btn.onclick = () => sendFiles([file], file);
      fragment.appendChild(btn);
      shown++;
    }
  });
  if (totalMatches > shown) {
    const notice = document.createElement("div");
    notice.className = "render-cap-notice";
    notice.setAttribute("style", "padding:8px 10px;font-size:11px;color:#a1a1aa;text-align:center;");
    notice.textContent = `Menampilkan ${shown} dari ${totalMatches} file. Persempit pencarian untuk melihat lainnya.`;
    fragment.appendChild(notice);
  }

  if (shown === 0) {
    const empty = document.createElement("div");
    empty.setAttribute("style", "padding:10px;font-size:11px;color:#a1a1aa;text-align:center;");
    empty.textContent = `Tidak ada file cocok dengan "${rawFilter}"`;
    box.replaceChildren(empty);
  } else {
    box.replaceChildren(fragment);
  }
}

function renderDynamicUi(filterText = "", catsOverride) {
  renderStaticGrids(catsOverride);
  renderFileList(filterText);
}

function parseOwnerRepo(repoUrl) {
  const clean = repoUrl
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$|\/+$/g, "");
  const parts = clean.split("/");
  const owner = parts.at(0);
  const repo = parts.at(1);
  if (owner && repo) {
    return { owner: owner, repo: repo };
  }
  return null;
}

const SKIP_EXT = /\.(ttf|otf|woff2?|png|jpe?g|gif|ico|icns|exe|dll|so|dylib|bin|rom|pdf|zip)$/i;

function normalizeTreePaths(rawPaths) {
  const seen = new Set();
  const files = [];
  for (const raw of rawPaths) {
    const path = String(raw || "").replace(/^\/+/, "");
    if (!path || seen.has(path)) continue;
    const parts = path.split("/");
    // Drop dot-segments (.env, .git) except .github, whose workflows are useful AI context.
    if (parts.some((seg) => seg.startsWith(".") && seg !== ".github")) continue;
    if (SKIP_EXT.test(path)) continue;
    seen.add(path);
    files.push(path);
  }
  return files;
}

function encodeRef(ref) {
  return ref.split("/").map(encodeURIComponent).join("/");
}

function treeCacheKeys(owner, repo, ref) {
  const key = `${owner}/${repo}@${ref}`;
  return { etag: `${ETAG_PREFIX}:${key}`, paths: `${PATHS_PREFIX}:${key}` };
}

async function fetchTreeFromCdn(owner, repo, ref, signal) {
  const url = `${CDN_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}@${encodeRef(ref)}?structure=flat`;
  const res = await fetchWithTimeout(url, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !Array.isArray(data.files)) {
    throw new Error(`jsDelivr: ${data?.message || "HTTP " + res.status}`);
  }
  return data.files.map((file) => file.name);
}

async function fetchTreeFromApi(owner, repo, ref) {
  const keys = treeCacheKeys(owner, repo, ref);
  const cachedEtag = localStorage.getItem(keys.etag);
  // Trees API takes ref as one path segment, so slash branches are %2F-encoded here; CDN/ungh use encodeRef (per-segment) instead.
  const res = await fetchWithTimeout(`${API_BASE}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, {
    headers: getGhHeaders(cachedEtag ? { "If-None-Match": cachedEtag } : {})
  });

  if (res.status === 304) {
    let cached = null;
    try {
      cached = JSON.parse(localStorage.getItem(keys.paths) || "null");
    } catch {}
    if (Array.isArray(cached)) return cached;
    localStorage.removeItem(keys.etag);
    return fetchTreeFromApi(owner, repo, ref);
  }

  if (!res.ok) {
    const remaining = res.headers.get("x-ratelimit-remaining");
    if ((res.status === 403 || res.status === 429) && remaining === "0") {
      const reset = Number(res.headers.get("x-ratelimit-reset") || 0);
      const mins = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60000)) : 0;
      throw new Error(
        "Rate limit GitHub API habis" + (mins ? ` (pulih ±${mins} menit)` : "") + ". Tanpa token hanya 60 req/jam per IP."
      );
    }
    throw new Error("GitHub API HTTP " + res.status);
  }

  const data = await res.json();
  const paths = (data.tree || []).filter((item) => item.type === "blob").map((item) => item.path);
  const etag = res.headers.get("etag");
  if (etag) safeSetItem(keys.etag, etag);
  safeSetItem(keys.paths, JSON.stringify(paths));
  return paths;
}

async function fetchTreeFromUngh(owner, repo, ref, signal) {
  const url = `${UNGH_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/files/${encodeRef(ref)}`;
  const res = await fetchWithTimeout(url, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !Array.isArray(data.files)) {
    throw new Error(`ungh: ${data?.message || "HTTP " + res.status}`);
  }
  return data.files.map((file) => file.path);
}

async function fetchRepoTree(owner, repo, ref) {
  const errors = [];
  const sharedController = new AbortController();

  try {
    const winner = await Promise.any([
      fetchTreeFromCdn(owner, repo, ref, sharedController.signal).then((paths) => ({ source: "cdn", paths })),
      fetchTreeFromUngh(owner, repo, ref, sharedController.signal).then((paths) => ({ source: "ungh", paths }))
    ]);
    sharedController.abort();
    return { files: normalizeTreePaths(winner.paths), source: winner.source };
  } catch (err) {
    sharedController.abort();
    const innerErrors = err?.errors || [err];
    for (const innerErr of innerErrors) errors.push(innerErr?.message || String(innerErr));
  }

  try {
    const paths = await fetchTreeFromApi(owner, repo, ref);
    return { files: normalizeTreePaths(paths), source: "api" };
  } catch (err) {
    errors.push(err?.message || String(err));
  }

  throw new Error(errors.join(" | "));
}

async function detectDefaultBranch(owner, repo) {
  try {
    const res = await fetchWithTimeout(`${UNGH_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
    if (res.ok) {
      const data = await res.json();
      const branch = data?.repo?.defaultBranch;
      if (branch) return branch;
    }
  } catch {}
  try {
    const res = await fetchWithTimeout(`${API_BASE}/repos/${owner}/${repo}`, { headers: getGhHeaders() });
    if (!res.ok) return "";
    const data = await res.json();
    return data?.default_branch || "";
  } catch {
    return "";
  }
}

async function resolveRefFromPathSegments(owner, repo, segments) {
  const decoded = segments.map((seg) => { try { return decodeURIComponent(seg); } catch { return seg; } });
  if (decoded.length <= 1) return decoded.at(0) || "";
  // GitHub tree/blob URLs do not delimit branch vs path (e.g. /tree/feature/x/src).
  // Probe candidates longest-first via branches API; fall back to first segment.
  for (let end = decoded.length; end >= 2; end--) {
    const candidate = decoded.slice(0, end).join("/");
    try {
      const res = await fetchWithTimeout(`${API_BASE}/repos/${owner}/${repo}/branches/${encodeURIComponent(candidate)}`, { headers: getGhHeaders() });
      if (res.ok) return candidate;
    } catch {}
  }
  return decoded.at(0);
}

async function autoDetectFromActiveTab(silent = false) {
  const api = typeof browser !== "undefined" ? browser : ext;
  const st = document.getElementById("status");
  let tabs = [];
  try {
    tabs = await api.tabs.query({ currentWindow: true });
  } catch {
    tabs = await api.tabs.query({ active: true });
  }

  const sorted = tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  const ghTab = sorted.find((t) => {
    try {
      return new URL(t.url || "").hostname === "github.com";
    } catch {
      return false;
    }
  });

  if (!ghTab || !ghTab.url) {
    if (!silent && st) st.textContent = "Tidak ada tab GitHub yang terbuka di jendela ini.";
    return { detected: false };
  }

  const u = new URL(ghTab.url);
  const segs = u.pathname.split("/").filter(Boolean);
  const reserved = new Set(["settings", "notifications", "explore", "marketplace", "issues", "pulls", "organizations", "new"]);
  if (segs.length < 2 || reserved.has(segs.at(0).toLowerCase())) {
    if (!silent && st) st.textContent = "Buka halaman repositori GitHub (user/repo) terlebih dahulu.";
    return { detected: false };
  }

  const owner = segs.at(0);
  const repo = segs.at(1).replace(/\.git$/i, "");
  const prev = loadConfig();
  let branch = "";

  if ((segs.at(2) === "tree" || segs.at(2) === "blob") && segs.at(3)) {
    branch = await resolveRefFromPathSegments(owner, repo, segs.slice(3));
  } else if (prev.NAME === owner && prev.PROJECT === repo && prev.BRANCH) {
    branch = prev.BRANCH;
  } else {
    if (st) st.textContent = `Mendeteksi default branch untuk ${owner}/${repo}...`;
    branch = await detectDefaultBranch(owner, repo);
  }
  if (!branch) branch = "main";

  const ghHost = "https" + "://github.com";
  const rawHost = "https" + "://raw.githubusercontent.com";
  const repoUrl = `${ghHost}/${owner}/${repo}`;
  const blobBase = `${rawHost}/${owner}/${repo}/refs/heads/${branch}`;
  const changed = prev.REPO_URL !== repoUrl || prev.BRANCH !== branch;

  const next = {
    ...prev,
    REPO_URL: repoUrl,
    BLOB_BASE: blobBase,
    NAME: owner,
    PROJECT: repo,
    BRANCH: branch
  };
  saveConfig(next);

  const map = {
    cfgRepoUrl: next.REPO_URL,
    cfgBranch: next.BRANCH
  };
  Object.entries(map).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  });

  if (st) st.textContent = `Terdeteksi: ${owner}/${repo} (${branch})`;
  return { detected: true, changed };
}

let fetchRequestSeq = 0;

async function fetchProjectStructure() {
  const requestId = ++fetchRequestSeq;
  const cfg = loadConfig();
  const parsed = parseOwnerRepo(cfg.REPO_URL);
  const st = document.getElementById("status");
  if (!parsed) {
    if (st) st.textContent = "REPO_URL tidak valid (harus format GitHub).";
    return;
  }

  const branch = (cfg.BRANCH || "main").trim();
  const repoKey = getRepoCacheKey(cfg);
  const isCurrentRequest = () => requestId === fetchRequestSeq && getRepoCacheKey() === repoKey;

  if (st) st.textContent = "Mengambil " + parsed.owner + "/" + parsed.repo + " (" + branch + ")...";
  try {
    const { files, source } = await fetchRepoTree(parsed.owner, parsed.repo, branch);
    if (!isCurrentRequest()) return;

    const dynamicCats = groupFilesByCategory(files);
    renderDynamicUi(document.getElementById("searchFile")?.value || "", dynamicCats);
    if (repoKey) safeSetItem(repoKey, JSON.stringify(dynamicCats));
    safeSetItem(TREE_CACHE_KEY, JSON.stringify(dynamicCats));
    setSourceBadge(source);
    const via = { cdn: "jsDelivr, tanpa kuota API", ungh: "ungh.cc, tanpa kuota API", api: "GitHub API" }[source] || source;
    if (st) st.textContent = `Sukses memuat ${files.length} file (${via}).`;
  } catch (err) {
    if (isCurrentRequest() && st) st.textContent = "Gagal fetch: " + err.message;
  }
}

function initExtension() {
  const cfg = loadConfig();
  saveConfig(cfg);
  if (Object.keys(getActiveCategories()).length === 0) {
    document.getElementById("cfgDetails")?.setAttribute("open", "");
  }
  const partsDetails = document.getElementById("partsDetails");
  if (partsDetails) {
    if (localStorage.getItem("ext_parts_open") === "1") {
      partsDetails.setAttribute("open", "");
    }
    partsDetails.addEventListener("toggle", () => {
      localStorage.setItem("ext_parts_open", partsDetails.open ? "1" : "0");
    });
  }

  const fields = { cfgRepoUrl: "REPO_URL", cfgBranch: "BRANCH", cfgToken: "TOKEN", cfgContextTpl: "CONTEXT_TPL" };
  Object.entries(fields).forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = cfg[key] || "";
    el.addEventListener("input", () => {
      const next = loadConfig();
      next[key] = key === "CONTEXT_TPL" ? el.value : el.value.trim();
      if (key === "REPO_URL") {
        const parsed = parseOwnerRepo(next.REPO_URL);
        if (parsed) {
          next.NAME = parsed.owner;
          next.PROJECT = parsed.repo;
        }
      }
      // BLOB_BASE is derived centrally in syncDerivedFields (called by saveConfig).
      saveConfig(next);
    });
  });

  [
    ["chkAutoSend", "navitune_auto_send"],
    ["chkAutoClose", "navitune_auto_close"],
    ["chkCompact", "navitune_compact"]
  ].forEach(([id, storeKey]) => {
    const chk = document.getElementById(id);
    if (!chk) return;
    chk.checked = localStorage.getItem(storeKey) === "1";
    chk.addEventListener("change", () => localStorage.setItem(storeKey, chk.checked ? "1" : "0"));
  });

  document.getElementById("btnAutoDetect")?.addEventListener("click", autoDetectFromActiveTab);
  document.getElementById("btnFetchRepo")?.addEventListener("click", fetchProjectStructure);
  document.getElementById("btnResetCfg")?.addEventListener("click", () => {
    fetchRequestSeq++;
    const prevCfg = loadConfig();
    localStorage.removeItem(CFG_KEY);
    purgeTreeCaches();

    const fresh = loadConfig();
    // Keep last-used repo so Fetch works immediately after reset
    fresh.REPO_URL = prevCfg.REPO_URL || fresh.REPO_URL;
    fresh.BRANCH = prevCfg.BRANCH || fresh.BRANCH || "main";
    fresh.TOKEN = "";
    fresh.CONTEXT_TPL = DEFAULT_CONTEXT_TPL;
    saveConfig(fresh);

    Object.entries(fields).forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) el.value = fresh[key] || "";
    });

    const searchEl = document.getElementById("searchFile");
    if (searchEl) searchEl.value = "";
    renderDynamicUi("");
    if (Object.keys(getActiveCategories()).length > 0) setSourceBadge("cache");

    const st = document.getElementById("status");
    if (st) st.textContent = "Konfigurasi direset. REPO_URL/BRANCH disimpan; klik Fetch Struktur untuk memuat ulang.";
  });

  document.getElementById("btnInitContext")?.addEventListener("click", () => {
    const c = loadConfig();
    const branch = (c.BRANCH || "main").trim();
    const tpl = (c.CONTEXT_TPL || "").trim() || DEFAULT_CONTEXT_TPL;
    const prompt = tpl
      .replace(/\{REPO_URL\}/g, c.REPO_URL || "")
      .replace(/\{BLOB_BASE\}/g, c.BLOB_BASE || "")
      .replace(/\{NAME\}/g, c.NAME || "")
      .replace(/\{PROJECT\}/g, c.PROJECT || "")
      .replace(/\{BRANCH\}/g, branch);
    dispatchPayload(prompt, `Init Context (${c.PROJECT || c.NAME || "Repo"})`);
  });

  const searchInput = document.getElementById("searchFile");
  let searchTimer = null;
  searchInput?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderFileList(searchInput.value), SEARCH_DEBOUNCE_MS);
  });
  document.getElementById("btnClearSearch")?.addEventListener("click", () => {
    if (searchInput) { searchInput.value = ""; searchInput.focus(); }
    renderFileList("");
  });

  renderDynamicUi();

  (async () => {
    const res = await autoDetectFromActiveTab(true);
    if (!res || !res.detected) {
      if (Object.keys(getActiveCategories()).length > 0) setSourceBadge("cache");
      return;
    }
    renderDynamicUi(document.getElementById("searchFile")?.value || "");
    const repoKey = getRepoCacheKey();
    const hasCache = repoKey && localStorage.getItem(repoKey);
    if (hasCache) {
      setSourceBadge("cache");
      document.getElementById("cfgDetails")?.removeAttribute("open");
    } else {
      setSourceBadge("idle");
      document.getElementById("cfgDetails")?.setAttribute("open", "");
      const st = document.getElementById("status");
      if (st) st.textContent = "Repo terdeteksi. Klik 'Fetch Struktur' untuk memuat file.";
    }
  })();
}

initExtension();
