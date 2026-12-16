# Review-fix round 01 — bounded git access for linked worktrees

> **For implementation agents:** Execute this round task-by-task from the files under `tasks/`.
> Each task file is self-contained.

## Review context

- **Reviewed:** PR [#28](https://github.com/sflandergan/nono-paseo/pull/28), branch
  `feature/3-linked-worktree-git-writes`, base `f2cfcf8` (origin/main) → head `e2b7ba8`; no
  uncommitted local changes.
- **Approved scope:** `plans/2026-12-16-linked-worktree-git-writes/spec.md` and `plan.md`
  (issue #3). The implementation conforms to the spec; this round fixes test quality, naming, and
  documentation defects only. No launch-grant behavior changes.
- **Recorded verification at review head:** `pnpm run typecheck`, `pnpm test` (620/620),
  `pnpm run format:check`, `pnpm build`, `pnpm test:integration` (12/12), all exit 0.

## Approved findings

| ID | Severity | Summary | Feedback |
|---|---|---|---|
| F1 | medium | README claims `git status` succeeds in a linked worktree; the integration scenario only records it as a diagnostic | — |
| F2 | low | Limitations omit ref deletion beyond branches: `git tag -d` fails on `packed-refs.lock` (emulated with a read-only common root, git 2.54) while docs list `tag` as working | — |
| F3 | low | Integration scenarios address tool-call results by array index (`calls.get(3)`), unreadable and brittle | 4954260651, 4954270181, 4954309309 |
| F4 | low | `assertReadOnlyGitCommandsSucceed` also asserts a worktree file write (call 2) | linked to F3 |
| F5 | low | Denied-target assertion messages in `linked-worktree-git.ts:178-193` are not sentences and miss glossary terms | 4954315549 |
| F6 | low | ADR 0002 narrates its own rewrite (status line, "as the read-only grant", "as before") | 4953924166 |
| F7 | low | ADR 0002 says "covered launch"; the glossary lists "covered" under *Avoid* | — |
| F8 | low | ADR 0002 records the decision as raw CLI flags instead of directories and access levels | 4953943594 |
| F9 | low | README effective-access text is a wall of text | 4953502647 |
| D1 | low | `GitDirectories.shape: "linked" \| "standalone"` — "standalone" is not a git or glossary term; git calls it the main worktree | 4954157862 |
| D2 | low | `nono.ts:110-117` does not explain when the no-`commondir` case occurs or that writes fail there by design | 4954199207 |
| O1 | optional | `git-directory.test.ts:344` creates `logs` and `reftable` together; reftable present/absent not isolated | — |
| O2 | optional | `nono.test.ts:401` `includes("--write")` is vacuous | — |
| O3 | optional | `git-directory.ts:172` realpath check is unreachable by tests; undocumented defense in depth | — |
| O4 | optional | Untested discovery failure branches: missing/empty `commondir` target, empty back-pointer, `objects`/`refs` as files | — |

## Fix strategy

- Rename the discriminant to git's own vocabulary (`worktree: "linked" | "main"`), correct the
  `nono.ts` rationale comment, and document the defense-in-depth realpath check (Task 1).
- Tighten unit coverage without behavior change (Task 2).
- Replace index-keyed scripted-turn results with named commands in the shared helper and migrate
  every scenario (Task 3), then make the linked-worktree `git status` probe an assertion and fix
  its messages (Task 4).
- Rewrite the ADR decision as directories and access levels, remove rewrite narration, and
  restructure the README section into bullets with the corrected limitation (Task 5).

## Task overview

| # | Title | Findings | Primary files | Verification | Task file |
|---|---|---|---|---|---|
| 1 | Name git worktree kinds in git's terms | D1, D2, O3 | `src/runtime-security/profile-application/git-directory.ts`, `nono.ts`; unit tests | typecheck, test, format:check | [tasks/01-name-git-worktree-kinds.md](tasks/01-name-git-worktree-kinds.md) |
| 2 | Tighten git discovery unit tests | O1, O2, O4 | `test/runtime-security/profile-application/git-directory.test.ts`, `nono.test.ts` | typecheck, test, format:check | [tasks/02-tighten-git-discovery-tests.md](tasks/02-tighten-git-discovery-tests.md) |
| 3 | Address scripted-turn results by command name | F3 | `test/integration/support/sandboxed-turn.ts`, `test/integration/scenarios/*.ts` | typecheck, format:check, build, test:integration | [tasks/03-name-scripted-turn-commands.md](tasks/03-name-scripted-turn-commands.md) |
| 4 | Assert linked-worktree git status and clarify messages | F1, F4, F5 | `test/integration/scenarios/linked-worktree-git.ts` | typecheck, format:check, build, test:integration | [tasks/04-assert-linked-worktree-git-status.md](tasks/04-assert-linked-worktree-git-status.md) |
| 5 | Clarify bounded git access documentation | F2, F6, F7, F8, F9 | `docs/adr/0002-read-only-git-access-for-linked-worktrees.md`, `README.md` | none (documentation-only) | [tasks/05-clarify-bounded-git-docs.md](tasks/05-clarify-bounded-git-docs.md) |

Dependencies: Task 2 runs after Task 1 (it uses the renamed discriminant). Task 4 runs after
Task 3 (it uses the named-command helper). Task 5 runs after Task 4 (the README `git status`
claim must be proven first). Full gate after the last task: `pnpm run typecheck`, `pnpm test`,
`pnpm run format:check`, `pnpm build`, `pnpm test:integration`.

## Feedback and finding mapping

| Item | Resolution |
|---|---|
| Thread 4952286615 (glossary Shared git history) | Already addressed before this review (`58da3c6`); no task. |
| Thread 4952355365 (mapping belongs in `nono.ts`) | Already addressed before this review (`68059e7`); no task. |
| Thread 4953502647 / F9 | Task 5 |
| Thread 4953924166 / F6 | Task 5 |
| Thread 4953943594 / F8 | Task 5 |
| Thread 4954157862 / D1 | Task 1 |
| Thread 4954199207 / D2 | Task 1 (comment). Revisiting write access for this shape is deferred to issue [#31](https://github.com/sflandergan/nono-paseo/issues/31) by operator decision; it is a spec change outside this PR. |
| Threads 4954260651, 4954270181, 4954309309 / F3 | Task 3 (shared helper, all scenarios, per operator decision) |
| Thread 4954315549 / F5 | Task 4 |
| F1, F4 | Task 4 |
| F2, F7 | Task 5 |
| O1, O2, O4 | Task 2 |
| O3 | Task 1 (keep the check, add a defense-in-depth comment) |

PR thread replies are not part of this round; they need separate operator approval.
