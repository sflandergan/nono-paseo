# Task 01: Centralize the workflow Node version

**Objective:** The Node version has one literal per workflow file instead of four, and every action
pin stays in a form a future Dependabot `github-actions` config can update, without adding that
config in this PR.

**Depends on:** None

**Files:**
- Modify: `.github/workflows/ci.yml` — jobs `check` and `integration`
- Modify: `.github/workflows/release.yml` — jobs `tag-check` and `staging`

**Declarations:** None

**Flow:**

1. Add a workflow-level environment entry to each file, directly under `permissions:`:

   ```yaml
   env:
     NODE_VERSION: "26"
   ```

   Change nothing else about the jobs.
2. In `ci.yml`, replace both `node-version: 26` lines (jobs `check` and `integration`) with
   `node-version: ${{ env.NODE_VERSION }}`.
3. In `release.yml`, replace both `node-version: 26` lines (jobs `tag-check` and `staging`) with
   `node-version: ${{ env.NODE_VERSION }}`. The `gate` job is a reusable-workflow call and has no
   `setup-node` step; `ci.yml`’s own workflow-level env applies inside the called workflow.
4. Leave every `uses:` line byte-identical: full-SHA pins with the trailing `# vX.Y.Z` version
   comment (`actions/checkout`, `actions/setup-node`, `pnpm/action-setup`,
   `actions/download-artifact`, `actions/upload-artifact`). Do not add
   `.github/dependabot.yml` in this PR.

**Test scenarios:** None — workflow configuration with no unit-test surface; the assertions below
are the check.

**Constraints:**
- The staging job must not gain a checkout: it reads no repository files, so a `.node-version`
  file or composite action is not an option there (`docs/CI.md` “Release workflow”).
- Keep the pinning rule in `docs/CI.md` true: SHA plus version comment per `uses:` line, updated
  in every job that uses the action. Centralizing the Node version does not change it.
- Change no other step, permission, or input in either workflow.

**Verify:** `grep -rn "node-version" .github/workflows/` shows exactly one `NODE_VERSION: "26"`
definition per file and four `${{ env.NODE_VERSION }}` uses, with no remaining `node-version: 26`
literal. `git diff` on both workflows shows no `uses:` line changed. Then `pnpm test` passes (the
workflows are not exercised by unit tests; CI is the workflow evidence).

**Commit:** `ci: centralize the Node version in the workflow env (#56)`
