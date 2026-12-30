# Task 05: Document releasing and CI behaviour

**Objective:** A maintainer can cut a release from `docs/RELEASING.md` alone, and the CI, testing,
and architecture docs describe the tarball gate and the release workflow as implemented.

**Depends on:** Tasks 02–04 (docs describe the build, the tarball suite plumbing, and the workflow)

**Files:**
- Create: `docs/RELEASING.md` — release flow, versioning, first-time npm setup, failure handling
- Modify: `docs/CI.md` — the release workflow and the tested tarball
- Modify: `docs/TESTING.md` — the integration suite installs the unpacked tarball
- Modify: `docs/ARCHITECTURE.md` — `dist/` is the npm package
- Modify: `AGENTS.md` — one-line link to `docs/RELEASING.md`

**Declarations:** None

**Flow:**

`docs/RELEASING.md` contains, in this order:

1. **Release flow:** a pull request sets the new version in the root `package.json` (and updates
   `OVERVIEW.md`/README when access, prerequisites, or limitations changed); after the merge the
   maintainer pushes `v<version>` on `main`; the release workflow verifies and stages the package;
   on a Mac the maintainer finds the stage ID with `npm stage list @sflandergan/nono-paseo`,
   downloads the staged tarball with `npm stage download <stage-id> --json` (npm 11.15.0 or newer;
   without `--json` npm shortens the integrity), compares the printed integrity with the staging
   job's summary, installs the unpacked directory in a separate Paseo
   home, and completes one sandboxed OpenCode turn; the maintainer approves the staged version on
   npm with 2FA — which publishes it as `latest`, what `paseo plugin update` offers — then creates
   the GitHub release from the tag.
2. **Versioning before 1.0:** every release increments the minor version, including fixes; link the
   [SemVer
   FAQ](https://semver.org/#how-should-i-deal-with-revisions-in-the-0yz-initial-development-phase).
   The GitHub release notes name breaking changes, a higher minimum Paseo version, and wider sandbox
   access.
3. **First-time npm setup (once):** the `sflandergan` account exists and needs 2FA for approvals;
   stage a version by hand once so npm creates the package with its public `0.0.0-stage`
   placeholder, then reject that staged version; configure trusted publishing for `release.yml`
   allowing only staging, with token publishing disallowed — immediately, because npm drops unused
   trusted-publishing configuration after two days. After approving the first release, check that
   `latest` points at it; if it still points at `0.0.0-stage`, run `npm dist-tag add
   @sflandergan/nono-paseo@<version> latest`.
4. **When a step fails:** tag check or gate fails → nothing staged, fix on `main`, release a new
   version, never move the tag; staging fails → rerun the job against the same tarball; the macOS
   check fails → reject the staged version, fix, release a new version; a published version is
   broken → publish a fixed minor version and deprecate the broken one (published versions are never
   replaced); the registry reviewer objects to the automatic pack pull → the npm package stays
   available and requiring a manual `nono pull` becomes a follow-up issue revisiting ADR 0001.
5. **Why it is built this way:** one short paragraph — trusted publishing stages without a token,
   only the staging job can stage, and nothing reaches users without the maintainer's 2FA approval;
   link ADR 0012.

`docs/CI.md` gains a release-workflow section: `release.yml` runs on `v*` tags, its tag check, the
`workflow_call` into `ci.yml` as the gate, the artifact `npm-package` uploaded only when the
`upload-package` input is true, and the staging job's `id-token: write` with no checkout, no
installs, and no token. The existing action-pinning rules are stated to cover the new actions.

`docs/TESTING.md` states that the integration suite installs the unpacked tarball (seven files,
refusing unexpected files, a stale `dist/`, and an entrypoint that differs from `dist/`), that `pnpm
build && pnpm test:integration` packs it locally when `NONO_PASEO_PACKAGE_DIR` is unset, and that CI
packs once, points the suite at the unpacked copy, and uploads that tarball on release runs. "Where
tests live" gains `test/packaging/` for the build and release tooling tests. A sentence notes the
by-hand checks that stay outside the gate (installing through `npm:`, the macOS staged-tarball
check).

`docs/ARCHITECTURE.md`'s "Source and installable artifact" section states that `dist/` is the npm
package — bundled entrypoint, copied manifest, generated `package.json`, `OVERVIEW.md`, `README.md`,
`LICENSE`, generated `THIRD-PARTY-NOTICES` — that Paseo installs the unpacked package directory,
and that the build refuses a bundled package without a license file. Build tooling stays outside
the artifact.

`AGENTS.md` gains one sentence at the end of Verification Baseline: "Releases follow
[docs/RELEASING.md](docs/RELEASING.md)." — a repository-root-relative link, matching the file's
existing relative-link style (this file is rendered from the repository, not from the package).

**Test scenarios:** None

**Constraints:**
- `docs/RELEASING.md` is written for the maintainer executing it, including the exact commands
  named above; ADR 0012 is linked, not restated.
- No other document changes its meaning: edits to `docs/CI.md`, `docs/TESTING.md`, and
  `docs/ARCHITECTURE.md` describe the implemented behaviour only.

**Verify:** Read all five files: every command in `docs/RELEASING.md` appears in this task, and the
docs named in `AGENTS.md` link resolves. Documentation-only task; no application checks (the
`AGENTS.md` edit is prose in the same section).

**Commit:** `docs: describe the npm release process (#56)`
