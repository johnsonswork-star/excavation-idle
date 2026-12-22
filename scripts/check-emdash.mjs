#!/usr/bin/env node
/**
 * Fail if Unicode U+2014 (em dash) appears in source, docs, workflows, or player-facing text.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EM_DASH = "\u2014";

const SKIP_DIRS = new Set([".git", "node_modules", "_site"]);

const TEXT_EXT = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".txt",
  ".svg",
  ".webmanifest",
  ".gitignore",
  ".nojekyll",
]);

function isTextFile(filePath) {
  const base = path.basename(filePath);
  if (base === "README" || base === "LICENSE" || base.startsWith(".")) {
    const ext = path.extname(base).toLowerCase();
    if (!ext || TEXT_EXT.has(ext) || base === ".gitignore" || base === ".nojekyll") {
      return true;
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!ext) return true;
  return TEXT_EXT.has(ext);
}

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

export function findEmDashes(root) {
  const hits = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file);
    if (rel.includes(EM_DASH) || path.basename(file).includes(EM_DASH)) {
      hits.push({ file: rel, line: 0, text: "file name contains U+2014" });
    }
    if (!isTextFile(file)) continue;
    let content;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!content.includes(EM_DASH)) continue;
    const lines = content.split(/\r?\n/);
    lines.forEach((text, index) => {
      if (text.includes(EM_DASH)) {
        hits.push({ file: rel, line: index + 1, text });
      }
    });
  }
  return hits;
}

function isDirectRun() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  const root = path.resolve(process.argv[2] || process.cwd());
  const hits = findEmDashes(root);
  if (hits.length) {
    console.error("Em dash (U+2014) found. Replace it with a comma, period, or hyphen.");
    for (const hit of hits) {
      const where = hit.line ? `${hit.file}:${hit.line}` : hit.file;
      console.error(`  ${where}: ${hit.text}`);
    }
    process.exit(1);
  }
  console.log("No em dash (U+2014) characters found.");
}
