# Task 04: Harden the release tag entry check

**Objective:** Running `scripts/check-release-tag.mjs` directly always checks the tag, also through a
symlinked directory.

**Depends on:** None

**Files:**
- Modify: `scripts/check-release-tag.mjs` — detects direct execution with `import.meta.main`
- Test: `test/packaging/release-tag.test.mjs` — one added regression scenario

**Declarations:** None. `releaseTagMatchesVersion` and the command line arguments stay the same.

**Flow:**

```text
node scripts/check-release-tag.mjs <tag> <version>
└─► main(args) → exit code
    └─► releaseTagMatchesVersion(tag, version) → boolean
```

1. Replace the `isMainModule()` condition with `import.meta.main`, and remove `isMainModule` and the
   imports only it uses. Importing the module from a test must still not run the check.
2. `main` keeps its exit codes and messages: 0 on a match, 1 on a mismatch, a malformed version, or
   missing arguments.
3. The regression test creates a temporary directory containing a symbolic link to the repository
   root, runs the script through that link in a child process with `process.execPath`, and removes
   the directory afterwards.

**Test scenarios:**
- a mismatched tag is refused when the script is run through a symlinked directory

  Runs with tag `v0.2.0` and version `0.1.0`; expects exit code 1 and an error naming `v0.1.0`.
  It must fail before the fix, where the script exits 0 without output.

**Constraints:**
- Use test-driven development: see the scenario fail for that reason before changing the script. If
  it passes before the fix, stop and report that O1 does not reproduce.
- Create temporary files below `${TMPDIR:-/tmp}/nono-paseo/` with mode `0700`.
- `import.meta.main` needs a recent Node.js version; CI and the release workflow use Node 26.
- Do not change `.github/workflows/release.yml`.

**Verify:** `node --test test/packaging/release-tag.test.mjs` passes;
`node scripts/check-release-tag.mjs v0.1.0 0.1.0` exits 0 and
`node scripts/check-release-tag.mjs v0.2.0 0.1.0` exits 1. Then `pnpm test`.

**Commit:** `fix: always run the release tag check when executed (#56)`
