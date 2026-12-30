# Task 02: Build the npm package into dist

**Objective:** `pnpm build` writes the seven files of the publishable package into `dist/` and
refuses to produce a package whose bundled code carries no license notice.

**Depends on:** Task 01 (`OVERVIEW.md` exists at the repository root)

**Files:**
- Modify: `package.json` — scoped name, `0.1.0`, description, license, repository; test script gains the packaging tests
- Modify: `paseo-plugin.json` — description matches `package.json`
- Modify: `scripts/build.mjs` — bundles with a metafile, writes the generated files
- Create: `scripts/package-contents.mjs` — creates the published manifest and collects the third-party notices
- Test: `test/packaging/package-contents.test.mjs` — unit tests over temp trees and the real manifests

**Declarations:**

```js
// scripts/package-contents.mjs
export function createPublishedManifest(rootManifest)
// -> { name, version, description, license, repository, type, publishConfig: { access: "public" } }

export async function collectThirdPartyNotices(metafile, repositoryRoot, publishedManifest)
// -> string: header + one entry per bundled package; throws naming every package with no license file

function findBundledPackages(metafile, repositoryRoot)
// -> string[]: unique absolute directories of the npm packages esbuild bundled, sorted
```

The notices ship because the bundled entrypoint contains `lossless-json`, whose MIT license requires
its copyright and license text in every copy.

`findBundledPackages` resolves the metafile's input paths against `repositoryRoot`. A package
directory is the path up to the last `node_modules` segment plus the package name: one segment, or
two for a scoped `@scope/name`. This also resolves pnpm's `.pnpm/<id>/node_modules/<name>` layout.
Inputs outside `node_modules` are skipped; external `@getpaseo/*` imports are not metafile inputs.

**Flow:**

```text
pnpm build
└─► build script (modified)
    ├─► createPublishedManifest(rootManifest) → publishedManifest (new)
    ├─► collectThirdPartyNotices(metafile, repositoryRoot, publishedManifest) → notices text (new)
    │   ├─► findBundledPackages(metafile, repositoryRoot) → package directories (new)
    │   └─▷ [filesystem] read each bundled package's manifest and license file
    └─▷ [filesystem] write dist/package.json, dist/THIRD-PARTY-NOTICES; copy OVERVIEW.md, README.md, LICENSE
```

1. `createPublishedManifest`: picks only name, version, description, license, repository, type from
   the root manifest and adds `publishConfig.access: "public"`; no `private`, scripts, or
   dependencies, so the package needs no lock. Serialized with two-space indent and a trailing
   newline, keys in that order.
2. `collectThirdPartyNotices`: one entry per bundled package — `<name>@<version>` from the package's
   own `package.json`, blank line, license text verbatim — sorted by name then version, under a
   header with the published manifest's name and version. The license file is the first
   alphabetical, case-insensitive match for `LICEN[CS]E*`, otherwise for `COPYING*`, with any
   extension. A package with no license file, or an unreadable manifest, fails the whole build with
   an error naming that package; no notices file is silently shortened.
3. Build script: clears `dist/`, bundles `src/index.server.ts` with `metafile: true` and
   `absWorkingDir` set to the repository root, so metafile paths are relative to it (external
   `@getpaseo/*` unchanged), then writes the two generated files and copies `OVERVIEW.md`,
   `README.md`, `LICENSE` from the repository root beside the existing copied `paseo-plugin.json`.
4. Root `package.json`: `name` becomes `@sflandergan/nono-paseo`, `version` becomes `0.1.0`,
   `description` is exactly "Runs Paseo's built-in OpenCode agents in a nono sandbox, with filtered
   Docker access per agent and Playwright Chromium support on macOS.", `license` is `Apache-2.0`,
   `repository` is `git+https://github.com/sflandergan/nono-paseo.git`; `private: true` stays.
5. `paseo-plugin.json`: only its `description` changes, to the identical sentence; id, name, and
   requirements are untouched.

**Test scenarios:**

Grouped by `test/packaging/package-contents.test.mjs`:

- a private package with scripts and dependencies is published as a public package without them
- the plugin shows the same description in Paseo and on npm
- a bundled package is listed with its name, version, and full license text
- a package with two bundled files is listed once
- a bundled package with a scoped name is listed once under its full name
- a bundled package without a license file stops the build and is named in the error

**Constraints:**
- Helpers are plain `.mjs` modules with a header comment stating the file's purpose; the existing
  TypeScript audits and Prettier scripts do not cover them, so keep their style consistent with
  `scripts/build.mjs` by hand.
- Tests use made-up example packages and versions, so neither a release nor a dependency upgrade
  changes them. Only the description scenario reads the repository's own manifests.
- Fake package trees in tests are created below `${TMPDIR:-/tmp}/nono-paseo/` (mode `0700`,
  removed afterwards), matching the existing unit tests.
- The `pnpm test` script gains `test/packaging/*.test.mjs`; nothing else about the gate changes.
- A missing license is a build failure, never a warning: a new dependency cannot ship without its
  notice.

**Verify:** `node --test test/packaging/package-contents.test.mjs` passes; `pnpm build` then
`ls dist` shows exactly `LICENSE OVERVIEW.md README.md THIRD-PARTY-NOTICES index.server.ts
package.json paseo-plugin.json`, and `dist/THIRD-PARTY-NOTICES` lists `lossless-json` with its
license text. Full gate: `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build`.

**Commit:** `build: pack the plugin as an npm package in dist (#56)`
