// Real-browser smoke test: loads the built Chrome extension (build/chrome)
// in headless Chromium over raw CDP (no npm deps) and verifies the popup
// auto-detects a public repo, fetches its structure, and falls back to
// clipboard when no Google tab exists. Google-tab injection is covered by
// local manual/CDP runs (docs/smoke-checklist.md), not CI (geo/captcha flaky).
//
// Usage: ./build_chrome.sh && node tests/browser-smoke.mjs
// Binary resolution: $CHROME_BIN, else puppeteer cache, else system chromium.
// Set SMOKE_HEADED=1 to watch it run.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const extDir = path.join(rootDir, "build/chrome");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, msg) {
  console.log(`${cond ? "PASS" : "FAIL"} ${msg}`);
  if (!cond) failures++;
}

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const home = process.env.HOME || homedir();
  const roots = [
    path.join(home, ".cache/puppeteer/chrome"),
    path.join(home, ".cache/puppeteer/chrome-headless-shell"),
    path.join(home, ".omp/puppeteer/chrome"),
  ];
  for (const root of roots) {
    try {
      for (const v of readdirSync(root)) {
        for (const cand of [
          path.join(root, v, "chrome-linux64/chrome"),
          path.join(root, v, "chrome-headless-shell-linux64/chrome-headless-shell"),
          path.join(root, v, "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
          path.join(root, v, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
          path.join(root, v, "chrome-win64/chrome.exe"),
          path.join(root, v, "chrome-headless-shell-win64/chrome-headless-shell.exe"),
        ]) {
          if (existsSync(cand)) return cand;
        }
      }
    } catch {}
  }
  for (const cand of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "C:/Program Files/Google/Chrome/Application/chrome.exe"]) {
    if (existsSync(cand)) return cand;
  }
  return null;
}

const extId = (p) => {
  const h = createHash("sha256").update(p, process.platform === "win32" ? "utf16le" : "utf8").digest();
  let s = "";
  for (let i = 0; i < 16; i++) s += String.fromCharCode(97 + (h[i] >> 4)) + String.fromCharCode(97 + (h[i] & 15));
  return s;
};

const bin = findChrome();
if (!bin) { console.log("FAIL no Chromium binary found (set CHROME_BIN)"); process.exit(1); }
if (!existsSync(path.join(extDir, "manifest.json"))) { console.log("FAIL build/chrome missing; run ./build_chrome.sh first"); process.exit(1); }
console.log("chrome binary: " + bin);

const profile = mkdtempSync(path.join(tmpdir(), "ext-smoke-"));
const args = [
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  `--load-extension=${extDir}`,
  "--disable-dev-shm-usage",
  "--disable-features=DisableLoadExtensionCommandLineSwitch",
];
if (!process.env.SMOKE_HEADED) args.push("--headless=new");
args.push("about:blank");
const child = spawn(bin, args, { stdio: "ignore", detached: true });
child.unref();

let ws = null;
try {
  let port = null;
  for (let i = 0; i < 60 && !port; i++) {
    try { port = Number(readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch {}
    if (!port) await sleep(500);
  }
  if (!port) throw new Error("DevToolsActivePort never appeared");
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result);
    }
  };
  const send = (method, params = {}, sessionId) => {
    const id = ++msgId;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };
  let extensionId = "";
  try {
    const loaded = await send("Extensions.loadUnpacked", { path: extDir });
    extensionId = loaded?.id || "";
  } catch {}
  if (!extensionId) extensionId = extId(extDir);
  check(!!extensionId, `extension loaded (${extensionId})`);
  const newTarget = async (url) => {
    const { targetId } = await send("Target.createTarget", { url });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId).catch(() => {});
    await send("Runtime.enable", {}, sessionId).catch(() => {});
    return { targetId, sessionId };
  };
  const ev = async (sessionId, expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || "evaluate exception");
    return r.result.value;
  };
  const waitFor = async (sessionId, expr, pred, label, tries = 120) => {
    let v;
    for (let i = 0; i < tries; i++) {
      try { v = await ev(sessionId, expr); if (pred(v)) return v; } catch {}
      await sleep(500);
    }
    throw new Error(`timeout waiting for ${label}; last=${JSON.stringify(v)}`);
  };

  const gh = await newTarget("https://github.com/octocat/Hello-World");
  await waitFor(gh.sessionId, "location.href", (v) => String(v).includes("github.com/octocat"), "github tab");
  check(true, "github tab loaded");

  const pop = await newTarget(`chrome-extension://${extensionId}/popup.html`);
  const repo = await waitFor(pop.sessionId, "document.getElementById('cfgRepoUrl')?.value||''", (v) => v === "https://github.com/octocat/Hello-World", "popup auto-detect");
  check(repo === "https://github.com/octocat/Hello-World", "popup auto-detect fills REPO_URL");
  const branch = await ev(pop.sessionId, "document.getElementById('cfgBranch')?.value||''");
  check(branch === "master", `popup auto-detect branch=master (got "${branch}")`);

  await ev(pop.sessionId, "(()=>{document.getElementById('btnFetchRepo').click();return true})()");
  const stFetch = await waitFor(pop.sessionId, "document.getElementById('status')?.textContent||''", (v) => /Sukses|Loaded|Gagal|failed/.test(v), "fetch", 120);
  check(/Sukses|Loaded/.test(stFetch), `fetch succeeds (${stFetch})`);
  const items = await ev(pop.sessionId, "document.querySelectorAll('.file-item').length");
  check(items >= 1, `file list populated (${items} items)`);

  const prev = stFetch;
  await ev(pop.sessionId, "(()=>{document.querySelector('.file-item')?.click();return true})()");
  const stCopy = await waitFor(pop.sessionId, "document.getElementById('status')?.textContent||''", (v) => v !== prev && /Disalin|Copied/.test(v), "clipboard fallback", 60);
  check(/Disalin ke clipboard|Copied to clipboard/.test(stCopy), `no Google tab falls back to clipboard (${stCopy})`);

  // Search filter (debounced input) hides non-matching files; clear restores.
  await ev(pop.sessionId, "(()=>{document.getElementById('searchFile').focus();return true})()");
  await send("Input.insertText", { text: "zzz-no-match-zzz" }, pop.sessionId);
  await sleep(800);
  const filtered = await ev(pop.sessionId, "document.querySelectorAll('.file-item').length");
  check(filtered === 0, `search filter hides non-matching files (${filtered} shown)`);
  await ev(pop.sessionId, "(()=>{document.getElementById('btnClearSearch').click();return true})()");
  await sleep(500);
  const restored = await ev(pop.sessionId, "document.querySelectorAll('.file-item').length");
  check(restored >= 1, `clear search restores the list (${restored} shown)`);

  // Reset Default clears a typed token (and keeps repo/branch).
  await ev(pop.sessionId, "(()=>{document.getElementById('cfgToken').focus();return true})()");
  await send("Input.insertText", { text: "test-token-123" }, pop.sessionId);
  await sleep(400);
  const tokBefore = await ev(pop.sessionId, "document.getElementById('cfgToken').value");
  check(tokBefore === "test-token-123", "token field accepts input");
  await ev(pop.sessionId, "(()=>{document.getElementById('btnResetCfg').click();return true})()");
  await sleep(600);
  const tokAfter = await ev(pop.sessionId, "document.getElementById('cfgToken').value");
  check(tokAfter === "", "Reset Default clears the token field");
  const stReset = await ev(pop.sessionId, "document.getElementById('status')?.textContent||''");
  check(stReset.includes("Konfigurasi direset") || stReset.includes("Configuration reset"), `reset status shown (${stReset})`);
} catch (e) {
  check(false, "smoke crashed: " + (e && e.stack || e));
} finally {
  try { if (ws) ws.close(); } catch {}
  await sleep(300);
  try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
}
console.log(failures ? `SMOKE FAILED (${failures})` : "SMOKE OK");
process.exit(failures ? 1 : 0);
