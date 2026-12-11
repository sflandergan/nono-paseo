import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  type DirectoryPath,
  type DirectoryRole,
  isWithinDirectory,
  resolveDirectoryPath,
} from "./directory-path.ts";

/** Files that discovery reads or checks inside a scope or a git directory. */
type GitFileName = ".git" | "HEAD" | "gitdir" | "commondir";

/** Folders that discovery checks inside a git directory or git common directory. */
type GitFolderName = "objects" | "refs" | "worktrees";

/**
 * Resolves the git directories a linked-worktree scope needs read-only access to.
 *
 * The scope's `.git` file is repo-controlled input, and the sandboxed agent can write it, so it
 * is not trusted on its own. A directory is returned only when `.git` is a plain file (not a
 * symbolic link), the git directory it names records this scope's `.git` as its owner in its
 * `gitdir` file, and both directories have the structure git creates: `HEAD` in the git
 * directory; `objects/` and `refs/` in the git common directory; the git directory directly
 * under the common directory's `worktrees/` folder, or the git directory itself holding
 * `objects/` and `refs/` when there is no `commondir` file. Any malformed or missing input,
 * failed check, or IO error yields no directories. Degraded discovery never refuses the launch:
 * the caller proceeds with today's launch vector. Returned directories are canonical, unique,
 * in git-directory then git-common-directory order, and outside the scope; a directory already
 * inside the scope needs no extra grant.
 */
export async function resolveGitReadDirectories(
  scope: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  try {
    return await discoverGitReadDirectories(scope);
  } catch {
    // Discovery problems are never launch failures: doubt resolves to no grant.
    return [];
  }
}

async function discoverGitReadDirectories(
  scope: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  const gitDirectory = await resolveGitDirectory(scope);
  if (gitDirectory === null) {
    return [];
  }
  if (!(await isPlainFile(gitDirectory, "HEAD"))) {
    return [];
  }
  if (!(await namesWorkspaceAsOwner(scope, gitDirectory))) {
    return [];
  }
  const gitCommonDirectory = await resolveGitCommonDirectory(gitDirectory);
  if (gitCommonDirectory === null) {
    return [];
  }
  return outsideScope(scope, [gitDirectory, gitCommonDirectory]);
}

async function resolveGitDirectory(scope: DirectoryPath): Promise<DirectoryPath | null> {
  const firstLine = await readFirstLine(scope, ".git");
  if (firstLine === null || !firstLine.startsWith("gitdir:")) {
    return null;
  }
  return resolvePointedDirectory(scope, firstLine.slice("gitdir:".length), "git directory");
}

async function namesWorkspaceAsOwner(
  scope: DirectoryPath,
  gitDirectory: DirectoryPath,
): Promise<boolean> {
  const pointer = (await readFirstLine(gitDirectory, "gitdir"))?.trim();
  if (pointer === undefined || pointer === "") {
    return false;
  }
  try {
    return (await realpath(resolve(gitDirectory, pointer))) === fileIn(scope, ".git");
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

function outsideScope(
  scope: DirectoryPath,
  candidates: readonly DirectoryPath[],
): readonly DirectoryPath[] {
  const granted: DirectoryPath[] = [];
  for (const candidate of candidates) {
    if (granted.includes(candidate)) {
      continue;
    }
    if (isWithinDirectory({ scope, candidate })) {
      continue;
    }
    granted.push(candidate);
  }
  return granted;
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

/** True for any entry, including a dangling symbolic link. */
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
