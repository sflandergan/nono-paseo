# Task 7 — Prove the supported git operations in a sandboxed turn

**Objective:** Commit the sandboxed integration scenario that runs branch create/switch, `stash`,
`tag`, `reset`, merge, and `rebase` in the linked worktree, asserts their results with trusted
git, and proves the worktree ends on `profile-application` with no leftover sequencer state.

**Findings:** F1, F7.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 6 committed.

## Files

- Commit (already in the working tree): `test/integration/scenarios/linked-worktree-git-operations.ts`
- Commit (already modified in the working tree): `test/integration/profile-application.test.ts`

## Context

The scenario `scenarioLinkedWorktreeGitOperations` and its registration (a step named
`a linked worktree agent can branch, stash, tag, reset, merge, and rebase`, after
`scenarioLinkedWorktreeGit` and before the denied-paths step) were written earlier and failed only
at `switchToProfileBranch` because `rebase` left `CHERRY_PICK_HEAD` behind. Task 6's read-write
grant fixes that; this task adds the missing proof that no sequencer state is left and commits.

Fixture facts: `WORKTREE` = `/work/worktrees/agent` on `profile-application`; `SOURCE_CHECKOUT` =
`/work/source`. `trustedGit(environment, directory, args)` from
`../support/trusted-git.ts` runs git outside the sandbox and returns stdout.

## Steps

- [x] **Fix the stale comment.** In the scenario's top JSDoc, replace "through its bounded grants"
  with "through its git grants".
- [x] **Assert no leftover sequencer state.** Extend `assertWorktreeBackOnProfileBranch` so that,
  after the branch check, it asserts each of `CHERRY_PICK_HEAD`, `REBASE_HEAD`, and `AUTO_MERGE`
  is absent from the worktree's git directory:

  ```ts
  for (const pseudoref of ["CHERRY_PICK_HEAD", "REBASE_HEAD", "AUTO_MERGE"]) {
    const path = (
      await trustedGit(environment, WORKTREE, ["rev-parse", "--git-path", pseudoref])
    ).trim();
    assert.equal(
      await containerPathExists(environment.container, path),
      false,
      `the turn left ${pseudoref} in the worktree's git directory.`,
    );
  }
  ```

  Import `containerPathExists` from `../support/commands.ts` (it is already exported there and
  used by `linked-worktree-git.ts`). `rev-parse --git-path` returns an absolute path because
  `-C` gives an absolute directory; if it returns a relative path, prefix it with `${WORKTREE}/`.
  Update the function's name to `assertWorktreeBackOnProfileBranchWithoutSequencerState` or add a
  one-line JSDoc stating both checks — pick one, do not do both.
- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md` to
  `linked-worktree-git-operations.ts` (new module, exported declaration, function bodies over 40
  lines, file size).
- [x] **Run the full gate:** `pnpm run format && pnpm run typecheck && pnpm test && pnpm run
  format:check && pnpm build && pnpm test:integration` → all exit 0, every integration step
  passes. On failure stop and report BLOCKED with the output; do not change grants or weaken
  assertions.
- [x] **Commit:** `test: prove branch, stash, tag, reset, merge, and rebase in a linked worktree (#3)`
  — stage exactly the two files above. No `Co-Authored-By` line.
