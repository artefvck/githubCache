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

const LANG_KEY = "ext_lang";
// English is the canonical locale (locale/en.js). locale/id.js is an optional
// translation overlay; t() falls back to English for missing keys.
const I18N = { en: LOCALE_EN, id: LOCALE_ID };

function getLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "en" || saved === "id") return saved;
  } catch {}
  const nav = (typeof navigator !== "undefined" && navigator.language) || "";
  return String(nav).toLowerCase().startsWith("id") ? "id" : (nav ? "en" : "id");
}

function t(key, params = {}) {
  const dict = I18N[getLang()] || I18N.en;
  let s = dict[key] ?? I18N.en[key] ?? key;
  for (const [k, v] of Object.entries(params)) s = s.split("{" + k + "}").join(String(v));
  return s;
}

function applyI18n() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.getAttribute("data-i18n")); });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.getAttribute("data-i18n-ph")); });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.getAttribute("data-i18n-title")); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria"))); });
}

function getGhHeaders(extra = {}) {
  const headers = { Accept: GH_ACCEPT, "X-GitHub-Api-Version": GH_API_VERSION, ...extra };
  const tok = (loadConfig().TOKEN || "").trim();
  if (tok) headers.Authorization = `Bearer ${tok}`;
  return headers;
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
const TOKEN_SESSION_KEY = "ext_token_session_mode";
const TOKEN_SESSION_VALUE_KEY = "ext_token_session_value";
let sessionTokenCache = "";

function isTokenSessionMode() {
  try { return localStorage.getItem(TOKEN_SESSION_KEY) === "1"; } catch { return false; }
}

function readSessionToken() {
  if (sessionTokenCache) return sessionTokenCache;
  try { return sessionStorage.getItem(TOKEN_SESSION_VALUE_KEY) || ""; } catch { return ""; }
}

function clearSessionToken() {
  sessionTokenCache = "";
  try { sessionStorage.removeItem(TOKEN_SESSION_VALUE_KEY); } catch {}
}

function loadConfig() {
  let merged = { ...DEFAULT_CFG };
  try {
    merged = { ...DEFAULT_CFG, ...JSON.parse(localStorage.getItem(CFG_KEY) || "{}") };
  } catch {}
  if (isTokenSessionMode()) merged.TOKEN = readSessionToken();
  return syncDerivedFields(merged);
}

function saveConfig(cfg) {
  syncDerivedFields(cfg);
  const toStore = { ...cfg };
  if (isTokenSessionMode()) {
    sessionTokenCache = cfg.TOKEN || "";
    try { sessionStorage.setItem(TOKEN_SESSION_VALUE_KEY, sessionTokenCache); } catch {}
    toStore.TOKEN = "";
  }
  localStorage.setItem(CFG_KEY, JSON.stringify(toStore));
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
