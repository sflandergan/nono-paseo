# Task 4 — Require a numeric git status exit code

**Objective:** Make `assertGitStatusSucceeds` fail when the recorded exit-code file is empty or
non-numeric instead of reading it as exit code 0.

**Findings:** F2.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Files

- Modify: `test/integration/scenarios/linked-worktree-git.ts`

## Context

The `recordStatus` command is
`git -C WORKTREE status --porcelain > statusOutput 2> statusError; printf '%s' "$?" > statusExit`,
so git's own exit code lives in the `statusExit` file and the shell call itself always exits 0.
`assertGitStatusSucceeds` reads that file with
```ts
const exitCode = Number(exitText.trim());
assert.ok(Number.isInteger(exitCode), `the git status probe recorded no exit code: ${exitText}`);
```
`Number("")` is `0`, so an empty file passes `Number.isInteger` and the later
`assert.equal(exitCode, 0, …)`: `git status` would be reported as succeeding without a recorded
status.

## Steps

- [x] **Validate the text before converting.** In `assertGitStatusSucceeds`, replace the two lines
  above with:

  ```ts
  const exitText = (await readContainerFile(container, probe.statusExit)).toString("utf8").trim();
  assert.match(exitText, /^\d+$/, `the git status probe recorded no exit code: "${exitText}"`);
  const exitCode = Number(exitText);
  ```

  Keep the `t.diagnostic` call and the three following assertions unchanged. Keep
  `assertSuccess(calls.recordStatus)` in the scenario body.

- [x] **Run:** `pnpm run typecheck && pnpm run format:check && pnpm build && pnpm test:integration`
  → all exit 0, the integration suite passes. If it fails because the exit file is empty, stop
  and report BLOCKED with the output; do not loosen the pattern.

- [x] **Commit:** `test: require a recorded git status exit code (#3)` — only
  `linked-worktree-git.ts`. No `Co-Authored-By` line.
