# Review round 01 — read-only gh configuration access (#32)

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.

**Goal:** Resolve the approved review findings on PR #34 (`feature/32-gh-config-read-access`) with
the smallest correct test, support, and documentation changes. No production behavior changes.

## Review context

- Reviewed: PR #34, `feature/32-gh-config-read-access` against `main`, head `97aadc2`, committed
  diff only (no uncommitted changes), against
  `plans/2026-12-20-gh-config-read-access/spec.md` and `plan.md`.
- Feedback sources: unresolved inline threads on the PR (U1–U8); two are still live (U7 on
  `test/integration/support/container.ts:117`, U8 on
  `test/runtime-security/profile-application/apply-profile.test.ts:764`), and U5 is the same
  complaint as U8 on an outdated plan-file anchor.
- Plan conformance: the diff matches the spec and plan; no scope mismatch.

## Approved findings

| ID | Severity | Summary | Linked feedback |
|---|---|---|---|
| F1 | low | `unset GH_CONFIG_DIR XDG_CONFIG_HOME` in the generic container support file is gh-specific, and nothing in this repo sets those variables | U7 |
| F2 | low | The agent-request test checks two unrelated things and guards a case with no real source (the resolver takes no request input); its intent is unclear | U5, U8 |
| O1 | optional, approved | `hostGitHubCliConfigurationAbsent` reads like a predicate but returns environment overrides | — |
| O3 | optional, approved | `docs/ARCHITECTURE.md` trust-boundary section omits the accepted gh credential exposure | — |

## Fix strategy

- F1: delete the `unset` and its comment, after confirming the base image sets neither variable.
  Stop and report if it does.
- F2: delete the agent-request test and move its unchanged-environment assertion into the first
  GitHub CLI test, where the spec's "env unchanged" requirement was first covered.
- O1: rename the helper to `noGitHubCliConfiguration` at its definition and all call sites. Runs
  after F2 so the deleted test is not renamed.
- O3: add one sentence to the trust-boundary paragraph, linking ADR 0005.

## Task overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Remove the gh-specific reset from the container support | Delete the `unset` after checking the base image environment | `test/integration/support/container.ts` | `pnpm run typecheck`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration` | [tasks/01-remove-gh-reset-from-container-support.md](tasks/01-remove-gh-reset-from-container-support.md) |
| 02 | Drop the agent-request grant test | Delete the test and keep the unchanged-environment assertion in the first GitHub CLI test | `test/runtime-security/profile-application/apply-profile.test.ts` | `node --test test/runtime-security/profile-application/apply-profile.test.ts`, `pnpm run typecheck`, `pnpm run format:check` | [tasks/02-drop-agent-request-grant-test.md](tasks/02-drop-agent-request-grant-test.md) |
| 03 | Rename the no-GitHub-CLI-configuration test helper | Rename `hostGitHubCliConfigurationAbsent` to `noGitHubCliConfiguration` | `test/runtime-security/profile-application/plugin-environment.ts`, `apply-profile.test.ts`, `test/runtime-security/plugin-entrypoint.test.ts` | `pnpm run typecheck`, `pnpm test`, `pnpm run format:check` | [tasks/03-rename-no-github-cli-configuration-helper.md](tasks/03-rename-no-github-cli-configuration-helper.md) |
| 04 | Name the gh credential exposure in the architecture trust boundary | Add one sentence linking ADR 0005 | `docs/ARCHITECTURE.md` | documentation-only; `pnpm run format:check` | [tasks/04-name-gh-exposure-in-architecture.md](tasks/04-name-gh-exposure-in-architecture.md) |

## Finding and feedback mapping

| Finding or feedback | Task or status |
|---|---|
| F1, U7 | Task 01 |
| F2, U5, U8 | Task 02 |
| O1 | Task 03 |
| O3 | Task 04 |
| U1, U2, U3, U4, U6 | Already addressed in the current code; no task. Resolving the threads on GitHub is the maintainer's call. |
| O2 (request-environment override of `GH_CONFIG_DIR`) | Dropped by the maintainer: a speculative case with no evidenced source. Not documented, not tested. |

## Verification baseline

From `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm run format:check`, `pnpm build`,
`pnpm test:integration`. Task 01 changes integration support, so it ends with the integration
gate. Tasks 02 and 03 change unit tests and helpers. Task 04 is documentation only. Record the
command output for each task; none was recorded for the reviewed head, and PR checks are skipped.

Commits omit `Co-Authored-By` lines per the repository's `CLAUDE.md`.
