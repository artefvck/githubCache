function setStatus(text, kind = "info") {
  const st = document.getElementById("status");
  if (!st) return;
  st.textContent = text;
  st.classList?.remove("st-success", "st-error");
  if (kind === "success" || kind === "error") st.classList?.add("st-" + kind);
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
      "Batch Parts (" + totalChunks + ") & Categories (" + entries.length + ")";
  }

  if (batchGrid) {
    const fragment = document.createDocumentFragment();
    if (allFiles.length === 0) {
      const empty = document.createElement("div");
      empty.setAttribute(
        "style",
        "grid-column:span 2;font-size:11px;color:#a1a1aa;padding:4px 0;"
      );
      empty.innerHTML = "Klik <b>Fetch Struktur</b> di Konfigurasi untuk memuat Part &amp; Kategori.";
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
    b1.textContent = "Konfigurasi";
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
