# Task 05: Run the Renovate trial

**Objective:** The maintainer proves the spec's trial criteria on the merged setup before any
auto-merge is enabled, then merges the first upgrade pull requests by hand.

**Depends on:** Task 03 merged (setup pull request on `main`) and Task 04 complete

**Files:** None — maintainer-run trial; evidence is recorded on issue #72

**Declarations:** None

**Test scenarios:** None

**Flow:**

1. Apply repository setting 2 only now that `.github/CODEOWNERS` is merged: a second ruleset on
   `main` requiring code-owner review, which covers `.github/`; bypass list limited to repository
   admins (GitHub does not let authors approve their own pull requests).
2. Run a dry run: `gh workflow run renovate.yml --ref main -f dry-run=true`, then
   `gh run watch` the run it starts. From the run output confirm: every pin in the spec is listed
   (npm packages, `packageManager`, BuildKit image, Docker CLI image, gh, OpenCode, nono image and
   pack, both `NODE_VERSION` workflows, every Action, the Renovate image, the Paseo packages and
   image); the Paseo npm packages and image land in one pull request; BuildKit, gh, and OpenCode
   updates change version and digest or checksum together.
3. From the same dry run confirm the holding rules: an update younger than 3 days is held and
   listed on the dependency dashboard (a security fix is held the same way), and an auto-merge
   candidate without a trusted release date is held. If no young or undated candidate exists at
   trial time, record that explicitly with the dashboard evidence instead of claiming the check.
4. Drop the dry-run input (`gh workflow run renovate.yml --ref main`) so real pull requests open.
   On those branches confirm `pnpm install --frozen-lockfile` passes (via the PR's `check` job)
   and `allowBuilds` still works. Merge the first upgrade pull requests by hand; in a Paseo pull
   request, decide by hand whether to raise `requirements.paseo` in `paseo-plugin.json` —
   Renovate never edits it.
5. Confirm GitHub's refusals: a pull request with a failing required check cannot merge, and a
   Renovate-authored pull request changing `.github/` (for example an Actions group pull request)
   cannot merge without code-owner approval — the App has no bypass, unlike the maintainer's
   admin bypass.
6. Record the trial outcome (workflow run URLs, each criterion pass or not, held-item evidence)
   as a comment on issue #72.

**Constraints:**
- Any pin that cannot be tracked as the spec describes stops this plan: auto-merge stays off and
  the spec is amended before Task 06 (spec, Testing).
- The failing-check refusal is never bypassed to force a trial result; a red `main` after two
  green pull requests clash is handled by CI on `main` and the release gate, not by disabling
  checks.

**Verify:** The recorded run URLs show a green dry run listing every pin, first real pull requests
merged by hand with green `check`/`integration`, and both merge refusals observed; the issue #72
comment carries each criterion's evidence

**Commit:** None (no repository change)
