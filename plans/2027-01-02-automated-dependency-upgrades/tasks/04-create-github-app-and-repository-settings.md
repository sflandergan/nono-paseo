# Task 04: Create GitHub App and repository settings

**Objective:** The maintainer creates the private GitHub App, its environment secret, the
`Protect main` ruleset, and Dependabot alert settings exactly as the workflow and spec require.

**Depends on:** Task 02 (secret, variable, and environment names defined there)

**Files:** None — GitHub settings only, applied by the maintainer by hand. This is rollout step 1
in the spec; it may be done before the setup pull request merges and must be done before Task 05.

**Declarations:** None

**Test scenarios:** None

**Flow:**

1. Create a private GitHub App owned by the maintainer, named `nono-paseo Renovate`. Permissions:
   read-write — Contents, Pull requests, Workflows, Issues, Commit statuses; read-only —
   Metadata, Checks, Dependabot alerts; nothing else. Webhook: none. Do not add the App to any
   ruleset bypass list.
2. Install the App only on `sflandergan/nono-paseo`. Note its App ID.
3. Settings → Secrets and variables → Actions → Variables: create `RENOVATE_APP_ID` with the App
   ID from step 2.
4. Settings → Environments: create `renovate` with deployment branches limited to `main` only.
   Inside it, add secret `RENOVATE_APP_PRIVATE_KEY` holding the App's private key (`.pem`
   contents, generated under the App's settings). Only the `main` branch runs may deploy to this
   environment, which is what Task 02's `if: github.ref == 'refs/heads/main'` also enforces.
5. Rulesets → `Protect main` (existing ruleset on `main`): require the `check` and `integration`
   status checks, accepting them only from GitHub Actions; no bypass actors; do not enable
   "require branches to be up to date before merging".
6. Enable Dependabot alerts (`gh api -X PUT
   repos/sflandergan/nono-paseo/vulnerability-alerts`). Confirm Dependabot version updates stay
   off: no `dependabot.yml` exists and none is created by this plan.

**Constraints:**
- The private key exists only as the environment secret and on the App; it is never committed and
  every use is a short-lived, repository-scoped installation token minted by the workflow.
- Auto-merge remains disallowed in repository settings until Task 06 — the configuration's staged
  `automerge: false` (Task 02) is the guard until then, per the spec's rollout warning.

**Verify:** `gh api repos/sflandergan/nono-paseo/environments/renovate` shows the `main`-only
deployment branch; `gh api repos/sflandergan/nono-paseo/actions/variables/RENOVATE_APP_ID` returns
the App ID; `gh api repos/sflandergan/nono-paseo/rulesets` shows `Protect main` requiring `check`
and `integration` with no bypass; `gh api repos/sflandergan/nono-paseo/vulnerability-alerts`
confirms alerts enabled

**Commit:** None (no repository change)
