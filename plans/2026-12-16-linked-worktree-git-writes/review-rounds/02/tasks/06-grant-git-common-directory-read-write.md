# Task 6 — Grant the git common directory read-write

**Objective:** Grant a linked worktree's git common directory read-write as a single
`--allow GIT_COMMON_DIRECTORY` launch argument, so ref deletions (and the pseudoref cleanup at the
end of `rebase`, `cherry-pick`, `revert`) succeed in the sandbox.

**Findings:** F7.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 5 committed.

## Files

- Modify: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (contract comment only)
- Test: `test/runtime-security/profile-application/nono.test.ts`
- Test: `test/runtime-security/profile-application/git-directory.test.ts`
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`
- Modify: `test/integration/scenarios/linked-worktree-git.ts`
- Modify: `test/integration/support/nono-policy.ts`

Do **not** stage `test/integration/scenarios/linked-worktree-git-operations.ts` or
`test/integration/profile-application.test.ts` (uncommitted, Task 7). Do not edit docs (Task 8).

## Context

Today a linked worktree launches with `--allow GIT_DIRECTORY --read GIT_COMMON_DIRECTORY` plus
`--allow` for each existing `objects`, `refs`, `logs`, `reftable` subdirectory
(`sharedGitHistoryDirectories`). Git's files ref backend creates `<common>/packed-refs.lock`
before deleting any ref, including per-worktree pseudorefs; the read-only root denies it, git
skips the deletion with exit 0, and `rebase` leaves `CHERRY_PICK_HEAD`/`AUTO_MERGE` that block the
next `git switch`. The operator decided (2026-12-17) to grant the whole git common directory
read-write and accepted that the agent can then write the shared `config`, `hooks/`, and `info/`.

Discovery already requires the git directory to be directly under
`GIT_COMMON_DIRECTORY/worktrees/`, so one grant on the git common directory covers it. The
subdirectory grants become redundant and are removed with their discovery. A main worktree
(`worktree: "main"`, no `commondir`) keeps its single `--read GIT_DIRECTORY` grant (issue #31).
`grantOutsideScope` still drops a grant whose directory is inside the scope.

## Steps

- [x] **Write the failing launch tests** in `nono.test.ts`:
  - Rename `a linked worktree launch grants write access to its git directory and shared git
    history and read access to its git common directory` to `a linked worktree launch grants
    write access to its git common directory`, expecting git arguments
    `["--allow", linked.gitCommonDirectory]`.
  - Rename `a git directory inside the workspace still launches with bounded git common directory
    access` to `a git directory inside the workspace still launches with write access to its git
    common directory`, expecting `["--allow", linked.gitCommonDirectory]`.
  - In `createLinkedGitDirectories` / `LinkedGitDirectoriesFixture`, drop
    `sharedGitHistoryDirectories` and the `objectsDirectory` / `refsDirectory` fields once unused
    (keep creating `objects/` and `refs/` on disk). Drop `sharedGitHistoryDirectories` from the
    other `GitDirectories` literal in the file (near line 823).
- [x] **Update discovery tests** in `git-directory.test.ts`: remove `sharedGitHistoryDirectories`
  from `discoversLinkedWorktree`; rename `a linked worktree's git directories and shared git
  history directories are discovered` to `a linked worktree's git directories are discovered`;
  delete the tests that exist only for shared git history subdirectories (`…logs directory is
  discovered after objects and refs`, `…reftable directory is discovered after objects and refs`,
  `logs and reftable directories are discovered in fixed order…`, `an objects directory that is a
  symbolic link is not discovered as shared git history`, `a logs directory that is a symbolic
  link…`, `a plain file named logs…`). Remove fixture fields that become unused.
- [x] **Update** `apply-profile.test.ts` (around line 595): the linked-worktree case expects
  `readDirectories` `[fixture.openCodeRuntimeDirectory]` and `allowedDirectories`
  `[worktree.canonicalScope, "/tmp", worktree.gitCommonDirectory]`. Drop fixture fields that
  become unused.
- [x] **Run:** `pnpm test` → the changed tests fail (typecheck may fail first on the removed field;
  that also counts as the expected failure).
- [x] **Implement** in `git-directory.ts`: remove `sharedGitHistoryDirectories` from the linked
  variant of `GitDirectories`, `SHARED_GIT_HISTORY_FOLDER_NAMES`, `SharedGitHistoryFolderName`,
  `resolveSharedGitHistoryDirectories`, and `resolveSharedGitHistoryDirectory`; drop now-unused
  imports. Update the module comment, the `GitDirectories` comment, and the
  `resolveGitDirectories` comment so they no longer mention shared git history directories.
- [x] **Implement** in `nono.ts` `gitDirectoryArguments`: for a linked worktree return
  `grantOutsideScope(scope, "--allow", gitDirectories.gitCommonDirectory)`. Rewrite its JSDoc: a
  linked worktree's git common directory is granted read-write as one grant (it contains the git
  directory under `worktrees/`), so ref transactions that lock `packed-refs` in its root succeed;
  this makes the shared git configuration agent-writable, as accepted in ADR 0002. Keep the
  main-worktree paragraph.
- [x] **Update** the `applyProfile` contract comment in `apply-profile.ts` (lines ~31–34) to say a
  linked worktree's git common directory is added as one read-write grant; a git directory
  without a `commondir` file keeps a single read-only grant.
- [x] **Run:** `pnpm run typecheck && pnpm test` → exit 0.
- [x] **Update the integration scenario** `linked-worktree-git.ts`, which asserts the old
  security property:
  - Remove the commands `appendCommonConfig`, `createHook`, `createInfoAttributes`,
    `appendPackedRefs`, `setFsmonitorConfig`.
  - Remove `assertCommonRootWritesDenied`, `prepareDeniedTargets`, `assertDeniedTargetsUnchanged`,
    `assertConfigWriteFails`, their calls, the `hooksProbe` probe field, the preparation
    interface, and imports that become unused. Keep `assertGitFixtureLayout`, the reads, the
    commit, the sibling read denial, `git status`, and the reftable probe.
  - Rename `BoundedGitProbe`, `BoundedGitCommandName`, `createBoundedGitProbe`, and
    `boundedGitCommands` to `LinkedGitProbe`, `LinkedGitCommandName`, `createLinkedGitProbe`, and
    `linkedGitCommands`.
  - Rewrite the scenario JSDoc: proves a sandboxed agent in a linked worktree can add and commit
    through its git grants — the new commit is visible from the main checkout — that `git status`
    succeeds, and that sibling worktree content stays unreadable; whether the image git supports
    reftable is a diagnostic.
- [x] **Update the launch-grant probe** `test/integration/support/nono-policy.ts`, which still
  asserts the old split grants. In `assertLaunchGrants`, set `readOnlyDirectories` to
  `[probe.runtimeDirectory]` only; expect `grants.writeGrants` to be exactly
  `[WORKTREE, "/tmp", GIT_COMMON_DIRECTORY]`; remove the now-unused `GIT_DIRECTORY` import; and
  rewrite the function's JSDoc to describe one read-write git common directory grant. The existing
  overlap loop then checks only the runtime directory.

- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md` to every changed
  TypeScript file (exported declarations, function bodies over 40 lines, file purpose/order/size).
- [x] **Run the full gate:** `pnpm run format && pnpm run typecheck && pnpm test && pnpm run
  format:check && pnpm build && pnpm test:integration` → all exit 0. The integration suite still
  contains Task 7's uncommitted operations scenario; it must now pass too, including the final
  `switchToProfileBranch`. If any integration step fails, stop and report BLOCKED with the output;
  do not weaken assertions.
- [x] **Commit:** `fix: grant linked worktrees write access to the git common directory (#3)` with
  a body stating why: a read-only common directory root silently skips every ref deletion,
  wedging the worktree after `rebase`; the shared git configuration becomes agent-writable, as
  accepted in ADR 0002. Stage exactly the eight files listed under Files. No `Co-Authored-By`
  line.
