#!/usr/bin/env node
/**
 * Stage a GitHub Pages build with SHA cache-busting and a visible build stamp.
 * Works with the placeholder page and with the later vanilla scaffold
 * (index.html, style.css, src/, art/).
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SKIP_DIR_NAMES = new Set([
  ".git",
  ".github",
  "node_modules",
  "scripts",
  "test",
  "tests",
  "_site",
]);

const ROOT_FILE_ALLOW = new Set([
  "index.html",
  "style.css",
  "favicon.svg",
  "favicon.ico",
  "favicon.png",
  "apple-touch-icon.png",
  "manifest.json",
  "manifest.webmanifest",
  "site.webmanifest",
]);

const ROOT_FILE_EXT = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".json",
  ".webmanifest",
  ".txt",
  ".woff",
  ".woff2",
]);

const ROOT_FILE_DENY = new Set([
  "package.json",
  "package-lock.json",
  "readme.md",
  "README.md",
]);

const SITE_DIRS = ["src", "art", "assets", "icons"];

const ASSET_EXT_RE =
  /\.(?:html|css|js|mjs|svg|png|jpe?g|webp|gif|ico|json|webmanifest|txt|woff2?|map)$/i;

export function resolveShortSha(explicit) {
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim().slice(0, 7);
  }
  if (process.env.BUILD_SHA && process.env.BUILD_SHA.trim()) {
    return process.env.BUILD_SHA.trim().slice(0, 7);
  }
  if (process.env.GITHUB_SHA && process.env.GITHUB_SHA.trim()) {
    return process.env.GITHUB_SHA.trim().slice(0, 7);
  }
  try {
    return execSync("git rev-parse --short=7 HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new Error("Could not resolve a commit SHA for cache-busting.");
  }
}

export function stampUrl(url, sha) {
  if (url == null) return url;
  const raw = String(url);
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(trimmed)) return raw;
  if (/^(?:data:|mailto:|javascript:|blob:)/i.test(trimmed)) return raw;

  const hashIndex = trimmed.indexOf("#");
  const hash = hashIndex >= 0 ? trimmed.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const qIndex = withoutHash.indexOf("?");
  const pathname = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
  const query = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : "";
  if (!pathname || pathname.endsWith("/")) return raw;

  const params = new URLSearchParams(query);
  params.set("v", sha);
  return `${pathname}?${params.toString()}${hash}`;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function copyFile(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function copyTree(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  ensureDir(destDir);
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === "." || entry.name === "..") continue;
    if (SKIP_DIR_NAMES.has(entry.name)) continue;
    const from = path.join(srcDir, entry.name);
    const to = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to);
    } else if (entry.isFile()) {
      copyFile(from, to);
    }
  }
}

function shouldCopyRootFile(name) {
  if (ROOT_FILE_DENY.has(name) || ROOT_FILE_DENY.has(name.toLowerCase())) {
    return false;
  }
  if (ROOT_FILE_ALLOW.has(name)) return true;
  const ext = path.extname(name).toLowerCase();
  if (!ROOT_FILE_EXT.has(ext)) return false;
  if (name.startsWith(".")) return false;
  if (name.endsWith(".test.js") || name.endsWith(".test.mjs")) return false;
  return true;
}

export function copySite(root, outDir) {
  const indexPath = path.join(root, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error("index.html is required to stage the Pages site.");
  }
  rmDir(outDir);
  ensureDir(outDir);

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!shouldCopyRootFile(entry.name)) continue;
    copyFile(path.join(root, entry.name), path.join(outDir, entry.name));
  }

  for (const dir of SITE_DIRS) {
    const from = path.join(root, dir);
    if (fs.existsSync(from) && fs.statSync(from).isDirectory()) {
      copyTree(from, path.join(outDir, dir));
    }
  }

  fs.writeFileSync(path.join(outDir, ".nojekyll"), "");
}

function walkFiles(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, files);
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function stripQueryHash(url) {
  return String(url).split("#")[0].split("?")[0];
}

function fileExists(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveLocalRef(fromFile, ref, siteRoot) {
  const clean = stripQueryHash(ref).trim();
  if (!clean) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(clean)) return null;
  const candidates = [];
  if (clean.startsWith("/")) {
    candidates.push(path.join(siteRoot, clean.replace(/^\/+/, "")));
  } else {
    candidates.push(path.resolve(path.dirname(fromFile), clean));
    candidates.push(path.resolve(siteRoot, clean.replace(/^\.\//, "")));
  }
  for (const candidate of candidates) {
    if (fileExists(candidate)) return candidate;
  }
  return candidates[0] || null;
}

function rewriteHtml(html, sha) {
  let out = html;

  out = out.replace(
    /\b(href|src|poster)\s*=\s*(["'])([^"']+)\2/gi,
    (match, attr, quote, value) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value.trim())) return match;
      return `${attr}=${quote}${stampUrl(value, sha)}${quote}`;
    },
  );

  out = out.replace(/\bsrcset\s*=\s*(["'])([^"']+)\1/gi, (match, quote, value) => {
    const rewritten = value
      .split(",")
      .map((part) => {
        const trimmed = part.trim();
        if (!trimmed) return trimmed;
        const bits = trimmed.split(/\s+/);
        bits[0] = stampUrl(bits[0], sha);
        return bits.join(" ");
      })
      .join(", ");
    return `srcset=${quote}${rewritten}${quote}`;
  });

  return out;
}

function rewriteCss(css, sha) {
  let out = css.replace(/@import\s+(?:url\(\s*)?(["'])([^"']+)\1\s*\)?/gi, (match, quote, value) => {
    return match.replace(value, stampUrl(value, sha));
  });
  out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (match, quote, value) => {
    const trimmed = value.trim();
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(trimmed)) return match;
    return `url(${quote}${stampUrl(trimmed, sha)}${quote})`;
  });
  return out;
}

function rewriteJs(js, sha, filePath, siteRoot) {
  const rewriteSpec = (spec) => {
    const trimmed = spec.trim();
    if (!trimmed.startsWith(".") && !trimmed.startsWith("/")) return spec;
    return stampUrl(trimmed, sha);
  };

  let out = js.replace(
    /\b((?:import|export)\s+[^'"\n;]*?\sfrom\s*)(['"])([^'"]+)\2/g,
    (match, prefix, quote, spec) => `${prefix}${quote}${rewriteSpec(spec)}${quote}`,
  );

  out = out.replace(
    /\bimport\s*(['"])([^'"]+)\1/g,
    (match, quote, spec) => `import ${quote}${rewriteSpec(spec)}${quote}`,
  );

  out = out.replace(
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    (match, quote, spec) => `import(${quote}${rewriteSpec(spec)}${quote})`,
  );

  out = out.replace(
    /\bnew\s+URL\s*\(\s*(['"])([^'"]+)\1/g,
    (match, quote, spec) => {
      if (!spec.startsWith(".") && !spec.startsWith("/")) return match;
      return `new URL(${quote}${stampUrl(spec, sha)}${quote}`;
    },
  );

  out = out.replace(
    /\bfetch\s*\(\s*(['"])([^'"]+)\1/g,
    (match, quote, spec) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(spec.trim())) return match;
      return `fetch(${quote}${stampUrl(spec, sha)}${quote}`;
    },
  );

  out = out.replace(/(['"])([^'"\n]+)\1/g, (match, quote, value) => {
    if (value.includes("?v=")) return match;
    if (!ASSET_EXT_RE.test(stripQueryHash(value))) return match;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(value.trim())) return match;
    const resolved = resolveLocalRef(filePath, value, siteRoot);
    if (resolved && fileExists(resolved)) {
      return `${quote}${stampUrl(value, sha)}${quote}`;
    }
    return match;
  });

  return out;
}

function rewriteJsonValue(value, sha, filePath, siteRoot) {
  if (typeof value === "string") {
    if (!ASSET_EXT_RE.test(stripQueryHash(value))) return value;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(value.trim())) return value;
    const resolved = resolveLocalRef(filePath, value, siteRoot);
    if (resolved && fileExists(resolved)) return stampUrl(value, sha);
    if (value.includes("/") || value.startsWith(".")) return stampUrl(value, sha);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteJsonValue(item, sha, filePath, siteRoot));
  }
  if (value && typeof value === "object") {
    const next = {};
    for (const [key, item] of Object.entries(value)) {
      next[key] = rewriteJsonValue(item, sha, filePath, siteRoot);
    }
    return next;
  }
  return value;
}

function applyBuildStamp(html, sha) {
  const label = `Build ${sha}`;
  let out = html;

  if (/<meta\s+[^>]*name=["']build-sha["'][^>]*>/i.test(out)) {
    out = out.replace(
      /<meta\s+[^>]*name=["']build-sha["'][^>]*>/i,
      `<meta name="build-sha" content="${sha}">`,
    );
  } else if (/<head[^>]*>/i.test(out)) {
    out = out.replace(
      /<head([^>]*)>/i,
      `<head$1>\n  <meta name="build-sha" content="${sha}">`,
    );
  } else {
    out = `<meta name="build-sha" content="${sha}">\n${out}`;
  }

  const stampStyle = `<style id="build-stamp-style">
    #build-stamp, .build-stamp, [data-build-stamp] {
      display: block;
      margin: 12px auto 0;
      color: #6a5644;
      font: 0.8rem/1.4 "Avenir Next", "Segoe UI", sans-serif;
      letter-spacing: 0.04em;
      text-align: center;
    }
  </style>`;
  if (!/id=["']build-stamp-style["']/.test(out)) {
    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `  ${stampStyle}\n</head>`);
    else out = `${stampStyle}\n${out}`;
  }

  const stampScript = `<script id="build-stamp-script">
    (function () {
      var meta = document.querySelector('meta[name="build-sha"]');
      if (!meta) return;
      var label = "Build " + meta.getAttribute("content");
      function apply() {
        var nodes = document.querySelectorAll("#build-stamp, [data-build-stamp]");
        if (!nodes.length && document.body) {
          var el = document.createElement("p");
          el.id = "build-stamp";
          el.className = "build-stamp";
          el.setAttribute("data-build-stamp", "");
          el.textContent = label;
          document.body.appendChild(el);
          return;
        }
        for (var i = 0; i < nodes.length; i += 1) nodes[i].textContent = label;
      }
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", apply);
      } else {
        apply();
      }
    })();
  </script>`;
  if (!/id=["']build-stamp-script["']/.test(out)) {
    if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `  ${stampScript}\n</body>`);
    else out += `\n${stampScript}\n`;
  }

  const idStamp = /(<[^>]*\bid=["']build-stamp["'][^>]*>)([^<]*)/i;
  const dataStamp = /(<[^>]*\bdata-build-stamp\b[^>]*>)([^<]*)/i;
  if (idStamp.test(out)) {
    out = out.replace(idStamp, `$1${label}`);
  } else if (dataStamp.test(out)) {
    out = out.replace(dataStamp, `$1${label}`);
  } else if (/Build (?:local|SHA|[0-9a-f]{7,40})\b/.test(out)) {
    out = out.replace(/Build (?:local|SHA|[0-9a-f]{7,40})\b/, label);
  } else if (/<\/body>/i.test(out)) {
    out = out.replace(
      /<\/body>/i,
      `  <footer class="build-stamp" id="build-stamp" data-build-stamp>${label}</footer>\n</body>`,
    );
  } else {
    out += `\n<footer class="build-stamp" id="build-stamp" data-build-stamp>${label}</footer>\n`;
  }

  return out;
}

export function rewriteStagedSite(outDir, sha) {
  const files = walkFiles(outDir);
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const base = path.basename(file);
    if (base === ".nojekyll") continue;
    if (ext === ".html") {
      const html = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, applyBuildStamp(rewriteHtml(html, sha), sha));
    } else if (ext === ".css") {
      fs.writeFileSync(file, rewriteCss(fs.readFileSync(file, "utf8"), sha));
    } else if (ext === ".js" || ext === ".mjs") {
      fs.writeFileSync(file, rewriteJs(fs.readFileSync(file, "utf8"), sha, file, outDir));
    } else if (ext === ".json" || ext === ".webmanifest") {
      const raw = fs.readFileSync(file, "utf8");
      try {
        const parsed = JSON.parse(raw);
        const rewritten = rewriteJsonValue(parsed, sha, file, outDir);
        fs.writeFileSync(file, `${JSON.stringify(rewritten, null, 2)}\n`);
      } catch {
        // Leave non JSON files with a .json name unchanged.
      }
    }
  }

  fs.writeFileSync(
    path.join(outDir, "build.json"),
    `${JSON.stringify({ sha, label: `Build ${sha}` }, null, 2)}\n`,
  );
}

export function stagePages(options = {}) {
  const root = path.resolve(options.root || process.env.SITE_ROOT || process.cwd());
  const outDir = path.resolve(options.outDir || process.env.SITE_OUT || path.join(root, "_site"));
  const sha = resolveShortSha(options.sha);
  copySite(root, outDir);
  rewriteStagedSite(outDir, sha);
  return { root, outDir, sha };
}

function isDirectRun() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  try {
    const result = stagePages();
    console.log(`Staged Pages site in ${result.outDir}`);
    console.log(`Build ${result.sha}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
