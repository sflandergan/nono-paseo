# Task 2 — Remove the unused directory role and stale "bounded" wording

**Objective:** Delete the dead `"shared git history directory"` role and replace "bounded" in the
`nono.ts` contract comment with wording that matches the read-write git common directory grant.

**Findings:** F4, F7 (source part).

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Files

- Modify: `src/runtime-security/profile-application/directory-path.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`

## Context

Round 02 dropped the separate shared git history subdirectory grants, but `DirectoryRole` still
lists `"shared git history directory"`. A search of `src/` and `test/` finds it only in the union
type: nothing constructs it. In `nono.ts`, the `buildNonoLaunchCommand` JSDoc still says "plus
bounded grants for the git directories outside the scope", but the grant is now one read-write
`--allow` for a linked worktree's git common directory and one `--read` for a git directory
without a `commondir` file.

## Steps

- [x] **Confirm it is unused:** `grep -rn "shared git history directory" src test` → only
  `directory-path.ts` prints.

- [x] **Delete the role.** In `directory-path.ts`, remove
  `| "shared git history directory"` from `DirectoryRole`, so the union ends with
  `| "git common directory";`. Re-run the grep; it must print nothing.

- [x] **Fix the contract comment.** In `nono.ts`, in the JSDoc of `buildNonoLaunchCommand`, replace
  "plus bounded grants for the git directories outside the scope" with wording that names the
  grants, for example "plus a launch grant for the git directories outside the scope (see
  `gitDirectoryArguments`)". Keep the rest of the sentence, including the Docker socket clause and
  the clause about the Paseo hook budget (that "bounded" is about a time budget and stays).
  Reflow the paragraph to 100 columns; leave no orphan lines.

- [x] **Check:** `grep -n -i "bounded" src/runtime-security/profile-application/*.ts` → only the
  Paseo hook budget mention in `nono.ts` remains.

- [x] **Run:** `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check` → all
  exit 0.

- [x] **Audit:** apply the changed-code audit in `docs/CODING_GUIDELINES.md`: list the changed
  exported declarations (`DirectoryRole`, `buildNonoLaunchCommand`) with path and line, confirm no
  function body over 40 lines was changed, and report each file's purpose and size (`nono.ts` is
  already over 250 lines; the comment edit adds none).

- [x] **Commit:** `chore: remove unused git history role and stale wording (#3)` — only the two
  files above. No `Co-Authored-By` line.
