# Review Round 01: Docker builder visibility in the container list

> **For implementation agents:** Execute this plan task-by-task from the files under `tasks/`.
> Each task file is self-contained.

## Review Context

- Reviewed: PR [#43](https://github.com/sflandergan/nono-paseo/pull/43), branch
  `feature/docker-builder-list-visibility` → `main`, merge-base `f720b97`, head `b760be5`; no
  uncommitted changes.
- Approved scope: `plans/2026-12-20-docker-builder-list-visibility/{spec,plan}.md`, its tasks 01–04,
  and ADR 0006 (issue #41).
- PR feedback: five inline threads, all outdated and already applied in `3a81908`; none links to a
  code defect, so none maps to a task here.
- Outcome: no high or medium findings. The approved fixes below are low-severity wording, test and
  naming cleanups. None changes behavior.

## Approved Findings

| ID | Severity | Summary |
|---|---|---|
| F2 | low | The header comment of `docker-builder-proxy.test.ts` still says provisioning happens "on inspect and exec activity"; the file now covers the container-list trigger too. |
| F3 | low | ADR 0006's rollback sentence names "the relay list trigger"; the trigger lives in `provision-docker-builder-on-request.ts`, and the relay only calls it. |
| I1 | optional | `http-request-relay.test.ts` asserts the `Created` value that `container-operation-route-policies.test.ts` already asserts (the lowest layer). The relay test keeps its key-list assertion, which proves the relay applies the shaping. |
| I2 | optional | `provision-docker-builder-on-request.ts` reads the `"container-inspect"` route name twice (`isProvisioningTrigger` and the catch block). |

## Fix Strategy

Four independent, behavior-preserving edits in three tasks. F2 and F3 are both stale wording, so
they share one task. I1 and I2 each get their own task. Tasks are independent and may run in any
order.

Constraints for every task:

- Prefer the smallest correct change; no refactors beyond what the task names.
- Do not add a `Co-Authored-By` line to commits (project rule).
- Do not push or publish; use the `git-publish` skill for that, outside these tasks.

## Task Overview

| # | Title | Objective | Primary files touched | Task-local verification | Task file |
|---|---|---|---|---|---|
| 01 | Correct stale wording in a test header and ADR 0006 | Make the proxy test header and ADR rollback sentence match where the list trigger lives | `test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`, `docs/adr/0006-provision-docker-builder-on-container-list.md` | `pnpm run format:check`; `pnpm run typecheck` | [tasks/01-correct-stale-wording.md](tasks/01-correct-stale-wording.md) |
| 02 | Drop the duplicate `Created` value assertion from the relay test | Leave the `Created` value check at the route-policy layer only | `test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts` | `node --test test/runtime-security/docker-access/docker-daemon-proxy/http-request-relay.test.ts`; `pnpm run format:check` | [tasks/02-drop-duplicate-created-assertion.md](tasks/02-drop-duplicate-created-assertion.md) |
| 03 | Read the container-inspect route name once | Replace the two `"container-inspect"` comparisons with one private helper | `src/runtime-security/docker-access/docker-daemon-proxy/provision-docker-builder-on-request.ts` | `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-builder-proxy.test.ts`; `pnpm run typecheck`; `pnpm run format:check` | [tasks/03-name-container-inspect-check.md](tasks/03-name-container-inspect-check.md) |

## Finding-to-Task Mapping

| Finding or feedback | Task or status | Reason |
|---|---|---|
| F2 | Task 01 | Approved |
| F3 | Task 01 | Approved |
| I1 | Task 02 | Approved (operator included the first two optional improvements) |
| I2 | Task 03 | Approved |
| F1 (no proxy-level test that a list restarts a stopped builder) | Deferred, not in scope | Operator: list and inspect share one provisioning path, so the behavior is the same |
| F4 (no recorded verification; `buildx ls` output assertion unverified) | Deferred, not in scope | Operator chose to ignore it |
| Repeated provisioning failure on every list | Deferred, not in scope | Operator: corner case |
| PR threads 4997850546, 4997857841, 4997869843, 4997875667, 4998198051 | Already resolved in `3a81908` | Verified against the current code; each requested change is present |

## Verification Baseline

Per `AGENTS.md` and `docs/TESTING.md`, code changes need, in order:

1. `pnpm run typecheck`
2. `pnpm test`
3. `pnpm run format:check`

Run these once after Task 03 as the round gate (Tasks 01–03 touch TypeScript files or a comment in
one, so the gate applies). `pnpm build` and `pnpm test:integration` are not required for this
round: no behavior, route, or integration scenario changes. If either is skipped, state that in the
handoff.
