# Task 04: Stage tagged releases for npm approval

**Objective:** Pushing a `v*` tag verifies the full gate and stages the tested tarball on npm; the
version reaches users only when the maintainer approves it with 2FA.

**Depends on:** Task 03 (`ci.yml` callable through `workflow_call`, uploading the `npm-package`
artifact when its `upload-package` input is true)

**Files:**
- Create: `.github/workflows/release.yml` — tag check, verification gate, staging job
- Create: `scripts/check-release-tag.mjs` — pure tag/version comparison with a thin CLI wrapper
- Test: `test/packaging/release-tag.test.mjs` — matching, mismatching, and malformed tags

**Declarations:**

```js
// scripts/check-release-tag.mjs
export function releaseTagMatchesVersion(tag, version)
// -> boolean: true only when version is \d+\.\d+\.\d+ and tag is exactly "v" + version
//
// CLI: node scripts/check-release-tag.mjs <tag> <version>
//      exits 0 on a match; exits 1 and names the expected tag otherwise
```

**Flow:**

```text
push of tag v<version>
├─► tag check job (new)
│   └─► releaseTagMatchesVersion(tag, version) → boolean (new)
├─► gate job: ci.yml(upload-package: true) → npm-package artifact (new)
└─► staging job(npm-package artifact) (new)
    ├─▷ [GitHub Actions] write the job summary (sha512-<base64> integrity)
    └─▷ [npm registry] npm stage publish (tarball) → staged version
```

1. Tag check job: checks out with `fetch-depth: 0`, reads the version from the root `package.json`,
   and runs `check-release-tag.mjs` with the tag name. It also fails unless the tagged commit is an
   ancestor of `origin/main` (`git merge-base --is-ancestor`). A malformed or mismatched tag
   stages nothing.
2. Gate job: needs the tag check job and calls `./.github/workflows/ci.yml` with
   `upload-package: true`. The called workflow's integration job packs the tarball, tests its
   unpacked copy, and uploads it.
3. Staging job: needs the gate job and is the only job with `id-token: write` (top-level permissions
   stay `contents: read` for the other jobs). It downloads the `npm-package` artifact with a
   SHA-pinned `actions/download-artifact`, never checks out the repository, never installs project
   dependencies, and sets no `NODE_AUTH_TOKEN`.
4. Staging job integrity: computes the tarball's SHA-512 and writes `sha512-<base64>` to the job
   summary, so the maintainer can compare it with the output of
   `npm stage download <stage-id> --json` on a Mac.
5. Staging job publish: sets up Node on the npm registry, installs exactly `npm@11.15.0`, and runs
   `npm stage publish` on the artifact's single `.tgz` file, given as a `./` path — trusted
   publishing ties the stage to this workflow in this repository, for staging only, and npm adds
   provenance automatically because the repository and package are public.
6. Failure behaviour: a failed tag check or gate stages nothing, and the fix ships as a new version
   (tags are never moved); a failed staging job is simply rerun against the same artifact tarball.

**Test scenarios:**

Grouped by `test/packaging/release-tag.test.mjs`:

- tag v0.1.0 is accepted for version 0.1.0
- tag v0.2.0 is refused for version 0.1.0
- tags 0.1.0, v0.1, and v0.1.0-rc1 are refused for version 0.1.0

**Constraints:**
- New actions (`actions/download-artifact`) are pinned to full commit SHAs with version comments;
  `actions/setup-node` reuses the SHA already pinned in `ci.yml`. No action is added at job level
  beyond the pinned checkout/setup/download steps.
- `npm stage publish` gets no `--provenance` flag and no access flag: provenance is automatic for
  public packages, and public access comes from the generated manifest's `publishConfig`.
- The workflow file must remain readable as the security boundary it is: permissions are declared
  at the top level and overridden only in the staging job.

**Verify:** `node --test test/packaging/release-tag.test.mjs` passes; `node
scripts/check-release-tag.mjs v0.1.0 0.1.0` exits 0 and `node scripts/check-release-tag.mjs v0.2.0
0.1.0` exits 1 naming `v0.1.0`; `npx npm@11.15.0 stage publish ./<tarball> --dry-run` on a locally
packed tarball lists the seven files. `release.yml` itself runs only on a tag push, so its first
real execution is Task 06.

**Commit:** `ci: stage tagged releases on npm for manual approval (#56)`
