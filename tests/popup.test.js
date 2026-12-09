const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const popupSource = ["locale/en.js", "locale/id.js", "lib-config.js", "lib-fetch.js", "lib-google.js", "lib-render.js", "popup.js"]
  .map((f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8"))
  .join("\n")
  .replace(/\ninitExtension\(\);\s*$/, "\n");

const TREE_CACHE_KEY = "ext_dynamic_categories";
const CFG_KEY = "ext_repo_config";

function makeLocalStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    key(index) { return [...data.keys()][index] ?? null; },
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(String(key), String(value)); },
    removeItem(key) { data.delete(key); },
    clear() { data.clear(); },
    dump() { return Object.fromEntries(data); }
  };
}

class FakeNode {
  constructor(tagName, isFragment = false) {
    this.tagName = tagName;
    this.isFragment = isFragment;
    this.children = [];
    this.attributes = {};
    this.className = "";
    this.title = "";
    this.innerHTML = "";
    this.onclick = null;
    this._textContent = "";
  }

  set textContent(value) {
    this._textContent = String(value);
    this.children = [];
  }

  get textContent() {
    return this._textContent;
  }

  appendChild(child) {
    if (child?.isFragment) {
      this.children.push(...child.children);
      child.children = [];
    } else {
      this.children.push(child);
    }
    return child;
  }

  append(...values) {
    this.children.push(...values);
  }

  replaceChildren(...nodes) {
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}

function findByClass(node, className, results = []) {
  if (typeof node === "string" || !node) return results;
  if (node.className === className) results.push(node);
  for (const child of node.children || []) findByClass(child, className, results);
  return results;
}
function nodeText(node) {
  if (typeof node === "string") return node;
  if (!node) return "";
  return (node.textContent || "") + (node.children || []).map(nodeText).join("");
}

function makeDocument() {
  const elements = new Map();
  const document = {
    createElement(tagName) { return new FakeNode(tagName); },
    createDocumentFragment() { return new FakeNode("#fragment", true); },
    getElementById(id) { return elements.get(id) || null; },
    register(id, node) { elements.set(id, node); return node; }
  };
  return document;
}

function makeRenderDocument() {
  const document = makeDocument();
  document.register("fileList", new FakeNode("div"));
  document.register("batchGrid", new FakeNode("div"));
  document.register("catGrid", new FakeNode("div"));
  document.register("partsSummary", new FakeNode("div"));
  return document;
}

function makeContext(overrides = {}) {
  const document = overrides.document || makeDocument();
  const context = {
    console,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    JSON,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    AggregateError,
    Error,
    RegExp,
    Math,
    localStorage: makeLocalStorage(),
    document,
    window: {},
    navigator: {},
    chrome: {},
    fetch: async () => { throw new Error("network disabled in tests"); },
    ...overrides
  };
  vm.createContext(context);
  vm.runInContext(popupSource, context);
  return context;
}

function renderCtx(document = makeRenderDocument()) {
  return makeContext({ document });
}

function sampleCategories() {
  return {
    root: { label: "root (4)", files: ["README.md", "File.JS", "file001.js", "x.txt"] },
    app: { label: "app (3)", files: ["app/Main.ts", "app/file002.js", "app/x.txt"] },
    src: { label: "src (1)", files: ["src/file003.js"] }
  };
}

function fileNames(document) {
  return findByClass(document.getElementById("fileList"), "file-item").map((node) => node.textContent);
}

function headerNames(document) {
  return findByClass(document.getElementById("fileList"), "cat-header").map((node) => node.textContent);
}

test("renderFileList preserves original filtering semantics", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  ctx.getActiveCategories = () => sampleCategories();

  ctx.renderDynamicUi("");
  const allFiles = fileNames(document);
  assert.equal(allFiles.length, 8);
  assert.deepEqual(headerNames(document), ["root (4)", "app (3)", "src (1)"]);
  assert.ok(allFiles.includes("File.JS"));
  assert.ok(allFiles.includes("app/file002.js"));

  ctx.renderFileList("FILE");
  assert.deepEqual(fileNames(document), ["File.JS", "file001.js", "app/file002.js", "src/file003.js"]);
  assert.deepEqual(headerNames(document), ["root (2)", "app (1)", "src (1)"]);

  ctx.renderFileList("FILE".toLowerCase());
  assert.ok(fileNames(document).includes("File.JS"));

  ctx.renderFileList("no-such-file");
  assert.deepEqual(fileNames(document), []);
  assert.match(document.getElementById("fileList").children[0].textContent, /no-such-file/);
});

test("no-match rendering does not inject HTML", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  ctx.getActiveCategories = () => sampleCategories();
  ctx.renderDynamicUi("");
  ctx.renderFileList("<img src=x onerror=alert(1)>");
  const children = document.getElementById("fileList").children;
  assert.equal(children.length, 1);
  assert.equal(children[0].tagName, "div");
  assert.equal(children[0].innerHTML, "");
  assert.match(children[0].textContent, /<img src=x onerror=alert\(1\)>/);
});

test("empty repo renders explicit empty state", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  ctx.getActiveCategories = () => ({});
  ctx.renderDynamicUi("");
  assert.deepEqual(fileNames(document), []);
  assert.equal(document.getElementById("partsSummary").textContent, "Batch Parts (0) & Categories (0)");
  const emptyText = nodeText(document.getElementById("fileList"));
  assert.match(emptyText, /Belum ada struktur proyek/);
  assert.match(emptyText, /Fetch Struktur Proyek/);
});

test("search rendering leaves Part and Category grids untouched", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  ctx.getActiveCategories = () => sampleCategories();
  ctx.renderDynamicUi("");

  const batchGrid = document.getElementById("batchGrid");
  const catGrid = document.getElementById("catGrid");
  const batchBefore = [...batchGrid.children];
  const categoriesBefore = [...catGrid.children];
  const partsSummaryBefore = document.getElementById("partsSummary").textContent;

  ctx.renderFileList("f");
  assert.deepEqual(batchGrid.children, batchBefore);
  assert.deepEqual(catGrid.children, categoriesBefore);
  assert.equal(document.getElementById("partsSummary").textContent, partsSummaryBefore);
});

test("Part and Category grids expose current batches + categories", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  ctx.getActiveCategories = () => sampleCategories();
  ctx.renderDynamicUi("");

  const batchGrid = document.getElementById("batchGrid");
  assert.equal(batchGrid.children.length, 1);
  assert.match(batchGrid.children[0].textContent, /^Part 1\/1 \(1–8\)$/);

  const catGrid = document.getElementById("catGrid");
  const categoryLabels = catGrid.children.map((node) => node.textContent);
  assert.deepEqual(categoryLabels, ["root (4)", "app (3)", "src (1)"]);
});

test("render cache rebuilds when active categories change", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  let active = { root: { label: "root (1)", files: ["one.js"] } };
  ctx.getActiveCategories = () => active;
  ctx.renderDynamicUi("");
  assert.deepEqual(fileNames(document), ["one.js"]);

  active = { root: { label: "root (1)", files: ["two.js"] } };
  ctx.renderDynamicUi("");
  assert.deepEqual(fileNames(document), ["two.js"]);
});

test("fetchRepoTree prefers jsDelivr even when ungh answers first (stale cache wins races)", async () => {
  const ctx = makeContext();
  let unghCalled = 0;
  ctx.fetchTreeFromCdn = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return ["from-cdn.js"];
  };
  ctx.fetchTreeFromUngh = async () => { unghCalled++; return ["from-ungh.js"]; };
  ctx.fetchTreeFromApi = async () => ["from-api.js"];

  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(result.source, "cdn");
  assert.deepEqual(Array.from(result.files), ["from-cdn.js"]);
  assert.equal(unghCalled, 0);
});

test("fetchRepoTree uses GitHub API first when a token is configured", async () => {
  const ctx = makeContext();
  ctx.localStorage.setItem(CFG_KEY, JSON.stringify({
    REPO_URL: "https://github.com/o/r",
    BRANCH: "main",
    TOKEN: "test-token"
  }));
  let cdnCalled = 0;
  let unghCalled = 0;
  ctx.fetchTreeFromApi = async () => ["from-api.js"];
  ctx.fetchTreeFromCdn = async () => { cdnCalled++; return ["from-cdn.js"]; };
  ctx.fetchTreeFromUngh = async () => { unghCalled++; return ["from-ungh.js"]; };

  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(result.source, "api");
  assert.deepEqual(Array.from(result.files), ["from-api.js"]);
  assert.equal(cdnCalled, 0);
  assert.equal(unghCalled, 0);
});

test("fetchRepoTree falls back to jsDelivr when the token API call fails", async () => {
  const ctx = makeContext();
  ctx.localStorage.setItem(CFG_KEY, JSON.stringify({
    REPO_URL: "https://github.com/o/r",
    BRANCH: "main",
    TOKEN: "test-token"
  }));
  ctx.fetchTreeFromApi = async () => { throw new Error("api down"); };
  ctx.fetchTreeFromCdn = async () => ["from-cdn.js"];
  ctx.fetchTreeFromUngh = async () => ["from-ungh.js"];

  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(result.source, "cdn");
  assert.deepEqual(Array.from(result.files), ["from-cdn.js"]);
});


test("fetchRepoTree uses GitHub API only after both free sources fail", async () => {
  const ctx = makeContext();
  let apiCalled = 0;
  ctx.fetchTreeFromCdn = async () => { throw new Error("cdn down"); };
  ctx.fetchTreeFromUngh = async () => { throw new Error("ungh down"); };
  ctx.fetchTreeFromApi = async () => {
    apiCalled++;
    return [".hidden", "image.png", "api.js", "api.js", "dir/ok.js"];
  };

  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(apiCalled, 1);
  assert.equal(result.source, "api");
  assert.deepEqual(Array.from(result.files), ["api.js", "dir/ok.js"]);
});

test("fetchRepoTree reports all source errors when everything fails", async () => {
  const ctx = makeContext();
  ctx.fetchTreeFromCdn = async () => { throw new Error("cdn down"); };
  ctx.fetchTreeFromUngh = async () => { throw new Error("ungh down"); };
  ctx.fetchTreeFromApi = async () => { throw new Error("api down"); };
  await assert.rejects(() => ctx.fetchRepoTree("o", "r", "main"), /cdn down \| ungh down \| api down/);
});

function setRepo(ctx, owner, repo, branch = "main") {
  ctx.localStorage.setItem(CFG_KEY, JSON.stringify({
    REPO_URL: `https://github.com/${owner}/${repo}`,
    BRANCH: branch
  }));
}

function repoCacheKey(owner, repo, branch = "main") {
  return `${TREE_CACHE_KEY}:${owner}/${repo}@${branch}`;
}

function makeFetchProjectCtx() {
  const ctx = makeContext({ document: makeDocument() });
  ctx.renderDynamicUi = () => {};
  ctx.setSourceBadge = () => {};
  return ctx;
}

test("fetchProjectStructure writes rendered + legacy caches for current repo", async () => {
  const ctx = makeFetchProjectCtx();
  setRepo(ctx, "o", "r", "main");
  ctx.fetchRepoTree = async () => ({ files: ["README.md", "app/main.js"], source: "cdn" });

  await ctx.fetchProjectStructure();
  const rendered = { root: { label: "root (1)", files: ["README.md"] }, app: { label: "app (1)", files: ["app/main.js"] } };
  assert.deepEqual(JSON.parse(ctx.localStorage.getItem(repoCacheKey("o", "r"))), rendered);
  assert.deepEqual(JSON.parse(ctx.localStorage.getItem(TREE_CACHE_KEY)), rendered);
});

test("fetchProjectStructure drops stale older request after newer request", async () => {
  const ctx = makeFetchProjectCtx();
  const pending = [];

  ctx.fetchRepoTree = () => new Promise((resolve) => pending.push(resolve));
  setRepo(ctx, "a", "a");
  const pA = ctx.fetchProjectStructure();
  setRepo(ctx, "b", "b");
  const pB = ctx.fetchProjectStructure();

  pending[1]({ files: ["b.js"], source: "cdn" });
  await pB;
  pending[0]({ files: ["a.js"], source: "cdn" });
  await pA;

  const keys = Object.keys(ctx.localStorage.dump()).filter((key) => key.startsWith(TREE_CACHE_KEY));
  assert.ok(keys.includes(repoCacheKey("b", "b")));
  assert.ok(!keys.includes(repoCacheKey("a", "a")));
  const legacy = JSON.parse(ctx.localStorage.getItem(TREE_CACHE_KEY));
  assert.deepEqual(legacy.root.files, ["b.js"]);
});

test("fetchProjectStructure drops result when repo/branch changed without newer fetch", async () => {
  const ctx = makeFetchProjectCtx();
  let resolveFetch;
  ctx.fetchRepoTree = () => new Promise((resolve) => { resolveFetch = resolve; });

  setRepo(ctx, "a", "a", "main");
  const pending = ctx.fetchProjectStructure();
  setRepo(ctx, "a", "a", "dev");
  resolveFetch({ files: ["a.js"], source: "cdn" });
  await pending;

  const keys = Object.keys(ctx.localStorage.dump()).filter((key) => key.startsWith(TREE_CACHE_KEY));
  assert.deepEqual(keys, []);
});

test("fetchProjectStructure failed fetch does not replace existing cache", async () => {
  const ctx = makeFetchProjectCtx();
  setRepo(ctx, "o", "r");
  const existing = { root: { label: "root (1)", files: ["old.js"] } };
  ctx.localStorage.setItem(repoCacheKey("o", "r"), JSON.stringify(existing));
  ctx.localStorage.setItem(TREE_CACHE_KEY, JSON.stringify(existing));
  ctx.fetchRepoTree = async () => { throw new Error("boom"); };

  await ctx.fetchProjectStructure();
  assert.deepEqual(JSON.parse(ctx.localStorage.getItem(repoCacheKey("o", "r"))), existing);
  assert.deepEqual(JSON.parse(ctx.localStorage.getItem(TREE_CACHE_KEY)), existing);
});

test("fetchRequestSeq invalidation drops in-flight Fetch (Reset Default uses this)", async () => {
  const ctx = makeFetchProjectCtx();
  let resolveFetch;
  ctx.fetchRepoTree = () => new Promise((resolve) => { resolveFetch = resolve; });
  setRepo(ctx, "o", "r");
  const pending = ctx.fetchProjectStructure();

  vm.runInContext("fetchRequestSeq++;", ctx); // what Reset Default does before restoring repo config
  setRepo(ctx, "o", "r");
  resolveFetch({ files: ["stale.js"], source: "cdn" });
  await pending;

  const keys = Object.keys(ctx.localStorage.dump()).filter((key) => key.startsWith(TREE_CACHE_KEY));
  assert.deepEqual(keys, []);
});

test("getActiveCategories uses per-repo cache, legacy cache, and repo-less fallback", () => {
  const ctx = makeContext();
  const rendered = { root: { label: "root (1)", files: ["a.js"] } };
  ctx.localStorage.setItem(repoCacheKey("o", "r"), JSON.stringify(rendered));
  setRepo(ctx, "o", "r");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.getActiveCategories())), rendered);

  ctx.localStorage.clear();
  ctx.localStorage.setItem(repoCacheKey("o", "r"), JSON.stringify(rendered));
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.getActiveCategories())), rendered);

  ctx.localStorage.clear();
  ctx.localStorage.setItem(TREE_CACHE_KEY, JSON.stringify(rendered));
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.getActiveCategories())), rendered);
});

// --- Fixes #1/#2: Google-tab targeting + honest inserted/sent reporting ---

test("getGoogleTabs returns [] when no Google tab is open (#1)", async () => {
  const ctx = makeContext({ chrome: { tabs: { query: async () => [{ id: 1, url: "https://example.com/", active: true }] } } });
  assert.equal((await ctx.getGoogleTabs()).length, 0);
});

test("getGoogleTabs prefers AI-mode www.google.com tab (#2)", async () => {
  const tabs = [
    { id: 1, url: "https://google.com/", active: true },
    { id: 2, url: "https://www.google.com/search?q=x&udm=50", active: false }
  ];
  const ctx = makeContext({ chrome: { tabs: { query: async () => tabs } } });
  const result = await ctx.getGoogleTabs();
  assert.equal(result[0].id, 2);
});

test("syncToGoogleTab never injects when no Google tab exists (#1)", async () => {
  let calls = 0;
  const ctx = makeContext({
    chrome: {
      tabs: { query: async () => [{ id: 9, url: "https://example.com/", active: true }] },
      scripting: { executeScript: async () => { calls++; return [{ result: { inserted: true, sent: true } }]; } }
    }
  });
  const never = await ctx.syncToGoogleTab("payload", true);
  assert.equal(never.inserted, false);
  assert.equal(never.sent, false);
  assert.equal(calls, 0);
});

test("syncToGoogleTab reports inserted vs sent separately (#2)", async () => {
  const mk = (result) => makeContext({
    chrome: {
      tabs: { query: async () => [{ id: 3, url: "https://www.google.com/", active: true }] },
      scripting: { executeScript: async () => [{ result }] }
    }
  });
  const first = await mk({ inserted: true, sent: true }).syncToGoogleTab("p", true);
  assert.equal(first.inserted, true);
  assert.equal(first.sent, true);
  const second = await mk({ inserted: true, sent: false }).syncToGoogleTab("p", true);
  assert.equal(second.inserted, true);
  assert.equal(second.sent, false);
  const third = await mk(false).syncToGoogleTab("p", true);
  assert.equal(third.inserted, false);
  assert.equal(third.sent, false);
});

function makeInjectorContext({ withSendButton }) {
  const HTMLTextAreaElement = class {};
  const textarea = new HTMLTextAreaElement();
  let sendClicked = false;
  Object.assign(textarea, {
    value: "", selectionStart: 0, selectionEnd: 0,
    focus() {}, click() {}, dispatchEvent() { return true; }, closest() { return null; },
    getBoundingClientRect() { return { width: 200, height: 40, left: 0, top: 0, right: 200 }; }
  });
  const sendBtn = {
    disabled: false,
    getAttribute() { return null; },
    focus() {}, dispatchEvent() { return true; },
    click() { sendClicked = true; },
    getBoundingClientRect() { return { width: 50, height: 30, left: 180, top: 0, right: 230 }; }
  };
  const selectAll = (sel) => {
    if (sel === 'textarea[name="q"]') return [textarea];
    if (withSendButton && sel.includes("aria-label*='Send'")) return [sendBtn];
    return [];
  };
  const EventStub = class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };
  const ctx = makeContext({
    document: { body: { querySelectorAll: selectAll }, querySelector: () => null, querySelectorAll: selectAll },
    window: { getComputedStyle: () => ({ display: "block", visibility: "visible" }) },
    location: { hostname: "www.google.com", search: "" },
    HTMLTextAreaElement,
    InputEvent: EventStub, Event: EventStub, PointerEvent: EventStub, MouseEvent: EventStub, KeyboardEvent: EventStub,
    chrome: {
      tabs: { query: async () => [{ id: 5, url: "https://www.google.com/", active: true }] },
      scripting: { executeScript: async (opts) => [{ result: await opts.func(...opts.args) }] }
    }
  });
  return { ctx, textarea, sendClicked: () => sendClicked };
}

test("injector inserts via hostname-detected AI page and reports sent=true (#2)", async () => {
  const { ctx, textarea, sendClicked } = makeInjectorContext({ withSendButton: true });
  const result = await ctx.syncToGoogleTab("hello", true);
  assert.equal(result.inserted, true);
  assert.equal(result.sent, true);
  assert.equal(sendClicked(), true);
  assert.equal(textarea.value, "hello");
});

test("injector reports sent=false when no send button or form exists (#2)", async () => {
  const { ctx, textarea } = makeInjectorContext({ withSendButton: false });
  const result = await ctx.syncToGoogleTab("hello", true);
  assert.equal(result.inserted, true);
  assert.equal(result.sent, false);
  assert.equal(textarea.value, "hello");
});

test("dispatchPayload distinguishes Terkirim / inserted-only / clipboard (#2)", async () => {
  const run = async (result) => {
    const document = makeDocument();
    const status = document.register("status", new FakeNode("div"));
    const autoSend = document.register("chkAutoSend", new FakeNode("input"));
    autoSend.checked = true;
    const autoClose = document.register("chkAutoClose", new FakeNode("input"));
    autoClose.checked = false;
    document.register("chkCompact", new FakeNode("input"));
    let copied = null;
    const ctx = makeContext({
      document,
      navigator: { clipboard: { writeText: async (t) => { copied = t; } } },
      chrome: {
        tabs: { query: async () => [{ id: 4, url: "https://www.google.com/", active: true }] },
        scripting: { executeScript: async () => [{ result }] }
      }
    });
    await ctx.dispatchPayload("payload", "MyTitle");
    return { status: status.textContent, copied };
  };
  assert.equal((await run({ inserted: true, sent: true })).status, "Terkirim: MyTitle");
  assert.match((await run({ inserted: true, sent: false })).status, /^Disisipkan ke tab Google, belum terkirim/);
  const clip = await run(false);
  assert.equal(clip.status, "Disalin ke clipboard: MyTitle");
  assert.equal(clip.copied, "payload");
});

// --- Fix #3: quota-safe caching ---

test("fetchProjectStructure renders even when cache write exceeds quota (#3)", async () => {
  const document = makeRenderDocument();
  const status = document.register("status", new FakeNode("div"));
  const ctx = makeContext({ document });
  setRepo(ctx, "o", "r");
  ctx.fetchRepoTree = async () => ({ files: ["README.md", "app/main.js"], source: "cdn" });
  const originalSetItem = ctx.localStorage.setItem.bind(ctx.localStorage);
  ctx.localStorage.setItem = (k, v) => { if (k.startsWith(TREE_CACHE_KEY)) throw new Error("QuotaExceededError"); originalSetItem(k, v); };
  await ctx.fetchProjectStructure();
  assert.deepEqual(fileNames(document).slice().sort(), ["README.md", "app/main.js"]);
  assert.match(status.textContent, /^Sukses memuat 2 file/);
});

test("safeSetItem evicts other repos caches on quota error, keeps same repo (#3)", async () => {
  const ctx = makeFetchProjectCtx();
  setRepo(ctx, "o", "r");
  ctx.localStorage.setItem(repoCacheKey("old", "repo"), JSON.stringify({ root: { label: "x (1)", files: ["old.js"] } }));
  ctx.localStorage.setItem("ext_tree_etag:old/repo@main", "\"etag-old\"");
  ctx.localStorage.setItem("ext_tree_etag:o/r@main", "\"etag-current\"");
  const originalSetItem = ctx.localStorage.setItem.bind(ctx.localStorage);
  ctx.localStorage.setItem = (k, v) => {
    if (k === repoCacheKey("o", "r") && ctx.localStorage.getItem(repoCacheKey("old", "repo"))) throw new Error("QuotaExceededError");
    originalSetItem(k, v);
  };
  ctx.fetchRepoTree = async () => ({ files: ["new.js"], source: "cdn" });
  await ctx.fetchProjectStructure();
  assert.equal(ctx.localStorage.getItem(repoCacheKey("old", "repo")), null);
  assert.equal(ctx.localStorage.getItem("ext_tree_etag:old/repo@main"), null);
  assert.equal(ctx.localStorage.getItem("ext_tree_etag:o/r@main"), "\"etag-current\"");
  assert.ok(ctx.localStorage.getItem(repoCacheKey("o", "r")));
  assert.ok(ctx.localStorage.getItem(TREE_CACHE_KEY));
});

test("Reset purges per-repo/etag/paths caches, keeps repo config (#3)", async () => {
  const document = makeDocument();
  const handlers = {};
  const btn = document.register("btnResetCfg", new FakeNode("button"));
  btn.addEventListener = (ev, fn) => { handlers[ev] = fn; };
  document.register("status", new FakeNode("div"));
  const ctx = makeContext({ document, chrome: { tabs: { query: async () => [] } } });
  setRepo(ctx, "o", "r");
  ctx.localStorage.setItem(TREE_CACHE_KEY, "{}");
  ctx.localStorage.setItem(repoCacheKey("o", "r"), "{}");
  ctx.localStorage.setItem("ext_tree_etag:o/r@main", "\"e\"");
  ctx.localStorage.setItem("ext_tree_paths:o/r@main", "[]");
  ctx.initExtension();
  handlers.click();
  assert.equal(ctx.localStorage.getItem(TREE_CACHE_KEY), null);
  assert.equal(ctx.localStorage.getItem(repoCacheKey("o", "r")), null);
  assert.equal(ctx.localStorage.getItem("ext_tree_etag:o/r@main"), null);
  assert.equal(ctx.localStorage.getItem("ext_tree_paths:o/r@main"), null);
  const cfg = JSON.parse(ctx.localStorage.getItem(CFG_KEY));
  assert.equal(cfg.REPO_URL, "https://github.com/o/r");
  assert.equal(cfg.TOKEN, "");
});

// --- Round 2: findings #4/#5/#6/#8/#12 ---

test("normalizeTreePaths keeps .github workflows, drops other dot-segments (#12)", () => {
  const ctx = makeContext();
  const out = ctx.normalizeTreePaths([".github/workflows/ci.yml", ".env", "src/.env.local", ".git/config", "src/main.js", ".gitignore"]);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), [".github/workflows/ci.yml", "src/main.js"]);
});

test("detectDefaultBranch falls back to GitHub API default_branch (#12)", async () => {
  const ctx = makeContext();
  const seen = [];
  ctx.fetch = async (url) => {
    seen.push(String(url));
    if (String(url).includes("ungh.cc")) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, json: async () => ({ default_branch: "dev" }) };
  };
  assert.equal(await ctx.detectDefaultBranch("o", "r"), "dev");
  assert.ok(seen.some((u) => u.includes("api.github.com/repos/o/r")));
});

test("detectDefaultBranch short-circuits on ungh success (#12)", async () => {
  const ctx = makeContext();
  let calls = 0;
  ctx.fetch = async () => { calls++; return { ok: true, json: async () => ({ repo: { defaultBranch: "main" } }) }; };
  assert.equal(await ctx.detectDefaultBranch("o", "r"), "main");
  assert.equal(calls, 1);
});

test("autoDetect resolves slash branch from blob URL (#6)", async () => {
  const ctx = makeContext({
    chrome: { tabs: { query: async () => [{ id: 1, url: "https://github.com/o/r/blob/feature/x/src/main.js", active: true }] } }
  });
  ctx.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/branches/feature%2Fx%2Fsrc%2Fmain.js")) return { ok: false, status: 404, json: async () => ({}) };
    if (u.includes("/branches/feature%2Fx%2Fsrc")) return { ok: false, status: 404, json: async () => ({}) };
    if (u.includes("/branches/feature%2Fx")) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const res = await ctx.autoDetectFromActiveTab(true);
  assert.equal(res.detected, true);
  assert.equal(ctx.loadConfig().BRANCH, "feature/x");
});

test("autoDetect falls back to first segment when no branch candidate exists (#6)", async () => {
  const ctx = makeContext({
    chrome: { tabs: { query: async () => [{ id: 1, url: "https://github.com/o/r/tree/feature/x", active: true }] } }
  });
  ctx.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await ctx.autoDetectFromActiveTab(true);
  assert.equal(ctx.loadConfig().BRANCH, "feature");
});

test("renderFileList caps DOM rows and shows a notice (#4)", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  const files = Array.from({ length: 600 }, (_, i) => `f${i}.js`);
  ctx.getActiveCategories = () => ({ root: { label: `root (${files.length})`, files } });
  ctx.renderFileList("");
  assert.equal(fileNames(document).length, 500);
  assert.match(nodeText(document.getElementById("fileList")), /dari 600 file/);
});

test("renderStaticGrids caps Part buttons and shows a notice (#4)", () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  const files = Array.from({ length: 3000 }, (_, i) => `dir/f${i}.js`);
  ctx.getActiveCategories = () => ({ dir: { label: "dir (3000)", files } });
  ctx.renderStaticGrids();
  assert.equal(findByClass(document.getElementById("batchGrid"), "primary").length, 250);
  assert.match(nodeText(document.getElementById("batchGrid")), /dari 300 part/);
});

test("category button sends files in chunks of 10 (#5)", async () => {
  const document = makeRenderDocument();
  const ctx = renderCtx(document);
  const files = Array.from({ length: 25 }, (_, i) => `big/f${i}.js`);
  ctx.getActiveCategories = () => ({ big: { label: "big (25)", files } });
  const sent = [];
  ctx.sendFiles = async (f, title) => { sent.push({ n: f.length, title }); };
  ctx.renderStaticGrids();
  const btn = document.getElementById("catGrid").children[0];
  await btn.onclick();
  assert.deepEqual(sent, [
    { n: 10, title: "big 1/3" },
    { n: 10, title: "big 2/3" },
    { n: 5, title: "big 3/3" }
  ]);
});

test("search input debounces re-render (#4)", async () => {
  const document = makeRenderDocument();
  const handlers = {};
  const search = document.register("searchFile", new FakeNode("input"));
  search.value = "";
  search.addEventListener = (ev, fn) => { handlers[ev] = fn; };
  const clearBtn = document.register("btnClearSearch", new FakeNode("button"));
  clearBtn.addEventListener = (ev, fn) => { handlers["clear:" + ev] = fn; };
  const ctx = makeContext({ document, chrome: { tabs: { query: async () => [] } } });
  setRepo(ctx, "o", "r");
  ctx.localStorage.setItem(repoCacheKey("o", "r"), JSON.stringify({ root: { label: "root (2)", files: ["a.js", "b.js"] } }));
  ctx.initExtension();
  assert.equal(fileNames(document).length, 2);
  search.value = "zzz";
  handlers.input();
  assert.equal(fileNames(document).length, 2);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(fileNames(document).length, 0);
  assert.match(nodeText(document.getElementById("fileList")), /Tidak ada file cocok/);
});

test("injector appends to existing contenteditable draft instead of replacing it (#8)", async () => {
  const el = {
    textContent: "draft", innerText: "draft",
    focus() {}, click() {}, dispatchEvent() { return true; }, closest() { return null; },
    getBoundingClientRect() { return { width: 200, height: 40, left: 0, top: 0, right: 200 }; }
  };
  const calls = [];
  const selectAll = (sel) => (sel === 'div[contenteditable="true"][role="textbox"]' ? [el] : []);
  const EventStub = class { constructor(type, opts) { this.type = type; Object.assign(this, opts); } };
  const ctx = makeContext({
    document: {
      body: { querySelectorAll: selectAll },
      querySelector: () => null,
      querySelectorAll: selectAll,
      createRange: () => ({ selectNodeContents() {} }),
      execCommand(cmd, _ui, value) { calls.push([cmd, value]); if (cmd === "insertText") el.textContent += value; return true; }
    },
    window: {
      getComputedStyle: () => ({ display: "block", visibility: "visible" }),
      getSelection: () => ({ removeAllRanges() {}, addRange() {}, collapseToEnd() {} })
    },
    location: { hostname: "www.google.com", search: "" },
    HTMLTextAreaElement: class {},
    InputEvent: EventStub, Event: EventStub, PointerEvent: EventStub, MouseEvent: EventStub, KeyboardEvent: EventStub,
    chrome: {
      tabs: { query: async () => [{ id: 6, url: "https://www.google.com/", active: true }] },
      scripting: { executeScript: async (opts) => [{ result: await opts.func(...opts.args) }] }
    }
  });
  const result = await ctx.syncToGoogleTab("hello", false);
  assert.equal(result.inserted, true);
  assert.equal(el.textContent, "draft\n\nhello");
  assert.deepEqual(calls, [["insertText", "\n\nhello"]]);
});

test("session-only token mode does not persist TOKEN to localStorage (#7)", () => {
  const ctx = makeContext();
  ctx.localStorage.setItem("ext_token_session_mode", "1");
  const cfg = ctx.loadConfig();
  cfg.TOKEN = "secret-token";
  ctx.saveConfig(cfg);
  const stored = JSON.parse(ctx.localStorage.getItem(CFG_KEY));
  assert.equal(stored.TOKEN, "");
  assert.equal(ctx.loadConfig().TOKEN, "secret-token");
});

test("persistent mode (default) stores TOKEN in localStorage (#7)", () => {
  const ctx = makeContext();
  const cfg = ctx.loadConfig();
  cfg.TOKEN = "stored-token";
  ctx.saveConfig(cfg);
  assert.equal(JSON.parse(ctx.localStorage.getItem(CFG_KEY)).TOKEN, "stored-token");
  assert.equal(ctx.loadConfig().TOKEN, "stored-token");
});

test("turning session mode off persists the session token (#7)", async () => {
  const document = makeDocument();
  const handlers = {};
  const chk = document.register("cfgTokenSession", new FakeNode("input"));
  chk.checked = true;
  chk.addEventListener = (ev, fn) => { handlers[ev] = fn; };
  const ctx = makeContext({ document, chrome: { tabs: { query: async () => [] } } });
  ctx.localStorage.setItem("ext_token_session_mode", "1");
  const cfg = ctx.loadConfig();
  cfg.TOKEN = "secret-token";
  ctx.saveConfig(cfg);
  ctx.initExtension();
  chk.checked = false;
  handlers.change();
  assert.equal(JSON.parse(ctx.localStorage.getItem(CFG_KEY)).TOKEN, "secret-token");
  assert.equal(ctx.loadConfig().TOKEN, "secret-token");
});

test("Pengiriman dropdown summary reflects option toggles (#dropdown)", async () => {
  const document = makeDocument();
  const handlers = {};
  const summary = document.register("pengirimanSummary", new FakeNode("span"));
  const autoSend = document.register("chkAutoSend", new FakeNode("input"));
  autoSend.checked = false;
  autoSend.addEventListener = (ev, fn) => { handlers[ev] = fn; };
  const ctx = makeContext({ document, chrome: { tabs: { query: async () => [] } } });
  ctx.initExtension();
  assert.equal(summary.textContent, "manual");
  autoSend.checked = true;
  handlers.change();
  assert.equal(summary.textContent, "Auto-Send");
});

test("i18n defaults to id and honors stored en (#i18n)", () => {
  const ctx = makeContext();
  assert.equal(ctx.getLang(), "id");
  assert.equal(ctx.t("fetchStruct"), "Fetch Struktur");
  ctx.localStorage.setItem("ext_lang", "en");
  assert.equal(ctx.getLang(), "en");
  assert.equal(ctx.t("fetchStruct"), "Fetch Structure");
  assert.equal(ctx.t("fetchSuccess", { n: 3, via: "cdn" }), "Loaded 3 files (cdn).");
  vm.runInContext('I18N.en.__fallbackProbe = "English fallback";', ctx);
  ctx.localStorage.setItem("ext_lang", "id");
  assert.equal(ctx.t("__fallbackProbe"), "English fallback");
});
