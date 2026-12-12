# Task 02 — Clarify the git directory module

**Objective:** Fix the misleading names and comments in `git-directory.ts` (F1, F2, F3, F4) without changing behavior.

**Dependencies:** Task 01 (its tests guard this rename).

## Files

- Modify: `src/runtime-security/profile-application/git-directory.ts`
- Do not modify: `directory-path.ts` (its `DirectoryContainment.scope` field is shared with `scope.ts` and stays), `apply-profile.ts` (keeps passing its own `scope` positionally), any test.

## Naming decisions (already approved)

- Parameter `scope` → `worktreeDirectory` everywhere in this module: the module only cares about the directory holding the `.git` file. At the one `isWithinDirectory({ scope, candidate })` call, write `{ scope: worktreeDirectory, candidate }` (the shared field name stays).
- `namesWorkspaceAsOwner(scope, gitDirectory)` → `linksBack(gitDirectory, worktreeDirectory)`. Wording follows git's `gitrepository-layout` (`worktrees/<id>/gitdir`: "the absolute path back to the `.git` file that points to here"). The word "owner" must not appear.
- `outsideScope(scope, candidates)` → `distinctOutside(worktreeDirectory, candidates)`.
- `entryExists` keeps its name; its comment gains the reason.

## Steps

- [ ] **1. Replace the whole file** `src/runtime-security/profile-application/git-directory.ts` with exactly this content (behavior is identical to the current file; only names, parameter order of `linksBack`, and comments change):

```ts
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  type DirectoryPath,
  type DirectoryRole,
  isWithinDirectory,
  resolveDirectoryPath,
} from "./directory-path.ts";

/** Files that discovery reads or checks inside a worktree directory or a git directory. */
type GitFileName = ".git" | "HEAD" | "gitdir" | "commondir";

/** Folders that discovery checks inside a git directory or git common directory. */
type GitFolderName = "objects" | "refs" | "worktrees";

/**
 * Resolves the git directories a linked worktree needs read-only access to.
 *
 * The worktree's `.git` file is repository-controlled input, and the sandboxed agent can write it,
 * so it is not trusted on its own. A directory is returned only when `.git` is a plain file (not a
 * symbolic link), the git directory it names links back to the worktree, and both directories have
 * the structure git creates: `HEAD` in the git directory; `objects/` and `refs/` in the git common
 * directory; the git directory directly under the common directory's `worktrees/` folder, or the
 * git directory itself holding `objects/` and `refs/` when there is no `commondir` file. Any
 * malformed or missing input, failed check, or IO error yields no directories instead of an error.
 * Returned directories are canonical, unique, in git-directory then git-common-directory order, and
 * outside `worktreeDirectory`; a directory already inside it is omitted.
 */
export async function resolveGitReadDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  try {
    return await discoverGitReadDirectories(worktreeDirectory);
  } catch {
    // Discovery problems are never launch failures: doubt resolves to no grant.
    return [];
  }
}

async function discoverGitReadDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  const gitDirectory = await resolveGitDirectory(worktreeDirectory);
  if (gitDirectory === null) {
    return [];
  }
  if (!(await isPlainFile(gitDirectory, "HEAD"))) {
    return [];
  }
  if (!(await linksBack(gitDirectory, worktreeDirectory))) {
    return [];
  }
  const gitCommonDirectory = await resolveGitCommonDirectory(gitDirectory);
  if (gitCommonDirectory === null) {
    return [];
  }
  return distinctOutside(worktreeDirectory, [gitDirectory, gitCommonDirectory]);
}

async function resolveGitDirectory(worktreeDirectory: DirectoryPath): Promise<DirectoryPath | null> {
  const firstLine = await readFirstLine(worktreeDirectory, ".git");
  if (firstLine === null || !firstLine.startsWith("gitdir:")) {
    return null;
  }
  return resolvePointedDirectory(
    worktreeDirectory,
    firstLine.slice("gitdir:".length),
    "git directory",
  );
}

/** True when the git directory's `gitdir` file holds the path back to this worktree's `.git` file. */
async function linksBack(
  gitDirectory: DirectoryPath,
  worktreeDirectory: DirectoryPath,
): Promise<boolean> {
  const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim();
  if (pointer === undefined || pointer === "") {
    return false;
  }
  try {
    return (await realpath(resolve(gitDirectory, pointer))) === fileIn(worktreeDirectory, ".git");
  } catch {
    return false;
  }
}

async function resolveGitCommonDirectory(
  gitDirectory: DirectoryPath,
): Promise<DirectoryPath | null> {
  if (!(await entryExists(gitDirectory, "commondir"))) {
    return (await hasFolders(gitDirectory, ["objects", "refs"])) ? gitDirectory : null;
  }
  const pointer = await readFirstLine(gitDirectory, "commondir");
  if (pointer === null) {
    return null;
  }
  const gitCommonDirectory = await resolvePointedDirectory(
    gitDirectory,
    pointer,
    "git common directory",
  );
  if (gitCommonDirectory === null) {
    return null;
  }
  if (dirname(gitDirectory) !== folderIn(gitCommonDirectory, "worktrees")) {
    return null;
  }
  return (await hasFolders(gitCommonDirectory, ["objects", "refs"])) ? gitCommonDirectory : null;
}

/** Resolves untrusted pointer text, relative to `base` when not absolute, to an existing directory. */
async function resolvePointedDirectory(
  base: DirectoryPath,
  pointerText: string,
  directoryRole: DirectoryRole,
): Promise<DirectoryPath | null> {
  const pointer = pointerText.trim();
  if (pointer === "") {
    return null;
  }
  try {
    return await resolveDirectoryPath(resolve(base, pointer), directoryRole);
  } catch {
    return null;
  }
}

async function readFirstLine(directory: DirectoryPath, name: GitFileName): Promise<string | null> {
  if (!(await isPlainFile(directory, name))) {
    return null;
  }
  let contents: string;
  try {
    contents = await readFile(fileIn(directory, name), "utf8");
  } catch {
    return null;
  }
  const newlineIndex = contents.indexOf("\n");
  const firstLine = newlineIndex === -1 ? contents : contents.slice(0, newlineIndex);
  return firstLine.endsWith("\r") ? firstLine.slice(0, -1) : firstLine;
}

/**
 * Keeps the candidates that lie outside `worktreeDirectory`, dropping duplicates and any directory
 * that is `worktreeDirectory` itself or beneath it. Order is preserved. Duplicates occur when the
 * git directory is also the git common directory.
 */
function distinctOutside(
  worktreeDirectory: DirectoryPath,
  candidates: readonly DirectoryPath[],
): readonly DirectoryPath[] {
  const outside: DirectoryPath[] = [];
  for (const candidate of candidates) {
    if (outside.includes(candidate)) {
      continue;
    }
    if (isWithinDirectory({ scope: worktreeDirectory, candidate })) {
      continue;
    }
    outside.push(candidate);
  }
  return outside;
}

function fileIn(directory: DirectoryPath, name: GitFileName): string {
  return join(directory, name);
}

function folderIn(directory: DirectoryPath, name: GitFolderName): string {
  return join(directory, name);
}

/** A plain file is a regular file that is not reached through a symbolic link. */
async function isPlainFile(directory: DirectoryPath, name: GitFileName): Promise<boolean> {
  try {
    return (await lstat(fileIn(directory, name))).isFile();
  } catch {
    return false;
  }
}

/**
 * True for any entry, including a dangling symbolic link. Discovery uses it for `commondir`,
 * whose presence selects the linked-worktree shape: a dangling link must count as present so that
 * discovery grants nothing, instead of falling back to the shape without a `commondir` file.
 */
async function entryExists(directory: DirectoryPath, name: GitFileName): Promise<boolean> {
  try {
    await lstat(fileIn(directory, name));
    return true;
  } catch {
    return false;
  }
}

async function hasFolders(
  directory: DirectoryPath,
  names: readonly GitFolderName[],
): Promise<boolean> {
  for (const name of names) {
    try {
      if (!(await stat(folderIn(directory, name))).isDirectory()) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}
```

- [ ] **2. Check the rename is complete.** Each command's expected output is empty:
  - `grep -n "scope\|Scope\|owner\|Owner\|namesWorkspace\|outsideScope" src/runtime-security/profile-application/git-directory.ts` — the only allowed hit is `isWithinDirectory({ scope: worktreeDirectory, candidate })` (the shared field name).
  - `git diff --stat` shows only `git-directory.ts`.

- [ ] **3. Verify.** Run in order: `pnpm run typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration`. All must pass. If Docker or the integration suite is unavailable, report the exact command and exit code; do not treat it as a skip.

- [ ] **4. Changed-code audit** (`docs/CODING_GUIDELINES.md`): list each changed exported declaration (`resolveGitReadDirectories`, `git-directory.ts`, JSDoc rewritten; behavior unchanged) and confirm no changed function-like body exceeds 40 physical lines (the longest is `resolveGitCommonDirectory`, about 22).

- [ ] **5. Commit** (`git-directory.ts` only).

Commit message: `refactor: name git discovery by its worktree and link-back checks`
