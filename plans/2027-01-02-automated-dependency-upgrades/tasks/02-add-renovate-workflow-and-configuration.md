# Task 02: Add Renovate workflow and configuration

**Objective:** Self-hosted Renovate runs daily from `main`, tracks every pin in the spec within the
groups and merge rules it states, and ships with auto-merge still off.

**Depends on:** Task 01 (`test/integration/Dockerfile` pin shapes)

**Files:**
- Create: `.github/workflows/renovate.yml` — daily and manual runs, App token exchange, pinned
  Renovate action and image
- Create: `.github/renovate.json` — managers, groups, merge rules, and release-age settings
- Create: `.github/CODEOWNERS` — code-owner review for everything under `.github/`
- Modify: `pnpm-workspace.yaml` — pnpm's 3-day minimum release age with the Paseo exemption
- Test: `test/packaging/renovate-configuration.test.mjs` — exact match counts for each custom
  manager against Tasks 01's pin shapes

**Declarations:**

Workflow shape (`.github/workflows/renovate.yml`, condensed):

```yaml
name: Renovate
on:
  schedule:
    - cron: "17 3 * * *"
  workflow_dispatch:
    inputs:
      dry-run:
        type: boolean
        default: false
permissions:
  contents: read
jobs:
  renovate:
    if: github.ref == 'refs/heads/main'
    environment: renovate
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/create-github-app-token@<sha> # v<version>
        id: app-token
        with:
          app-id: ${{ vars.RENOVATE_APP_ID }}
          private-key: ${{ secrets.RENOVATE_APP_PRIVATE_KEY }}
      - uses: renovatebot/github-action@<sha> # v<version>
        with:
          token: ${{ steps.app-token.outputs.token }}
          renovate-image: ghcr.io/renovatebot/renovate:<version>@sha256:<digest>
# with env RENOVATE_DRY_RUN=full when inputs.dry-run is true
```

Configuration shape (`.github/renovate.json`, condensed; matchStrings bodies are the worker's,
pinned by the test counts below):

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "branchPrefix": "chore/renovate-",
  "squash": true,
  "dependencyDashboard": true,
  "minimumReleaseAge": "3 days",
  "customManagers": [
    { "description": "BuildKit image: version in the docker-builder-image.ts comment beside its digest",
      "managerFilePatterns": ["/docker-builder-image\\.ts$/"],
      "datasource": "github-releases", "depName": "moby/buildkit",
      "groups": ["currentValue = v<version> from the comment, -rootless kept",
                 "currentDigest = the pinned sha256 beside it",
                 "stable -rootless tags only; release candidates never match"] },
    { "description": "gh downloads: one (version, checksum) pair per architecture",
      "datasource": "github-release-attachments", "depName": "cli/cli",
      "groups": ["packageName = gh_<version>_linux_<arch>.tar.gz per architecture",
                 "currentValue = version, currentDigest = checksum"] },
    { "description": "OpenCode downloads: one (version, checksum) pair per architecture",
      "datasource": "github-release-attachments", "depName": "anomalyco/opencode",
      "groups": ["packageName = opencode-linux-x64.tar.gz / opencode-linux-arm64.tar.gz only",
                 "currentValue = version, currentDigest = checksum",
                 "cli-rs-* assets never match"] },
    { "description": "nono pack version in the Dockerfile's nono pull line",
      "datasource": "github-tags", "depName": "nolabs-ai/nono-packs",
      "groups": ["extractVersion strips the opencode-v prefix from opencode-v* tags"] },
    { "description": "NODE_VERSION env in both workflows",
      "managerFilePatterns": ["/ci\\.yml$/", "/release\\.yml$/"],
      "datasource": "node", "depName": "node" },
    { "description": "Renovate image pin in renovate.yml",
      "managerFilePatterns": ["/renovate\\.yml$/"],
      "datasource": "docker", "depName": "ghcr.io/renovatebot/renovate",
      "groups": ["currentValue = image version, currentDigest = image digest"] }
  ],
  "packageRules": [
    { "description": "Routine patch/minor/digest updates merge unattended once staged on",
      "matchUpdateTypes": ["patch", "minor", "digest"], "automerge": false },
    { "description": "Paseo npm packages are exempt from the release-age setting",
      "matchPackageNames": ["@getpaseo/client", "@getpaseo/plugin"],
      "minimumReleaseAge": null },
    { "description": "Paseo packages and image update together, majors included; maintainer merges",
      "matchPackageNames": ["@getpaseo/client", "@getpaseo/plugin", "ghcr.io/getpaseo/paseo"],
      "groupName": "Paseo", "separateMajorMinor": false, "automerge": false },
    { "description": "nono image and pack; maintainer merges (tag-commit dates are not trusted)",
      "matchPackageNames": ["ghcr.io/nolabs-ai/nono", "nolabs-ai/nono-packs"],
      "groupName": "nono", "automerge": false },
    { "description": "Actions and the Renovate image; maintainer merges",
      "matchManagers": ["github-actions"],
      "matchPackageNames": ["ghcr.io/renovatebot/renovate"],
      "groupName": "Actions and Renovate", "automerge": false },
    { "description": "OpenCode versions and checksums; merges unattended once staged on",
      "matchDatasources": ["github-release-attachments"],
      "matchPackageNames": ["anomalyco/opencode"],
      "groupName": "OpenCode", "automerge": false },
    { "description": "Weekly lockfile refresh for indirect dependencies; merges unattended once staged on",
      "matchUpdateTypes": ["lockFileMaintenance"],
      "schedule": ["before 5am on monday"], "automerge": false }
  ]
}
```

`pnpm-workspace.yaml` gains, beside the existing `allowBuilds`:

```yaml
minimumReleaseAge: 4320
minimumReleaseAgeExclude:
  - "@getpaseo/client"
  - "@getpaseo/plugin"
```

**Flow:**

1. `renovate.yml`: daily cron plus `workflow_dispatch`; the job runs only from `main`, in the
   `renovate` environment, with `contents: read`. Resolve both actions' latest stable tags to
   commit SHAs (peeling annotated tags, per `docs/CI.md`) and pin SHA + version comment; pin the
   Renovate image by version and digest through the action's `renovate-image` input — verify that
   input name against the pinned action version before using it. The `dry-run` input sets
   `RENOVATE_DRY_RUN=full` for Task 05.
2. `renovate.json` custom managers: one per pin the built-in managers cannot track — BuildKit,
   gh, OpenCode, the nono pack, `NODE_VERSION`, and the Renovate image — capturing version and
   digest or checksum together exactly as declared. Built-in managers cover the rest: npm,
   `packageManager`, the Dockerfile `FROM` images, the Docker CLI copies, and GitHub Actions.
3. `renovate.json` package rules in the declared order: routine patch/minor/digest auto-merge
   (staged off), the `@getpaseo/*` age exemption, then the manual groups (Paseo with majors kept
   in-group, nono, Actions and Renovate) and the staged-off OpenCode and lockfile rules. A minor
   update of a `0.x` dependency is a minor update under Renovate's update typing; no extra rule.
   Other majors keep Renovate's default separate-pull-request behavior, one per dependency.
4. `CODEOWNERS`: the single line `.github/ @sflandergan`.
5. `pnpm-workspace.yaml`: add the declared age settings; `allowBuilds` stays byte-identical.

**Test scenarios:**
- the pinned Docker builder image is found exactly once by its update rule
- the gh version and checksum pairs are found exactly twice in the integration Dockerfile
- the OpenCode version and checksum pairs are found exactly twice in the integration Dockerfile
- the nono pack version is found exactly once in the integration Dockerfile
- the Node.js version is found exactly twice, once in each workflow that sets it
- the Renovate image version and digest are found exactly once in the Renovate workflow

**Constraints:**
- The workflow mounts no Docker socket and the configuration sets no post-upgrade commands or
  `postUpdateOptions`; Renovate's own lockfile update still produces `pnpm-lock.yaml` in each
  pull request.
- No manager or rule matches `paseo-plugin.json`: `requirements.paseo` stays a maintainer decision
  in the Paseo pull request.
- No rule exempts security updates from the 3-day age; Dependabot alerts (Task 04) are the
  immediate signal.
- The three auto-merge groups ship with `automerge: false`; Task 06 flips them.
- Each group keeps at most one open pull request, which newer versions update in place
  (Renovate's default branch reuse — no rule disables it), and every auto-merge group's pins are
  exercised by `check` or `integration` on its pull request; Task 05's trial confirms.
- Test scenarios apply each custom manager's own match strings from `renovate.json` to its target
  files and assert the exact counts above, so a refactor that silently drops a pin fails a test
  (`docs/TESTING.md`: lowest layer, observable results).

**Verify:** `node --experimental-import-text --test test/packaging/renovate-configuration.test.mjs`
— all scenarios pass; `node -e` JSON-parse of `.github/renovate.json`; then `pnpm test` and the
full baseline. Renovate validates the configuration for real in Task 05's dry run

**Commit:** `chore: add self-hosted Renovate workflow and configuration`
