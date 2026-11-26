function applyCache(text) {
  if (!text) return;
  const el = document.querySelector(
    'textarea[name="q"], textarea[aria-label], [contenteditable="true"][role="textbox"]'
  );
  if (!el) return;

  const current = el.value !== undefined ? el.value : el.textContent;
  if (current === text || el.dataset.lastSynced === text) return;

  el.focus();
  if (el.value !== undefined) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    el.textContent = text;
    el.dispatchEvent(
      new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" })
    );
  }
  el.dataset.lastSynced = text;
}

let cachedText = "";
chrome.storage.local.get("githubCache", ({ githubCache }) => {
  if (githubCache) {
    cachedText = githubCache;
    applyCache(cachedText);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "githubCache" in changes) {
    cachedText = changes.githubCache.newValue || "";
    if (cachedText) applyCache(cachedText);
  }
});

let observerTimer = null;
new MutationObserver(() => {
  if (!cachedText || observerTimer) return;
  observerTimer = setTimeout(() => {
    observerTimer = null;
    applyCache(cachedText);
  }, 250);
}).observe(document.documentElement, { childList: true, subtree: true });
