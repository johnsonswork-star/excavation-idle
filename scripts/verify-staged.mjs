#!/usr/bin/env node
/**
 * Verify a staged Pages build: local assets exist, ?v=<sha> is present,
 * and the build stamp matches the short SHA.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveShortSha } from "./stage-pages.mjs";

const ASSET_EXT_RE =
  /\.(?:html|css|js|mjs|svg|png|jpe?g|webp|gif|ico|json|webmanifest|txt|woff2?)$/i;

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

function isRemoteOrSpecial(url) {
  const trimmed = String(url).trim();
  return !trimmed || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:|mailto:|javascript:|blob:)/i.test(trimmed);
}

function queryVersion(url) {
  const withoutHash = String(url).split("#")[0];
  const qIndex = withoutHash.indexOf("?");
  if (qIndex < 0) return null;
  return new URLSearchParams(withoutHash.slice(qIndex + 1)).get("v");
}

function resolveLocal(fromFile, ref, siteRoot) {
  const clean = stripQueryHash(ref).trim();
  if (!clean || isRemoteOrSpecial(clean)) return null;
  if (clean.startsWith("/")) return path.join(siteRoot, clean.replace(/^\/+/, ""));
  const relative = path.resolve(path.dirname(fromFile), clean);
  if (fs.existsSync(relative)) return relative;
  return path.resolve(siteRoot, clean.replace(/^\.\//, ""));
}

function collectHtmlRefs(html) {
  const refs = [];
  const attrRe = /\b(?:href|src|poster)\s*=\s*(["'])([^"']+)\1/gi;
  let match;
  while ((match = attrRe.exec(html))) refs.push(match[2]);
  const srcsetRe = /\bsrcset\s*=\s*(["'])([^"']+)\1/gi;
  while ((match = srcsetRe.exec(html))) {
    for (const part of match[2].split(",")) {
      const url = part.trim().split(/\s+/)[0];
      if (url) refs.push(url);
    }
  }
  return refs;
}

function collectCssRefs(css) {
  const refs = [];
  const urlRe = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
  let match;
  while ((match = urlRe.exec(css))) refs.push(match[2].trim());
  const importRe = /@import\s+(?:url\(\s*)?(["'])([^"']+)\1/gi;
  while ((match = importRe.exec(css))) refs.push(match[2].trim());
  return refs;
}

function collectJsRefs(js) {
  const refs = [];
  const patterns = [
    /\b(?:import|export)\s+[^'"\n;]*?\sfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\bnew\s+URL\s*\(\s*(['"])([^'"]+)\1/g,
    /\bfetch\s*\(\s*(['"])([^'"]+)\1/g,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(js))) refs.push(match[2]);
  }
  const stringRe = /(['"])([^'"\n]+)\1/g;
  let match;
  while ((match = stringRe.exec(js))) {
    const value = match[2];
    if (ASSET_EXT_RE.test(stripQueryHash(value))) refs.push(value);
  }
  return refs;
}

function collectJsonRefs(value, refs = []) {
  if (typeof value === "string") {
    if (ASSET_EXT_RE.test(stripQueryHash(value))) refs.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectJsonRefs(item, refs);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectJsonRefs(item, refs);
  }
  return refs;
}

export function verifyStaged(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const outDir = path.resolve(options.outDir || process.env.SITE_OUT || path.join(root, "_site"));
  const sha = resolveShortSha(options.sha);
  const errors = [];

  const indexPath = path.join(outDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error("Staged site is missing index.html.");
  }

  const html = fs.readFileSync(indexPath, "utf8");
  const stamp = `Build ${sha}`;
  if (!html.includes(stamp)) {
    errors.push(`Build stamp "${stamp}" is missing from staged index.html.`);
  }
  if (!html.includes(`content="${sha}"`) && !html.includes(`content='${sha}'`)) {
    errors.push(`meta build-sha content="${sha}" is missing from staged index.html.`);
  }

  const files = walkFiles(outDir);
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const rel = path.relative(outDir, file);
    let refs = [];
    if (ext === ".html") refs = collectHtmlRefs(fs.readFileSync(file, "utf8"));
    else if (ext === ".css") refs = collectCssRefs(fs.readFileSync(file, "utf8"));
    else if (ext === ".js" || ext === ".mjs") refs = collectJsRefs(fs.readFileSync(file, "utf8"));
    else if (ext === ".json" || ext === ".webmanifest") {
      try {
        refs = collectJsonRefs(JSON.parse(fs.readFileSync(file, "utf8")));
      } catch {
        errors.push(`${rel} is not valid JSON.`);
      }
    }

    const seen = new Set();
    for (const ref of refs) {
      if (isRemoteOrSpecial(ref)) continue;
      const key = `${rel} -> ${ref}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const resolved = resolveLocal(file, ref, outDir);
      if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`Missing local asset referenced by ${rel}: ${ref}`);
        continue;
      }
      const version = queryVersion(ref);
      if (version !== sha) {
        errors.push(`Missing ?v=${sha} on ${rel} reference: ${ref}`);
      }
    }
  }

  if (errors.length) {
    const message = errors.join("\n");
    const error = new Error(message);
    error.details = errors;
    throw error;
  }

  return { outDir, sha, fileCount: files.length };
}

function isDirectRun() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  try {
    const result = verifyStaged();
    console.log(`Staged output verified for Build ${result.sha} (${result.fileCount} files).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
