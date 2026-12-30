# Publish the plugin on npm Implementation Plan

**Goal:** Publish `@sflandergan/nono-paseo` on npm through staged, manually approved releases and
list it in the Paseo plugin registry, starting with `0.1.0`.

**Approach:** `pnpm build` turns `dist/` into the npm package itself (generated `package.json`,
copied listing files, generated third-party notices). The integration suite installs the unpacked
tarball instead of loose files from `dist/`, and a tag-triggered release workflow stages that tested
tarball on npm with trusted publishing; the maintainer's 2FA approval publishes it. No production
code under `src/` changes, so runtime behaviour and the automatic pack pull (ADR 0001) stay as they
are. UI-design preflight: the spec's `## UI Design` marker is `ui-design: not-required`, which
matches the content (no screen or user interface changes); the standard path applies.

**File tree:**

```text
package.json (modified)
paseo-plugin.json (modified)
OVERVIEW.md (new)
README.md (modified)
scripts/
├─ build.mjs (modified)
├─ package-contents.mjs (new)
└─ check-release-tag.mjs (new)
test/packaging/
├─ package-contents.test.mjs (new)
└─ release-tag.test.mjs (new)
test/integration/support/
└─ container.ts (modified)
.github/workflows/
├─ ci.yml (modified)
└─ release.yml (new)
docs/
├─ RELEASING.md (new)
├─ ARCHITECTURE.md (modified)
├─ CI.md (modified)
└─ TESTING.md (modified)
AGENTS.md (modified)
```

**Call flow:**

```text
pnpm build
└─► build script (modified)
    ├─► bundledPackageRoots (new)
    ├─► thirdPartyNotices (new)
    └─► publishedPackageJson (new)

push of a v* tag
└─► releaseTagMatchesVersion (new)
    └─► CI gate through workflow_call (modified)
        └─► npm stage publish ─▷ [npm registry]
```

**Domain model:** This plan changes no production code, so it implements no glossary term and
introduces or reuses no value objects. "Package" (`@sflandergan/nono-paseo`) and "Pack"
(`nolabs-ai/opencode`) are the spec's plain terms; the glossary does not change. All new code is
build tooling and tests, named after the concrete effect (see `docs/CODING_GUIDELINES.md`).

**Decisions beyond the spec:**

- Assumption: dedicated `check-release-tag.mjs` script, unit-tested, called by `release.yml`
  (user-confirmed) — inline workflow shell cannot be unit-tested without duplicating the logic.
- Assumption: the integration suite packs `dist/` itself when no package directory is supplied, so
  local `pnpm build && pnpm test:integration` keeps working (user-confirmed); CI packs once, sets
  `NONO_PASEO_PACKAGE_DIR` to the unpacked copy, and uploads that same tarball, so the staged
  artifact is byte-identical to the tested one.
- The tarball is uploaded as a workflow artifact named `npm-package` only when `ci.yml` runs
  through `workflow_call` (user-confirmed); PR and `main` runs pack, unpack, and test the tarball
  without uploading. The name is the contract between the gate and the staging job.
- The shared description is exactly: "Applies the official nono OpenCode profile to Paseo's
  built-in OpenCode agents and mediates their Docker access." — minimal extension of today's
  sentence that covers Docker access, as the spec requires.
- Generated `package.json` key order is name, version, description, license, repository, type,
  publishConfig — deterministic bytes keep reviews and tests stable.
- `THIRD-PARTY-NOTICES` format: a header naming the package and version, then one entry per bundled
  package (`<name>@<version>`, blank line, license text verbatim), sorted by name then version;
  multiple files of one package produce one entry. License file candidates, first alphabetical
  match wins: `LICEN[CS]E*`, then `COPYING*` (any extension, case-insensitive).
- Links from `OVERVIEW.md` and `README.md` to repository documents are absolute
  `https://github.com/sflandergan/nono-paseo/blob/main/...` URLs, because the same files render on
  the npm package page and in the registry, where relative `docs/` links break.
- The container fixture copies all seven packaged files into `/fixtures/plugin`, not only the two
  the plugin loads — the suite then proves the package exactly as a user installs it.
- The staging job installs exactly `npm@11.15.0` (the spec's minimum) so the stage command's
  behaviour is pinned; `NODE_AUTH_TOKEN` is never set, because trusted publishing uses the job's
  OIDC identity.
- The SHA-512 integrity written to the job summary uses npm's own `sha512-<base64>` form, so the
  maintainer can compare it character-for-character with `npm stage download` output.
- If the implementation-time dry run shows `npm stage publish` refuses a tarball file, the staging
  job stages the unpacked `package/` directory instead (same contents; integrity still computed on
  the tarball before unpacking).
- `AGENTS.md` links to `docs/RELEASING.md` at the end of its Verification Baseline section, the
  one place every session already reads.
- New build-tooling tests live in `test/packaging/` and run through an extended `pnpm test`
  script; the helpers stay plain `.mjs` beside `scripts/build.mjs` (user-confirmed), outside the
  TypeScript audit surface.

**Global constraints:**

- Work on the existing branch for issue #56 (PR #60); never commit to `main`. Publish with the
  `git-publish` skill.
- The plugin id stays `nono-paseo`; the root `package.json` stays `private: true`; the version is
  set only in the root `package.json`.
- Published versions are never replaced and tags are never moved; a broken release is fixed by a
  new patch version and deprecating the broken one on npm.
- Only the staging job in `release.yml` holds `id-token: write`; it checks out nothing, installs no
  dependencies, and carries no npm token (`docs/adr/0012-staged-npm-releases.md`).
- Every GitHub Action is pinned to a full commit SHA with the version tag in a trailing comment
  (`docs/CI.md`).
- Test names state the situation and the expected outcome in domain terms with concrete values
  (`docs/TESTING.md`); throwaway state goes below `${TMPDIR:-/tmp}/nono-paseo/`.
- Verification baseline for code tasks, in order: `pnpm run typecheck`, `pnpm test`,
  `pnpm run format:check`, `pnpm build`, `pnpm test:integration` (`docs/TESTING.md`).

**Docs used:** spec (`plans/2026-12-28-publish-npm-package/spec.md`), ADR 0012, ADR 0001,
`docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/CI.md`,
`docs/CODING_GUIDELINES.md`, `docs/contexts/runtime-security/CONTEXT.md`, `README.md`,
`scripts/build.mjs`, `.github/workflows/ci.yml`, `test/integration/support/container.ts`
(`assertBuiltArtifact`, `fixtureCopies`), `test/integration/support/environment.ts` (plugin install
from `/fixtures/plugin`).

**Verification baseline:** `pnpm run typecheck && pnpm test && pnpm run format:check && pnpm build
&& pnpm test:integration` for code tasks; task-specific probes (tarball dry run, tag script exit
codes, reading `dist/THIRD-PARTY-NOTICES`) are listed per task.

| Done | Task | Objective | File |
|---|---|---|---|
| [ ] | 01 Registry listing and README install path | `OVERVIEW.md` states purpose, prerequisites, access, and limits; README leads with the npm install | [tasks/01-registry-listing-and-readme.md](tasks/01-registry-listing-and-readme.md) |
| [ ] | 02 Build the npm package into dist | The build writes the seven publishable files and refuses packages without license notices | [tasks/02-build-npm-package.md](tasks/02-build-npm-package.md) |
| [ ] | 03 Integration suite verifies the unpacked tarball | The suite installs the unpacked tarball locally and in CI, and CI uploads it on release runs | [tasks/03-integration-tarball.md](tasks/03-integration-tarball.md) |
| [ ] | 04 Stage tagged releases for npm approval | A `v*` tag builds, verifies, and stages the tested tarball; nothing publishes without 2FA approval | [tasks/04-release-workflow.md](tasks/04-release-workflow.md) |
| [ ] | 05 Document releasing and CI behaviour | `docs/RELEASING.md` and the CI, testing, and architecture docs describe the implemented flow | [tasks/05-maintainer-docs.md](tasks/05-maintainer-docs.md) |
| [ ] | 06 Release 0.1.0 and list the plugin | Manual rollout after merge and #58: npm setup, first staged release, registry submission | [tasks/06-first-release-rollout.md](tasks/06-first-release-rollout.md) |
