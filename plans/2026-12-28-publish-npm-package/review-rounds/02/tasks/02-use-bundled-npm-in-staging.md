# Task 02: Use the bundled npm in staging

**Objective:** The staging job stages with the npm bundled with Node 26 instead of installing
exactly `npm@11.15.0` over it, and fails loudly when that bundled npm is older than the staging
commands require.

**Depends on:** None

**Files:**
- Modify: `.github/workflows/release.yml` — `staging` job only

**Declarations:** None

**Flow:**

1. Delete the step named “Install npm 11.15.0” (`release.yml:52-53`: the global install of the
   pinned npm).
2. Where that step was, after `actions/setup-node` and before “Stage the npm package for
   approval”, add a guard step named “Check the bundled npm can stage packages”:

   ```yaml
   - name: Check the bundled npm can stage packages
     run: |
       version="$(npm --version)"
       major="${version%%.*}"
       minor="$(printf '%s' "$version" | cut -d. -f2)"
       if [ "$major" -lt 11 ] || { [ "$major" -eq 11 ] && [ "$minor" -lt 15 ]; }; then
         echo "Bundled npm $version cannot stage packages; npm 11.15.0 or newer is required" >&2
         exit 1
       fi
   ```

   This keeps the spec minimum (`spec.md:74`, `docs/RELEASING.md:24`: `npm stage *` needs npm
   11.15.0 or newer) as a *floor* checked at runtime, instead of an exact install (the exact pin
   was mandated by `plan.md:89` / `tasks/04-release-workflow.md:51`; this round supersedes it — see
   the round plan’s D2).
3. Leave the rest of the staging job unchanged: `setup-node` with `registry-url` and
   `package-manager-cache: false`, the tarball integrity step, and
   `npm stage publish ./*.tgz`.

**Test scenarios:**
- bundled npm `11.15.0`, `11.99.0`, and `12.0.0` pass the guard
- bundled npm `11.14.9` and `10.9.0` fail the guard with the naming message

**Constraints:**
- No registry code is installed in the staging job any more; the job keeps `id-token: write`
  without a preceding global install.
- The guard runs with the bundled npm from `actions/setup-node`; do not run `npm install -g`,
  `npx`, or any floating `npm@latest`/`npm@11` install instead.
- Change no permission, and do not add a checkout to the staging job.

**Verify:** Run the guard’s comparison logic standalone in a shell loop over `11.15.0 11.99.0
12.0.0 11.14.9 10.9.0` (same `major`/`minor` extraction) and confirm the accept/reject results in
Test scenarios. Then `grep -n "npm@" .github/workflows/release.yml` shows no global install, and
`pnpm test` passes. The workflow itself first really executes at the Task 06 rollout (tag push).

**Commit:** `ci: stage with the bundled npm behind a version guard (#56)`
