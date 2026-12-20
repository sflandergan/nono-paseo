# Task 03 — Apply the GitHub CLI read grant on openings

**Objective:** Resolve the GitHub CLI configuration directory in `applyProfile`, pass it to the
launch builder, and keep the host's own directory variables from varying existing test launches.

**Dependencies:** Task 01 (`resolveGitHubCliConfigurationDirectory`) and Task 02
(`BuildNonoLaunchCommandInput.gitHubCliConfigurationDirectory`). Task 04 depends on this task.

**Files:**

- Modify: `src/runtime-security/profile-application/apply-profile.ts` (import, header comment,
  `applyProfile` JSDoc, resolution, launch input)
- Modify: `test/runtime-security/profile-application/apply-profile.test.ts`
  (`withFixtureEnvironment` helper, three new tests)
- Modify: `test/runtime-security/plugin-entrypoint.test.ts` (environment defaults in
  `openThroughContribution` and in the direct `applyProfile` call)

**Interfaces:**

- Consumes: `resolveGitHubCliConfigurationDirectory(): Promise<DirectoryPath | null>` (Task 01);
  the `gitHubCliConfigurationDirectory` launch input (Task 02).
- Produces: `applyProfile` behavior — a supported provider's opening gains the read-only grant
  when the resolver returns a directory outside the scope; `result.env` is unchanged by this
  feature. No signature changes.

- [ ] **Step 1: Write the failing tests**

In `test/runtime-security/profile-application/apply-profile.test.ts`, replace
`withFixtureEnvironment` (currently lines 71-79) with:

```ts
function withFixtureEnvironment<T>(
  fixture: LaunchFixture,
  operation: () => Promise<T>,
  environmentOverrides: Readonly<Record<string, string | undefined>> = {},
): Promise<T> {
  return withPluginEnvironment(
    {
      PATH: fixture.binDirectory,
      PASEO_HOME: fixture.paseoHome,
      // The host's GitHub CLI configuration must not vary these launches; tests that exercise
      // it override these variables.
      GH_CONFIG_DIR: undefined,
      XDG_CONFIG_HOME: undefined,
      HOME: join(fixture.root, "host-home"),
      ...environmentOverrides,
    },
    operation,
  );
}
```

Then append these tests at the end of the file:

```ts
test("a host GitHub CLI configuration directory adds a read grant and leaves the environment unchanged", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const gitHubPath = join(fixture.root, "host-home", ".config", "gh");
    await mkdir(requested, { recursive: true });
    await mkdir(gitHubPath, { recursive: true });
    const gitHubCliConfigurationDirectory = await resolveDirectoryPath(
      gitHubPath,
      "GitHub CLI configuration directory",
    );

    const result = await withFixtureEnvironment(
      fixture,
      () =>
        applyProfile(
          createRequest({ cwd: requested, env: { KEEP: "value" } }),
          createContext({ failOnWorkspaceAccess: true }),
          { docker: null, deadline: hookDeadlineFrom() },
        ),
      { GH_CONFIG_DIR: gitHubPath },
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [
      fixture.openCodeRuntimeDirectory,
      gitHubCliConfigurationDirectory,
    ]);
    assert.deepEqual(result.env, { KEEP: "value" });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing GitHub CLI configuration directory launches without a GitHub CLI read grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });

    const result = await withFixtureEnvironment(
      fixture,
      () =>
        applyProfile(
          createRequest({ cwd: requested }),
          createContext({ failOnWorkspaceAccess: true }),
          { docker: null, deadline: hookDeadlineFrom() },
        ),
      { GH_CONFIG_DIR: join(fixture.root, "missing-gh") },
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent-supplied GitHub CLI configuration directory cannot add a read grant", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const agentChosenPath = join(fixture.root, "agent-chosen-gh");
    await mkdir(requested, { recursive: true });
    await mkdir(agentChosenPath, { recursive: true });

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({
          cwd: requested,
          env: { GH_CONFIG_DIR: agentChosenPath },
          metadata: { GH_CONFIG_DIR: agentChosenPath },
        }),
        createContext({ failOnWorkspaceAccess: true }),
        { docker: null, deadline: hookDeadlineFrom() },
      ),
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [fixture.openCodeRuntimeDirectory]);
    assert.deepEqual(result.env, { GH_CONFIG_DIR: agentChosenPath });
  } finally {
    await fixture.cleanup();
  }
});
```

In `test/runtime-security/plugin-entrypoint.test.ts`, neutralize the host GitHub CLI variables
in both places that open a supported provider through the trusted environment:

1. In `openThroughContribution` (currently lines 173-176), replace:

   ```ts
     return withPluginEnvironment(
       { PATH: fixture.binDirectory, PASEO_HOME: fixture.paseoHome, ...environment },
       () => installed.open({ request: openRequestValue }, hookContext()),
     );
   ```

   with:

   ```ts
     return withPluginEnvironment(
       {
         PATH: fixture.binDirectory,
         PASEO_HOME: fixture.paseoHome,
         GH_CONFIG_DIR: undefined,
         XDG_CONFIG_HOME: undefined,
         HOME: fixture.paseoHome,
         ...environment,
       },
       () => installed.open({ request: openRequestValue }, hookContext()),
     );
   ```

2. In the test `"a launch of a supported provider without a usable Docker daemon is unchanged..."`,
   add the same three variables to its `withPluginEnvironment` object (currently lines 266-271),
   after the `PASEO_HOME` entry:

   ```ts
           GH_CONFIG_DIR: undefined,
           XDG_CONFIG_HOME: undefined,
           HOME: fixture.paseoHome,
   ```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/profile-application/apply-profile.test.ts`
Expected: FAIL — `a host GitHub CLI configuration directory adds a read grant and leaves the
environment unchanged` fails because `readDirectories(result.wrap)` is
`[fixture.openCodeRuntimeDirectory]` only. The missing-directory and agent-supplied tests pass
already (they are regression guards).

Run: `node --test test/runtime-security/plugin-entrypoint.test.ts`
Expected: PASS (the neutralization changes no asserted behavior).

- [ ] **Step 3: Write minimal implementation**

In `src/runtime-security/profile-application/apply-profile.ts`:

1. Add the import after the `git-directory.ts` import:

   ```ts
   import { resolveGitHubCliConfigurationDirectory } from "./github-cli-configuration-directory.ts";
   ```

2. Replace the header comment (currently lines 10-13):

   ```ts
   /**
    * Applies the nono OpenCode profile to an agent opening: workspace scope, OpenCode runtime and
    * git grants, and the optional Docker access grants and environment.
    */
   ```

   with:

   ```ts
   /**
    * Applies the nono OpenCode profile to an agent opening: workspace scope, OpenCode runtime, git,
    * and GitHub CLI configuration grants, and the optional Docker access grants and environment.
    */
   ```

3. In the `applyProfile` JSDoc, insert these sentences after
   `Failed discovery adds nothing and never refuses the opening.`:

   ```text
    * The GitHub CLI configuration directory is resolved from the plugin's trusted environment, as
    * `gh` resolves it, and added as a read-only grant when it exists outside the scope; failed
    * resolution adds nothing, never refuses the opening, and changes no environment.
   ```

4. After `const gitDirectories = await findGitDirectories(scope);` add:

   ```ts
     const gitHubCliConfigurationDirectory = await resolveGitHubCliConfigurationDirectory();
   ```

5. In the `buildNonoLaunchCommand` input object, add `gitHubCliConfigurationDirectory,` after
   the `gitDirectories,` entry.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm run format`
Expected: reformats the touched TypeScript files if needed; no other output.

Run: `node --test test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/plugin-entrypoint.test.ts`
Expected: PASS (all tests, including the three new ones).

Run: `pnpm run typecheck`
Expected: PASS.

Run: `pnpm test`
Expected: PASS (the full unit suite; existing exact read-grant assertions stay deterministic
because `withFixtureEnvironment` now clears the host GitHub CLI variables).

Run: `pnpm run format:check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/profile-application/apply-profile.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/plugin-entrypoint.test.ts
git commit -m "Resolve and grant the GitHub CLI configuration directory on openings (#32)"
```
