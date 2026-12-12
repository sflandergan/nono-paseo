# Review Round 01 — Linked-Worktree Git Access

**Goal:** Resolve the operator-approved findings from the review of PR #16: naming, doc-comment boundaries, one stale rationale comment, ADR readability, three missing unit tests, and the unclear "owner" wording that spans the code, docs, spec, and plan.

## Review Context

- PR: [#16](https://github.com/sflandergan/nono-paseo/pull/16) `hanging-racoon` → `main`, reviewed at head `0611688`; code diff `bef1578..0611688` (implementation, tests, docs of read-only linked-worktree git access).
- Approved scope: `plans/2026-12-11-linked-worktree-git/spec.md` and `plan.md`. No finding changes behavior or acceptance criteria.
- Authorities: `docs/CODING_GUIDELINES.md`, `docs/TESTING.md`, `docs/contexts/runtime-security/CONTEXT.md`.
- No review-fix round existed before this one.

## Decisions Recorded With the Operator

- Inside `git-directory.ts`, `scope` is renamed `worktreeDirectory`: the module only cares about the directory holding the `.git` file. `apply-profile.ts` keeps its own `scope` and passes it in. `DirectoryContainment.scope` in `directory-path.ts` is shared with `scope.ts` and is **not** renamed.
- The check formerly called `namesWorkspaceAsOwner` is renamed `linksBack(gitDirectory, worktreeDirectory)`. No new glossary term. Docs use git's own phrasing, taken from `gitrepository-layout` (`worktrees/<id>/gitdir`: "the absolute path back to the `.git` file that points to here"): **the git directory links back to the worktree**; its `gitdir` file holds the path back to the worktree's `.git` file. The word "owner" is removed everywhere, including the approved spec and plan.
- Spec and plan text is edited in this round (the operator said the spec wording was equally unclear).

## Approved Findings

| ID | Finding | Source thread |
|---|---|---|
| F1 | `resolveGitReadDirectories` JSDoc describes caller behavior ("the caller proceeds with today's launch vector"); adopt "repository-controlled" wording | 4897909222, 4897900788 |
| F2 | "Owner" wording and `namesWorkspaceAsOwner` name hide what is checked | 4897914429 |
| F3 | `outsideScope` misnamed (drops duplicates and in-worktree directories); `scope` meaningless inside the git module | 4897923593, 4897924177, 4897915849 |
| F4 | `entryExists` doc states mechanics, not why a dangling `commondir` symlink must count as present | 4897926906 |
| F5 | ADR 0002 Decision paragraph is dense; ragged wraps in ADR Consequences and README | 4897873946 |
| T | Missing tests: only one of the two git directories inside the worktree directory (spec criterion 3 "and/or"), relative back-link path, dangling `commondir` symlink | review "Optional improvements" |

## Fix Strategy

1. Add the three missing tests first. They characterize behavior that already exists, so they must pass against the current code, and one mutation check proves the dangling-symlink test can fail.
2. Rewrite `git-directory.ts` in one behavior-preserving pass (F1–F4); the tests from step 1 plus the existing suite guard it.
3. Reword docs, spec, plan, and task files in one documentation-only pass (F2 wording, F3 `scope`→worktree wording in the spec's discovery section, F5).

## Task Overview

| # | Title | Objective | Primary files touched | Task-local verification | Link |
|---|---|---|---|---|---|
| 01 | Add discovery coverage tests | Characterize three untested discovery behaviors | `test/runtime-security/profile-application/git-directory.test.ts` | focused `node --test`; mutation check; `pnpm run typecheck`; `pnpm test` | [tasks/01-add-discovery-coverage-tests.md](tasks/01-add-discovery-coverage-tests.md) |
| 02 | Clarify the git directory module | Fix names and comments in `git-directory.ts` without behavior change (F1, F2, F3, F4) | `src/runtime-security/profile-application/git-directory.ts` | `pnpm run typecheck`; `pnpm test`; `pnpm build`; `pnpm test:integration` | [tasks/02-clarify-git-directory-module.md](tasks/02-clarify-git-directory-module.md) |
| 03 | Reword git link documentation | Replace "owner" wording and `scope` wording in docs, spec, plan, tasks; restructure ADR Decision (F2, F3, F5) | `README.md`, `docs/adr/0002-…md`, `docs/features/profile-application.md`, `plans/2026-12-11-linked-worktree-git/**` | read-back and `grep` checks (docs-only, no application checks) | [tasks/03-reword-git-link-docs.md](tasks/03-reword-git-link-docs.md) |

## Verification Baseline

Per `docs/TESTING.md`: `pnpm run typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration`, in that order. Tasks 01 and 02 change code or tests; task 02 runs the full gate. Task 03 is documentation-only (no application checks, per `AGENTS.md`). A Docker or integration unavailability is reported with the exact command and exit code, never treated as a skip. The review found no recorded results for these commands on PR #16, so this round's results are the first record; include them in the handoff.

## Finding Mapping

| Finding / thread | Task | Status |
|---|---|---|
| F1 (4897900788, 4897909222) | 02 | done (8bbfeb0) |
| F2 (4897914429) | 02 (code, comments), 03 (docs, spec, plan) | done (8bbfeb0, 0fc9668) |
| F3 (4897915849, 4897923593, 4897924177) | 02 (code), 03 (spec and plan discovery wording) | done (8bbfeb0, 0fc9668) |
| F4 (4897926906) | 02 | done (8bbfeb0) |
| F5 (4897873946) | 03 | done (0fc9668) |
| T | 01 | done (72635df) |
| Plan constraint "no function returns a file path as `string`" vs `fileIn`/`folderIn` | — | intentionally unresolved: the plan's own task code has the same shape; not a defect; operator did not approve a change |
| Assert write denial for git inside the sandbox | — | intentionally unresolved: optional; spec acceptance does not require it |
| PR #16 title and body still say "Add spec for…" | — | intentionally unresolved: PR metadata belongs to the operator |
