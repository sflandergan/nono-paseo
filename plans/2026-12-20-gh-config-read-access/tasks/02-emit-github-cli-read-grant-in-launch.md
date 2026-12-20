# Task 02 — Emit the GitHub CLI read grant in the nono launch

**Objective:** Add `gitHubCliConfigurationDirectory` to `BuildNonoLaunchCommandInput` and emit
one `--read` grant for it when it lies outside the scope, after the git grant and before the
buildx grant.

**Dependencies:** Task 01 (the `"GitHub CLI configuration directory"` role used by the new test
fixtures). Task 03 depends on this task.

**Files:**

- Modify: `src/runtime-security/profile-application/nono.ts:15-39` (input field),
  `nono.ts:58-70` (launch JSDoc), `nono.ts:94-123` (`buildNonoArguments`)
- Modify: `test/runtime-security/profile-application/nono.test.ts` (existing call sites, the
  expected-vector helper, new tests, compile-time contract helpers)

**Interfaces:**

- Consumes: `DirectoryPath` from `directory-path.ts`; the existing private
  `grantOutsideScope(scope, flag, directory)` helper in `nono.ts` (reused, not modified);
  `resolveDirectoryPath(path, "GitHub CLI configuration directory")` from Task 01 (test fixtures
  only).
- Produces: `BuildNonoLaunchCommandInput.gitHubCliConfigurationDirectory: DirectoryPath | null`
  (required field; `null` produces exactly the vector without the grant). Task 03 passes the
  resolved directory here.

- [ ] **Step 1: Write the failing tests and update existing call sites**

In `test/runtime-security/profile-application/nono.test.ts`, first make the existing suite
compile against the new required field:

1. In every `buildNonoLaunchCommand({ ... })` object literal (find them with
   `grep -n "buildNonoLaunchCommand({" test/runtime-security/profile-application/nono.test.ts`;
   there are 17 call sites including `launchWithGitDirectories`, plus the 3 compile-time
   contract helpers at the end of the file), insert this line immediately after the
   `gitDirectories` entry, matching the literal's indentation:

   ```ts
   gitHubCliConfigurationDirectory: null,
   ```

2. Extend the expected-vector helper. Replace its signature and tail:

   ```ts
   function buildExpectedLaunchVector(
     executable: string,
     scope: DirectoryPath,
     openCodeRuntimeDirectory: DirectoryPath,
     gitArguments: readonly string[] = [],
     gitHubCliArguments: readonly string[] = [],
   ): readonly string[] {
   ```

   and replace the line `    ...gitArguments,` followed by `    "--",` with:

   ```ts
       ...gitArguments,
       ...gitHubCliArguments,
       "--",
   ```

3. Add a raw-string compile-time contract helper after
   `assertUncheckedGitDirectoryStringIsRejected`:

   ```ts
   function assertUncheckedGitHubCliConfigurationStringIsRejected(directory: string): void {
     void buildNonoLaunchCommand({
       scope: directory as DirectoryPath,
       openCodeRuntimeDirectory: directory as DirectoryPath,
       gitDirectories: null,
       // @ts-expect-error Raw GitHub CLI configuration directory strings must be validated with resolveDirectoryPath.
       gitHubCliConfigurationDirectory: directory,
       dockerProxySocketPath: null,
       buildxDirectory: null,
     });
   }
   ```

Then add a fixture helper and the new tests after the
`"a workspace without git directories keeps the launch vector unchanged"` test:

```ts
async function createGitHubCliConfigurationDirectory(root: string): Promise<DirectoryPath> {
  const directory = join(root, "github cli $draft; & cache");
  await mkdir(directory, { recursive: true });
  return resolveDirectoryPath(directory, "GitHub CLI configuration directory");
}

test("a launch with a GitHub CLI configuration directory grants read access to it", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const gitHubCliConfigurationDirectory =
      await createGitHubCliConfigurationDirectory(fixture.root);

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory,
        dockerProxySocketPath: null,
        buildxDirectory: null,
      }),
    );

    assert.deepEqual(
      launch,
      buildExpectedLaunchVector(
        await realpath(fixture.executable),
        scope,
        fixture.openCodeRuntimeDirectory,
        [],
        ["--read", gitHubCliConfigurationDirectory],
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a fully granted launch keeps the GitHub CLI read grant between the git and buildx grants", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scopeDirectory = join(fixture.root, "workspace");
    await mkdir(scopeDirectory, { recursive: true });
    const scope = await resolveDirectoryPath(scopeDirectory, "agent working directory");
    const linked = await createLinkedGitDirectories(fixture.root);
    const gitHubCliConfigurationDirectory =
      await createGitHubCliConfigurationDirectory(fixture.root);
    const buildxDirectoryPath = join(fixture.root, "buildx");
    await mkdir(buildxDirectoryPath, { recursive: true });
    const buildxDirectory = await resolveDirectoryPath(buildxDirectoryPath, "buildx directory");
    const dockerProxySocketPath = join(fixture.root, "docker.sock");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: linked.gitDirectories,
        gitHubCliConfigurationDirectory,
        dockerProxySocketPath,
        buildxDirectory,
      }),
    );

    assert.deepEqual(launch, [
      await realpath(fixture.executable),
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
      fixture.openCodeRuntimeDirectory,
      "--allow",
      linked.gitCommonDirectory,
      "--read",
      gitHubCliConfigurationDirectory,
      "--allow",
      buildxDirectory,
      "--allow-unix-socket",
      dockerProxySocketPath,
      "--",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a GitHub CLI configuration directory inside the workspace launch scope grants no read access", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const gitHubCliConfigurationDirectory =
      await createGitHubCliConfigurationDirectory(fixture.root);

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory,
        dockerProxySocketPath: null,
        buildxDirectory: null,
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

test("a launch without a GitHub CLI configuration directory grants no read access for it", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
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
    assert.deepEqual(grantedDirectories(launch), [scope, "/tmp", fixture.openCodeRuntimeDirectory]);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/profile-application/nono.test.ts`
Expected: FAIL — `a launch with a GitHub CLI configuration directory grants read access to it`
and `a fully granted launch keeps the GitHub CLI read grant between the git and buildx grants`
fail with a launch-vector mismatch (the `--read` grant is missing); the inside-scope and `null`
tests already pass because the field is not yet consumed. Do not run `pnpm run typecheck` yet;
it fails until Step 3 adds the field (unknown-property and missing-property errors).

- [ ] **Step 3: Write minimal implementation**

In `src/runtime-security/profile-application/nono.ts`:

1. Add the input field after the `gitDirectories` field (currently lines 21-26), before the
   `dockerProxySocketPath` documentation:

   ```ts
     /**
      * The host's GitHub CLI configuration directory, which receives read access only so sandboxed
      * `gh` can read its settings and account login; `null` when no usable directory was found,
      * producing exactly the vector without it.
      */
     readonly gitHubCliConfigurationDirectory: DirectoryPath | null;
   ```

2. Extend the `buildNonoLaunchCommand` JSDoc paragraph. Replace:

   ```text
    * returned argument array passes the workspace scope and OpenCode runtime directory explicitly,
    * each as one literal argument, plus a launch grant for the git directories outside the scope (see
    * `gitDirectoryArguments`), a read-write grant for the agent's buildx directory when it is not
    * `null`, and, when not `null`, a connect-only grant for the agent's Docker daemon proxy socket,
    * and remains bounded by the Paseo hook budget.
   ```

   with:

   ```text
    * returned argument array passes the workspace scope and OpenCode runtime directory explicitly,
    * each as one literal argument, plus a launch grant for the git directories outside the scope (see
    * `gitDirectoryArguments`), a read-only grant for the GitHub CLI configuration directory outside
    * the scope when it is not `null`, a read-write grant for the agent's buildx directory when it is
    * not `null`, and, when not `null`, a connect-only grant for the agent's Docker daemon proxy
    * socket, and remains bounded by the Paseo hook budget.
   ```

3. In `buildNonoArguments`, add `gitHubCliConfigurationDirectory` to the destructured input
   (after `gitDirectories`), and insert this spread between the `gitDirectoryArguments` line
   and the `buildxDirectory` line:

   ```ts
       ...(gitHubCliConfigurationDirectory === null
         ? []
         : grantOutsideScope(scope, "--read", gitHubCliConfigurationDirectory)),
   ```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm run format`
Expected: reformats the touched TypeScript files if needed; no other output.

Run: `node --test test/runtime-security/profile-application/nono.test.ts`
Expected: PASS (all tests, including the four new ones and the pre-existing vector tests).

Run: `pnpm run typecheck`
Expected: PASS (the `@ts-expect-error` contract helpers confirm the raw-string rejection).

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/nono.ts test/runtime-security/profile-application/nono.test.ts
git commit -m "Emit the GitHub CLI configuration read grant in the nono launch (#32)"
```
