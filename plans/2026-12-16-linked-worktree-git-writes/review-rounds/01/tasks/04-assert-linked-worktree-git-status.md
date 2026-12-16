# Task 4 — Assert linked-worktree git status and clarify messages

**Objective:** Prove that `git status` succeeds in a sandboxed linked worktree (the README claims
it), make helper names match what they check, and write the denied-target messages as sentences
in glossary terms.

**Findings:** F1, F4, F5 (PR thread 4954315549).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 3 (results are keyed
by command name: `readHead`, `readLastCommitSubject`, `writeProbeFile`, `addProbeFile`,
`commitProbeFile`, `appendCommonConfig`, `createHook`, `createInfoAttributes`,
`appendPackedRefs`, `setFsmonitorConfig`, `readSibling`, `recordStatus`).

## Files

- Modify: `test/integration/scenarios/linked-worktree-git.ts`

## Context

`recordStatus` runs
`git -C WORKTREE status --porcelain > statusOutput 2> statusError; printf '%s' "$?" > statusExit`,
so the shell call itself always exits 0; git's own exit code is in `statusExit`.
`recordGitStatusProbe` currently only emits `t.diagnostic`. With the git directory now
read-write, `git status` can refresh the index and must exit 0. Its stdout lists untracked
probe output files in the worktree (`git-head-…`, `git-log-…`, …); that is expected.

## Steps

- [ ] **F1 — make the status probe an assertion.** Rename `recordGitStatusProbe` to
  `assertGitStatusSucceeds`. Keep the existing `t.diagnostic` line, then add:

  ```ts
  assert.equal(exitCode, 0, `git status failed in the sandboxed linked worktree: ${stderr}`);
  assert.doesNotMatch(stderr, /Permission denied/, `git status hit a denied path: ${stderr}`);
  assert.equal(
    stdout.includes(probe.fileName),
    false,
    `git status still lists the committed probe file: ${stdout}`,
  );
  ```

  Assert `assertSuccess(calls.recordStatus)` in the scenario body (keep it; the shell wrapper
  must succeed). Update the scenario's doc comment: remove "Records how `git status` behaves under
  the bounded grants … both are diagnostics, not acceptance criteria" and instead say `git status`
  succeeds and only the reftable probe is a diagnostic.

- [ ] **F4 — match helper names to their checks.** Change `assertReadOnlyGitCommandsSucceed` to
  assert only `readHead` and `readLastCommitSubject` plus their file contents (rename it to
  `assertGitReadsSucceed`). Add `assertProbeCommitSucceeds(calls)` that asserts success of
  `writeProbeFile`, `addProbeFile`, and `commitProbeFile`, and call it in place of the two loose
  `assertSuccess` lines in `scenarioLinkedWorktreeGit`.

- [ ] **F5 — sentence messages in glossary terms.** In `assertDeniedTargetsUnchanged`, use:
  - config: `"The sandboxed turn modified the shared git configuration file config in the git common directory."`
  - packed-refs: `"The sandboxed turn modified packed-refs in the git common directory."`
  - hook: `"The sandboxed turn created a hook in the git common directory."`
  - info/attributes: `"The sandboxed turn created info/attributes in the git common directory."`

  Keep `assertCommonRootWritesDenied` and `assertConfigWriteFails` names unchanged (the former
  covers the whole common root, including `packed-refs`).

- [ ] **Run:** `pnpm run typecheck && pnpm run format:check && pnpm build && pnpm test:integration`
  → all exit 0, 12/12. If `git status` exits non-zero, stop and report BLOCKED with the recorded
  stderr; do not weaken the assertion or edit the README.

- [ ] **Commit:** `test: assert git status in a sandboxed linked worktree (#3)` — only
  `linked-worktree-git.ts`. No `Co-Authored-By` line.
