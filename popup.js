async function autoDetectFromActiveTab(silent = false) {
  const api = typeof browser !== "undefined" ? browser : ext;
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
    if (!silent) setStatus(t("noGithubTab"));
    return { detected: false };
  }

  const u = new URL(ghTab.url);
  const segs = u.pathname.split("/").filter(Boolean);
  const reserved = new Set(["settings", "notifications", "explore", "marketplace", "issues", "pulls", "organizations", "new"]);
  if (segs.length < 2 || reserved.has(segs.at(0).toLowerCase())) {
    if (!silent) setStatus(t("openRepoFirst"));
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
    setStatus(t("detectingBranch", { repo: owner + "/" + repo }));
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

  setStatus(t("detected", { repo: owner + "/" + repo, branch }), "success");
  return { detected: true, changed };
}

let fetchRequestSeq = 0;

async function fetchProjectStructure() {
  const requestId = ++fetchRequestSeq;
  const cfg = loadConfig();
  const parsed = parseOwnerRepo(cfg.REPO_URL);
  if (!parsed) {
    setStatus(t("repoInvalid"), "error");
    return;
  }

  const branch = (cfg.BRANCH || "main").trim();
  const repoKey = getRepoCacheKey(cfg);
  const isCurrentRequest = () => requestId === fetchRequestSeq && getRepoCacheKey() === repoKey;

  setStatus(t("fetching", { repo: parsed.owner + "/" + parsed.repo, branch }));
  try {
    const { files, source } = await fetchRepoTree(parsed.owner, parsed.repo, branch);
    if (!isCurrentRequest()) return;

    const dynamicCats = groupFilesByCategory(files);
    renderDynamicUi(document.getElementById("searchFile")?.value || "", dynamicCats);
    if (repoKey) safeSetItem(repoKey, JSON.stringify(dynamicCats));
    safeSetItem(TREE_CACHE_KEY, JSON.stringify(dynamicCats));
    setSourceBadge(source);
    const via = { cdn: t("viaCdn"), ungh: t("viaUngh"), api: "GitHub API" }[source] || source;
    setStatus(t("fetchSuccess", { n: files.length, via }), "success");
  } catch (err) {
    if (isCurrentRequest()) setStatus(t("fetchFailed", { err: err.message }), "error");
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

  const tokenSessionChk = document.getElementById("cfgTokenSession");
  if (tokenSessionChk) {
    tokenSessionChk.checked = isTokenSessionMode();
    tokenSessionChk.addEventListener("change", () => {
      const current = loadConfig();
      localStorage.setItem(TOKEN_SESSION_KEY, tokenSessionChk.checked ? "1" : "0");
      saveConfig(current);
    });
  }

  function updatePengirimanSummary() {
    const sumEl = document.getElementById("pengirimanSummary");
    if (!sumEl) return;
    const on = [];
    if (document.getElementById("chkAutoSend")?.checked) on.push("Auto-Send");
    if (document.getElementById("chkAutoClose")?.checked) on.push("Auto-Close");
    if (document.getElementById("chkCompact")?.checked) on.push("Compact");
    sumEl.textContent = on.length ? on.join(" · ") : "manual";
  }
  updatePengirimanSummary();
  const langSel = document.getElementById("cfgLang");
  if (langSel) {
    langSel.value = getLang();
    langSel.addEventListener("change", () => {
      try { localStorage.setItem(LANG_KEY, langSel.value); } catch {}
      location.reload();
    });
  }
  applyI18n();

  [
    ["chkAutoSend", "navitune_auto_send"],
    ["chkAutoClose", "navitune_auto_close"],
    ["chkCompact", "navitune_compact"]
  ].forEach(([id, storeKey]) => {
    const chk = document.getElementById(id);
    if (!chk) return;
    chk.checked = localStorage.getItem(storeKey) === "1";
    chk.addEventListener("change", () => { localStorage.setItem(storeKey, chk.checked ? "1" : "0"); updatePengirimanSummary(); });
  });
  updatePengirimanSummary();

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
    clearSessionToken();

    Object.entries(fields).forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) el.value = fresh[key] || "";
    });

    const searchEl = document.getElementById("searchFile");
    if (searchEl) searchEl.value = "";
    renderDynamicUi("");
    if (Object.keys(getActiveCategories()).length > 0) setSourceBadge("cache");

    setStatus(t("resetDone"));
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
      setStatus(t("repoDetectedFetch"));
    }
  })();
}

initExtension();
