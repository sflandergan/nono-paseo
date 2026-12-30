# Task 02: Build the npm package into dist

**Objective:** `pnpm build` writes the seven files of the publishable package into `dist/` and
refuses to produce a package whose bundled code carries no license notice.

**Depends on:** Task 01 (`OVERVIEW.md` exists at the repository root)

**Files:**
- Modify: `package.json` — scoped name, `0.1.0`, description, license, repository; test script gains the packaging tests
- Modify: `paseo-plugin.json` — description matches `package.json`
- Modify: `scripts/build.mjs` — bundles with a metafile, writes the generated files
- Create: `scripts/package-contents.mjs` — pure helpers for the generated manifest and notices
- Test: `test/packaging/package-contents.test.mjs` — unit tests over temp trees and the real manifests

**Declarations:**

```js
// scripts/package-contents.mjs
export function publishedPackageJson(rootManifest)
// -> { name, version, description, license, repository, type, publishConfig: { access: "public" } }

export function bundledPackageRoots(metafile)
// -> string[]: unique absolute package roots under node_modules, sorted

export async function thirdPartyNotices(metafile, repositoryRoot)
// -> string: header + one entry per bundled package; throws naming every package with no license file
```

`thirdPartyNotices` reads each bundled package's own `package.json` for its name and version.
Package roots come from the metafile's
input paths: the last `node_modules` segment ends the root (so pnpm's
`.pnpm/<id>/node_modules/<name>` layout resolves to `<name>`), plus one more segment for a scoped
`@scope/name`; inputs outside `node_modules` and external `@getpaseo/*` imports are not inputs and
never appear. License candidates in a package root, first alphabetical match wins, case-insensitive:
`LICEN[CS]E*`, then `COPYING*` (any extension).

**Flow:**

```text
pnpm build
└─► build script (modified)
    ├─► publishedPackageJson(rootManifest) → generated manifest object (new)
    ├─► thirdPartyNotices(metafile, repositoryRoot) → notices text (new)
    │   └─▷ [filesystem] read each bundled package's manifest and license file
    └─▷ [filesystem] write dist/package.json, dist/THIRD-PARTY-NOTICES; copy OVERVIEW.md, README.md, LICENSE
```

1. `publishedPackageJson`: picks only name, version, description, license, repository, type from
   the root manifest and adds `publishConfig.access: "public"`; no `private`, scripts, or
   dependencies, so the package needs no lock. Serialized with two-space indent and a trailing
   newline, keys in that order.
2. `thirdPartyNotices`: one entry per bundled package — `<name>@<version>`, blank line, license
   text verbatim — sorted by name then version, under a header naming
   `@sflandergan/nono-paseo@<version>`. A package with no license file, or an unreadable manifest,
   fails the whole build with an error naming that package; no notices file is silently shortened.
3. Build script: clears `dist/`, bundles `src/index.server.ts` with `metafile: true` (external
   `@getpaseo/*` unchanged), then writes the two generated files and copies `OVERVIEW.md`,
   `README.md`, `LICENSE` from the repository root beside the existing copied `paseo-plugin.json`.
4. Root `package.json`: `name` becomes `@sflandergan/nono-paseo`, `version` becomes `0.1.0`,
   `description` is the exact sentence pinned in `plan.md` under Decisions beyond the spec,
   `license` is `Apache-2.0`, `repository` is
   `git+https://github.com/sflandergan/nono-paseo.git`; `private: true` stays.
5. `paseo-plugin.json`: only its `description` changes, to the identical sentence; id, name, and
   requirements are untouched.

**Test scenarios:**

Grouped by `test/packaging/package-contents.test.mjs`:

- version 0.1.0 is published as @sflandergan/nono-paseo with public access and no scripts or
  dependencies
- when the root manifest and the plugin manifest are compared, their descriptions are the same
  sentence
- a bundled package at version 4.3.4 contributes its name, version, and full license text to the
  notices
- two bundled files from the same package at version 4.3.4 produce one notice entry
- a scoped package and a package installed by pnpm each appear once in the notices
- a bundled package with no license file stops the build and the failure names that package

**Constraints:**
- Helpers are plain `.mjs` modules with a header comment stating the file's purpose; the existing
  TypeScript audits and Prettier scripts do not cover them, so keep their style consistent with
  `scripts/build.mjs` by hand.
- Fake package trees in tests are created below `${TMPDIR:-/tmp}/nono-paseo/` (mode `0700`,
  removed afterwards), matching the existing unit tests.
- The `pnpm test` script gains `test/packaging/*.test.mjs`; nothing else about the gate changes.
- A missing license is a build failure, never a warning: a new dependency cannot ship without its
  notice.

**Verify:** `pnpm test test/packaging/package-contents.test.mjs` passes; `pnpm build` then
`ls dist` shows exactly `LICENSE OVERVIEW.md README.md THIRD-PARTY-NOTICES index.server.ts
package.json paseo-plugin.json`, and `dist/THIRD-PARTY-NOTICES` lists `lossless-json@4.3.4` with
license text. Full gate: `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build`.

**Commit:** `build: pack the plugin as an npm package in dist (#56)`
