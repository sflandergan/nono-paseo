import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type DirectoryPath, type DirectoryRole, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Discovers a worktree's git directory, its git common directory, and the git common directory's
 * subdirectories that hold shared git history.
 */

/**
 * The git directories discovered for a worktree, by role. A linked worktree's `commondir` file
 * names a git common directory distinct from its git directory, and `sharedGitHistoryDirectories`
 * lists which of that directory's `objects`, `refs`, `logs`, and `reftable` subdirectories exist as
 * real directories, in that order. A main worktree whose `.git` file names a git directory
 * elsewhere (a submodule or a separate git directory) has no `commondir` file; its git directory is
 * its own git common directory. Every path is canonical; discovery does not consider the workspace
 * scope.
 */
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

const SHARED_GIT_HISTORY_FOLDER_NAMES = ["objects", "refs", "logs", "reftable"] as const;

/**
 * Resolves the git directories of the worktree at `worktreeDirectory`.
 *
 * The worktree's `.git` file is repository-controlled input, and the sandboxed agent can write it,
 * so it is not trusted on its own. Directories are returned only when `.git` is a plain file (not
 * a symbolic link), the git directory it names links back to the worktree, and both directories
 * have the structure git creates: `HEAD` in the git directory; `objects/` and `refs/` in the git
 * common directory; the git directory directly under the common directory's `worktrees/` folder,
 * or the git directory itself holding `objects/` and `refs/` when there is no `commondir` file. A
 * shared git history directory is listed only when it is a real directory (not a symbolic link)
 * whose canonical path is itself under the git common directory; any other one is left out without
 * affecting the rest. Any other malformed or missing input, failed check, or IO error yields
 * `undefined` instead of an error: doubt resolves to no git directories and never refuses the
 * opening.
 */
export async function resolveGitDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectories | undefined> {
  try {
    return await discoverGitDirectories(worktreeDirectory);
  } catch {
    // Discovery problems are never launch failures: doubt resolves to no git directories.
    return undefined;
  }
}

/** Files that discovery reads or checks inside a worktree directory or a git directory. */
type GitFileName = ".git" | "HEAD" | "gitdir" | "commondir";

/** Folders that discovery checks inside a git directory or git common directory. */
type GitFolderName = "objects" | "refs" | "worktrees";

type SharedGitHistoryFolderName = (typeof SHARED_GIT_HISTORY_FOLDER_NAMES)[number];

async function discoverGitDirectories(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectories | undefined> {
  const gitDirectory = await resolveGitDirectory(worktreeDirectory);
  if (gitDirectory === null) {
    return undefined;
  }
  if (!(await isPlainFile(gitDirectory, "HEAD"))) {
    return undefined;
  }
  if (!(await linksBack(gitDirectory, worktreeDirectory))) {
    return undefined;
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
  const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim();
  if (pointer === undefined || pointer === "") {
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
async function classifyWorktree(gitDirectory: DirectoryPath): Promise<GitDirectories | undefined> {
  if (!(await entryExists(gitDirectory, "commondir"))) {
    return (await hasFolders(gitDirectory, ["objects", "refs"]))
      ? { worktree: "main", gitDirectory }
      : undefined;
  }
  const pointer = await readFirstLine(gitDirectory, "commondir");
  if (pointer === null) {
    return undefined;
  }
  const gitCommonDirectory = await resolvePointedDirectory(
    gitDirectory,
    pointer,
    "git common directory",
  );
  if (gitCommonDirectory === null) {
    return undefined;
  }
  if (dirname(gitDirectory) !== folderIn(gitCommonDirectory, "worktrees")) {
    return undefined;
  }
  if (!(await hasFolders(gitCommonDirectory, ["objects", "refs"]))) {
    return undefined;
  }
  return {
    worktree: "linked",
    gitDirectory,
    gitCommonDirectory,
    sharedGitHistoryDirectories: await resolveSharedGitHistoryDirectories(gitCommonDirectory),
  };
}

/** The git common directory's existing shared git history directories, in fixed folder order. */
async function resolveSharedGitHistoryDirectories(
  gitCommonDirectory: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  const candidates = await Promise.all(
    SHARED_GIT_HISTORY_FOLDER_NAMES.map((name) =>
      resolveSharedGitHistoryDirectory(gitCommonDirectory, name),
    ),
  );
  return candidates.filter((directory): directory is DirectoryPath => directory !== null);
}

/**
 * One shared git history directory, or `null` when it is missing, not a directory, a symbolic
 * link, or canonicalizes anywhere other than itself under the git common directory.
 */
async function resolveSharedGitHistoryDirectory(
  gitCommonDirectory: DirectoryPath,
  name: SharedGitHistoryFolderName,
): Promise<DirectoryPath | null> {
  const candidate = join(gitCommonDirectory, name);
  try {
    const entry = await lstat(candidate);
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      return null;
    }
    // Defense in depth: the git common directory is canonical and lstat rejected a symbolic
    // link, so this only trips if a parent is swapped between the checks.
    if ((await realpath(candidate)) !== candidate) {
      return null;
    }
    return await resolveDirectoryPath(candidate, "shared git history directory");
  } catch {
    return null;
  }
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
