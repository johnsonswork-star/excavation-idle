#!/usr/bin/env node
/**
 * Serve the staged site like GitHub Pages (/excavation-idle/) and load it in
 * headless Chrome. Fail on console errors, page exceptions, or missing assets.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveShortSha } from "./stage-pages.mjs";

const PREFIX = "/excavation-idle";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/local/bin/google-chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes("/") && fs.existsSync(candidate)) return candidate;
    if (!candidate.includes("/")) return candidate;
  }
  throw new Error("Chrome or Chromium is required to load the staged page.");
}

function startServer(outDir) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === PREFIX) {
      res.writeHead(302, { Location: `${PREFIX}/` });
      res.end();
      return;
    }
    if (!pathname.startsWith(`${PREFIX}/`)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    let rel = pathname.slice(PREFIX.length + 1);
    if (!rel || rel.endsWith("/")) rel = `${rel}index.html`;
    const filePath = path.normalize(path.join(outDir, rel));
    if (!filePath.startsWith(outDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Request failed: ${url} (${response.status})`);
  return response.json();
}

async function openChromeTarget(port, pageUrl) {
  const endpoint = `http://127.0.0.1:${port}/json/new?${encodeURIComponent(pageUrl)}`;
  try {
    return await fetchJson(endpoint, { method: "PUT" });
  } catch {
    return fetchJson(endpoint);
  }
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });

  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method && listeners.has(message.method)) {
      for (const listener of listeners.get(message.method)) listener(message.params || {});
    }
  });

  return {
    ready,
    on(method, listener) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(listener);
    },
    send(method, params = {}) {
      const id = ++nextId;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
    },
    close() {
      ws.close();
    },
  };
}

async function launchChrome(chromePath, userDataDir) {
  const port = 9222 + Math.floor(Math.random() * 1000);
  const child = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  const started = Date.now();
  while (Date.now() - started < 15000) {
    try {
      const version = await fetchJson(`http://127.0.0.1:${port}/json/version`);
      return { child, port, version };
    } catch {
      if (child.exitCode != null) {
        throw new Error(`Chrome exited before DevTools was ready. ${stderr}`);
      }
      await wait(100);
    }
  }
  child.kill("SIGKILL");
  throw new Error(`Chrome DevTools did not start. ${stderr}`);
}

export async function checkPage(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const outDir = path.resolve(options.outDir || process.env.SITE_OUT || path.join(root, "_site"));
  const sha = resolveShortSha(options.sha);
  if (!fs.existsSync(path.join(outDir, "index.html"))) {
    throw new Error("Staged site is missing index.html.");
  }

  const { server, port } = await startServer(outDir);
  const userDataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "pages-chrome-"));
  const chromePath = findChrome();
  let chrome;
  let cdp;
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    chrome = await launchChrome(chromePath, userDataDir);
    const pageUrl = `http://127.0.0.1:${port}${PREFIX}/`;
    const target = await openChromeTarget(chrome.port, pageUrl);
    cdp = createCdp(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
    await cdp.send("Log.enable");

    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        const text = (params.args || [])
          .map((arg) => arg.value ?? arg.description ?? "")
          .join(" ");
        consoleErrors.push(text || "console.error");
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      const text =
        params.exceptionDetails?.exception?.description ||
        params.exceptionDetails?.text ||
        "page exception";
      pageErrors.push(text);
    });
    cdp.on("Log.entryAdded", (params) => {
      const entry = params.entry || {};
      if (entry.level === "error") {
        const text = entry.text || "log error";
        if (!/favicon\.ico/i.test(text)) consoleErrors.push(text);
      }
    });
    cdp.on("Network.responseReceived", (params) => {
      const response = params.response || {};
      const status = response.status || 0;
      const url = response.url || "";
      if (status >= 400 && !/\/favicon\.ico(?:\?|$)/i.test(url)) {
        failedRequests.push(`${status} ${url}`);
      }
    });
    cdp.on("Network.loadingFailed", (params) => {
      if (params.canceled) return;
      failedRequests.push(params.errorText || "request failed");
    });

    await cdp.send("Page.navigate", { url: pageUrl });
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      cdp.on("Page.loadEventFired", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    await wait(1500);

    const stampEval = await cdp.send("Runtime.evaluate", {
      expression: `document.body && document.body.innerText`,
      returnByValue: true,
    });
    const bodyText = stampEval.result?.value || "";
    if (!bodyText.includes(`Build ${sha}`)) {
      throw new Error(`Loaded page is missing the build stamp "Build ${sha}".`);
    }

    const appEval = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const app = document.getElementById("app");
        if (!app) return { ok: true, reason: "no app root" };
        return { ok: app.childElementCount > 0, reason: "app root is empty" };
      })()`,
      returnByValue: true,
    });
    const appState = appEval.result?.value || { ok: true };
    if (!appState.ok) {
      throw new Error(`Staged page did not render the game UI: ${appState.reason}`);
    }

    const problems = [...consoleErrors, ...pageErrors, ...failedRequests];
    if (problems.length) {
      throw new Error(`Staged page did not load cleanly:\n${problems.join("\n")}`);
    }

    return { sha, pageUrl, bodyText };
  } finally {
    if (cdp) cdp.close();
    if (chrome?.child) chrome.child.kill("SIGKILL");
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

function isDirectRun() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  checkPage()
    .then((result) => {
      console.log(`Staged page loaded cleanly at ${result.pageUrl}`);
      console.log(`Build ${result.sha}`);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
