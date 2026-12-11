# Task 01 — Discover validated git read directories

**Objective:** Add the fail-soft resolver that returns the validated git directory / git common directory outside a linked-worktree scope (or nothing), with the full discovery test matrix.

**Dependencies:** None. This is the first task; Tasks 02–04 build on its interface.

**Files:**

- Create: `src/runtime-security/profile-application/git-directory.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts:16-20`
- Create (test): `test/runtime-security/profile-application/git-directory.test.ts`

**Interfaces:**

- Consumes: `resolveDirectoryPath(directory: string, directoryRole: DirectoryRole): Promise<DirectoryPath>` and `isWithinDirectory({ scope, candidate }: DirectoryContainment): boolean` from `src/runtime-security/profile-application/directory-path.ts`; `type DirectoryPath` / `type DirectoryRole` from the same module.
- Produces: `resolveGitReadDirectories(scope: DirectoryPath): Promise<readonly DirectoryPath[]>` exported from `src/runtime-security/profile-application/git-directory.ts` — zero, one, or two canonical paths, git directory first, all outside `scope`; never rejects for discovery problems. Also produces `DirectoryRole` gains `"git directory"` and `"git common directory"` members, so tests and Task 02 fixtures can canonicalize git directories through the same helper.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/profile-application/git-directory.test.ts` with exactly this content. The fixture builder hand-creates the topology `git worktree add` produces (the spec requires temp-directory fixtures, and hand-built layouts can express the malformed cases real git never writes). Assertions compare canonical `DirectoryPath` values, so macOS temp-dir symlink chains cannot flake them.

```ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { resolveGitReadDirectories } from "../../../src/runtime-security/profile-application/git-directory.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

interface GitDirectoryFixture {
  readonly root: string;
  readonly mainRepository: string;
  readonly scopePath: string;
  readonly gitFile: string;
  readonly gitDirectoryPath: string;
  readonly gitCommonDirectoryPath: string;
  readonly scope: DirectoryPath;
  readonly gitDirectory: DirectoryPath;
  readonly gitCommonDirectory: DirectoryPath;
  cleanup(): Promise<void>;
}

/**
 * Builds a valid linked-worktree layout under a fresh temp root:
 * `<root>/main/.git` is the git common directory holding `objects/` and `refs/`,
 * `<root>/agent` is the workspace whose `.git` file points at
 * `<root>/main/.git/worktrees/agent`, which carries `HEAD`, the back-pointer file
 * `gitdir`, and `commondir` containing `../..`.
 */
async function createLinkedWorktreeFixture(): Promise<GitDirectoryFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "git-directory-"));
  const mainRepository = join(root, "main");
  const gitCommonDirectoryPath = join(mainRepository, ".git");
  const gitDirectoryPath = join(gitCommonDirectoryPath, "worktrees", "agent");
  const scopePath = join(root, "agent");
  const gitFile = join(scopePath, ".git");
  await mkdir(join(gitCommonDirectoryPath, "objects"), { recursive: true });
  await mkdir(join(gitCommonDirectoryPath, "refs"), { recursive: true });
  await mkdir(gitDirectoryPath, { recursive: true });
  await mkdir(scopePath, { recursive: true });
  await writeFile(gitFile, `gitdir: ${gitDirectoryPath}\n`, "utf8");
  await writeFile(join(gitDirectoryPath, "HEAD"), "ref: refs/heads/agent\n", "utf8");
  await writeFile(join(gitDirectoryPath, "gitdir"), `${gitFile}\n`, "utf8");
  await writeFile(join(gitDirectoryPath, "commondir"), "../..\n", "utf8");
  return {
    root,
    mainRepository,
    scopePath,
    gitFile,
    gitDirectoryPath,
    gitCommonDirectoryPath,
    scope: await resolveDirectoryPath(scopePath, "workspace directory"),
    gitDirectory: await resolveDirectoryPath(gitDirectoryPath, "git directory"),
    gitCommonDirectory: await resolveDirectoryPath(gitCommonDirectoryPath, "git common directory"),
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("a linked worktree workspace gains read access to its git directory and git common directory", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, [fixture.gitDirectory, fixture.gitCommonDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a linked worktree addressed by a relative git directory pointer gains read access to its git directory and git common directory", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await writeFile(fixture.gitFile, "gitdir: ../main/.git/worktrees/agent\n", "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, [fixture.gitDirectory, fixture.gitCommonDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a linked worktree reached through a symbolic link gains read access to the canonical git directories", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    const alias = join(fixture.root, "main-alias");
    await symlink(fixture.mainRepository, alias);
    await writeFile(
      fixture.gitFile,
      `gitdir: ${join(alias, ".git", "worktrees", "agent")}\n`,
      "utf8",
    );

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, [fixture.gitDirectory, fixture.gitCommonDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git directory holds the shared objects and refs gains read access to that directory alone", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitDirectoryPath, "commondir"));
    await mkdir(join(fixture.gitDirectoryPath, "objects"), { recursive: true });
    await mkdir(join(fixture.gitDirectoryPath, "refs"), { recursive: true });

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, [fixture.gitDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git directories lie inside its scope gains no extra read access", async () => {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "git-directory-inside-"));
  try {
    const scopePath = join(root, "workspace");
    const gitCommonDirectoryPath = join(scopePath, "shared");
    const gitDirectoryPath = join(gitCommonDirectoryPath, "worktrees", "meta");
    await mkdir(join(gitCommonDirectoryPath, "objects"), { recursive: true });
    await mkdir(join(gitCommonDirectoryPath, "refs"), { recursive: true });
    await mkdir(gitDirectoryPath, { recursive: true });
    const gitFile = join(scopePath, ".git");
    await writeFile(gitFile, `gitdir: ${gitDirectoryPath}\n`, "utf8");
    await writeFile(join(gitDirectoryPath, "HEAD"), "ref: refs/heads/meta\n", "utf8");
    await writeFile(join(gitDirectoryPath, "gitdir"), `${gitFile}\n`, "utf8");
    await writeFile(join(gitDirectoryPath, "commondir"), "../..\n", "utf8");
    const scope = await resolveDirectoryPath(scopePath, "workspace directory");

    const resolved = await resolveGitReadDirectories(scope);

    assert.deepEqual(resolved, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a workspace with a git directory gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(fixture.gitFile);
    await mkdir(fixture.gitFile);

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace without a git directory gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(fixture.gitFile);

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git file is not a git directory pointer gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await writeFile(fixture.gitFile, "not a gitdir pointer\n", "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git file has an empty git directory pointer gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await writeFile(fixture.gitFile, "gitdir:   \n", "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git file points at a missing directory gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await writeFile(fixture.gitFile, `gitdir: ${join(fixture.root, "missing-gitdir")}\n`, "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory that does not point back to the workspace gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitDirectoryPath, "gitdir"));

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory pointing back to a different workspace gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    const otherGitFile = join(fixture.root, "other", ".git");
    await mkdir(join(fixture.root, "other"), { recursive: true });
    await writeFile(otherGitFile, "gitdir: elsewhere\n", "utf8");
    await writeFile(join(fixture.gitDirectoryPath, "gitdir"), `${otherGitFile}\n`, "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory without a HEAD file gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitDirectoryPath, "HEAD"));

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git common directory without shared objects gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitCommonDirectoryPath, "objects"), { recursive: true });

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git common directory without shared refs gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitCommonDirectoryPath, "refs"), { recursive: true });

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory outside its common directory's worktrees folder gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    const elsewhere = join(fixture.gitCommonDirectoryPath, "elsewhere", "agent");
    await mkdir(elsewhere, { recursive: true });
    await writeFile(join(elsewhere, "HEAD"), "ref: refs/heads/agent\n", "utf8");
    await writeFile(join(elsewhere, "gitdir"), `${fixture.gitFile}\n`, "utf8");
    await writeFile(join(elsewhere, "commondir"), "../..\n", "utf8");
    await writeFile(fixture.gitFile, `gitdir: ${elsewhere}\n`, "utf8");

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory without shared objects or refs and no common directory file gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(join(fixture.gitDirectoryPath, "commondir"));

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git file is a dangling symbolic link gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(fixture.gitFile);
    await symlink(join(fixture.root, "missing-target"), fixture.gitFile);

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace whose git file is neither a regular file nor a directory gains no extra read access", async () => {
  const fixture = await createLinkedWorktreeFixture();
  try {
    await rm(fixture.gitFile);
    execFileSync("mkfifo", [fixture.gitFile]);

    const resolved = await resolveGitReadDirectories(fixture.scope);

    assert.deepEqual(resolved, []);
  } finally {
    await fixture.cleanup();
  }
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

Then create `src/runtime-security/profile-application/git-directory.ts` with exactly this content. Note the structure mirrors the spec's algorithm step for step: `.git` must be a regular file; the `gitdir:` pointer must parse and resolve to an existing directory; `HEAD` must exist as a file and the `gitdir` back-pointer must canonicalize to this scope's `.git` file; the common directory comes from `commondir` (git directory exactly one level under `<common>/worktrees/`, with `objects/` and `refs/`) or is the git directory itself when there is no `commondir` file (then it must itself hold `objects/` and `refs/`). Every failure path returns no grant; the exported function additionally catches anything unexpected. No helper exceeds 40 physical lines, so no decomposition exception is needed — confirm this in the changed-code audit (Step 4).

```ts
import type { Stats } from "node:fs";
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import {
  type DirectoryPath,
  type DirectoryRole,
  isWithinDirectory,
  resolveDirectoryPath,
} from "./directory-path.ts";

/**
 * Resolves the git directories a linked-worktree scope needs read-only access to.
 *
 * The scope's own `.git` file is repo-controlled input, so a directory earns a grant only when
 * git itself corroborates the layout: the git directory holds a `HEAD` file and a back-pointer
 * to this scope's `.git` file, and the git common directory holds `objects/` and `refs/` with
 * the git directory exactly one level under its `worktrees/` folder — or is the git directory
 * itself when there is no `commondir` file. Any malformed, missing, or unvalidated input,
 * including IO errors while inspecting the scope, yields no directories. Degraded discovery
 * never refuses the launch: the caller proceeds with today's launch vector. Returned
 * directories are canonical, unique, in git-directory then git-common-directory order, and
 * outside the scope; a directory already inside the scope needs no extra grant.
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
  const gitFile = join(scope, ".git");
  const gitFileEntry = await statOrNull(gitFile);
  if (gitFileEntry === null || !gitFileEntry.isFile()) {
    return [];
  }
  const gitDirectory = await resolveGitDirectory(gitFile, scope);
  if (gitDirectory === null) {
    return [];
  }
  if (!(await isFileAt(join(gitDirectory, "HEAD")))) {
    return [];
  }
  if (!(await pointsBackToGitFile(gitFile, gitDirectory))) {
    return [];
  }
  const gitCommonDirectory = await resolveGitCommonDirectory(gitDirectory);
  if (gitCommonDirectory === null) {
    return [];
  }
  return outsideScope(scope, [gitDirectory, gitCommonDirectory]);
}

async function resolveGitDirectory(
  gitFile: string,
  scope: DirectoryPath,
): Promise<DirectoryPath | null> {
  const pointer = await parseGitdirPointer(gitFile, scope);
  if (pointer === null) {
    return null;
  }
  return resolveExistingDirectory(pointer, "git directory");
}

async function parseGitdirPointer(gitFile: string, scope: DirectoryPath): Promise<string | null> {
  const firstLine = await readFirstLine(gitFile);
  if (firstLine === null || !firstLine.startsWith("gitdir:")) {
    return null;
  }
  const remainder = firstLine.slice("gitdir:".length).trim();
  if (remainder === "") {
    return null;
  }
  return isAbsolute(remainder) ? remainder : join(scope, remainder);
}

async function pointsBackToGitFile(
  gitFile: string,
  gitDirectory: DirectoryPath,
): Promise<boolean> {
  const pointer = await parsePlainPointer(join(gitDirectory, "gitdir"), gitDirectory);
  if (pointer === null) {
    return false;
  }
  const [canonicalPointer, canonicalGitFile] = await Promise.all([
    canonicalPathOrNull(pointer),
    canonicalPathOrNull(gitFile),
  ]);
  return canonicalPointer !== null && canonicalPointer === canonicalGitFile;
}

async function resolveGitCommonDirectory(
  gitDirectory: DirectoryPath,
): Promise<DirectoryPath | null> {
  const commondirFile = join(gitDirectory, "commondir");
  if (!(await entryExists(commondirFile))) {
    return (await hasObjectsAndRefs(gitDirectory)) ? gitDirectory : null;
  }
  const pointer = await parsePlainPointer(commondirFile, gitDirectory);
  if (pointer === null) {
    return null;
  }
  const gitCommonDirectory = await resolveExistingDirectory(pointer, "git common directory");
  if (gitCommonDirectory === null) {
    return null;
  }
  if (dirname(gitDirectory) !== join(gitCommonDirectory, "worktrees")) {
    return null;
  }
  if (!(await hasObjectsAndRefs(gitCommonDirectory))) {
    return null;
  }
  return gitCommonDirectory;
}

async function parsePlainPointer(path: string, baseDirectory: string): Promise<string | null> {
  const firstLine = await readFirstLine(path);
  if (firstLine === null) {
    return null;
  }
  const pointer = firstLine.trim();
  if (pointer === "") {
    return null;
  }
  return isAbsolute(pointer) ? pointer : join(baseDirectory, pointer);
}

async function readFirstLine(path: string): Promise<string | null> {
  const entry = await statOrNull(path);
  if (entry === null || !entry.isFile()) {
    return null;
  }
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch {
    return null;
  }
  const newlineIndex = contents.indexOf("\n");
  const firstLine = newlineIndex === -1 ? contents : contents.slice(0, newlineIndex);
  return firstLine.endsWith("\r") ? firstLine.slice(0, -1) : firstLine;
}

async function resolveExistingDirectory(
  path: string,
  directoryRole: DirectoryRole,
): Promise<DirectoryPath | null> {
  try {
    return await resolveDirectoryPath(path, directoryRole);
  } catch {
    return null;
  }
}

async function hasObjectsAndRefs(directory: DirectoryPath): Promise<boolean> {
  return (
    (await isDirectoryAt(join(directory, "objects"))) &&
    (await isDirectoryAt(join(directory, "refs")))
  );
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

async function isFileAt(path: string): Promise<boolean> {
  const entry = await statOrNull(path);
  return entry !== null && entry.isFile();
}

async function isDirectoryAt(path: string): Promise<boolean> {
  const entry = await statOrNull(path);
  return entry !== null && entry.isDirectory();
}

async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

async function canonicalPathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run tests to verify they pass, and complete the changed-code audit**

Run: `node --test test/runtime-security/profile-application/git-directory.test.ts`
Expected: PASS (all tests in the file).

Run: `pnpm run typecheck`
Expected: PASS (exit 0, no output).

Run: `pnpm test`
Expected: PASS — the whole unit suite, including the pre-existing files unchanged.

Changed-code audit (`docs/CODING_GUIDELINES.md`): enumerate each changed exported declaration — `resolveGitReadDirectories` in `git-directory.ts`, and the `DirectoryRole` union widening in `directory-path.ts` (new members `"git directory"`, `"git common directory"`). Confirm every new function-like body is at most 40 physical lines (`discoverGitReadDirectories` is the longest at ~26 lines); record "no body over 40 lines, no exception needed" in your task report.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/git-directory.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/profile-application/git-directory.test.ts
git commit -m "feat: discover validated git read directories for linked worktrees"
```
