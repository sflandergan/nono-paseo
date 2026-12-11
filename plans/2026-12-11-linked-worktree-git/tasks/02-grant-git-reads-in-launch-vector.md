# Task 02 — Grant git reads in the launch vector

**Objective:** Pass the discovered git directories from `applyProfile` into `buildNonoLaunchCommand` so each validated directory gains a `--read` grant after the OpenCode runtime directory grant, with exact-vector tests at both layers.

**Dependencies:** Task 01 (`resolveGitReadDirectories` exported from `git-directory.ts`; `DirectoryRole` includes `"git directory"` / `"git common directory"`).

**Files:**

- Modify: `src/runtime-security/profile-application/nono.ts:6`, `src/runtime-security/profile-application/nono.ts:15-21`, `src/runtime-security/profile-application/nono.ts:42-51`, `src/runtime-security/profile-application/nono.ts:62-82`
- Modify: `src/runtime-security/profile-application/apply-profile.ts:1-5`, `src/runtime-security/profile-application/apply-profile.ts:9-18`, `src/runtime-security/profile-application/apply-profile.ts:30-34`
- Modify (test): `test/runtime-security/profile-application/nono.test.ts` (helper at lines 214–235, new tests after line 314, compile-time contract at end of file)
- Modify (test): `test/runtime-security/profile-application/apply-profile.test.ts` (new helper + tests after line 155 / at end of file)

**Interfaces:**

- Consumes: `resolveGitReadDirectories(scope: DirectoryPath): Promise<readonly DirectoryPath[]>` from Task 01.
- Produces: `BuildNonoLaunchCommandInput` gains `readonly gitReadDirectories?: readonly DirectoryPath[]` in `nono.ts`. `buildNonoArguments` appends `--read <path>` for each entry, in order, after the OpenCode runtime directory grant and before `--`, skipping any entry already within `scope`; it gains no filesystem access. `applyProfile` resolves the scope as today, then calls `resolveOpenCodeRuntimeDirectory()` and `resolveGitReadDirectories(scope)` and passes both results in. The returned `request.wrap` shape is unchanged; a launch with no discovered git directories produces today's exact vector.

- [ ] **Step 1: Write the failing tests**

In `test/runtime-security/profile-application/nono.test.ts`, first insert this helper immediately after `createOpenCodeRuntimeDirectory` (which ends at line 85):

```ts
async function createGitReadDirectories(root: string): Promise<readonly DirectoryPath[]> {
  const gitDirectory = join(root, "main repo $draft; & cache", ".git", "worktrees", "agent");
  const gitCommonDirectory = join(root, "main repo $draft; & cache", ".git");
  await mkdir(gitDirectory, { recursive: true });
  await mkdir(join(gitCommonDirectory, "objects"), { recursive: true });
  await mkdir(join(gitCommonDirectory, "refs"), { recursive: true });
  return [
    await resolveDirectoryPath(gitDirectory, "git directory"),
    await resolveDirectoryPath(gitCommonDirectory, "git common directory"),
  ];
}
```

Then replace `buildExpectedLaunchVector` (lines 214–235) with this version. The defaulted fourth parameter keeps every existing call site compiling and asserting today's vector unchanged:

```ts
function buildExpectedLaunchVector(
  executable: string,
  scope: DirectoryPath,
  openCodeRuntimeDirectory: DirectoryPath,
  gitReadDirectories: readonly DirectoryPath[] = [],
): readonly string[] {
  const gitReads = gitReadDirectories.flatMap((directory) => ["--read", directory]);
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    "nolabs-ai/opencode",
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    ...gitReads,
    "--",
  ];
}
```

Then insert these three tests after the test `"the OpenCode launch vector keeps each path as one literal argument"` (which ends at line 314):

```ts
test("validated git directories gain read access after the OpenCode runtime directory", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const gitReadDirectories = await createGitReadDirectories(fixture.root);

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitReadDirectories,
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        gitReadDirectories,
      ),
    );
    assert.deepEqual(grantedDirectories(launch), [
      scope,
      "/tmp",
      fixture.openCodeRuntimeDirectory,
      ...gitReadDirectories,
    ]);
    for (const directory of gitReadDirectories) {
      assert.equal(launch[launch.indexOf(directory) - 1], "--read");
    }
    assert.equal(launch.includes("--write"), false);
  } finally {
    await fixture.cleanup();
  }
});

test("a git directory inside the workspace scope gains no extra launch argument", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const gitReadDirectories = await createGitReadDirectories(fixture.root);
    const insideDirectory = join(scopeDirectory, "inside-scope-git");
    await mkdir(insideDirectory, { recursive: true });
    const insideScope = await resolveDirectoryPath(insideDirectory, "git directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitReadDirectories: [insideScope, ...gitReadDirectories],
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        gitReadDirectories,
      ),
    );
    assert.equal(launch.includes(insideScope), false);
  } finally {
    await fixture.cleanup();
  }
});

test("an empty git directory list keeps the OpenCode launch vector unchanged", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitReadDirectories: [],
      }),
    );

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
```

Finally append this compile-time contract function after `assertUncheckedOpenCodeRuntimeStringIsRejected` at the end of `nono.test.ts`:

```ts
function assertUncheckedGitReadDirectoryStringIsRejected(directory: string): void {
  void buildNonoLaunchCommand({
    scope: directory as DirectoryPath,
    openCodeRuntimeDirectory: directory as DirectoryPath,
    // @ts-expect-error Raw git read directory strings must be validated with resolveDirectoryPath.
    gitReadDirectories: [directory],
  });
}
```

In `test/runtime-security/profile-application/apply-profile.test.ts`, insert this helper after `directoriesAfterFlag` (which ends at line 155):

```ts
async function createLinkedWorktreeScope(root: string): Promise<{
  readonly scopePath: string;
  readonly canonicalScope: string;
  readonly gitDirectory: string;
  readonly gitCommonDirectory: string;
}> {
  const mainRepository = join(root, "git-main");
  const gitCommonDirectory = join(mainRepository, ".git");
  const gitDirectory = join(gitCommonDirectory, "worktrees", "agent");
  const scopePath = join(root, "git-agent");
  await mkdir(join(gitCommonDirectory, "objects"), { recursive: true });
  await mkdir(join(gitCommonDirectory, "refs"), { recursive: true });
  await mkdir(gitDirectory, { recursive: true });
  await mkdir(scopePath, { recursive: true });
  await writeFile(join(scopePath, ".git"), `gitdir: ${gitDirectory}\n`, "utf8");
  await writeFile(join(gitDirectory, "HEAD"), "ref: refs/heads/agent\n", "utf8");
  await writeFile(join(gitDirectory, "gitdir"), `${join(scopePath, ".git")}\n`, "utf8");
  await writeFile(join(gitDirectory, "commondir"), "../..\n", "utf8");
  return {
    scopePath,
    canonicalScope: await realpath(scopePath),
    gitDirectory: await realpath(gitDirectory),
    gitCommonDirectory: await realpath(gitCommonDirectory),
  };
}
```

Then append these two tests at the end of `apply-profile.test.ts`:

```ts
test("a linked worktree workspace gains read access to its git directory and git common directory", async () => {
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
      worktree.gitDirectory,
      worktree.gitCommonDirectory,
    ]);
    assert.deepEqual(allowedDirectories(result.wrap), [worktree.canonicalScope, "/tmp"]);
  } finally {
    await fixture.cleanup();
  }
});

test("a workspace with a malformed git file opens without extra git read access", async () => {
  const fixture = await createLaunchFixture();
  try {
    const worktree = await createLinkedWorktreeScope(fixture.root);
    await writeFile(join(worktree.scopePath, ".git"), "broken pointer\n", "utf8");

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ workspaceId: null, cwd: worktree.scopePath }),
        createContext({ failOnWorkspaceAccess: true }),
      ),
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
    assert.deepEqual(allowedDirectories(result.wrap), [worktree.canonicalScope, "/tmp"]);
  } finally {
    await fixture.cleanup();
  }
});
```

The pre-existing test `"an agent attached to a worktree workspace uses the worktree rather than the source checkout"` needs no change: its fixture has no `.git` file, so discovery returns `[]` and the vector is unchanged.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`
Expected: FAIL — the new `nono.test.ts` cases fail because `gitReadDirectories` is not yet a field of `BuildNonoLaunchCommandInput` (typecheck-level mismatch surfacing as wrong vectors at runtime), and `"a linked worktree workspace gains read access…"` fails because `applyProfile` does not yet pass git directories. Also run `pnpm run typecheck`; expected FAIL with errors naming `gitReadDirectories` (unknown property / missing export usage). The malformed-file test should already pass (it asserts today's behavior), which is correct — it guards the fail-soft contract.

- [ ] **Step 3: Write the minimal implementation**

In `src/runtime-security/profile-application/nono.ts`, change line 6 from

```ts
import type { DirectoryPath } from "./directory-path.ts";
```

to

```ts
import { type DirectoryPath, isWithinDirectory } from "./directory-path.ts";
```

Replace the interface at lines 15–21:

```ts
/** The validated directories that bound a nono launch. */
export interface BuildNonoLaunchCommandInput {
  /** The workspace directory that receives recursive read and write access. */
  readonly scope: DirectoryPath;
  /** Paseo's OpenCode runtime directory, which receives read access only. */
  readonly openCodeRuntimeDirectory: DirectoryPath;
}
```

with:

```ts
/** The validated directories that bound a nono launch. */
export interface BuildNonoLaunchCommandInput {
  /** The workspace directory that receives recursive read and write access. */
  readonly scope: DirectoryPath;
  /** Paseo's OpenCode runtime directory, which receives read access only. */
  readonly openCodeRuntimeDirectory: DirectoryPath;
  /**
   * Validated git directories outside the scope, which receive read access only. Omitted or
   * empty means no git grants, producing exactly the vector without them.
   */
  readonly gitReadDirectories?: readonly DirectoryPath[];
}
```

In the `buildNonoLaunchCommand` JSDoc (lines 42–51), replace the sentence

```ts
 * returned argument array passes the workspace scope and OpenCode runtime directory explicitly,
 * each as one literal argument, and remains bounded by the Paseo hook budget.
```

with

```ts
 * returned argument array passes the workspace scope and OpenCode runtime directory explicitly,
 * each as one literal argument, followed by any validated git directories as read-only grants,
 * and remains bounded by the Paseo hook budget.
```

Replace `buildNonoArguments` (lines 62–82):

```ts
function buildNonoArguments(
  executable: string,
  { scope, openCodeRuntimeDirectory }: BuildNonoLaunchCommandInput,
): PluginLaunchWrap {
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    OPENCODE_PACK,
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    "--",
  ];
}
```

with:

```ts
function buildNonoArguments(
  executable: string,
  { scope, openCodeRuntimeDirectory, gitReadDirectories = [] }: BuildNonoLaunchCommandInput,
): PluginLaunchWrap {
  const gitReads: string[] = [];
  for (const directory of gitReadDirectories) {
    if (isWithinDirectory({ scope, candidate: directory })) {
      continue;
    }
    gitReads.push("--read", directory);
  }
  return [
    executable,
    "run",
    "--silent",
    "--profile",
    OPENCODE_PACK,
    "--workdir",
    scope,
    "--allow",
    scope,
    "--allow",
    "/tmp",
    "--read",
    openCodeRuntimeDirectory,
    ...gitReads,
    "--",
  ];
}
```

This stays a pure mapping from validated directories to argv: the containment check is textual over already-canonical paths and touches no filesystem.

In `src/runtime-security/profile-application/apply-profile.ts`, add the import after line 2 (`opencode-runtime-directory.ts` import):

```ts
import { resolveGitReadDirectories } from "./git-directory.ts";
```

Extend the `applyProfile` JSDoc (lines 9–18) by inserting this sentence before `Other providers, and every unrelated request field, pass through unchanged.`:

```ts
 * A linked worktree's validated git directory and git common directory, when they lie outside
 * that scope, are added as read-only grants so read-only git works in the sandbox; degraded
 * discovery adds nothing and never refuses the opening.
```

Replace lines 30–34:

```ts
  const openCodeRuntimeDirectory = await resolveOpenCodeRuntimeDirectory();
  const launch = await buildNonoLaunchCommand(
    { scope, openCodeRuntimeDirectory },
    { signal: context.signal },
  );
```

with:

```ts
  const openCodeRuntimeDirectory = await resolveOpenCodeRuntimeDirectory();
  const gitReadDirectories = await resolveGitReadDirectories(scope);
  const launch = await buildNonoLaunchCommand(
    { scope, openCodeRuntimeDirectory, gitReadDirectories },
    { signal: context.signal },
  );
```

- [ ] **Step 4: Run tests to verify they pass, and complete the changed-code audit**

Run: `node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts`
Expected: PASS (all tests in both files, including the three new `nono.test.ts` cases and the two new `apply-profile.test.ts` cases).

Run: `pnpm run typecheck`
Expected: PASS (exit 0) — in particular the `@ts-expect-error` contract for `gitReadDirectories` must still be an error, or typecheck fails with "unused '@ts-expect-error' directive".

Run: `pnpm test`
Expected: PASS — the whole unit suite.

Changed-code audit: enumerate each changed exported declaration — `BuildNonoLaunchCommandInput` (new optional field) in `nono.ts`; `applyProfile`'s contract sentence is documentation-only. Confirm no changed function-like body exceeds 40 physical lines (`buildNonoArguments` grows by the 6-line loop only; `applyProfile` by one line); record "no body over 40 lines, no exception needed" in your task report.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/apply-profile.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts
git commit -m "feat: grant read-only git access in the nono launch vector"
```
