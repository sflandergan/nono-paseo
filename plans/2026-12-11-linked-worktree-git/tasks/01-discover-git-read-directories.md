# Task 01 — Discover git read directories

**Objective:** Add the fail-soft resolver that returns the git directory and git common directory outside a linked-worktree workspace when the git directory links back to the worktree (or nothing), with the discovery test matrix.

**Dependencies:** None. This is the first task; Tasks 02–04 build on its interface.

**Files:**

- Create: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts:16-20`
- Create (test): `test/runtime-security/profile-application/git-directory.test.ts`

**Interfaces:**

- Consumes: `resolveDirectoryPath(directory: string, directoryRole: DirectoryRole): Promise<DirectoryPath>` and `isWithinDirectory({ scope, candidate }: DirectoryContainment): boolean` from `src/runtime-security/profile-application/directory-path.ts`; `type DirectoryPath` / `type DirectoryRole` from the same module.
- Produces: `resolveGitReadDirectories(worktreeDirectory: DirectoryPath): Promise<readonly DirectoryPath[]>` exported from `src/runtime-security/profile-application/git-directory.ts` — zero, one, or two canonical paths, git directory first, all outside `worktreeDirectory`; never rejects for discovery problems. Also produces `DirectoryRole` gains `"git directory"` and `"git common directory"` members, so tests and Task 02 fixtures can canonicalize git directories through the same helper.

**Typing rule:** inside `git-directory.ts`, no function takes or returns a file path as `string`. Directories are `DirectoryPath`; files and folders are named by the literal unions `GitFileName` and `GitFolderName`. The only strings are pointer text read from a file (untrusted, resolved to a `DirectoryPath` or compared at the single place it is read) and the temp-directory root in tests.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/profile-application/git-directory.test.ts` with exactly this content. The fixture hand-creates the topology `git worktree add` produces (the spec requires temp-directory fixtures, and hand-built layouts can express the malformed cases real git never writes). Each test groups cases that must produce the same result as subtests, and each subtest name states its situation. Assertions compare canonical `DirectoryPath` values, so macOS temp-dir symlink chains cannot flake them.

```ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  type DirectoryPath,
  type DirectoryRole,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveGitReadDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

/**
 * A linked worktree layout under a fresh temp `root`: the workspace `scope`, its git
 * `directory` (`<commonDirectory>/worktrees/agent`), and the git `commonDirectory`
 * (`<root>/main/.git`, or `<scope>/shared` for the "inside scope" layout).
 */
interface GitFixture {
  readonly root: string;
  readonly scope: DirectoryPath;
  readonly directory: DirectoryPath;
  readonly commonDirectory: DirectoryPath;
  cleanup(): Promise<void>;
}

type Layout = "outside scope" | "inside scope";

async function createDirectory(path: string, role: DirectoryRole): Promise<DirectoryPath> {
  await mkdir(path, { recursive: true });
  return resolveDirectoryPath(path, role);
}

async function createRepository(path: string): Promise<DirectoryPath> {
  await mkdir(join(path, "objects"), { recursive: true });
  await mkdir(join(path, "refs"), { recursive: true });
  return resolveDirectoryPath(path, "git common directory");
}

/** Writes what git writes for a linked worktree: the `.git` pointer file, and `HEAD`, `gitdir`, `commondir` in the git directory. */
async function linkWorktree(scope: DirectoryPath, directory: DirectoryPath): Promise<void> {
  await writeFile(join(scope, ".git"), `gitdir: ${directory}\n`, "utf8");
  await writeFile(join(directory, "HEAD"), "ref: refs/heads/agent\n", "utf8");
  await writeFile(join(directory, "gitdir"), `${join(scope, ".git")}\n`, "utf8");
  await writeFile(join(directory, "commondir"), "../..\n", "utf8");
}

async function createLinkedWorktreeFixture(layout: Layout = "outside scope"): Promise<GitFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "git-directory-"));
  const scope = await createDirectory(join(root, "agent"), "workspace directory");
  const commonDirectory = await createRepository(
    layout === "inside scope" ? join(scope, "shared") : join(root, "main", ".git"),
  );
  const directory = await createDirectory(
    join(commonDirectory, "worktrees", "agent"),
    "git directory",
  );
  await linkWorktree(scope, directory);
  return {
    root,
    scope,
    directory,
    commonDirectory,
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function withFixture(
  run: (fixture: GitFixture) => Promise<void>,
  layout?: Layout,
): Promise<void> {
  const fixture = await createLinkedWorktreeFixture(layout);
  try {
    await run(fixture);
  } finally {
    await fixture.cleanup();
  }
}

interface DiscoveryCase {
  readonly situation: string;
  readonly arrange: (fixture: GitFixture) => Promise<void>;
}

async function assertDiscovery(
  t: TestContext,
  cases: readonly DiscoveryCase[],
  expected: (fixture: GitFixture) => readonly DirectoryPath[],
): Promise<void> {
  for (const { situation, arrange } of cases) {
    await t.test(situation, () =>
      withFixture(async (fixture) => {
        await arrange(fixture);
        assert.deepEqual(await resolveGitReadDirectories(fixture.scope), expected(fixture));
      }),
    );
  }
}

const grantsBoth = (fixture: GitFixture): readonly DirectoryPath[] => [
  fixture.directory,
  fixture.commonDirectory,
];
const grantsNothing = (): readonly DirectoryPath[] => [];

test("a linked worktree is granted its git directories", async (t) => {
  await assertDiscovery(
    t,
    [
      { situation: "the pointer is absolute", arrange: async () => {} },
      {
        situation: "the pointer is relative",
        arrange: async (fixture) => {
          await writeFile(
            join(fixture.scope, ".git"),
            "gitdir: ../main/.git/worktrees/agent\n",
            "utf8",
          );
        },
      },
      {
        situation: "the pointer goes through a symbolic link to the repository",
        arrange: async (fixture) => {
          const alias = join(fixture.root, "main-alias");
          await symlink(join(fixture.root, "main"), alias);
          await writeFile(
            join(fixture.scope, ".git"),
            `gitdir: ${join(alias, ".git", "worktrees", "agent")}\n`,
            "utf8",
          );
        },
      },
    ],
    grantsBoth,
  );
});

test("a git directory with shared objects is granted alone", async () => {
  await withFixture(async (fixture) => {
    await rm(join(fixture.directory, "commondir"));
    await mkdir(join(fixture.directory, "objects"), { recursive: true });
    await mkdir(join(fixture.directory, "refs"), { recursive: true });

    assert.deepEqual(await resolveGitReadDirectories(fixture.scope), [fixture.directory]);
  });
});

test("git directories inside the workspace are not granted", async () => {
  await withFixture(async (fixture) => {
    assert.deepEqual(await resolveGitReadDirectories(fixture.scope), []);
  }, "inside scope");
});

test("a .git that is not a plain file grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "there is no .git",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a directory",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          await mkdir(join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a symbolic link to another worktree's .git file",
        arrange: async (fixture) => {
          const otherScope = await createDirectory(join(fixture.root, "other"), "workspace directory");
          const otherDirectory = await createDirectory(
            join(fixture.commonDirectory, "worktrees", "other"),
            "git directory",
          );
          await linkWorktree(otherScope, otherDirectory);
          await rm(join(fixture.scope, ".git"));
          await symlink(join(otherScope, ".git"), join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a dangling symbolic link",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          await symlink(join(fixture.root, "missing-target"), join(fixture.scope, ".git"));
        },
      },
      {
        situation: "it is a fifo",
        arrange: async (fixture) => {
          await rm(join(fixture.scope, ".git"));
          execFileSync("mkfifo", [join(fixture.scope, ".git")]);
        },
      },
    ],
    grantsNothing,
  );
});

test("an unusable git pointer grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the first line is not a gitdir pointer",
        arrange: async (fixture) => {
          await writeFile(join(fixture.scope, ".git"), "not a gitdir pointer\n", "utf8");
        },
      },
      {
        situation: "the pointer is empty",
        arrange: async (fixture) => {
          await writeFile(join(fixture.scope, ".git"), "gitdir:   \n", "utf8");
        },
      },
      {
        situation: "the pointer names a missing directory",
        arrange: async (fixture) => {
          await writeFile(
            join(fixture.scope, ".git"),
            `gitdir: ${join(fixture.root, "missing-gitdir")}\n`,
            "utf8",
          );
        },
      },
    ],
    grantsNothing,
  );
});

test("a git directory not pointing back to the workspace grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the git directory has no link back to the worktree",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "gitdir"));
        },
      },
      {
        situation: "the link back names a different workspace",
        arrange: async (fixture) => {
          const other = await createDirectory(join(fixture.root, "other"), "workspace directory");
          await writeFile(join(other, ".git"), "gitdir: elsewhere\n", "utf8");
          await writeFile(join(fixture.directory, "gitdir"), `${join(other, ".git")}\n`, "utf8");
        },
      },
    ],
    grantsNothing,
  );
});

test("a git directory lacking git's worktree structure grants nothing", async (t) => {
  await assertDiscovery(
    t,
    [
      {
        situation: "the git directory has no HEAD",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "HEAD"));
        },
      },
      {
        situation: "the git common directory has no objects",
        arrange: async (fixture) => {
          await rm(join(fixture.commonDirectory, "objects"), { recursive: true });
        },
      },
      {
        situation: "the git common directory has no refs",
        arrange: async (fixture) => {
          await rm(join(fixture.commonDirectory, "refs"), { recursive: true });
        },
      },
      {
        situation: "the git directory is not under the common directory's worktrees folder",
        arrange: async (fixture) => {
          const elsewhere = await createDirectory(
            join(fixture.commonDirectory, "elsewhere", "agent"),
            "git directory",
          );
          await linkWorktree(fixture.scope, elsewhere);
        },
      },
      {
        situation: "there is no commondir file and the git directory has no objects or refs",
        arrange: async (fixture) => {
          await rm(join(fixture.directory, "commondir"));
        },
      },
    ],
    grantsNothing,
  );
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts`
Expected: FAIL — module `git-directory.ts` does not exist (and the `"git directory"` / `"git common directory"` roles are not yet in the `DirectoryRole` union).

- [ ] **Step 3: Write the minimal implementation**

First widen the role union in `src/runtime-security/profile-application/directory-path.ts` (lines 16–20). Replace:

```ts
/** Names the directory in diagnostics produced while resolving it. */
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory";
```

with:

```ts
/** Names the directory in diagnostics produced while resolving it. */
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory"
  | "git directory"
  | "git common directory";
```

Then create `src/runtime-security/profile-application/git-directory.ts` with exactly this content. It follows the spec's algorithm step for step: `.git` must be a plain file (`lstat`, so a symbolic link fails); its `gitdir:` pointer must resolve to an existing directory; that directory must hold a plain `HEAD` file and a `gitdir` file holding the path back to `<worktree>/.git`; the common directory comes from `commondir` (git directory exactly one level under `<common>/worktrees/`, with `objects/` and `refs/`) or is the git directory itself when there is no `commondir` file (then it must itself hold `objects/` and `refs/`). Every failure path returns no grant; the exported function additionally catches anything unexpected. No helper exceeds 40 physical lines, so no decomposition exception is needed — confirm this in the changed-code audit (Step 4).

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

- [ ] **Step 4: Run tests to verify they pass, and complete the changed-code audit**

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts`
Expected: PASS (all tests and subtests in the file).

Run: `pnpm run typecheck`
Expected: PASS (exit 0, no output).

Run: `pnpm test`
Expected: PASS — the whole unit suite, including the pre-existing files unchanged.

Changed-code audit (`docs/CODING_GUIDELINES.md`): enumerate each changed exported declaration — `resolveGitReadDirectories` in `git-directory.ts`, and the `DirectoryRole` union widening in `directory-path.ts` (new members `"git directory"`, `"git common directory"`). Confirm every new function-like body is at most 40 physical lines (`resolveGitCommonDirectory` is the longest at ~27 lines); record "no body over 40 lines, no exception needed" in your task report.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/git-directory.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/profile-application/git-directory.test.ts
git commit -m "feat: discover git read directories for linked worktrees"
```
