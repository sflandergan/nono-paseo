# Task 1 — Let the caller decide what a git discovery failure means

**Objective:** Make `git-directory.ts` describe only what discovery returns, and move the rule
"a discovery failure never refuses the opening" into `applyProfile`, which owns the launch.

**Findings:** F3 (PR thread 4984552268), F6 (PR thread 4984530824).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Files

- Modify: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`

## Context

`resolveGitDirectories` wraps `discoverGitDirectories` in `try { … } catch { return null; }`, and
its comments say "never launch failures" and "never refuses the opening". Discovery has nothing to
do with launches: what a failure means for an opening is the caller's decision. The outer catch
also swallows every error silently. Every helper in the file already catches the IO errors it
expects (`lstat`, `readFile`, `realpath`, `stat`), so the outer catch is effectively unreachable.
No behavior changes: `applyProfile` keeps treating any discovery failure as "no git directories".

`apply-profile.ts` has two further problems in its `applyProfile` JSDoc: a wrapped line left
orphaned (`socket is supplied` sits alone on a line) and the phrase "byte-identical to a
profile-only opening", which is slop for "unchanged" (operator decision D2).

## Steps

- [x] **Read** `git-directory.ts` lines 1–70 and `apply-profile.ts` lines 1–70.

- [x] **Simplify discovery.** In `git-directory.ts`:
  - Keep the file header comment. Keep the `GitDirectories` type.
  - Make `resolveGitDirectories` the function that holds the existing body of
    `discoverGitDirectories` (rename `discoverGitDirectories` into it, or have the exported function
    call the private one directly without `try`/`catch`). The exported signature stays
    `resolveGitDirectories(worktreeDirectory: DirectoryPath): Promise<GitDirectories | null>`.
  - Delete the `try`/`catch` and its comment "Discovery problems are never launch failures…".
  - Rewrite its JSDoc to describe discovery only: the checks (plain `.git` file, back-link,
    `HEAD`, git structure) and that `null` means "no usable git directories were found". Remove
    the sentence "…and never refuses the opening". Do not mention launches or openings anywhere in
    the file (`grep -n -i "launch\|opening" src/runtime-security/profile-application/git-directory.ts`
    must print nothing).
  - Keep the `GitDirectories | null` contract and the per-helper handling of expected IO errors
    unchanged.

- [x] **Own the policy in the caller.** In `apply-profile.ts`:
  - Replace
    `const gitDirectories = (await resolveGitDirectories(scope)) ?? undefined;` with
    `const gitDirectories = await findGitDirectories(scope);`.
  - Add a private helper after `applyProfile` (callers above callees):
    ```ts
    /**
     * Finds the git directories to grant for the scope. Any failure while looking is treated as
     * "none found": a doubtful git directory must never refuse the opening, and no grant follows
     * from it.
     */
    async function findGitDirectories(scope: DirectoryPath): Promise<GitDirectories | undefined> {
      try {
        return (await resolveGitDirectories(scope)) ?? undefined;
      } catch {
        return undefined;
      }
    }
    ```
    Import `type GitDirectories` alongside `resolveGitDirectories`. Place the helper with the
    other private helpers in the file, after the exported section, and check the placement
    against the file-organisation rules in `docs/CODING_GUIDELINES.md`.

- [x] **Fix the `applyProfile` JSDoc.** In the JSDoc above `applyProfile`:
  - reflow the paragraph so no line is orphaned (`socket is supplied` must continue on the same
    line as the words that follow it, up to the 100-column width);
  - replace "without one, the launch is byte-identical to a profile-only opening" with plain
    wording, for example "without one, the launch is the same as a profile-only opening";
  - keep the sentence "Failed discovery adds nothing and never refuses the opening."; it now
    states the caller's policy and is where that policy lives.
  - Also check `grep -rn -i "byte-identical" src` prints nothing afterwards.

- [x] **Run:** `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check` → all
  exit 0. `git-directory.test.ts` and `apply-profile.test.ts` need no change; if either fails,
  stop and report instead of editing assertions.

- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md` to `git-directory.ts`
  and `apply-profile.ts`: list each changed exported declaration with its path and line, each
  function-like body over 40 lines (none expected), each file's stated purpose and section order,
  and the file sizes (`git-directory.ts` ≈ 210 lines). Report any exception.

- [x] **Commit:** `refactor: let applyProfile decide what a git discovery failure means (#3)` —
  only the two files above. No `Co-Authored-By` line.
