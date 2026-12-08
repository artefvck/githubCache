const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const popupSource = fs
  .readFileSync(path.join(__dirname, "..", "popup.js"), "utf8")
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
  assert.equal(document.getElementById("partsSummary").textContent, "📦 Batch Parts (0) & Categories (0)");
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

test("fetchRepoTree races free sources, cancels loser, skips GitHub API on success", async () => {
  const ctx = makeContext();
  let apiCalled = 0;
  let loserCancelled = false;

  ctx.fetchTreeFromCdn = (owner, repo, ref, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        loserCancelled = true;
        reject(new Error("aborted"));
      }, { once: true });
    });
  ctx.fetchTreeFromUngh = async () => ["from-ungh.js"];
  ctx.fetchTreeFromApi = async () => { apiCalled++; return ["from-api.js"]; };

  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(result.source, "ungh");
  assert.deepEqual(Array.from(result.files), ["from-ungh.js"]);
  assert.equal(apiCalled, 0);
  assert.equal(loserCancelled, true);
});

test("fetchRepoTree picks earliest free source that succeeds", async () => {
  const ctx = makeContext();
  ctx.fetchTreeFromCdn = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return ["from-cdn.js"];
  };
  ctx.fetchTreeFromUngh = async () => ["from-ungh.js"];
  ctx.fetchTreeFromApi = async () => ["from-api.js"];
  const result = await ctx.fetchRepoTree("o", "r", "main");
  assert.equal(result.source, "ungh");
  assert.deepEqual(Array.from(result.files), ["from-ungh.js"]);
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
