# GitHub CI Implementation Plan

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Run the repository's verification gate (`docs/TESTING.md`) on GitHub Actions for every
pull request and every push to `main`, so a red gate is visible on the PR instead of depending on
a local run.

**Architecture:** One new workflow file, `.github/workflows/ci.yml`, with two `ubuntu-24.04` jobs:
`check` runs the fast gate, and `integration` (after `check`) rebuilds `dist/` and runs the Docker
integration suite against the runner's own Docker daemon. A new `docs/CI.md` maps the workflow for
maintainers without duplicating the gate, and four role docs point at it from their Area Docs
sections.

**Tech Stack:** GitHub Actions; pnpm 12.26.0 (read from `packageManager` in `package.json`); Node
26; `actionlint` for local workflow verification.

## Global Constraints

Every task's requirements implicitly include this section. Values are copied from the spec
(`plans/2026-12-16-github-ci/spec.md`):

- The CI gate is the gate in `docs/TESTING.md`, in order: `typecheck`, `test`, `format:check`,
  `build`, `test:integration`.
- Both jobs run on `ubuntu-24.04`. `check` timeout is 10 minutes; `integration` timeout is 30
  minutes, above the suite's own 20-minute test timeout.
- Triggers: `pull_request`, `push` to `main`, and `workflow_dispatch`. Concurrency group per
  workflow and ref; `cancel-in-progress` is true only for `pull_request` events, so runs on
  `main` always finish.
- Workflow permissions: `contents: read`.
- All third-party actions are pinned to full commit SHAs with the version tag in a trailing
  comment. Tags at spec time: `actions/checkout` v7.0.1, `pnpm/action-setup` v6.1.1,
  `actions/setup-node` v7.2.0.
- Node setup uses `node-version: 26` and `cache: pnpm`; `pnpm/action-setup` reads `packageManager`
  (currently `pnpm@12.26.0`); install is `pnpm install --frozen-lockfile`.
- `integration` has `needs: check`, rebuilds `dist/` rather than downloading an artifact (no
  artifacts are uploaded and nothing is persisted between jobs), uses the runner's Docker daemon,
  and needs outbound network and no repository secrets.
- No path filters, matrix builds, multiple Node versions, retries, release/publish automation, or
  artifact uploads. An unavailable or failed integration job is a failure, never a skip.
- No `engines` field or `.node-version` file. No changes to `src/`, `test/`, the integration
  suite, the gate, `docs/TESTING.md`, `package.json`, or `AGENTS.md`.
- Making the jobs required status checks is a manual repository setting after the first green
  run, not part of the workflow.

## Domain model

This plan changes no production code under `src/`; it adds a GitHub Actions workflow under
`.github/` and documentation. It introduces no domain terms, modules, types, or value objects, and
the spec records that CI adds no glossary term or hard-to-reverse decision, so
`docs/contexts/runtime-security/CONTEXT.md`, the ADRs, and `docs/features/index.md` stay unchanged.

## Docs used

- `plans/2026-12-16-github-ci/spec.md` — the approved spec and requirements source (issue #13).
- `docs/agents/planner.md` — planner role rules, including the Domain model requirement above.
- `AGENTS.md` — branch/commit conventions and the verification baseline.
- `docs/TESTING.md` — the gate this workflow mirrors, and the never-skip rule.
- `docs/ARCHITECTURE.md`, `CONTEXT-MAP.md`, `docs/contexts/README.md`,
  `docs/contexts/runtime-security/CONTEXT.md` — ownership and domain language check: no new terms.
- `docs/adr/index.md` — no ADR governs or is changed by CI plumbing (per the spec).
- `docs/features/index.md` — capability maps unchanged; CI is not a feature.
- `docs/LOGGING.md` — read; CI adds no logging behavior.
- `docs/CODING_GUIDELINES.md` — checked; it governs TypeScript, and this plan changes no
  TypeScript.
- `package.json` and `pnpm-workspace.yaml` — consumed inputs: script names, `packageManager`
  pin, and the esbuild install-script allowance.
- `test/integration/Dockerfile` — precedent for pinning by digest with a version tag, which the
  workflow's action pinning matches.
- `docs/agents/brainstorm.md`, `docs/agents/review-plan.md`, `docs/agents/review-code.md` — the
  remaining Area Docs edit targets named by the spec.

UI design: the spec's `## UI Design` section says `ui-design: not-required`, and the spec is
workflow plumbing with no user interface, so there is no `ui-design.md` handoff, preview scenario,
or ui-integration evidence to plan.

## Planning decisions (no open questions)

Resolved during planning; the tasks below carry them as exact content:

- Workflow `name: CI`; jobs use their ids (`check`, `integration`) with no display-name override,
  matching the spec's branch-protection wording.
- The `integration` job repeats the `check` job's setup block (checkout, pnpm setup, Node 26
  setup with pnpm cache, frozen-lockfile install) and then runs `pnpm build` and
  `pnpm test:integration`, per the spec's step list.
- Action SHAs were resolved at planning time with `git ls-remote` (peeling the annotated
  `pnpm/action-setup` v6.1.1 tag); Task 1 re-verifies them before writing the file and stops if a
  tag has moved.
- Task split is two tasks: the workflow alone is reviewable and lint-verifiable without the docs,
  and the documentation alone is reviewable for accuracy against that workflow. The four Area Docs
  one-line edits fold into the documentation task.
- The working branch is already `chore/github-ci`, which follows the `AGENTS.md` convention; no
  rename task is needed.

## Verification baseline

Per the spec's Testing expectations, there are no unit tests for a workflow file:

- `actionlint` on `.github/workflows/ci.yml` passes (Task 1, locally).
- Prettier-checked paths are unaffected: `format:check` covers only `src/` and `test/`, which
  this plan does not touch, so no local `typecheck`/`test`/`build` run is part of any task.
- The PR's own CI run is the remaining verification, after push: both jobs must complete green.
  That first run is also the first real check of the Landlock assumption on GitHub-hosted
  `ubuntu-24.04` runners (see Rollout notes).
- Task 2 is documentation-only and needs no application checks (`docs/TESTING.md`).

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 1 | Add GitHub Actions CI workflow | Create `.github/workflows/ci.yml` with `check` and `integration` jobs mirroring the gate | `.github/workflows/ci.yml` | `actionlint` exits 0; six pinned `uses:` lines as listed | [tasks/01-add-github-actions-ci-workflow.md](tasks/01-add-github-actions-ci-workflow.md) |
| 2 | Document GitHub Actions CI workflow | Create `docs/CI.md` and point the four role docs' Area Docs sections at it | `docs/CI.md`, `docs/agents/brainstorm.md`, `docs/agents/planner.md`, `docs/agents/review-plan.md`, `docs/agents/review-code.md` | Placeholder gone from all four role docs; CI.md links resolve; scope limited to the five files | [tasks/02-document-github-actions-ci-workflow.md](tasks/02-document-github-actions-ci-workflow.md) |

Task 2 depends on Task 1: `docs/CI.md` describes the workflow Task 1 creates.

## Rollout notes (not tasks)

- **Landlock (risk).** Whether GitHub-hosted `ubuntu-24.04` runners support Landlock inside a
  container with all capabilities dropped is unverified. If the first PR CI run fails on
  enforcement, report it with the failing step's output and decide on a different runner; do not
  skip or weaken the job. `docs/CI.md` (Task 2) records this caveat.
- **Network flakiness.** The integration job depends on image and binary downloads. No retries are
  added; a transient failure is re-run manually.
- **Branch protection.** After the first green run, a maintainer may mark `check` and
  `integration` as required status checks in repository settings. `docs/CI.md` records this
  manual follow-up.
