# Deploying the playground

## Canonical Vercel release vs GitHub Pages mirror

The canonical live site is https://honestykits.com/. Git auto-deployments are disabled in `vercel.json` (`"git": { "deploymentEnabled": false }`) so merging or pushing a branch does not deploy `honestykits.com` automatically. Instead:

- **Canonical production (`https://honestykits.com/`):** Deployed explicitly by the maintainer from a clean, pushed commit using `~/bin/vercel-safe-deploy`. During the Vercel build, `vercel.json` runs `npm ci --no-audit`, `npm audit signatures`, `npm test`, and `node tools/build.mjs` -> `dist/` with strict Content-Security-Policy and security headers.
- **GitHub Pages mirror:** `.github/workflows/pages.yml` runs the same four verification steps and publishes the GitHub Pages mirror on pushes to `main`. Only a maintainer merges to `main` or runs `~/bin/vercel-safe-deploy`.

## What is tested before it ships

`pages.yml` runs, in order, on Node 24 with SHA-pinned actions and minimal permissions:

1. `npm ci --no-audit` installs the exact kit versions from the lockfile.
2. `npm audit signatures` checks npm's registry signatures (and provenance attestations where a package has them).
3. `npm test` runs every example and every generated snippet against the real kits, checks the build output (kit files at the tested version, a complete import graph, local fonts, a Content-Security-Policy that allows no third-party requests), and runs the claims test.
4. `node tools/build.mjs` writes `dist/`, which is uploaded and deployed.

`ci.yml` runs the tests and the build on pull requests and on pushes to `main`. A pull request is never deployed.

What is not tested in CI: how the page looks and behaves in a real browser (layout at phone and desktop widths, focus, contrast). `node tools/rendered-check.mjs` does that locally when Playwright is available; see the comments at the top of the file. Whether CI is currently green is not recorded here. Look at the run.

## Prove the live site equals the tested revision

A green run, a stale preview and an `npm test` on your laptop are not proof that the live site is the revision you tested. After a deploy:

1. Note the exact commit SHA deployed to `honestykits.com` (printed by `~/bin/vercel-safe-deploy` and recorded as the last field in `~/.vercel-deploy-log` for `honesty-kits`; for the GitHub Pages mirror, use `git rev-parse origin/main`).
2. Check the live response is fresh: `curl -sI https://honestykits.com/` should show `HTTP/2 200` and a fresh cache/deployment header after the deploy finished. A matching time is consistent with the deploy but does not prove it.
3. Compare content. Build that exact deployed commit SHA and compare file hashes with what `honestykits.com` serves:

```bash
DEPLOYED_SHA=$(awk '$2 == "honesty-kits" { sha = $NF } END { print sha }' ~/.vercel-deploy-log)
git checkout "$DEPLOYED_SHA" && npm ci && node tools/build.mjs
v=$(node -p "require('./package.json').devDependencies['grounding-kit']")   # the pinned version, whatever it is today
for f in index.html app.mjs demos.mjs viz.mjs robots.txt sitemap.xml llms.txt .well-known/security.txt kits/grounding-kit@$v/index.js; do
  a=$(shasum -a 256 dist/$f | cut -d' ' -f1)
  b=$(curl -s "https://honestykits.com/$f" | shasum -a 256 | cut -d' ' -f1)
  [ "$a" = "$b" ] && echo "same  $f" || echo "DIFF  $f"
done
```

Every line should say `same`. The build is deterministic, so the same commit gives the same bytes. Report this as production verified only when you ran it after the deploy; otherwise say NOT_RUN.

## Maintainer-only actions

These are decisions for the repository owner. A contributor prepares them on a branch and does not run them:

- merging to `main`, and any push to a shared branch
- tags and releases, in this repo or any kit repo
- `npm publish`, `npm login`, and trusted-publishing runs
- Show HN posts, MCP directory submissions, and any other post, message or outreach
- license changes: the README license line, `LICENSE`, the `license` field in any kit's `package.json`, the JSON-LD license URL in `tools/build.mjs`, the honesty-mcp registry entry
- DNS or domain changes, accounts, payment links, and new analytics

Preparing a branch, running tests, and writing docs are fine.

## Rolling back

Rolling back the canonical site (`https://honestykits.com/`) requires a clean tracked branch pushed to `origin` (never a detached `HEAD`, which `~/bin/vercel-safe-deploy` refuses because upstream tracking is unverified): create or reset a rollback branch at the known-good commit (`git switch -c rollback/<date> <good-sha> && git push -u origin rollback/<date>`), then run an authorized `~/bin/vercel-safe-deploy --rollback` (or promote the prior verified Vercel deployment). Reverting on `main` (or re-running `pages.yml` on a known-good commit) updates the GitHub Pages mirror separately and needs the same maintainer approval. If a build gate fails before publishing, the previous site stays live.
