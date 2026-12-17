# Review-fix round 02 — git access for linked worktrees

> **For implementation agents:** Execute this round task-by-task from the files under `tasks/`.
> Each task file is self-contained.

## Review context

- **Reviewed:** PR [#28](https://github.com/sflandergan/nono-paseo/pull/28), branch
  `feature/3-linked-worktree-git-writes`, base `f2cfcf8` (`origin/main`) → head `834a4b5`. A local
  `main` ref older than `origin/main` makes a plain `git diff main...HEAD` pull in unrelated
  commits; always diff against `origin/main`.
- **Approved scope:** `plans/2026-12-16-linked-worktree-git-writes/spec.md` (revised 2026-12-17),
  `plan.md` (issue #3), and review round 01.
- **Progress:** Tasks 1–4 are committed and accepted (`c50c8e7`, `9fa2aeb`, `a4c0675`,
  `17a9789`). The original Task 5 (prove the supported operations) was implemented but left
  **uncommitted** because its integration step failed; its files are in the working tree and are
  committed by Tasks 5 and 7 below. Do not discard them.
- **Revision 2026-12-17:** Task 5's run exposed a design defect. Git's files ref backend locks
  `<common>/packed-refs.lock` before deleting any ref, including the per-worktree pseudorefs
  (`CHERRY_PICK_HEAD`, `AUTO_MERGE`, `REBASE_HEAD`) that `rebase`/`cherry-pick`/`revert` remove on
  completion. With a read-only git common directory root the deletion is silently skipped (exit
  0) and the next `git switch` fails with "cannot switch branch while cherry-picking". Reproduced
  in the integration container and locally (git 2.54). A control run with `--allow` on the git
  common directory passed every assertion. **Operator decision:** grant the whole git common
  directory read-write as one grant, and explicitly accept that a linked-worktree agent can then
  write the shared git configuration and hooks that host git executes. The spec has been revised
  accordingly.

## Approved findings

| ID | Severity | Summary | Feedback |
|---|---|---|---|
| F1 | medium | The ADR and README list branch create/switch, `stash`, `tag`, `reset`, `rebase`, and merge as working, but the integration suite ran only `add`, `commit`, reads, and `status` | — |
| F2 | low | `assertGitStatusSucceeds` accepts an empty exit file | — |
| F3 | low | Discovery mixes `null` and `undefined` for "found nothing usable" | 4959325201 |
| F4 | low | A misleading test title in `git-directory.test.ts` and a vacuous assertion in `nono.test.ts` | — |
| F5 | low | JSDoc lines over the wrap width in `nono.ts` and `apply-profile.ts` | — |
| F6 | low | `docs/CODING_GUIDELINES.md` has no rule for absent values | linked to F3 |
| F7 | high | Under the read-only git common directory root, `rebase` (and `cherry-pick`/`revert`) exit 0 but leave pseudorefs that wedge the worktree; the docs call the `packed-refs.lock` error harmless | found by Task 5 (original) |

## Fix strategy

- Tasks 1–4: done.
- Commit the trusted-git helper extraction from the original Task 5 on its own (Task 5), so the
  grant change and the new scenario each get a clean, scoped commit.
- Replace the split grant with one `--allow GIT_COMMON_DIRECTORY` for linked worktrees, remove the
  now-redundant shared git history subdirectory discovery, and drop the integration assertions
  that the shared git configuration and `packed-refs` are unwritable (Task 6).
- Commit the operations scenario, which now passes, proving F1 and F7 in a real sandboxed turn
  (Task 7).
- Rewrite the ADR, README, architecture, and feature docs to the read-write grant and the accepted
  regression; commit the revised spec (Task 8).

## Task overview

| # | Title | Findings | Primary files | Verification | Task file |
|---|---|---|---|---|---|
| 1 | Add the absent-values guideline | F6 | `docs/CODING_GUIDELINES.md` | none (documentation-only) | [tasks/01-add-absent-values-guideline.md](tasks/01-add-absent-values-guideline.md) |
| 2 | Return null when git directories are not discovered | F3 | `git-directory.ts`, `apply-profile.ts`; `git-directory.test.ts` | typecheck, test, format:check | [tasks/02-return-null-when-git-directories-not-discovered.md](tasks/02-return-null-when-git-directories-not-discovered.md) |
| 3 | Tidy discovery test names and comment wrapping | F4, F5 | `git-directory.test.ts`, `nono.test.ts`, `nono.ts`, `apply-profile.ts` | typecheck, test, format:check | [tasks/03-tidy-test-names-and-comments.md](tasks/03-tidy-test-names-and-comments.md) |
| 4 | Require a numeric git status exit code | F2 | `scenarios/linked-worktree-git.ts` | typecheck, format:check, build, test:integration | [tasks/04-require-numeric-git-status-exit.md](tasks/04-require-numeric-git-status-exit.md) |
| 5 | Commit the trusted git helper | F1 (prep) | `test/integration/support/trusted-git.ts` (new), `scenarios/linked-worktree-git.ts` | typecheck, format:check, build | [tasks/05-commit-trusted-git-helper.md](tasks/05-commit-trusted-git-helper.md) |
| 6 | Grant the git common directory read-write | F7 | `git-directory.ts`, `nono.ts`, `apply-profile.ts`; their unit tests; `scenarios/linked-worktree-git.ts` | typecheck, test, format:check, build, test:integration | [tasks/06-grant-git-common-directory-read-write.md](tasks/06-grant-git-common-directory-read-write.md) |
| 7 | Prove the supported git operations in a sandboxed turn | F1, F7 | `scenarios/linked-worktree-git-operations.ts` (new), `profile-application.test.ts` | typecheck, format:check, build, test:integration | [tasks/07-prove-supported-git-operations.md](tasks/07-prove-supported-git-operations.md) |
| 8 | Document the read-write git common directory | F1, F7 | ADR 0002, `docs/adr/index.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/features/profile-application.md`, `spec.md` | none (documentation-only) | [tasks/08-document-read-write-git-common-directory.md](tasks/08-document-read-write-git-common-directory.md) |

Dependencies: strictly sequential 5 → 6 → 7 → 8. Full gate after Task 7: `pnpm run typecheck`,
`pnpm test`, `pnpm run format:check`, `pnpm build`, `pnpm test:integration`.

## Feedback and finding mapping

| Item | Resolution |
|---|---|
| Thread 4959325201 / F3, F6 | Tasks 1–2. A reply to the thread is **not** part of this round; it needs separate operator approval of the exact text. |
| F1 | Tasks 5, 7, 8 |
| F2 | Task 4 |
| F4, F5 | Task 3 |
| F7 | Tasks 6, 7, 8 (operator decision 2026-12-17: read-write git common directory; security regression accepted) |

Not in this round (no task, and no operator decision to fix or reject them has been recorded):

- The integration reftable probe stays a diagnostic.
- Branch/tag deletion, `gc`, and `pack-refs` are no longer blocked by the grants but stay
  unasserted.
- A git directory without a `commondir` file keeps its single read-only grant (issue #31).
- ADR 0002 keeps its filename; stale names in committed planning documents under `plans/` are
  historical.
- Telling agents about git behaviour through plugin-contributed instructions.
