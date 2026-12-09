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
  // no-store: never serve a tree listing from the browser HTTP cache; the
  // (manual) ETag/304 path in fetchTreeFromApi still validates freshness.
  return fetch(url, { cache: "no-store", ...options, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (externalSignal && onExternalAbort) externalSignal.removeEventListener("abort", onExternalAbort);
  });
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
  let apiTried = false;
  const tryApi = async () => {
    apiTried = true;
    const paths = await fetchTreeFromApi(owner, repo, ref);
    return { files: normalizeTreePaths(paths), source: "api" };
  };

  // With a token the GitHub API is authoritative and cheap (ETag/304, 5k req/h),
  // so README's token-primary promise holds. Without one it stays last (60 req/h/IP).
  if ((loadConfig().TOKEN || "").trim()) {
    try {
      return await tryApi();
    } catch (err) {
      errors.push(err?.message || String(err));
    }
  }

  // jsDelivr before ungh, sequentially: a stale edge cache answers fastest, so
  // racing picks stale ungh data over a slower fresh jsDelivr listing.
  try {
    const paths = await fetchTreeFromCdn(owner, repo, ref);
    return { files: normalizeTreePaths(paths), source: "cdn" };
  } catch (err) {
    errors.push(err?.message || String(err));
  }
  try {
    const paths = await fetchTreeFromUngh(owner, repo, ref);
    return { files: normalizeTreePaths(paths), source: "ungh" };
  } catch (err) {
    errors.push(err?.message || String(err));
  }
  if (!apiTried) {
    try {
      return await tryApi();
    } catch (err) {
      errors.push(err?.message || String(err));
    }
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
