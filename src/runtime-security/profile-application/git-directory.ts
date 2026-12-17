import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type DirectoryPath, type DirectoryRole, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Discovers a worktree's git directory and, for a linked worktree, its git common directory.
 */

/**
 * The git directories discovered for a worktree, by role. A linked worktree's `commondir` file
 * names a git common directory distinct from its git directory. A main worktree whose `.git` file
 * names a git directory elsewhere (a submodule or a separate git directory) has no `commondir`
 * file; its git directory is its own git common directory. Every path is canonical; discovery does
 * not consider the workspace scope.
 */
export type GitDirectories =
  | {
      readonly worktree: "linked";
      readonly gitDirectory: DirectoryPath;
      readonly gitCommonDirectory: DirectoryPath;
    }
  | {
      readonly worktree: "main";
      readonly gitDirectory: DirectoryPath;
    };

/**
 * Resolves the git directories of the worktree at `worktreeDirectory`.
 *
 * The worktree's `.git` file is repository-controlled input, and the sandboxed agent can write it,
 * so it is not trusted on its own. Directories are returned only when `.git` is a plain file (not
 * a symbolic link), the git directory it names links back to the worktree, and both directories
 * have the structure git creates: `HEAD` in the git directory; `objects/` and `refs/` in the git
 * common directory; the git directory directly under the common directory's `worktrees/` folder,
 * or the git directory itself holding `objects/` and `refs/` when there is no `commondir` file.
 * Any other malformed or missing input, failed check, or IO error yields `null` instead of an
 * error: doubt resolves to no git directories and never refuses the opening.
 */
export async function resolveGitDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectories | null> {
  try {
    return await discoverGitDirectories(worktreeDirectory);
  } catch {
    // Discovery problems are never launch failures: doubt resolves to no git directories.
    return null;
  }
}

/** Files that discovery reads or checks inside a worktree directory or a git directory. */
type GitFileName = ".git" | "HEAD" | "gitdir" | "commondir";

/** Folders that discovery checks inside a git directory or git common directory. */
type GitFolderName = "objects" | "refs" | "worktrees";

async function discoverGitDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectories | null> {
  const gitDirectory = await resolveGitDirectory(worktreeDirectory);
  if (gitDirectory === null) {
    return null;
  }
  if (!(await isPlainFile(gitDirectory, "HEAD"))) {
    return null;
  }
  if (!(await linksBack(gitDirectory, worktreeDirectory))) {
    return null;
  }
  return classifyWorktree(gitDirectory);
}

async function resolveGitDirectory(
  worktreeDirectory: DirectoryPath,
): Promise<DirectoryPath | null> {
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
  const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim() ?? "";
  if (pointer === "") {
    return false;
  }
  try {
    const resolvedPointerPath = resolve(gitDirectory, pointer);
    const canonicalPointerPath = await realpath(resolvedPointerPath);
    return canonicalPointerPath === fileIn(worktreeDirectory, ".git");
  } catch {
    return false;
  }
}

/** Classifies a linked-back git directory as a linked or main worktree's, checking git's structure. */
async function classifyWorktree(gitDirectory: DirectoryPath): Promise<GitDirectories | null> {
  if (!(await entryExists(gitDirectory, "commondir"))) {
    return (await hasFolders(gitDirectory, ["objects", "refs"]))
      ? { worktree: "main", gitDirectory }
      : null;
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
  if (!(await hasFolders(gitCommonDirectory, ["objects", "refs"]))) {
    return null;
  }
  return {
    worktree: "linked",
    gitDirectory,
    gitCommonDirectory,
  };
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
 * whose presence selects a linked worktree: a dangling link must count as present so that
 * discovery finds nothing, instead of falling back to a main worktree.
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
