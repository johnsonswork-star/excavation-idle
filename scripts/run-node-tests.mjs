#!/usr/bin/env node
/**
 * Run Node tests when they exist. Skip cleanly before issue #3 lands.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set([".git", "node_modules", "_site"]);

function readPackageJson(root) {
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) return null;
  return JSON.parse(fs.readFileSync(pkgPath, "utf8"));
}

function hasRealTestScript(pkg) {
  const script = pkg?.scripts?.test;
  if (!script || typeof script !== "string") return false;
  if (/no test specified/i.test(script)) return false;
  return true;
}

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

export function findTestFiles(root) {
  return walk(root).filter((file) => {
    const rel = path.relative(root, file).replaceAll("\\", "/");
    if (rel.startsWith("scripts/")) return false;
    if (rel === "test/pages-pipeline.test.js") return false;
    return (
      rel.startsWith("test/") ||
      rel.startsWith("tests/") ||
      /\.test\.(?:js|mjs|cjs)$/.test(rel)
    );
  });
}

export function planNodeTests(root) {
  const pkg = readPackageJson(root);
  if (hasRealTestScript(pkg)) {
    return { mode: "npm", reason: "package.json has a test script" };
  }
  const files = findTestFiles(root);
  if (files.length) {
    return { mode: "node-test", files, reason: `found ${files.length} test file(s)` };
  }
  return {
    mode: "skip",
    reason: "No package.json test script or Node test files yet. Skipping until issue #3 adds tests.",
  };
}

function run(command, args, root) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function isDirectRun() {
  const entry = process.argv[1] && path.resolve(process.argv[1]);
  return entry === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  const root = path.resolve(process.cwd());
  const plan = planNodeTests(root);
  if (plan.mode === "skip") {
    console.log(plan.reason);
    process.exit(0);
  }
  console.log(`Running Node tests: ${plan.reason}`);
  if (plan.mode === "npm") {
    run("npm", ["test"], root);
  } else {
    run(process.execPath, ["--test", ...plan.files], root);
  }
}
