# excavation-idle

Excavation-themed idle/incremental game.

Play link (after GitHub Pages is enabled and `main` has deployed):
https://johnsonswork-star.github.io/excavation-idle/

## GitHub Pages

GitHub Pages is not enabled on this repository yet (`has_pages` is false). The deploy workflow is ready, but the first live publish needs one settings change:

1. Open **Settings**.
2. Open **Pages**.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.

After that:

- A push to `main` runs `.github/workflows/pages.yml`, stages the site, and deploys it.
- You can also run **Deploy GitHub Pages** from the Actions tab on `main` (`workflow_dispatch`).
- Pull requests targeting `main` run `.github/workflows/pr-validate.yml` and do not deploy.

Until Pages is enabled, the deploy job will fail even if staging succeeds. This pull request does not enable Pages and does not publish the live site.

## Cache-busting and build stamp

The game stays vanilla HTML, CSS, and JS. There is no bundler. On each deploy or PR validation run, `scripts/stage-pages.mjs` copies the site into `_site/` and:

- Appends `?v=<short_sha>` to local CSS, JS, image, and other asset references in `index.html`, `style.css`, `src/`, and `art/`.
- Rewrites relative ES module imports in `src/` so Safari does not keep a cached copy of `tune.js`, `state.js`, `save.js`, `sim.js`, or `ui.js`.
- Rewrites local paths in JSON files such as `art/manifest.json`.
- Writes a visible `Build <short SHA>` label. If `#build-stamp` or `[data-build-stamp]` is present, that node is filled in. If the later scaffold omits it, the staging script injects the label.

Issue #2 can replace `index.html`, `style.css`, and add `src/` plus `art/` without changing this pipeline. Keep asset paths relative so the project site under `/excavation-idle/` keeps working.

Until the scaffold lands, this repo ships a minimal phone-first placeholder page that shows the build stamp.

## Local checks

```bash
node scripts/check-emdash.mjs
node scripts/stage-pages.mjs
node scripts/verify-staged.mjs
node scripts/check-page.mjs
node --test test/pages-pipeline.test.js
node scripts/run-node-tests.mjs
```

`run-node-tests.mjs` runs `npm test` when `package.json` has a real test script, or runs gameplay `test/`, `tests/`, and `*.test.js` files when they exist. If those tests from issue #3 are not present yet, it skips with a clear message. The Pages pipeline tests in `test/pages-pipeline.test.js` still run in PR validation.

## Constraints

Player-facing text, source, workflow files, and docs must not use the em dash character (Unicode U+2014). PR validation fails if that character is found.
