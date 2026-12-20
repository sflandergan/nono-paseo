# Task 03 — Apply the GitHub CLI read grant on openings

**Objective:** Resolve the GitHub CLI configuration directory in `applyProfile`, pass it to the
launch builder, and keep the host's own directory variables from varying existing test launches.

**Dependencies:** Task 01 (`resolveGitHubCliConfigurationDirectory`) and Task 02
(`BuildNonoLaunchCommandInput.gitHubCliConfigurationDirectory`). Task 04 depends on this task.

**Files:**

- Modify: `src/runtime-security/profile-application/apply-profile.ts` (import, header comment,
  `applyProfile` JSDoc, resolution, launch input)
- Modify: `test/runtime-security/profile-application/plugin-environment.ts` (shared
  `hostGitHubCliConfigurationAbsent` helper)
- Modify: `test/runtime-security/profile-application/apply-profile.test.ts`
  (`withFixtureEnvironment` helper, three new tests)
- Modify: `test/runtime-security/plugin-entrypoint.test.ts` (environment defaults in
  `openThroughContribution` and in the direct `applyProfile` call)

**Interfaces:**

- Consumes: `resolveGitHubCliConfigurationDirectory(): Promise<DirectoryPath | null>` (Task 01);
  the `gitHubCliConfigurationDirectory` launch input (Task 02).
- Produces: `applyProfile` behavior — a supported provider's opening gains the read-only grant
  when the resolver returns a directory outside the scope; `result.env` is unchanged by this
  feature. No signature changes. The test helper
  `hostGitHubCliConfigurationAbsent(home: string)` from `plugin-environment.ts`, which every
  test that opens a supported provider through the trusted environment spreads into its
  environment overrides.

- [ ] **Step 1: Write the failing tests**

In `test/runtime-security/profile-application/plugin-environment.ts`, add this exported function
between `withPluginEnvironment` and the private `setEnvironmentValue`:

```ts
/**
 * Environment overrides under which the host's own GitHub CLI configuration cannot be found:
 * `GH_CONFIG_DIR` and `XDG_CONFIG_HOME` are removed and `HOME` is `home`, a directory the test
 * owns. Spread it into the overrides of every test that opens a supported provider, so a login on
 * the machine running the tests never varies a launch.
 */
export function hostGitHubCliConfigurationAbsent(
  home: string,
): Readonly<Record<string, string | undefined>> {
  return { GH_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, HOME: home };
}
```

In `test/runtime-security/profile-application/apply-profile.test.ts`, extend the
`./plugin-environment.ts` import with `hostGitHubCliConfigurationAbsent`, then replace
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
      // Tests that exercise the GitHub CLI configuration override GH_CONFIG_DIR.
      ...hostGitHubCliConfigurationAbsent(join(fixture.root, "host-home")),
      ...environmentOverrides,
    },
    operation,
  );
}
```

Then append these tests at the end of the file:

```ts
test("a host GitHub CLI configuration directory adds a read grant", async () => {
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
          createRequest({ cwd: requested }),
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

test("a GitHub CLI configuration directory requested by the agent does not replace the host's", async () => {
  // The agent controls its request environment and metadata. If either chose the granted
  // directory, the agent could obtain read access to any directory by naming it GH_CONFIG_DIR.
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    const hostPath = join(fixture.root, "host-gh");
    const agentChosenPath = join(fixture.root, "agent-chosen-gh");
    await mkdir(requested, { recursive: true });
    await mkdir(hostPath, { recursive: true });
    await mkdir(agentChosenPath, { recursive: true });
    const hostDirectory = await resolveDirectoryPath(
      hostPath,
      "GitHub CLI configuration directory",
    );

    const result = await withFixtureEnvironment(
      fixture,
      () =>
        applyProfile(
          createRequest({
            cwd: requested,
            env: { GH_CONFIG_DIR: agentChosenPath },
            metadata: { GH_CONFIG_DIR: agentChosenPath },
          }),
          createContext({ failOnWorkspaceAccess: true }),
          { docker: null, deadline: hookDeadlineFrom() },
        ),
      { GH_CONFIG_DIR: hostPath },
    );

    assert.ok(result.wrap);
    assert.deepEqual(readDirectories(result.wrap), [
      fixture.openCodeRuntimeDirectory,
      hostDirectory,
    ]);
    assert.deepEqual(result.env, { GH_CONFIG_DIR: agentChosenPath });
  } finally {
    await fixture.cleanup();
  }
});
```

In `test/runtime-security/plugin-entrypoint.test.ts`, extend the
`./profile-application/plugin-environment.ts` import with `hostGitHubCliConfigurationAbsent` and
neutralize the host GitHub CLI variables in both places that open a supported provider through
the trusted environment:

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
         ...hostGitHubCliConfigurationAbsent(fixture.paseoHome),
         ...environment,
       },
       () => installed.open({ request: openRequestValue }, hookContext()),
     );
   ```

2. In the test `"a launch of a supported provider without a usable Docker daemon is unchanged..."`,
   add the same spread to its `withPluginEnvironment` object (currently lines 266-271), after
   the `PASEO_HOME` entry:

   ```ts
           ...hostGitHubCliConfigurationAbsent(fixture.paseoHome),
   ```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/runtime-security/profile-application/apply-profile.test.ts`
Expected: FAIL — `a host GitHub CLI configuration directory adds a read grant` and
`a GitHub CLI configuration directory requested by the agent does not replace the host's` fail
because `readDirectories(result.wrap)` is `[fixture.openCodeRuntimeDirectory]` only. The
missing-directory test passes already (it is a regression guard).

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
git add src/runtime-security/profile-application/apply-profile.ts test/runtime-security/profile-application/plugin-environment.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/plugin-entrypoint.test.ts
git commit -m "Resolve and grant the GitHub CLI configuration directory on openings (#32)"
```
