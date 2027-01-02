# Task 03: Document Renovate updates

**Objective:** `docs/CI.md` and a new decision record state what is tracked, who merges it, and the
risks accepted, matching the workflow and configuration from Task 02.

**Depends on:** Task 02 (`renovate.yml`, `renovate.json` names and rules)

**Files:**
- Modify: `docs/CI.md` — dependency-update section plus updated action-pinning and
  branch-protection sections
- Create: `docs/adr/0013-self-hosted-renovate-for-dependency-upgrades.md` — the decision record
- Modify: `docs/adr/index.md` — the ADR 0013 index row

**Declarations:** None

**Test scenarios:** None

**Flow:**

1. `docs/CI.md` gains a dependency-updates section covering: the tracked pins and their groups
   (routine, OpenCode, lockfile refresh auto-merge once staged on; Paseo, nono, Actions and
   Renovate, and majors wait for the maintainer); the merge rule (patch or minor, CI exercises it,
   at least 3 days old by a trusted release date, `check` and `integration` green; held when no
   trusted date exists; security fixes get no exception); the GitHub App's name, permissions, and
   the `renovate` environment holding `RENOVATE_APP_PRIVATE_KEY` with `RENOVATE_APP_ID` as a
   repository variable, including how to rotate the key (generate a new one on the App, replace
   the secret); and rollback (disable the workflow, uninstall the App).
2. `docs/CI.md` action-pinning section: Renovate now proposes every action update by SHA and
   version comment; Actions and Renovate image updates are maintainer-merged, the rest follow the
   3-day auto-merge rule. The existing resolve-and-peel instructions stay as the manual fallback.
3. `docs/CI.md` branch-protection section: replace the maintainer-may-mark-checks-required
   paragraph with the two rulesets from the spec (required `check`/`integration` checks from
   GitHub Actions only, no bypass, branches need not be up to date; code-owner review for
   `.github/` with repository-admin bypass), Dependabot alerts on with version updates off, and
   auto-merge allowed in repository settings after rollout.
4. ADR 0013 follows ADR 0012's shape (Context, Decision, rejected alternatives, Consequences;
   `Status: Accepted <date>` with the date the task completes): self-hosted Renovate chosen over
   Dependabot (no BuildKit digest tracking) and hosted Renovate (no third-party writes); the
   GitHub App because `GITHUB_TOKEN` pull requests wait for manual approval on CI; the merge rule
   and grouping; and the accepted risk — CI guards against broken updates, not a compromised
   Renovate or leaked App key, with code-owner review of `.github/` files and the maintainer's npm
   2FA approval as the remaining defences.
5. `docs/adr/index.md`: add the 0013 row (Accepted) linking the new file.

**Constraints:**
- Documentation describes the shipped names exactly (`renovate` environment,
  `RENOVATE_APP_PRIVATE_KEY`, `RENOVATE_APP_ID`, `.github/renovate.json`, `chore/renovate-`
  branches) so `docs/CI.md` and the workflow cannot drift apart silently.
- No glossary or feature-map change (spec: repository tooling, no glossary change needed).

**Verify:** Documentation-only — no application checks (`docs/TESTING.md`). Confirm every relative
link in `docs/CI.md` and `docs/adr/index.md` resolves to an existing file

**Commit:** `docs: document Renovate dependency updates`
