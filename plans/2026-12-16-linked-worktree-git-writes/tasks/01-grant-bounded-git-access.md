# Task 1: Grant bounded git access in linked worktrees

**Objective:** Discovery returns read-only and read-write git grant lists for a linked worktree
(git directory and existing shared git history read-write, git common directory read-only;
unchanged single read-only grant without a `commondir` file), and the nono launch rendering plus
`applyProfile` wiring consume them.

**Files:**

- Modify: `src/runtime-security/profile-application/git-directory.ts` (replace whole file, Step 3)
- Modify: `src/runtime-security/profile-application/directory-path.ts:22-28` (one union literal)
- Modify: `src/runtime-security/profile-application/nono.ts` (input field, rendering helper, JSDoc)
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (import, call, contract comment)
- Test: `test/runtime-security/profile-application/git-directory.test.ts`
- Test: `test/runtime-security/profile-application/nono.test.ts`
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`

**Dependencies:** None. Executes first; Task 2 proves this behavior end to end.

**Interfaces:**

- Consumes: `DirectoryPath`, `resolveDirectoryPath(path, role)`, `isWithinDirectory({scope,
  candidate})` from `directory-path.ts`; the workspace `scope: DirectoryPath` in `applyProfile`.
- Produces:
  - `GitDirectoryGrants { readonly readDirectories: readonly DirectoryPath[]; readonly
    writeDirectories: readonly DirectoryPath[] }` and
    `resolveGitDirectoryGrants(worktreeDirectory: DirectoryPath):
    Promise<GitDirectoryGrants>` from `git-directory.ts` (`resolveGitReadDirectories` removed).
    Invariants: linked shape — `readDirectories` is `[gitCommonDirectory]` or `[]` if inside
    scope; `writeDirectories` is `[gitDirectory, ...existing shared history]` filtered to outside
    scope, history in `objects, refs, logs, reftable` order. Standalone shape —
    `readDirectories` is `[gitDirectory]` or `[]`; `writeDirectories` is `[]`. Discovery failure —
    both `[]`.
  - `BuildNonoLaunchCommandInput.gitDirectoryGrants?: GitDirectoryGrants` in `nono.ts`
    (`gitReadDirectories` removed); omitted renders exactly the no-git-grants vector.
  - `applyProfile(request, context, options)` signature unchanged.

Discovery validation is unchanged from ADR 0002 except the result shape: `.git` plain file,
`HEAD` present, git directory links back, linked shape requires `objects/`+`refs/` under the
common directory with the git directory one level under `worktrees/`, standalone requires
`objects/`+`refs/` in the git directory. The objects/refs precondition uses `stat` (follows
links); each history write grant additionally requires `lstat` real-directory + canonical-path
equality, so a symlinked `objects/` omits only its write grant while discovery still succeeds.

- [ ] **Step 1a: Write the failing discovery tests**

In `test/runtime-security/profile-application/git-directory.test.ts`, make exactly these edits:

1. Import line: replace
   `import { resolveGitReadDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";`
   with
   `import { type GitDirectoryGrants, resolveGitDirectoryGrants } from "../../../src/runtime-security/profile-application/git-directory.ts";`

2. `GitFixture` interface: add two fields after `commonDirectory`:
   `readonly objectsDirectory: DirectoryPath;` and `readonly refsDirectory: DirectoryPath;`

3. In `createLinkedWorktreeFixture`, after the `commonDirectory` creation and before the
   `directory` creation, insert:
   ```ts
   const objectsDirectory = await createDirectory(
     join(commonDirectory, "objects"),
     "shared git history directory",
   );
   const refsDirectory = await createDirectory(
     join(commonDirectory, "refs"),
     "shared git history directory",
   );
   ```
   and add `objectsDirectory,` and `refsDirectory,` to the returned fixture object.

4. In `assertDiscovery`, change the `expected` type to
   `(fixture: GitFixture) => GitDirectoryGrants` and the assertion call to
   `assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), expected(fixture));`

5. Replace the `grantsBoth`/`grantsNothing` helpers with:
   ```ts
   const grantsLinkedWorktree = (fixture: GitFixture): GitDirectoryGrants => ({
     readDirectories: [fixture.commonDirectory],
     writeDirectories: [fixture.directory, fixture.objectsDirectory, fixture.refsDirectory],
   });
   const grantsNothing = (): GitDirectoryGrants => ({ readDirectories: [], writeDirectories: [] });
   ```
   and update the one `grantsBoth` use to `grantsLinkedWorktree`.

6. Rename `test("a linked worktree is granted its git directories", ...)` to
   `test("a linked worktree is granted bounded access to its git directories", ...)`. Keep its
   four situations unchanged.

7. Replace the standalone test (currently "a git directory with shared objects is granted alone")
   title and assertion with:
   ```ts
   test("a git directory without a commondir file is granted read-only access alone", async () => {
     await withFixture(async (fixture) => {
       await rm(join(fixture.directory, "commondir"));
       await mkdir(join(fixture.directory, "objects"), { recursive: true });
       await mkdir(join(fixture.directory, "refs"), { recursive: true });

       assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), {
         readDirectories: [fixture.directory],
         writeDirectories: [],
       });
     });
   });
   ```

8. In "git directories inside the workspace are not granted", replace the assertion with
   `assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), grantsNothing());`

9. Replace the "only the git common directory is granted when the git directory is inside the
   workspace" test with:
   ```ts
   test("a git directory inside the workspace still grants bounded common-directory access", async () => {
     await withFixture(async (fixture) => {
       const worktreesFolder = await resolveDirectoryPath(
         join(fixture.commonDirectory, "worktrees"),
         "workspace directory",
       );
       await linkWorktree(worktreesFolder, fixture.directory);

       assert.deepEqual(await resolveGitDirectoryGrants(worktreesFolder), {
         readDirectories: [fixture.commonDirectory],
         writeDirectories: [fixture.objectsDirectory, fixture.refsDirectory],
       });
     });
   });
   ```

10. Append these tests at the end of the file:
    ```ts
    test("a linked worktree with logs and reftable directories writes to its shared git history in order", async () => {
      await withFixture(async (fixture) => {
        const logsDirectory = await createDirectory(
          join(fixture.commonDirectory, "logs"),
          "shared git history directory",
        );
        const reftableDirectory = await createDirectory(
          join(fixture.commonDirectory, "reftable"),
          "shared git history directory",
        );

        assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), {
          readDirectories: [fixture.commonDirectory],
          writeDirectories: [
            fixture.directory,
            fixture.objectsDirectory,
            fixture.refsDirectory,
            logsDirectory,
            reftableDirectory,
          ],
        });
      });
    });

    test("a symbolic link in place of the objects directory loses only the objects write grant", async () => {
      await withFixture(async (fixture) => {
        await rm(join(fixture.commonDirectory, "objects"), { recursive: true });
        await symlink(join(fixture.commonDirectory, "refs"), join(fixture.commonDirectory, "objects"));

        assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), {
          readDirectories: [fixture.commonDirectory],
          writeDirectories: [fixture.directory, fixture.refsDirectory],
        });
      });
    });

    test("a symbolic link in place of the logs directory loses only the logs write grant", async () => {
      await withFixture(async (fixture) => {
        await mkdir(join(fixture.root, "logs-target"), { recursive: true });
        await symlink(join(fixture.root, "logs-target"), join(fixture.commonDirectory, "logs"));

        assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), {
          readDirectories: [fixture.commonDirectory],
          writeDirectories: [fixture.directory, fixture.objectsDirectory, fixture.refsDirectory],
        });
      });
    });

    test("a plain file in place of the logs directory loses only the logs write grant", async () => {
      await withFixture(async (fixture) => {
        await writeFile(join(fixture.commonDirectory, "logs"), "not a directory\n", "utf8");

        assert.deepEqual(await resolveGitDirectoryGrants(fixture.scope), {
          readDirectories: [fixture.commonDirectory],
          writeDirectories: [fixture.directory, fixture.objectsDirectory, fixture.refsDirectory],
        });
      });
    });
    ```

    All other tests in the file keep their names, situations, and arrangements; through the
    updated `assertDiscovery` helper they now expect `grantsNothing()` (two empty lists).

- [ ] **Step 1b: Write the failing launch-rendering tests**

In `test/runtime-security/profile-application/nono.test.ts`, make exactly these edits:

1. Add the import
   `import type { GitDirectoryGrants } from "../../../src/runtime-security/profile-application/git-directory.ts";`
   after the `directory-path.ts` import.

2. Replace `createGitReadDirectories` with:
   ```ts
   interface GitGrantsFixture {
     readonly grants: GitDirectoryGrants;
     readonly gitDirectory: DirectoryPath;
     readonly gitCommonDirectory: DirectoryPath;
     readonly objectsDirectory: DirectoryPath;
     readonly refsDirectory: DirectoryPath;
   }

   async function createGitDirectoryGrants(root: string): Promise<GitGrantsFixture> {
     const gitDirectory = join(root, "main repo $draft; & cache", ".git", "worktrees", "agent");
     const gitCommonDirectory = join(root, "main repo $draft; & cache", ".git");
     await mkdir(gitDirectory, { recursive: true });
     await mkdir(join(gitCommonDirectory, "objects"), { recursive: true });
     await mkdir(join(gitCommonDirectory, "refs"), { recursive: true });
     const resolvedGitDirectory = await resolveDirectoryPath(gitDirectory, "git directory");
     const resolvedGitCommonDirectory = await resolveDirectoryPath(
       gitCommonDirectory,
       "git common directory",
     );
     const objectsDirectory = await resolveDirectoryPath(
       join(gitCommonDirectory, "objects"),
       "shared git history directory",
     );
     const refsDirectory = await resolveDirectoryPath(
       join(gitCommonDirectory, "refs"),
       "shared git history directory",
     );
     return {
       grants: {
         readDirectories: [resolvedGitCommonDirectory],
         writeDirectories: [resolvedGitDirectory, objectsDirectory, refsDirectory],
       },
       gitDirectory: resolvedGitDirectory,
       gitCommonDirectory: resolvedGitCommonDirectory,
       objectsDirectory,
       refsDirectory,
     };
   }
   ```

3. In `buildExpectedLaunchVector`, replace the `gitReadDirectories` parameter with
   `gitDirectoryGrants?: GitDirectoryGrants` and replace the `gitReads` computation so the
   expected git segment is: first write as `--allow`, then each read as `--read`, then each
   remaining write as `--allow`:
   ```ts
   const gitWrites = gitDirectoryGrants?.writeDirectories ?? [];
   const gitReads = gitDirectoryGrants?.readDirectories ?? [];
   const [firstGitWrite, ...remainingGitWrites] = gitWrites;
   const gitArguments = [
     ...(firstGitWrite === undefined ? [] : ["--allow", firstGitWrite]),
     ...gitReads.flatMap((directory) => ["--read", directory]),
     ...remainingGitWrites.flatMap((directory) => ["--allow", directory]),
   ];
   ```
   spread as `...gitArguments` where `...gitReads` was spread before. Call sites pass the
   fixture `grants` instead of a directory list.

4. Replace the test "a linked worktree launch grants its git directories read-only" with:
   ```ts
   test("a linked worktree launch writes to its git directory and shared git history and reads its git common directory", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const scopeDirectory = join(fixture.root, "workspace");
       await mkdir(scopeDirectory, { recursive: true });
       const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
       const gitGrants = await createGitDirectoryGrants(fixture.root);

       const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
         buildNonoLaunchCommand({
           scope,
           openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
           gitDirectoryGrants: gitGrants.grants,
         }),
       );

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
           gitGrants.grants,
         ),
       );
       assert.deepEqual(grantedDirectories(launch), [
         scope,
         "/tmp",
         fixture.openCodeRuntimeDirectory,
         gitGrants.gitDirectory,
         gitGrants.gitCommonDirectory,
         gitGrants.objectsDirectory,
         gitGrants.refsDirectory,
       ]);
       assert.equal(launch[launch.indexOf(gitGrants.gitDirectory) - 1], "--allow");
       assert.equal(launch[launch.indexOf(gitGrants.gitCommonDirectory) - 1], "--read");
       assert.equal(launch[launch.indexOf(gitGrants.objectsDirectory) - 1], "--allow");
       assert.equal(launch[launch.indexOf(gitGrants.refsDirectory) - 1], "--allow");
       assert.equal(launch.includes("--write"), false);
     } finally {
       await fixture.cleanup();
     }
   });

   test("a git directory without a commondir file launches with read-only git access", async () => {
     const fixture = await createFixture({ stdout: usableProfileDescription });
     try {
       const scopeDirectory = join(fixture.root, "workspace");
       await mkdir(scopeDirectory, { recursive: true });
       const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
       const gitGrants = await createGitDirectoryGrants(fixture.root);
       const grants: GitDirectoryGrants = {
         readDirectories: [gitGrants.gitDirectory],
         writeDirectories: [],
       };

       const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
         buildNonoLaunchCommand({
           scope,
           openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
           gitDirectoryGrants: grants,
         }),
       );

       assert.deepEqual(
         launch,
         buildExpectedLaunchVector(
           await realpath(fixture.executable),
           scope,
           fixture.openCodeRuntimeDirectory,
           grants,
         ),
       );
       assert.equal(launch[launch.indexOf(gitGrants.gitDirectory) - 1], "--read");
       assert.equal(launch.includes("--write"), false);
     } finally {
       await fixture.cleanup();
     }
   });
   ```

5. In "a workspace without git directories keeps the launch vector unchanged", replace
   `gitReadDirectories: [],` with
   `gitDirectoryGrants: { readDirectories: [], writeDirectories: [] },`.

6. Replace `assertUncheckedGitReadDirectoryStringIsRejected` with two helpers:
   ```ts
   function assertUncheckedGitReadDirectoryStringIsRejected(directory: string): void {
     void buildNonoLaunchCommand({
       scope: directory as DirectoryPath,
       openCodeRuntimeDirectory: directory as DirectoryPath,
       // @ts-expect-error Raw git read directory strings must be validated with resolveDirectoryPath.
       gitDirectoryGrants: { readDirectories: [directory], writeDirectories: [] },
     });
   }

   function assertUncheckedGitWriteDirectoryStringIsRejected(directory: string): void {
     void buildNonoLaunchCommand({
       scope: directory as DirectoryPath,
       openCodeRuntimeDirectory: directory as DirectoryPath,
       // @ts-expect-error Raw git write directory strings must be validated with resolveDirectoryPath.
       gitDirectoryGrants: { readDirectories: [], writeDirectories: [directory] },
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

8. Replace the test "a linked worktree workspace launches with its git directories read-only"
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
       const gitDirectoryIndex = result.wrap.indexOf(worktree.gitDirectory);
       const gitCommonDirectoryIndex = result.wrap.indexOf(worktree.gitCommonDirectory);
       assert.ok(gitDirectoryIndex !== -1 && gitDirectoryIndex < gitCommonDirectoryIndex);
       assert.ok(result.wrap.indexOf(worktree.objectsDirectory) > gitCommonDirectoryIndex);
       assert.ok(
         result.wrap.indexOf(worktree.refsDirectory) > result.wrap.indexOf(worktree.objectsDirectory),
       );
     } finally {
       await fixture.cleanup();
     }
   });
   ```

   The "a malformed git file launches without git grants" test is unchanged: empty grant lists
   still render no git arguments.

- [ ] **Step 2: Run the focused tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`

Expected: nonzero exit. Test loading fails first with
`The requested module '../../../src/runtime-security/profile-application/git-directory.ts' does not provide an export named 'resolveGitDirectoryGrants'`
(`resolveGitReadDirectories` still exists; the new export does not). Do not implement yet if the
failure is anything else (for example a syntax error in the new test code) — fix the test code
until the only failure is the missing export/behavior.

- [ ] **Step 3a: Add the shared-history directory role**

In `src/runtime-security/profile-application/directory-path.ts`, add `"shared git history
directory"` to the `DirectoryRole` union, after `"git common directory"`:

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

- [ ] **Step 3b: Replace `git-directory.ts` with the grant-set implementation**

Replace the entire contents of `src/runtime-security/profile-application/git-directory.ts` with:

```ts
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  type DirectoryPath,
  type DirectoryRole,
  isWithinDirectory,
  resolveDirectoryPath,
} from "./directory-path.ts";

/**
 * Discovers the bounded git access a linked worktree needs: read-write access to its git
 * directory and shared git history, and read-only access to its git common directory (or a
 * single read-only git directory grant when there is no `commondir` file).
 */

/**
 * The git directories a linked worktree needs, split by launch access. In linked shape (a
 * `commondir` file names a distinct git common directory) `readDirectories` holds the git common
 * directory and `writeDirectories` holds the git directory followed by each existing shared git
 * history subdirectory in `objects`, `refs`, `logs`, `reftable` order. Without a `commondir`
 * file, `readDirectories` holds the single git directory and `writeDirectories` is empty. Every
 * directory is canonical and outside the worktree directory; a directory already inside it is
 * omitted from its list.
 */
export interface GitDirectoryGrants {
  /** Directories that receive read access only. */
  readonly readDirectories: readonly DirectoryPath[];
  /** Directories that receive read and write access. */
  readonly writeDirectories: readonly DirectoryPath[];
}

const SHARED_GIT_HISTORY_FOLDER_NAMES = ["objects", "refs", "logs", "reftable"] as const;

const NO_GIT_DIRECTORY_GRANTS: GitDirectoryGrants = { readDirectories: [], writeDirectories: [] };

/**
 * Resolves the bounded git grants a linked worktree needs.
 *
 * The worktree's `.git` file is repository-controlled input, and the sandboxed agent can write it,
 * so it is not trusted on its own. Grants are returned only when `.git` is a plain file (not a
 * symbolic link), the git directory it names links back to the worktree, and both directories have
 * the structure git creates: `HEAD` in the git directory; `objects/` and `refs/` in the git common
 * directory; the git directory directly under the common directory's `worktrees/` folder, or the
 * git directory itself holding `objects/` and `refs/` when there is no `commondir` file. In linked
 * shape each shared git history subdirectory is granted only when it is a real directory (not a
 * symbolic link) whose canonical path is itself under the git common directory; a missing or
 * symlinked subdirectory omits only that grant. Any other malformed or missing input, failed
 * check, or IO error yields empty grant lists instead of an error: doubt resolves to no grant and
 * never refuses the opening.
 */
export async function resolveGitDirectoryGrants(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectoryGrants> {
  try {
    return await discoverGitDirectoryGrants(worktreeDirectory);
  } catch {
    // Discovery problems are never launch failures: doubt resolves to no grant.
    return NO_GIT_DIRECTORY_GRANTS;
  }
}

/** Files that discovery reads or checks inside a worktree directory or a git directory. */
type GitFileName = ".git" | "HEAD" | "gitdir" | "commondir";

/** Folders that discovery checks inside a git directory or git common directory. */
type GitFolderName = "objects" | "refs" | "worktrees" | "logs" | "reftable";

type SharedGitHistoryFolderName = (typeof SHARED_GIT_HISTORY_FOLDER_NAMES)[number];

/** Whether the git directory is in linked shape (its own `commondir` names a common directory). */
type GitDirectoryShape =
  | { readonly kind: "linked"; readonly gitCommonDirectory: DirectoryPath }
  | { readonly kind: "standalone" };

async function discoverGitDirectoryGrants(
  worktreeDirectory: DirectoryPath,
): Promise<GitDirectoryGrants> {
  const gitDirectory = await resolveGitDirectory(worktreeDirectory);
  if (gitDirectory === null) {
    return NO_GIT_DIRECTORY_GRANTS;
  }
  if (!(await isPlainFile(gitDirectory, "HEAD"))) {
    return NO_GIT_DIRECTORY_GRANTS;
  }
  if (!(await linksBack(gitDirectory, worktreeDirectory))) {
    return NO_GIT_DIRECTORY_GRANTS;
  }
  const shape = await resolveGitShape(gitDirectory);
  if (shape === null) {
    return NO_GIT_DIRECTORY_GRANTS;
  }
  if (shape.kind === "standalone") {
    return {
      readDirectories: distinctOutside(worktreeDirectory, [gitDirectory]),
      writeDirectories: [],
    };
  }
  const sharedGitHistory = await resolveSharedGitHistoryDirectories(shape.gitCommonDirectory);
  return {
    readDirectories: distinctOutside(worktreeDirectory, [shape.gitCommonDirectory]),
    writeDirectories: distinctOutside(worktreeDirectory, [gitDirectory, ...sharedGitHistory]),
  };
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

async function resolveGitShape(gitDirectory: DirectoryPath): Promise<GitDirectoryShape | null> {
  if (!(await entryExists(gitDirectory, "commondir"))) {
    return (await hasFolders(gitDirectory, ["objects", "refs"])) ? { kind: "standalone" } : null;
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
  return (await hasFolders(gitCommonDirectory, ["objects", "refs"]))
    ? { kind: "linked", gitCommonDirectory }
    : null;
}

/** Existing shared git history subdirectories of the common directory, in fixed folder order. */
async function resolveSharedGitHistoryDirectories(
  gitCommonDirectory: DirectoryPath,
): Promise<readonly DirectoryPath[]> {
  const directories: DirectoryPath[] = [];
  for (const name of SHARED_GIT_HISTORY_FOLDER_NAMES) {
    const directory = await resolveSharedGitHistoryDirectory(gitCommonDirectory, name);
    if (directory !== null) {
      directories.push(directory);
    }
  }
  return directories;
}

/**
 * One shared git history subdirectory, or `null` when it must not be granted: missing, not a
 * directory, a symbolic link, or canonicalizing anywhere other than itself under the common
 * directory. Only that grant is omitted; discovery otherwise continues.
 */
async function resolveSharedGitHistoryDirectory(
  gitCommonDirectory: DirectoryPath,
  name: SharedGitHistoryFolderName,
): Promise<DirectoryPath | null> {
  const candidate = join(gitCommonDirectory, name);
  let entry: Awaited<ReturnType<typeof lstat>>;
  try {
    entry = await lstat(candidate);
  } catch {
    return null;
  }
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    return null;
  }
  try {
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
 * whose presence selects the linked shape: a dangling link must count as present so that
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

- [ ] **Step 3c: Render grant lists in `nono.ts`**

In `src/runtime-security/profile-application/nono.ts`, make exactly these edits:

1. After the `DirectoryPath` import, add:
   `import type { GitDirectoryGrants } from "./git-directory.ts";`

2. Replace the `gitReadDirectories` input field (including its JSDoc) with:
   ```ts
   /**
    * Bounded git grants outside the scope. Omitted means no git grants, producing exactly the
    * vector without them.
    */
   readonly gitDirectoryGrants?: GitDirectoryGrants;
   ```

3. In the `buildNonoLaunchCommand` JSDoc, replace the sentence fragment
   `plus a read-only grant for each git directory and, when one is` with
   `plus the supplied bounded git grants in git-directory, git-common-directory, shared-history order and, when one is`.
   (Keep the rest of the paragraph unchanged.)

4. In `buildNonoArguments`, replace the destructured `gitReadDirectories = [],` with
   `gitDirectoryGrants,` and replace the spread line
   `...gitReadDirectories.flatMap((directory) => ["--read", directory]),` with
   `...gitGrantArguments(gitDirectoryGrants),`.

5. Immediately after `buildNonoArguments`, insert:
   ```ts
   /**
    * Renders bounded git grants in launch order: the first write (the per-worktree git directory),
    * then the read-only grants (the git common directory, or the git directory of a repository
    * without a `commondir` file), then the remaining writes (shared git history). When the git
    * directory is inside the scope it was dropped during discovery, so shared history renders
    * before the git common directory read; enforcement is unchanged because grants form a union.
    * An omitted grant set renders nothing.
    */
   function gitGrantArguments(grants: GitDirectoryGrants | undefined): readonly string[] {
     if (grants === undefined) {
       return [];
     }
     const [firstWriteDirectory, ...remainingWriteDirectories] = grants.writeDirectories;
     return [
       ...(firstWriteDirectory === undefined ? [] : ["--allow", firstWriteDirectory]),
       ...grants.readDirectories.flatMap((directory) => ["--read", directory]),
       ...remainingWriteDirectories.flatMap((directory) => ["--allow", directory]),
     ];
   }
   ```

- [ ] **Step 3d: Wire the grant set in `apply-profile.ts`**

In `src/runtime-security/profile-application/apply-profile.ts`, make exactly these edits:

1. Replace the import
   `import { resolveGitReadDirectories } from "./git-directory.ts";` with
   `import { resolveGitDirectoryGrants } from "./git-directory.ts";`

2. Replace the contract-comment sentences "A linked worktree's git directory and git common
   directory are added as read-only grants when discovery finds them outside that scope, so
   read-only git works in the sandbox; failed discovery adds nothing and never refuses the
   opening." with:
   "A linked worktree's git directory and existing shared git history directories are added as
   read-write grants and its git common directory as a read-only grant when discovery finds them
   outside that scope, so local git writes (`add`, `commit`, branch, `stash`, …) work in the
   sandbox without write access to shared configuration or hooks; a repository without a
   `commondir` file keeps a single read-only git directory grant. Failed discovery adds nothing
   and never refuses the opening."

3. Replace `const gitReadDirectories = await resolveGitReadDirectories(scope);` with
   `const gitDirectoryGrants = await resolveGitDirectoryGrants(scope);` and the input field
   `gitReadDirectories,` with `gitDirectoryGrants,`.

No other source files reference the removed names (`grep -rn "resolveGitReadDirectories\|gitReadDirectories" src test`
must return no matches after Step 3; the test files edited above no longer use them).

- [ ] **Step 4: Format, then verify tests, types, and the full unit suite pass**

Run: `pnpm run format`

Expected: Prettier lists the edited files (formatting applied); no other files change.

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`

Expected: exit 0, all tests pass — including the linked-worktree launch granting `--allow` to the
git directory and shared history with `--read` only for the git common directory, the
standalone read-only launch, the symlinked/missing shared-history omissions, and every
pre-existing discovery failure expecting two empty lists.

Run: `pnpm run typecheck`

Expected: exit 0, no output (the two `@ts-expect-error` contract helpers in `nono.test.ts` remain
consumed: raw strings are still rejected in both grant lists).

Run: `pnpm test`

Expected: exit 0, full unit suite passes.

Run: `pnpm run format:check`

Expected: exit 0, "All matched files use Prettier code style!".

Run: `grep -rn "resolveGitReadDirectories\|gitReadDirectories" src test`

Expected: exit code 1, no matches.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/git-directory.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/profile-application/git-directory.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts
git commit -m "feat: grant bounded git access in linked worktrees (#3)"
```

Expected: one commit containing only the seven files above.
