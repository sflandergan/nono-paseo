# Task 1: Grant bounded git access in linked worktrees

**Objective:** Discovery returns a worktree's git directories by role — git directory, git common
directory, and the git common directory's shared git history directories — and the nono launch
renders them as bounded grants: read-write git directory and shared git history directories,
read-only git common directory, and a single read-only grant for a git directory without a
`commondir` file.

**Files:**

- Modify: `src/runtime-security/profile-application/git-directory.ts` (replace whole file, Step 3b)
- Modify: `src/runtime-security/profile-application/directory-path.ts:22-28` (one union literal)
- Modify: `src/runtime-security/profile-application/nono.ts` (imports, input field, JSDoc, rendering
  helpers)
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (import, call, contract
  comment)
- Test: `test/runtime-security/profile-application/git-directory.test.ts`
- Test: `test/runtime-security/profile-application/nono.test.ts`
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`

**Dependencies:** None. Executes first; Task 2 proves this behavior end to end.

**Interfaces:**

- Consumes: `DirectoryPath`, `resolveDirectoryPath(path, role)`, `isWithinDirectory({scope,
  candidate})` from `directory-path.ts`; the workspace `scope: DirectoryPath` in `applyProfile`.
- Produces:
  - `GitDirectories` and `resolveGitDirectories(worktreeDirectory: DirectoryPath):
    Promise<GitDirectories | undefined>` from `git-directory.ts` (`resolveGitReadDirectories`
    removed). `GitDirectories` is either `{ shape: "linked"; gitDirectory; gitCommonDirectory;
    sharedGitHistoryDirectories }` or `{ shape: "standalone"; gitDirectory }`; every path is a
    canonical `DirectoryPath`; `sharedGitHistoryDirectories` lists the existing real
    subdirectories among `objects`, `refs`, `logs`, `reftable`, in that order. Discovery failure
    returns `undefined`. Discovery no longer filters by scope.
  - `BuildNonoLaunchCommandInput.gitDirectories?: GitDirectories` in `nono.ts`
    (`gitReadDirectories` removed). `nono.ts` maps roles to flags and drops every directory the
    scope contains; omitted renders exactly the vector without git grants.
  - `applyProfile(request, context, options)` signature unchanged.

Discovery validation is unchanged from ADR 0002 except the result shape: `.git` plain file, `HEAD`
present, git directory links back, linked shape requires `objects/` and `refs/` under the git
common directory with the git directory one level under `worktrees/`, standalone shape requires
`objects/` and `refs/` in the git directory. That precondition uses `stat` (follows links); each
shared git history directory additionally requires `lstat` real-directory and canonical-path
equality, so a symlinked `objects/` is left out of `sharedGitHistoryDirectories` while discovery
still succeeds.

- [ ] **Step 1a: Write the failing discovery tests**

In `test/runtime-security/profile-application/git-directory.test.ts`, make exactly these edits:

1. Import line: replace
   `import { resolveGitReadDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";`
   with
   `import { type GitDirectories, resolveGitDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";`

2. `GitFixture` interface: add two fields after `commonDirectory`:
   `readonly objectsDirectory: DirectoryPath;` and `readonly refsDirectory: DirectoryPath;`

3. In `createLinkedWorktreeFixture`, after the `commonDirectory` creation and before the
   `directory` creation, insert (`createRepository` already created both folders):
   ```ts
   const objectsDirectory = await resolveDirectoryPath(
     join(commonDirectory, "objects"),
     "shared git history directory",
   );
   const refsDirectory = await resolveDirectoryPath(
     join(commonDirectory, "refs"),
     "shared git history directory",
   );
   ```
   and add `objectsDirectory,` and `refsDirectory,` to the returned fixture object after
   `commonDirectory,`.

4. In `assertDiscovery`, change the `expected` type to
   `(fixture: GitFixture) => GitDirectories | undefined` and the assertion to
   `assert.deepEqual(await resolveGitDirectories(fixture.scope), expected(fixture));`

5. Replace the `grantsBoth`/`grantsNothing` helpers with:
   ```ts
   const discoversLinkedWorktree = (fixture: GitFixture): GitDirectories => ({
     shape: "linked",
     gitDirectory: fixture.directory,
     gitCommonDirectory: fixture.commonDirectory,
     sharedGitHistoryDirectories: [fixture.objectsDirectory, fixture.refsDirectory],
   });
   const discoversNothing = (): undefined => undefined;
   ```
   Replace the one `grantsBoth` argument with `discoversLinkedWorktree` and every `grantsNothing`
   argument with `discoversNothing`.

6. Rename these test titles; keep their situations and arrangements unchanged:
   - `"a linked worktree is granted its git directories"` →
     `"a linked worktree's git directories and shared git history directories are discovered"`
   - `"a .git that is not a plain file grants nothing"` →
     `"a .git that is not a plain file yields no git directories"`
   - `"an unusable git pointer grants nothing"` → `"an unusable git pointer yields no git directories"`
   - `"a git directory not pointing back to the workspace grants nothing"` →
     `"a git directory not pointing back to the workspace yields no git directories"`
   - `"a git directory lacking git's worktree structure grants nothing"` →
     `"a git directory lacking git's worktree structure yields no git directories"`

7. Replace the test `"a git directory with shared objects is granted alone"` with:
   ```ts
   test("a git directory without a commondir file is discovered as its own git common directory", async () => {
     await withFixture(async (fixture) => {
       await rm(join(fixture.directory, "commondir"));
       await mkdir(join(fixture.directory, "objects"), { recursive: true });
       await mkdir(join(fixture.directory, "refs"), { recursive: true });

       assert.deepEqual(await resolveGitDirectories(fixture.scope), {
         shape: "standalone",
         gitDirectory: fixture.directory,
       });
     });
   });
   ```

8. Replace the test `"git directories inside the workspace are not granted"` with:
   ```ts
   test("git directories inside the workspace are still discovered", async () => {
     await withFixture(async (fixture) => {
       assert.deepEqual(
         await resolveGitDirectories(fixture.scope),
         discoversLinkedWorktree(fixture),
       );
     }, "inside scope");
   });
   ```

9. Delete the test
   `"only the git common directory is granted when the git directory is inside the workspace"`;
   its scope behavior moves to `nono.test.ts` (Step 1b, item 4).

10. Append these tests at the end of the file:
    ```ts
    test("a linked worktree's logs and reftable directories are discovered after objects and refs", async () => {
      await withFixture(async (fixture) => {
        const logsDirectory = await createDirectory(
          join(fixture.commonDirectory, "logs"),
          "shared git history directory",
        );
        const reftableDirectory = await createDirectory(
          join(fixture.commonDirectory, "reftable"),
          "shared git history directory",
        );

        assert.deepEqual(await resolveGitDirectories(fixture.scope), {
          ...discoversLinkedWorktree(fixture),
          sharedGitHistoryDirectories: [
            fixture.objectsDirectory,
            fixture.refsDirectory,
            logsDirectory,
            reftableDirectory,
          ],
        });
      });
    });

    test("an objects directory that is a symbolic link is not discovered as shared git history", async () => {
      await withFixture(async (fixture) => {
        await rm(join(fixture.commonDirectory, "objects"), { recursive: true });
        await symlink(join(fixture.commonDirectory, "refs"), join(fixture.commonDirectory, "objects"));

        assert.deepEqual(await resolveGitDirectories(fixture.scope), {
          ...discoversLinkedWorktree(fixture),
          sharedGitHistoryDirectories: [fixture.refsDirectory],
        });
      });
    });

    test("a logs directory that is a symbolic link is not discovered as shared git history", async () => {
      await withFixture(async (fixture) => {
        await mkdir(join(fixture.root, "logs-target"), { recursive: true });
        await symlink(join(fixture.root, "logs-target"), join(fixture.commonDirectory, "logs"));

        assert.deepEqual(
          await resolveGitDirectories(fixture.scope),
          discoversLinkedWorktree(fixture),
        );
      });
    });

    test("a plain file named logs is not discovered as shared git history", async () => {
      await withFixture(async (fixture) => {
        await writeFile(join(fixture.commonDirectory, "logs"), "not a directory\n", "utf8");

        assert.deepEqual(
          await resolveGitDirectories(fixture.scope),
          discoversLinkedWorktree(fixture),
        );
      });
    });
    ```

    All other tests keep their names, situations, and arrangements.

- [ ] **Step 1b: Write the failing launch-rendering tests**

In `test/runtime-security/profile-application/nono.test.ts`, make exactly these edits:

1. Add the import
   `import type { GitDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";`
   after the `directory-path.ts` import.

2. Replace `createGitReadDirectories` with:
   ```ts
   interface LinkedGitDirectoriesFixture {
     readonly gitDirectories: GitDirectories;
     readonly gitDirectory: DirectoryPath;
     readonly gitCommonDirectory: DirectoryPath;
     readonly objectsDirectory: DirectoryPath;
     readonly refsDirectory: DirectoryPath;
   }

   async function createLinkedGitDirectories(root: string): Promise<LinkedGitDirectoriesFixture> {
     const gitCommonDirectoryPath = join(root, "main repo $draft; & cache", ".git");
     const gitDirectoryPath = join(gitCommonDirectoryPath, "worktrees", "agent");
     await mkdir(gitDirectoryPath, { recursive: true });
     await mkdir(join(gitCommonDirectoryPath, "objects"), { recursive: true });
     await mkdir(join(gitCommonDirectoryPath, "refs"), { recursive: true });
     const gitDirectory = await resolveDirectoryPath(gitDirectoryPath, "git directory");
     const gitCommonDirectory = await resolveDirectoryPath(
       gitCommonDirectoryPath,
       "git common directory",
     );
     const objectsDirectory = await resolveDirectoryPath(
       join(gitCommonDirectoryPath, "objects"),
       "shared git history directory",
     );
     const refsDirectory = await resolveDirectoryPath(
       join(gitCommonDirectoryPath, "refs"),
       "shared git history directory",
     );
     return {
       gitDirectories: {
         shape: "linked",
         gitDirectory,
         gitCommonDirectory,
         sharedGitHistoryDirectories: [objectsDirectory, refsDirectory],
       },
       gitDirectory,
       gitCommonDirectory,
       objectsDirectory,
       refsDirectory,
     };
   }

   function launchWithGitDirectories(
     fixture: NonoFixture,
     scope: DirectoryPath,
     gitDirectories: GitDirectories,
   ) {
     return withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
       buildNonoLaunchCommand({
         scope,
         openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
         gitDirectories,
       }),
     );
   }
   ```

3. In `buildExpectedLaunchVector`, replace the parameter
   `gitReadDirectories: readonly DirectoryPath[] = [],` with `gitArguments: readonly string[] = [],`,
   delete the `const gitReads = …;` line, and replace `...gitReads,` with `...gitArguments,`.

4. Replace the test `"a linked worktree launch grants its git directories read-only"` with:
   ```ts
   test("a linked worktree launch grants write access to its git directory and shared git history and read access to its git common directory", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const scopeDirectory = join(fixture.root, "workspace");
       await mkdir(scopeDirectory, { recursive: true });
       const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
       const linked = await createLinkedGitDirectories(fixture.root);

       const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
           [
             "--allow",
             linked.gitDirectory,
             "--read",
             linked.gitCommonDirectory,
             "--allow",
             linked.objectsDirectory,
             "--allow",
             linked.refsDirectory,
           ],
         ),
       );
       assert.equal(launch.includes("--write"), false);
     } finally {
       await fixture.cleanup();
     }
   });

   test("a git directory without a commondir file launches with read access to it only", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const scopeDirectory = join(fixture.root, "workspace");
       await mkdir(scopeDirectory, { recursive: true });
       const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
       const linked = await createLinkedGitDirectories(fixture.root);

       const launch = await launchWithGitDirectories(fixture, scope, {
         shape: "standalone",
         gitDirectory: linked.gitDirectory,
       });

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
           ["--read", linked.gitDirectory],
         ),
       );
     } finally {
       await fixture.cleanup();
     }
   });

   test("git directories inside the workspace launch without git grants", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
       const linked = await createLinkedGitDirectories(fixture.root);

       const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
         ),
       );
     } finally {
       await fixture.cleanup();
     }
   });

   test("a git directory inside the workspace still launches with bounded git common directory access", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const linked = await createLinkedGitDirectories(fixture.root);
       const scope = await resolveDirectoryPath(
         join(linked.gitCommonDirectory, "worktrees"),
         "agent working directory",
       );

       const launch = await launchWithGitDirectories(fixture, scope, linked.gitDirectories);

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
           [
             "--read",
             linked.gitCommonDirectory,
             "--allow",
             linked.objectsDirectory,
             "--allow",
             linked.refsDirectory,
           ],
         ),
       );
     } finally {
       await fixture.cleanup();
     }
   });
   ```

5. In `"a workspace without git directories keeps the launch vector unchanged"`, delete the line
   `gitReadDirectories: [],`.

6. Replace `assertUncheckedGitReadDirectoryStringIsRejected` with:
   ```ts
   function assertUncheckedGitDirectoryStringIsRejected(directory: string): void {
     void buildNonoLaunchCommand({
       scope: directory as DirectoryPath,
       openCodeRuntimeDirectory: directory as DirectoryPath,
       gitDirectories: {
         shape: "standalone",
         // @ts-expect-error Raw git directory strings must be validated with resolveDirectoryPath.
         gitDirectory: directory,
       },
     });
   }

   function assertUncheckedSharedGitHistoryDirectoryStringIsRejected(directory: string): void {
     void buildNonoLaunchCommand({
       scope: directory as DirectoryPath,
       openCodeRuntimeDirectory: directory as DirectoryPath,
       gitDirectories: {
         shape: "linked",
         gitDirectory: directory as DirectoryPath,
         gitCommonDirectory: directory as DirectoryPath,
         // @ts-expect-error Raw shared git history directory strings must be validated with resolveDirectoryPath.
         sharedGitHistoryDirectories: [directory],
       },
     });
   }
   ```

In `test/runtime-security/profile-application/apply-profile.test.ts`, make exactly these edits:

7. In `createLinkedWorktreeScope`'s return type add `readonly objectsDirectory: string;` and
   `readonly refsDirectory: string;`, and in its return object add:
   ```ts
   objectsDirectory: await realpath(join(gitCommonDirectory, "objects")),
   refsDirectory: await realpath(join(gitCommonDirectory, "refs")),
   ```

8. Replace the test `"a linked worktree workspace launches with its git directories read-only"`
   with:
   ```ts
   test("a linked worktree workspace launches with write access to its git directory and shared git history and read-only access to its git common directory", async () => {
     const fixture = await createLaunchFixture();
     try {
       const worktree = await createLinkedWorktreeScope(fixture.root);

       const result = await withFixtureEnvironment(fixture, () =>
         applyProfile(
           createRequest({ workspaceId: "workspace-1", cwd: worktree.scopePath }),
           createContext({ directory: worktree.scopePath }),
         ),
       );

       assert.ok(result.wrap);
       assert.deepEqual(readDirectories(result.wrap), [
         fixture.openCodeRuntimeDirectory,
         worktree.gitCommonDirectory,
       ]);
       assert.deepEqual(allowedDirectories(result.wrap), [
         worktree.canonicalScope,
         "/tmp",
         worktree.gitDirectory,
         worktree.objectsDirectory,
         worktree.refsDirectory,
       ]);
     } finally {
       await fixture.cleanup();
     }
   });
   ```

   The test `"a malformed git file launches without git grants"` is unchanged.

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`

Expected: nonzero exit. `git-directory.test.ts` fails to load with
`The requested module '../../../src/runtime-security/profile-application/git-directory.ts' does not provide an export named 'resolveGitDirectories'`;
`nono.test.ts` and `apply-profile.test.ts` fail their git-grant assertions (the launch still
renders today's read-only vector). If a failure has another cause (for example a syntax error in
the new test code), fix the test code first.

- [ ] **Step 3a: Add the shared git history directory role**

In `src/runtime-security/profile-application/directory-path.ts`, add
`"shared git history directory"` to the `DirectoryRole` union, after `"git common directory"`:

```ts
export type DirectoryRole =
  | "agent working directory"
  | "workspace directory"
  | "Paseo home directory"
  | "OpenCode runtime directory"
  | "git directory"
  | "git common directory"
  | "shared git history directory";
```

- [ ] **Step 3b: Replace `git-directory.ts` with role-based discovery**

Replace the entire contents of `src/runtime-security/profile-application/git-directory.ts` with:

```ts
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { type DirectoryPath, type DirectoryRole, resolveDirectoryPath } from "./directory-path.ts";

/**
 * Discovers a worktree's git directory, its git common directory, and the git common directory's
 * subdirectories that hold shared git history.
 */

/**
 * The git directories discovered for a worktree, by role. In linked shape a `commondir` file names
 * a git common directory distinct from the git directory, and `sharedGitHistoryDirectories` lists
 * which of its `objects`, `refs`, `logs`, and `reftable` subdirectories exist as real directories,
 * in that order. In standalone shape there is no `commondir` file and the git directory is its own
 * git common directory. Every path is canonical; discovery does not consider the workspace scope.
 */
export type GitDirectories =
  | {
      readonly shape: "linked";
      readonly gitDirectory: DirectoryPath;
      readonly gitCommonDirectory: DirectoryPath;
      readonly sharedGitHistoryDirectories: readonly DirectoryPath[];
    }
  | {
      readonly shape: "standalone";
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
  return resolveGitShape(gitDirectory);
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

/** Classifies a linked-back git directory as linked or standalone, checking git's structure. */
async function resolveGitShape(gitDirectory: DirectoryPath): Promise<GitDirectories | undefined> {
  if (!(await entryExists(gitDirectory, "commondir"))) {
    return (await hasFolders(gitDirectory, ["objects", "refs"]))
      ? { shape: "standalone", gitDirectory }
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
    shape: "linked",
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
 * whose presence selects the linked shape: a dangling link must count as present so that
 * discovery finds nothing, instead of falling back to the shape without a `commondir` file.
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

- [ ] **Step 3c: Render git directories as launch grants in `nono.ts`**

In `src/runtime-security/profile-application/nono.ts`, make exactly these edits:

1. Replace `import type { DirectoryPath } from "./directory-path.ts";` with:
   ```ts
   import { type DirectoryPath, isWithinDirectory } from "./directory-path.ts";
   import type { GitDirectories } from "./git-directory.ts";
   ```

2. Replace the `gitReadDirectories` input field (including its JSDoc) with:
   ```ts
   /**
    * The worktree's discovered git directories. Each one outside the scope gains a launch grant;
    * omitted means no git grants, producing exactly the vector without them.
    */
   readonly gitDirectories?: GitDirectories;
   ```

3. In the `buildNonoLaunchCommand` JSDoc, replace the fragment
   `plus a read-only grant for each git directory and, when one is` with
   `plus bounded grants for the git directories outside the scope and, when one is`.
   Keep the rest of the paragraph unchanged.

4. In `buildNonoArguments`, replace the destructured `gitReadDirectories = [],` with
   `gitDirectories,` and replace the spread line
   `...gitReadDirectories.flatMap((directory) => ["--read", directory]),` with
   `...gitDirectoryArguments(scope, gitDirectories),`.

5. Immediately after `buildNonoArguments`, insert:
   ```ts
   /**
    * Renders a worktree's git directories as launch grants in the fixed order git directory, git
    * common directory, then shared git history directories. In linked shape the git directory and
    * the shared git history directories are read-write and the git common directory is read-only,
    * so the sandbox can record shared git history but cannot write the shared git configuration in
    * the git common directory's root. In standalone shape the git directory holds its own shared
    * git configuration, so its single grant stays read-only. A directory inside the scope gets no
    * argument.
    */
   function gitDirectoryArguments(
     scope: DirectoryPath,
     gitDirectories: GitDirectories | undefined,
   ): readonly string[] {
     if (gitDirectories === undefined) {
       return [];
     }
     if (gitDirectories.shape === "standalone") {
       return grantOutsideScope(scope, "--read", gitDirectories.gitDirectory);
     }
     return [
       ...grantOutsideScope(scope, "--allow", gitDirectories.gitDirectory),
       ...grantOutsideScope(scope, "--read", gitDirectories.gitCommonDirectory),
       ...gitDirectories.sharedGitHistoryDirectories.flatMap((directory) =>
         grantOutsideScope(scope, "--allow", directory),
       ),
     ];
   }

   function grantOutsideScope(
     scope: DirectoryPath,
     flag: "--allow" | "--read",
     directory: DirectoryPath,
   ): readonly string[] {
     return isWithinDirectory({ scope, candidate: directory }) ? [] : [flag, directory];
   }
   ```

- [ ] **Step 3d: Wire discovery in `apply-profile.ts`**

In `src/runtime-security/profile-application/apply-profile.ts`, make exactly these edits:

1. Replace the import `import { resolveGitReadDirectories } from "./git-directory.ts";` with
   `import { resolveGitDirectories } from "./git-directory.ts";`

2. Replace the contract-comment sentences "A linked worktree's git directory and git common
   directory are added as read-only grants when discovery finds them outside that scope, so
   read-only git works in the sandbox; failed discovery adds nothing and never refuses the
   opening." with:
   "A linked worktree's git directory and shared git history directories are added as read-write
   grants and its git common directory as a read-only grant when discovery finds them outside that
   scope, so local git writes work in the sandbox without write access to the shared git
   configuration; a git directory without a `commondir` file keeps a single read-only grant.
   Failed discovery adds nothing and never refuses the opening."

3. Replace `const gitReadDirectories = await resolveGitReadDirectories(scope);` with
   `const gitDirectories = await resolveGitDirectories(scope);` and the input field
   `gitReadDirectories,` with `gitDirectories,`.

- [ ] **Step 4: Format, then verify tests, types, and the full unit suite pass**

Run: `pnpm run format`

Expected: Prettier rewrites only files edited in this task.

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`

Expected: exit 0, all tests pass.

Run: `pnpm run typecheck`

Expected: exit 0, no output. Both `@ts-expect-error` helpers in `nono.test.ts` stay consumed: raw
strings are rejected as a git directory and as a shared git history directory.

Run: `pnpm test`

Expected: exit 0, full unit suite passes.

Run: `pnpm run format:check`

Expected: exit 0, "All matched files use Prettier code style!".

Run: `grep -rn "resolveGitReadDirectories\|gitReadDirectories\|createGitReadDirectories" src test`

Expected: exit code 1, no matches.

Changed-code audit (per `docs/CODING_GUIDELINES.md`), reported in the task handoff:
`nono.ts` already exceeds about 250 lines and grows by about 35; retain it as one file because the
added helpers render one more input of the same launch vector, and report that justification.
No changed function body exceeds 40 lines.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/git-directory.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts
git commit -m "feat: grant bounded git access in linked worktrees (#3)"
```

Expected: one commit containing only the seven files above.
