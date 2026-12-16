# Task 1 — Name git worktree kinds in git's terms

**Objective:** Rename the `GitDirectories` discriminant from `shape: "linked" | "standalone"` to
`worktree: "linked" | "main"`, explain the main-worktree read-only grant accurately in `nono.ts`,
and document the defense-in-depth realpath check. No behavior change.

**Findings:** D1 (PR thread 4954157862), D2 (PR thread 4954199207), O3.

**Branch:** `feature/3-linked-worktree-git-writes`. **Dependencies:** none.

## Context

Git's documentation says a repository has one *main worktree* and zero or more *linked
worktrees*. Discovery classifies a worktree whose `.git` file names a git directory:

- with a `commondir` file → linked worktree (git directory under `<common>/worktrees/<name>`);
- without a `commondir` file → main worktree whose git directory lives elsewhere (a submodule's
  `.git/modules/<name>`, or a `git init --separate-git-dir` checkout). That git directory is its
  own git common directory and holds its own shared git configuration (`config`, `hooks/`).

A repo-root workspace whose `.git` is a directory never reaches discovery's classification (it
returns `undefined` at the `.git` file check) and needs no grant because `.git` is inside the
scope.

## Files

- Modify: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `test/runtime-security/profile-application/git-directory.test.ts` (lines ~122, ~174)
- Modify: `test/runtime-security/profile-application/nono.test.ts` (lines ~124, ~416, ~815, ~827)

## Steps

- [ ] **Rename the type.** In `git-directory.ts`, change `GitDirectories` to:

  ```ts
  export type GitDirectories =
    | {
        readonly worktree: "linked";
        readonly gitDirectory: DirectoryPath;
        readonly gitCommonDirectory: DirectoryPath;
        readonly sharedGitHistoryDirectories: readonly DirectoryPath[];
      }
    | {
        readonly worktree: "main";
        readonly gitDirectory: DirectoryPath;
      };
  ```

  Rewrite its doc comment to: "The git directories discovered for a worktree, by role. A linked
  worktree's `commondir` file names a git common directory distinct from its git directory, and
  `sharedGitHistoryDirectories` lists which of that directory's `objects`, `refs`, `logs`, and
  `reftable` subdirectories exist as real directories, in that order. A main worktree whose `.git`
  file names a git directory elsewhere (a submodule or a separate git directory) has no
  `commondir` file; its git directory is its own git common directory. Every path is canonical;
  discovery does not consider the workspace scope."

- [ ] **Update producers.** In `resolveGitShape`, rename the function to `classifyWorktree`,
  return `{ worktree: "main", gitDirectory }` and `{ worktree: "linked", … }`, and change its
  comment to "Classifies a linked-back git directory as a linked or main worktree's, checking
  git's structure." In the `entryExists` comment, replace "selects the linked shape" with
  "selects a linked worktree" and "falling back to the shape without a `commondir` file" with
  "falling back to a main worktree". Replace "standalone" and "shape" wording in all other
  comments of this file accordingly.

- [ ] **Document the realpath check (O3).** Above `if ((await realpath(candidate)) !== candidate)`
  add: `// Defense in depth: the git common directory is canonical and lstat rejected a symbolic
  link, so this only trips if a parent is swapped between the checks.`

- [ ] **Update the renderer and its comment (D2).** In `nono.ts` `gitDirectoryArguments`, use
  `gitDirectories.worktree === "main"`, and replace the doc comment with:

  ```ts
  /**
   * Renders a worktree's git directories as launch grants in the fixed order git directory, git
   * common directory, then shared git history directories. A directory inside the scope gets no
   * argument; the scope's read-write grant already covers it.
   *
   * For a linked worktree the git directory and the shared git history directories are read-write
   * and the git common directory is read-only, so the sandbox can record shared git history but
   * cannot write the shared git configuration that host git runs for every worktree.
   *
   * A main worktree reaches this only when its `.git` file names a git directory elsewhere, such
   * as a submodule's `.git/modules/<name>` or a separate git directory. That git directory holds
   * its own shared git configuration (`config`, `hooks/`) next to its history, so it cannot be
   * split, and it may serve linked worktrees of its own. Its single grant therefore stays
   * read-only and git writes there fail by design (issue #31 tracks revisiting this).
   */
  ```

- [ ] **Update tests.** Replace `shape: "linked"` with `worktree: "linked"` and
  `shape: "standalone"` with `worktree: "main"` in `git-directory.test.ts` and `nono.test.ts`.
  Rename test titles that say "standalone" for git directories, if any (do not touch
  `scope.test.ts` / `apply-profile.test.ts` "standalone agent" wording — that is a different
  concept: an agent without a workspace).

- [ ] **Verify no leftovers:**
  `grep -rn 'shape\|standalone' src/runtime-security/profile-application/git-directory.ts src/runtime-security/profile-application/nono.ts test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts`
  → no git-related matches (the `nono.test.ts` comment about "argument-shape" near line 792 may
  stay).

- [ ] **Run:** `pnpm run typecheck && pnpm test && pnpm run format:check` → all exit 0, same test
  count as before (620).

- [ ] **Commit:** `refactor: name git worktree kinds in git's terms (#3)` — one commit with only
  the four files above. No `Co-Authored-By` line.
