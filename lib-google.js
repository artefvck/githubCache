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
