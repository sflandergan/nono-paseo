# Task 06: Enable Renovate auto-merge

**Objective:** After a passing trial, the three auto-merge groups merge unattended and GitHub
allows auto-merge in repository settings.

**Depends on:** Task 05 (trial evidence recorded on issue #72, all criteria passing)

**Files:**
- Modify: `.github/renovate.json` — flip `automerge` to `true` in the routine, OpenCode, and
  lockfile-refresh rules only

**Declarations:** None — the three booleans declared in Task 02 change value; no new shapes

**Flow:**

1. Branch from current `main` (the setup branch is merged; this is the spec's second pull
   request) and set `automerge: true` in exactly the three staged rules: routine patch/minor/
   digest, OpenCode group, lockfile refresh. The Paseo, nono, and Actions-and-Renovate rules keep
   `automerge: false`, and `automergeType` stays at its default so GitHub merges only once the
   required `check` and `integration` checks pass.
2. Open the pull request; CI must pass. The maintainer merges it (code-owner approval comes from
   the same maintainer under the ruleset's admin bypass — the author cannot approve their own
   pull request, and CI gating is unaffected).
3. Allow auto-merge in repository settings:
   `gh api -X PATCH repos/sflandergan/nono-paseo -f allow_auto_merge=true`.
4. Dispatch a dry run (`gh workflow run renovate.yml --ref main -f dry-run=true`) and confirm in
   its output that the three groups now report auto-merge enabled; then watch the next scheduled
   run or the first unattended merge of a routine, OpenCode, or lockfile pull request.

**Constraints:**
- No other rule changes value: Paseo, nono, Actions, Renovate-image, and all major updates still
  wait for the maintainer, and the 3-day rule applies with no security exception.
- If step 4 shows auto-merge on a group the trial did not pass, revert this change and disable
  the workflow until the spec is amended.

**Verify:** `gh workflow run renovate.yml --ref main -f dry-run=true` output shows the three
groups with auto-merge enabled; `gh api repos/sflandergan/nono-paseo` shows `allow_auto_merge:
true`; the pull request's `check` and `integration` jobs passed before merge

**Commit:** `chore: enable Renovate auto-merge for routine groups`
