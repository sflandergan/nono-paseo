# Automated dependency upgrades Implementation Plan

**Goal:** Every pinned dependency is tracked by self-hosted Renovate, with unattended merging only
for updates the pull-request CI exercises and whose release age of at least 3 days can be trusted.

**Approach:** First reshape the pins Renovate cannot yet match (Dockerfile version/checksum pairs,
floating `docker:29-cli`, the BuildKit digest comment) and pin them with packaging tests. Then add
the Renovate workflow, its configuration under `.github/`, code-owner rules, and pnpm's release-age
setting, with auto-merge staged off. Documentation, the maintainer's GitHub App and ruleset setup, a
trial of the first pull requests, and a final PR that turns auto-merge on complete the rollout in
the spec's order.

**Domain model:** This plan changes no production code behavior — the only `src/` change is a
comment beside a digest in `docker-builder-image.ts`. No glossary terms are introduced or
implemented (see the spec's Documentation section).

## File tree

```text
.github/
├─ CODEOWNERS (new)
├─ renovate.json (new)
└─ workflows/
   └─ renovate.yml (new)
docs/
├─ CI.md (modified)
└─ adr/
   ├─ 0013-self-hosted-renovate-for-dependency-upgrades.md (new)
   └─ index.md (modified)
pnpm-workspace.yaml (modified)
src/runtime-security/docker-access/docker-builder/
└─ docker-builder-image.ts (modified)
test/
├─ integration/
│  └─ Dockerfile (modified)
└─ packaging/
   ├─ dependency-pins.test.mjs (new)
   └─ renovate-configuration.test.mjs (new)
```

## Call flow

No production call path changes. The Renovate run that the new workflow drives:

```text
Daily schedule and manual dispatch on main
└─► renovate.yml (new) ─▷ [GitHub App] exchange the private key for a repository-scoped token
    └─► renovate.json (new) ─▷ [GitHub] open or update one pull request per group
        └─► ci.yml ─▷ [GitHub Actions] check and integration jobs
```

## Decisions beyond the spec

Hardest to change first. Choices the spec states stay in their tasks.

- Assumption: dedicated `renovate` GitHub environment holding secret `RENOVATE_APP_PRIVATE_KEY`,
  with the App ID in repository variable `RENOVATE_APP_ID` — the spec names neither, and the
  workflow and rollout tasks must agree on them.
- Assumption: the configuration file is `.github/renovate.json` — the spec says a file under
  `.github/`; this is Renovate's auto-discovered name there.
- Assumption: the token exchange uses `actions/create-github-app-token` (pinned by SHA with a
  version comment) feeding `renovatebot/github-action`'s `token` input, and the action's
  `renovate-image` input carries the version-and-digest Renovate image pin — the spec requires both
  effects without naming the mechanisms.
- The workflow's daily cron governs checking, so the configuration sets no top-level schedule; the
  lockfile-refresh rule alone carries a Renovate schedule (`before 5am on monday`), which the daily
  03:17 UTC run satisfies on Mondays.
- Setup ships with auto-merge off: the routine, OpenCode, and lockfile rules carry `automerge:
  false` until the final rollout task flips them to `true`, because the spec warns that Renovate
  can merge pull requests itself before any repository setting takes effect.
- Rule order encodes the merge rule: the patch/minor/digest auto-merge rule comes first and the
  manual groups (Paseo, nono, Actions and Renovate) follow it with `automerge: false`, since later
  Renovate rules win; `automergeType` stays at its default so required checks gate every merge.
- Digest-only updates (`digest` update type) of routine pins such as the Docker CLI and BuildKit
  images auto-merge alongside patch and minor updates; digest-only updates in manual groups do not.
- The BuildKit manager reads `moby/buildkit` releases from the `github-releases` datasource, whose
  release dates Renovate can trust for the 3-day rule, matching `v<version>-rootless` tags only.
- Minimum-release-age exemptions use each tool's own mechanism at the same 3-day value: Renovate
  `minimumReleaseAge: "3 days"` with a rule nulling it for `@getpaseo/*`, and pnpm
  `minimumReleaseAge: 4320` with `minimumReleaseAgeExclude` listing both `@getpaseo/*` packages.
- `CODEOWNERS` holds the single entry assigning `.github/` to `@sflandergan`, the maintainer the
  spec names as code owner.
- Trial dry runs use a `dry-run` boolean input on `workflow_dispatch`, mapped to
  `RENOVATE_DRY_RUN=full`, so the saved plan's trial needs no workflow edit.
- Assumption: the new decision record is ADR 0013, the next free number in `docs/adr/index.md`.

## Global constraints

- No dependency version is bumped by the setup change; pinning `docker:29-cli` to the full version
  and digest its tag already points at is pinning, not a bump.
- SHA pins with version comments and digest pins are kept or added everywhere, including the two
  actions the new workflow uses.
- No commit carries a `Co-Authored-By` line (repository rule, and the spec's Renovate setting).
- Auto-merge stays off in the configuration until the final task, and no Renovate rule gives
  security fixes an exception to the 3-day rule.
- Plugin runtime behavior, sandbox profiles, the Docker daemon proxy, credential handling, and the
  release workflow do not change; `NODE_VERSION` keeps its current value in both workflows.
- Rollback at any point: disable the Renovate workflow and uninstall the GitHub App — nothing
  merges because of Renovate while it is off.

## Docs used

- `plans/2027-01-02-automated-dependency-upgrades/spec.md` (approved spec, issue #72)
- `docs/agents/planner.md`, `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`,
  `docs/contexts/runtime-security/CONTEXT.md`
- `docs/adr/index.md` (and ADR 0012 as the format model), `docs/features/index.md`
- `docs/LOGGING.md`, `docs/TESTING.md`, `docs/CODING_GUIDELINES.md`, `docs/CI.md`
- Renovate and pnpm documentation for configuration keys (`minimumReleaseAge`, `packageRules`,
  `customManagers`, pnpm's `minimumReleaseAgeExclude`)

## Verification baseline

For code changes, in order (`docs/TESTING.md`): `pnpm run typecheck`, `pnpm test`,
`pnpm run format:check`, `pnpm build`, then `pnpm build && pnpm test:integration`. The integration
suite is required because Task 01 changes `test/integration/Dockerfile` pins. Renovate's own
configuration is validated by the dry run in Task 05. Documentation-only tasks need no checks.

## Tasks

| Done | Task | Objective | Link |
|---|---|---|---|
| ☐ | 01 | Reshape pins so Renovate can match them, guarded by packaging tests | [tasks/01-prepare-pins-for-renovate-matching.md](tasks/01-prepare-pins-for-renovate-matching.md) |
| ☐ | 02 | Add the Renovate workflow, configuration, code-owner rules, and pnpm age settings | [tasks/02-add-renovate-workflow-and-configuration.md](tasks/02-add-renovate-workflow-and-configuration.md) |
| ☐ | 03 | Document Renovate in the CI guide and a new decision record | [tasks/03-document-renovate-updates.md](tasks/03-document-renovate-updates.md) |
| ☐ | 04 | Maintainer creates the GitHub App, environment, and the first repository settings | [tasks/04-create-github-app-and-repository-settings.md](tasks/04-create-github-app-and-repository-settings.md) |
| ☐ | 05 | Maintainer applies code-owner review and trials the first Renovate pull requests | [tasks/05-run-renovate-trial.md](tasks/05-run-renovate-trial.md) |
| ☐ | 06 | Turn on auto-merge for the routine, OpenCode, and lockfile groups | [tasks/06-enable-renovate-auto-merge.md](tasks/06-enable-renovate-auto-merge.md) |
