import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { findEmDashes } from "../scripts/check-emdash.mjs";
import { planNodeTests } from "../scripts/run-node-tests.mjs";
import { stagePages } from "../scripts/stage-pages.mjs";
import { verifyStaged } from "../scripts/verify-staged.mjs";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, rel, contents) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
}

test("repo staging stamps CSS, modules, and the build label", () => {
  const root = process.cwd();
  const outDir = makeTempDir("pages-repo-");
  const sha = "abc1234";
  stagePages({ root, outDir, sha });
  const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
  assert.match(html, /style\.css\?v=abc1234/);
  assert.match(html, /Build abc1234/);
  if (fs.existsSync(path.join(root, "src/main.js"))) {
    assert.match(html, /src\/main\.js\?v=abc1234/);
    const main = fs.readFileSync(path.join(outDir, "src/main.js"), "utf8");
    assert.match(main, /from ['"]\.\/tune\.js\?v=abc1234['"]/);
  }
  verifyStaged({ root, outDir, sha });
});

test("scaffold-shaped staging cache-busts modules, CSS urls, and art manifest paths", () => {
  const root = makeTempDir("pages-scaffold-src-");
  const outDir = makeTempDir("pages-scaffold-out-");
  const sha = "def5678";

  writeFile(
    root,
    "index.html",
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Excavation Idle</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <main id="app">Scaffold</main>
  <script type="module" src="src/main.js"></script>
</body>
</html>
`,
  );
  writeFile(
    root,
    "style.css",
    `body { background-image: url("art/pad.svg"); }\n`,
  );
  writeFile(
    root,
    "src/main.js",
    `import { boot } from "./ui.js";
import {
  loadArt,
} from "./state.js";
boot();
loadArt();
`,
  );
  writeFile(
    root,
    "src/ui.js",
    `import { readSave } from "./save.js";
export function boot() { readSave(); }
`,
  );
  writeFile(root, "src/save.js", `export function readSave() { return null; }\n`);
  writeFile(
    root,
    "src/state.js",
    `export async function loadArt() {
  const response = await fetch("art/manifest.json");
  return response.json();
}
`,
  );
  writeFile(root, "src/tune.js", `export const TUNE = {};\n`);
  writeFile(root, "src/sim.js", `export function tick() {}\n`);
  writeFile(root, "art/pad.svg", `<svg xmlns="http://www.w3.org/2000/svg"></svg>\n`);
  writeFile(
    root,
    "art/manifest.json",
    `${JSON.stringify({ "pad.stage0": { path: "art/pad.svg", size: 64 } }, null, 2)}\n`,
  );

  stagePages({ root, outDir, sha });

  const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
  assert.match(html, /style\.css\?v=def5678/);
  assert.match(html, /src\/main\.js\?v=def5678/);
  assert.match(html, /Build def5678/);
  assert.match(html, /id="build-stamp"/);

  const main = fs.readFileSync(path.join(outDir, "src/main.js"), "utf8");
  assert.match(main, /from "\.\/ui\.js\?v=def5678"/);
  assert.match(main, /from "\.\/state\.js\?v=def5678"/);

  const ui = fs.readFileSync(path.join(outDir, "src/ui.js"), "utf8");
  assert.match(ui, /from "\.\/save\.js\?v=def5678"/);

  const state = fs.readFileSync(path.join(outDir, "src/state.js"), "utf8");
  assert.match(state, /fetch\("art\/manifest\.json\?v=def5678"\)/);

  const css = fs.readFileSync(path.join(outDir, "style.css"), "utf8");
  assert.match(css, /url\("art\/pad\.svg\?v=def5678"\)/);

  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "art/manifest.json"), "utf8"));
  assert.equal(manifest["pad.stage0"].path, "art/pad.svg?v=def5678");

  verifyStaged({ root, outDir, sha });
});

test("em dash checker reports U+2014 and passes clean trees", () => {
  const dirty = makeTempDir("emdash-dirty-");
  const clean = makeTempDir("emdash-clean-");
  writeFile(dirty, "index.html", `<p>Job 01 ${"\u2014"} Oak Creek</p>\n`);
  writeFile(clean, "index.html", "<p>Job 01: Oak Creek</p>\n");
  const dirtyHits = findEmDashes(dirty);
  const cleanHits = findEmDashes(clean);
  assert.equal(dirtyHits.length, 1);
  assert.equal(cleanHits.length, 0);
});

test("node test planner skips cleanly when no tests exist", () => {
  const root = makeTempDir("no-tests-");
  writeFile(root, "index.html", "<p>Placeholder</p>\n");
  const plan = planNodeTests(root);
  assert.equal(plan.mode, "skip");
});
