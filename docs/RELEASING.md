# Releasing PowerBoard

PowerBoard ships a GitHub release containing `PowerBoard.html` and
`powerboard-mcp.tgz` (the MCP server, runnable with `npx -y <release url>`), and two
npm packages: `powerboard` and `powerboard-mcp`. The release workflow creates the
GitHub release only. Publishing either npm package is a separate, manual owner step.
The live demo on GitHub Pages deploys on its own (`pages.yml`).

## Prepare a version

Use Node.js 22.12+ (22.x in CI). Start from a clean checkout of the reviewed
release commit and install both dependency sets:

```bash
npm ci
npm ci --prefix mcp
```

Bump the root and MCP versions together, including both lockfiles. For example,
for a `0.1.1` release, run from the repository root:

```bash
npm version 0.1.1 --no-git-tag-version
npm --prefix mcp version 0.1.1 --no-git-tag-version
```

Use the same version for both packages and the `v0.1.1` tag. Review the manifest
and lockfile changes before committing; do not commit `dist/`, `dist-app/`,
`node_modules/` or test output.

**npm publishing prerequisite:** `mcp/package.json` currently depends on
`powerboard` through the development-only `file:..` link. Before publishing the
MCP package, replace that with the matching published registry version and
refresh `mcp/package-lock.json`. Publish the root package first so that version
is available. Rerun MCP tests and commit those manifest/lockfile changes.
Do not publish an MCP package that still depends on a local filesystem path.

## Check the release candidate

Run from the repository root:

```bash
npm run typecheck
npm test
npm test --prefix mcp
npm run build
npm run build:app
npx playwright install chromium
npx playwright test
```

Open `dist-app/PowerBoard.html` offline, add a card, save with Ctrl+S and reopen
the saved copy. Check the opt-in Agent bridge with `powerboard-mcp` if its code
changed. Requirements and automated test references are in
[`SRS_POWERBOARD.md`](SRS_POWERBOARD.md).

## Create the GitHub release

Merge the reviewed version change to `main`. That merge is the release:
[the release workflow](../.github/workflows/release.yml) runs on every push to
`main`, reads the version from `package.json` (it must equal
`mcp/package.json`), and when no `v<version>` tag exists yet it installs the
root and MCP dependencies with `npm ci`, runs both test suites, builds the
library and app, then runs `gh release create --target <merge sha>`, which
creates the tag on GitHub's side. No machine needs to push a tag. A merge that
keeps an already-released version does nothing.

Two other ways in: **Run workflow** (`workflow_dispatch`) with a `ref` releases a
version that merged but was never tagged (`make_latest=false` when backfilling
an older one), and a hand-pushed `v*` tag still publishes if it matches the
version. The workflow needs `contents: write` and attaches
`dist-app/PowerBoard.html` as `PowerBoard.html`, with generated release notes.

Check that the workflow succeeded and the release has the HTML attachment.
Download the attachment and confirm it opens offline. The stable download is
[`releases/latest/download/PowerBoard.html`](https://github.com/CynaCons/PowerBoard/releases/latest/download/PowerBoard.html).
If a run fails before publishing, fix the cause before rerunning it. If the
release already exists, inspect it before retrying: `gh release create` does not
overwrite an existing release.

## Publish npm packages manually

Only the owner should perform this step, with their own npm login and publishing
rights for both package names. No npm token is configured in the tag workflow.
Follow npm's authentication and two-factor prompts locally; never commit tokens.

```bash
npm login
npm whoami
npm pack --dry-run
npm publish
```

The root package's `prepare` script builds the library. Inspect the dry-run file
list for the subpath exports, stylesheet, README and license before publishing.

After the root version is available on npm, resolve the MCP local dependency
prerequisite above and rerun its tests. Then publish from `mcp/`:

```bash
cd mcp
npm pack --dry-run
npm publish
cd ..
```

The MCP package's `prepack` script refreshes `mcp-tools.js` from the shared
`mcp-tools/index.js`; check that this generated copy matches the committed one.
Inspect the dry-run file list for `server.js`, `mcp-tools.js` and the MCP README.

Verify both published versions with `npm view powerboard version` and
`npm view powerboard-mcp version`. Test `npx -y powerboard-mcp@0.1.1` in an MCP
client against the downloaded HTML, including a named card write. An npm version
cannot be overwritten: fix a bad package with a new version, bumping both
packages together again.

## MCP Registry

`.github/workflows/mcp-registry.yml` runs after every release. It packs the MCP server as `powerboard.mcpb`
(`mcpb/`), starts it from the bundle to check that it answers, attaches it to the GitHub Release and
lists that version on the [MCP Registry](https://registry.modelcontextprotocol.io) as
`io.github.CynaCons/powerboard`. No npm or PyPI account is involved. `server.json` holds the name, title and
description; the workflow fills in the version, the bundle's URL and its SHA-256.

For a release that exists already, run the workflow by hand with its tag. `publish=false` only builds
and tests. A registry version can't be changed once published: fix a mistake with a new version.
`mcpb/bundle.mjs` is the same file in every Power tools repository.
