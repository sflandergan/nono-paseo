# Task 03: Integration suite verifies the unpacked tarball

**Objective:** The Docker integration suite installs the unpacked npm tarball locally and in CI, and
a release run uploads that same tarball for staging.

**Depends on:** Task 02 (the build writes the seven package files and a generated manifest)

**Files:**
- Modify: `test/integration/support/container.ts` — validates and installs the unpacked package
- Modify: `.github/workflows/ci.yml` — `workflow_call` trigger; integration packs, unpacks, uploads

**Declarations:**

```ts
// test/integration/support/container.ts (changed)
export const PACKAGE_DIRECTORY_VARIABLE = "NONO_PASEO_PACKAGE_DIR";
export const PACKAGE_FILES: readonly string[] = [
  "LICENSE",
  "OVERVIEW.md",
  "README.md",
  "THIRD-PARTY-NOTICES",
  "index.server.ts",
  "package.json",
  "paseo-plugin.json",
];

/** The directory named by PACKAGE_DIRECTORY_VARIABLE, or dist/ packed and unpacked by the suite. */
function resolvePackageDirectory(t: TestContext): string;
function assertBuiltArtifact(packageDirectory: string): void;
function configureContainer(/* existing parameters */ packageDirectory: string): GenericContainer;
function fixtureCopies(packageDirectory: string); // existing return type
```

**Flow:**

```text
pnpm test:integration
└─► startContainer(t) → ContainerHandle (modified)
    ├─► resolvePackageDirectory(t) → packageDirectory (new)
    ├─► assertBuiltArtifact(packageDirectory) (modified)
    └─► configureContainer(..., packageDirectory) → container (modified)
        ├─► fixtureCopies(packageDirectory) → files to copy (modified)
        └─▷ [Docker] create the container with the package in /fixtures/plugin
```

1. `resolvePackageDirectory`: returns the directory from `NONO_PASEO_PACKAGE_DIR` when set.
   Otherwise it packs `dist/` with `npm pack` into a temp directory below
   `${TMPDIR:-/tmp}/nono-paseo/`, unpacks it there, returns the unpacked `package/` directory, and
   registers cleanup on the test context. `assertBuiltArtifact`: rejects the package when its file
   list is not exactly `PACKAGE_FILES`, when the plugin manifest id is not `nono-paseo`, when
   `dist/index.server.ts` is older than the newest file under `src/`, or when the packaged
   entrypoint is not byte-identical to `dist/index.server.ts`. The age check reads `dist/` because
   `npm pack` sets every file's modification time to 1985.
2. `fixtureCopies`: copies all seven packaged files from the package directory to
   `/fixtures/plugin/`, so the daemon installs the package exactly as a user would. No scenario
   changes: every existing scenario runs against the unpacked package unchanged.
3. CI `integration` job: after `pnpm build`, creates `$RUNNER_TEMP/npm-package/` (`npm pack` fails
   when the destination is missing), packs `./dist` into it with `--pack-destination`, unpacks the
   tarball under its `unpacked/` subdirectory, and runs `pnpm test:integration` with
   `NONO_PASEO_PACKAGE_DIR` set to that unpacked `package/` directory — the suite then validates and
   installs the workflow's copy instead of packing again.
4. CI uploads the `.tgz` file as the `npm-package` artifact only when `inputs.upload-package` is
   true, and fails when the file is missing (`if-no-files-found: error`). Packing, unpacking, and
   testing the tarball happen on every run.
5. `ci.yml` gains a `workflow_call` trigger with the boolean input `upload-package` (default
   `false`), so `release.yml` (Task 04) can call it as the verification gate; the existing
   pull-request, `main`-push, and dispatch triggers are unchanged.

**Test scenarios:** None new. The existing scenarios in
`test/integration/profile-application.test.ts` are the test, now driven against the unpacked
tarball; the suite's own artifact assertions (exact file list, manifest id, entrypoint age and
contents) are the new checks.

**Constraints:**
- Local contract is unchanged: `pnpm build && pnpm test:integration` with no environment variable
  packs and unpacks by itself and refuses a stale `dist/` exactly as before.
- The uploaded tarball is the file the workflow packed before the suite ran; the suite never
  re-packs in CI, so staged bytes are the tested bytes.
- `actions/upload-artifact` is a new action in this repository: resolve its current release tag to
  the peeled commit SHA and pin it with the trailing version comment (`docs/CI.md`).

**Verify:** `pnpm build && pnpm test:integration` passes locally (suite packs itself); re-running
with `NONO_PASEO_PACKAGE_DIR` pointing at a manually unpacked tarball also passes, and corrupting
that directory (extra file) makes the suite fail before any container starts. On the pull request,
the CI integration job shows the pack, unpack, and test steps with no artifact upload.

**Commit:** `test: verify the unpacked npm tarball in the integration suite (#56)`
