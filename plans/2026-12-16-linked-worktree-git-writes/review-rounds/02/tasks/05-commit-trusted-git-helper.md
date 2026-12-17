# Task 5 — Commit the trusted git helper

**Objective:** Commit the already-implemented extraction of the trusted git helper into its own
support module, separately from the grant change and the new scenario.

**Findings:** F1 (preparation).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** Task 4 committed (`17a9789`).

## Files

- Commit (already in the working tree, uncommitted): `test/integration/support/trusted-git.ts`
- Commit (already modified in the working tree): `test/integration/scenarios/linked-worktree-git.ts`

Do **not** stage `test/integration/scenarios/linked-worktree-git-operations.ts` or
`test/integration/profile-application.test.ts`; Task 7 commits them.

## Context

An earlier attempt created `trustedGit(environment, directory, args)` in
`test/integration/support/trusted-git.ts` (runs git outside the sandbox with `execInContainer`,
asserts exit 0, returns stdout) and replaced the private `trustedSourceGit` in
`linked-worktree-git.ts` with it at its three call sites in
`assertCommitVisibleFromSourceCheckout`. The `linked-worktree-git.ts` diff against `HEAD` should
contain only that change.

The integration suite is not run here: the working tree also contains the registered operations
scenario, which fails until Task 6 lands. Tasks 6 and 7 run it.

## Steps

- [x] **Check the diff.** `git diff HEAD -- test/integration/scenarios/linked-worktree-git.ts` →
  only the removal of `trustedSourceGit`, the new `trustedGit` import, and the three call-site
  replacements. `test/integration/support/trusted-git.ts` exports only `trustedGit` with a JSDoc
  comment. If either differs, stop and report BLOCKED.
- [x] **Run:** `pnpm run typecheck && pnpm run format:check && pnpm build` → all exit 0.
- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md` to `trusted-git.ts`
  (new module and its naming rationale, exported declaration).
- [x] **Commit:** `test: share trusted git between integration scenarios (#3)` — stage exactly
  `git add test/integration/support/trusted-git.ts test/integration/scenarios/linked-worktree-git.ts`.
  No `Co-Authored-By` line.
