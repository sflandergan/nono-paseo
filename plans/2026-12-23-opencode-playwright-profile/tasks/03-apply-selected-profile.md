# Task 03 — Apply the prepared profile

**Objective:** Pass the prepared `OpenCodeProfile` through profile application and nono launch construction, and make Docker mount permission checks inspect the exact profile carried by that launch.

**Files:**
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `src/runtime-security/profile-application/nono-directory-access.ts`
- Modify: `src/index.server.ts`
- Modify: `test/runtime-security/profile-application/apply-profile.test.ts`
- Modify: `test/runtime-security/profile-application/nono.test.ts`
- Modify: `test/runtime-security/plugin-entrypoint.test.ts`
- Modify: `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`
- Test: all four modified test files above

**Dependencies:** Task 02's `OPENCODE_PACK`, `OpenCodeProfile`, `PluginLogger`, and `prepareOpenCodeProfile`.

**Interfaces:**
- Consumes:
  - `prepareOpenCodeProfile(paseoHome: DirectoryPath, logger: PluginLogger, platform?: NodeJS.Platform): Promise<OpenCodeProfile>`.
  - `resolvePaseoHomeDirectory(): Promise<DirectoryPath>`.
- Produces:
  - `ApplyProfileOptions` gains `readonly logger: PluginLogger` and `readonly platform?: NodeJS.Platform`; only tests supply `platform`.
  - `BuildNonoLaunchCommandInput` gains `readonly profile: OpenCodeProfile`.
  - `buildNonoLaunchCommand` emits `--profile <input.profile>` but still checks/pulls `OPENCODE_PACK`.
  - `readNonoDirectoryAccess` runs `nono profile show <launch --profile value> --format manifest` and rejects with `the agent launch has no nono profile` when the argument or its value is absent.

## Constraints

- Only `prepareOpenCodeProfile` chooses a platform profile; `applyProfile` merely resolves the trusted Paseo home and calls it.
- Missing or invalid `PASEO_HOME` still rejects before launch construction. Profile-file failure is already handled by `prepareOpenCodeProfile`.
- No extra grant names the profile file. No retry occurs if nono later rejects it.
- Every non-macOS launch vector remains byte-for-byte the old vector with `nolabs-ai/opencode`.
- The `why` query and `profile show --format manifest` query must use the same launch profile.

- [ ] **Step 1: Write failing tests for the profile a launch applies**

In `test/runtime-security/profile-application/apply-profile.test.ts`, add:

```ts
import type { PluginLogger } from "../../../src/runtime-security/plugin-logger.ts";

const silentLogger: PluginLogger = { warn: () => {} };
```

Place the constant with the file's other constants. Add these tests after `an OpenCode launch gets the profile for every opening reason and purpose`:

```ts
test("an OpenCode agent opened on macOS launches with the OpenCode Playwright profile", async () => {
  const fixture = await createLaunchFixture();
  try {
    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(createRequest({ cwd: fixture.root }), createContext(), {
        docker: null,
        deadline: hookDeadlineFrom(),
        logger: silentLogger,
        platform: "darwin",
      }),
    );

    assert.ok(result.wrap);
    assert.equal(
      argumentAfter(result.wrap, "--profile"),
      await realpath(join(fixture.paseoHome, "nono-paseo", "profiles", "opencode-playwright.json")),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("an OpenCode agent opened on Linux launches with the official OpenCode profile", async () => {
  const fixture = await createLaunchFixture();
  try {
    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(createRequest({ cwd: fixture.root }), createContext(), {
        docker: null,
        deadline: hookDeadlineFrom(),
        logger: silentLogger,
        platform: "linux",
      }),
    );

    assert.ok(result.wrap);
    assert.equal(argumentAfter(result.wrap, "--profile"), "nolabs-ai/opencode");
  } finally {
    await fixture.cleanup();
  }
});
```

In `test/runtime-security/profile-application/nono.test.ts`, add:

```ts
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { writeOpenCodePlaywrightProfile } from "../../../src/runtime-security/profile-application/opencode-playwright-profile-file.ts";
```

Add `profile: OPENCODE_PACK,` immediately after the `scope` property in every existing `buildNonoLaunchCommand` input object, including `launchWithGitDirectories` and the four `assertUnchecked...` helpers. Do not change `buildExpectedLaunchVector`: its `--profile nolabs-ai/opencode` arguments prove that launches with the official profile stay unchanged.

Add this test after `checking the official OpenCode profile runs nono profile show`:

```ts
test("a launch with the OpenCode Playwright profile still checks that the official pack is installed", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const profile = await writeOpenCodePlaywrightProfile(
      await resolveDirectoryPath(fixture.root, "Paseo home directory"),
    );

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        profile,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginFiles: [],
      }),
    );

    assert.deepEqual(argumentsAfter(launch, "--profile"), [profile]);
    assert.deepEqual(await readArgumentLog(fixture.argumentLog), [
      "profile",
      "show",
      "nolabs-ai/opencode",
      "--json",
    ]);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Write failing tests for mount permission under the launch's own profile**

Docker workspace mounts must be refused when the profile the agent runs with denies a path in the workspace. These tests prove that the check reads that profile, not always the official one.

In `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`, let the fake nono answer differently for a profile file. Replace the `else` branch of `FAKE_NONO` with:

```sh
else
  pwd -P > "$directory/manifest-directory"
  if [ -f "$3.manifest" ]; then cat "$3.manifest"; else cat "$directory/manifest.json"; fi
fi
```

`$3` is the profile in `nono profile show <profile> --format manifest`.

In `createFixture`, replace the `launchWrap` constant with:

```ts
  const launchWrapFor = (profile: string | null): PluginLaunchWrap => [
    nono,
    "run",
    "--silent",
    ...(profile === null ? [] : ["--profile", profile]),
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--",
  ];
```

and replace `check` with:

```ts
  const check = (profile: string | null = "nolabs-ai/opencode") =>
    checkMountPermission(workspace, launchWrapFor(profile), { deadline: hookDeadlineFrom() });
```

Existing tests keep calling `check()` unchanged. Add after `nono is asked about the workspace directory with the profile and grants the agent runs with`:

```ts
test("a workspace path denied only by the profile the agent runs with refuses Docker workspace mounts", async (t) => {
  const { root, workspace, check } = await createFixture(t);
  const profile = join(root, "opencode-playwright.json");
  await writeFile(
    `${profile}.manifest`,
    JSON.stringify({ filesystem: { deny: [{ path: `${workspace}/.env` }] } }),
  );

  assert.match(refusalReason(await check(profile)), /denies ".*\.env"/);
});

test("an agent launched without a nono profile may not use Docker workspace mounts", async (t) => {
  const { check } = await createFixture(t);

  assert.match(refusalReason(await check(null)), /the agent launch has no nono profile/);
});
```

- [ ] **Step 3: Run the three test files and verify the new behavior fails**

```bash
node --test test/runtime-security/profile-application/apply-profile.test.ts
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
```

Expected: four new tests FAIL. The macOS opening and the builder test still launch with `nolabs-ai/opencode`, and both new mount tests still allow mounts. The Linux opening test already passes; it guards against changing Linux launches.

- [ ] **Step 4: Pass `OpenCodeProfile` to nono launch construction**

In `src/runtime-security/profile-application/nono.ts`, change the moved-pack import to:

```ts
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
```

Add this field to `BuildNonoLaunchCommandInput` immediately after `scope`:

```ts
  /** The official pack name or validated OpenCode Playwright profile path prepared for this launch. */
  readonly profile: OpenCodeProfile;
```

In `buildNonoArguments`, replace only the hard-coded profile value:

```ts
    "--profile",
    input.profile,
    "--workdir",
```

Leave `ensureOpenCodePack`, `inspectOpenCodeProfile`, `pullOpenCodePackOnce`, and all diagnostics using `OPENCODE_PACK` unchanged. Update the exported builder's JSDoc to state that prerequisite inspection always reads the official pack while `input.profile` alone supplies the launch's `--profile` value.

- [ ] **Step 5: Prepare the profile once during profile application and pass the entrypoint logger**

In `src/runtime-security/profile-application/apply-profile.ts`, add:

```ts
import type { PluginLogger } from "../plugin-logger.ts";
import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import { prepareOpenCodeProfile } from "./prepare-opencode-profile.ts";
```

Add to `ApplyProfileOptions`:

```ts
  /** Receives the single warning when macOS profile-file preparation falls back to the official pack. */
  readonly logger: PluginLogger;
  /** Overrides the host platform in tests. */
  readonly platform?: NodeJS.Platform;
```

At the start of the supported-provider path, immediately before resolving `openCodeRuntimeDirectory`, add:

```ts
  const paseoHome = await resolvePaseoHomeDirectory();
  const profile = await prepareOpenCodeProfile(paseoHome, options.logger, options.platform);
```

Pass `profile` in the builder input immediately after `scope`:

```ts
      scope,
      profile,
      openCodeRuntimeDirectory,
```

Update `applyProfile` JSDoc so it says supported-provider openings use the profile for the current platform: the OpenCode Playwright profile on macOS, the official pack elsewhere, and the official pack after a warned profile-file preparation failure.

In `src/index.server.ts`, pass the already shared logger into `applyProfile`:

```ts
      const opening = await applyProfile(request, context, {
        docker,
        deadline,
        scope,
        logger: consoleLogger,
      });
```

- [ ] **Step 6: Query the manifest for the launch's own profile**

In `src/runtime-security/profile-application/nono-directory-access.ts`, delete the `OPENCODE_PACK` import. In `readNonoDirectoryAccess`, derive the profile once from the validated grant arguments:

```ts
  const grants = grantArguments(launchWrap);
  const profile = profileArgument(grants);
```

Change the manifest query to:

```ts
    run(["profile", "show", profile, "--format", "manifest"]),
```

Add this private helper immediately after `grantArguments`:

```ts
/** The one profile shared by the launch's why and manifest queries. */
function profileArgument(grants: readonly string[]): string {
  const index = grants.indexOf("--profile");
  const profile = index === -1 ? undefined : grants[index + 1];
  if (profile === undefined || profile === "" || profile.startsWith("--")) {
    throw new Error("the agent launch has no nono profile");
  }
  return profile;
}
```

Keep `grantArguments` validation and the `why` invocation unchanged; its existing `...grants` already carries this same profile.

- [ ] **Step 7: Supply loggers in direct test callers**

In `test/runtime-security/profile-application/apply-profile.test.ts`, add Step 1's `logger: silentLogger,` to every existing options object passed directly to `applyProfile`, including inline compact objects. For example:

```ts
{ docker: null, deadline: hookDeadlineFrom(), logger: silentLogger }
```

and multiline calls become:

```ts
{
  docker: null,
  deadline: hookDeadlineFrom(),
  logger: silentLogger,
}
```

Do not weaken the production field to optional merely to avoid these mechanical test updates. Existing missing/invalid `PASEO_HOME` tests remain unchanged in intent and must still reject.

In `test/runtime-security/plugin-entrypoint.test.ts`, add `logger: { warn: () => {} },` to the one direct `applyProfile` options object near the `withoutDocker` call. Contribution-driven openings exercise the production `consoleLogger` passed in Step 5.

- [ ] **Step 8: Run all affected tests and verify they pass**

```bash
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/profile-application/apply-profile.test.ts
node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
node --test test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
```

Expected: all four files PASS and typecheck exits 0. The existing exact official launch vectors pass unchanged; macOS openings launch with the profile file; mounts are judged by the launch's own profile and refused without one; Paseo-home failures still refuse openings.

- [ ] **Step 9: Format, re-run focused verification, and commit**

```bash
pnpm run format
node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
git add src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/nono-directory-access.ts src/index.server.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/plugin-entrypoint.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
git diff --cached --check
git commit -m "feat: launch macOS agents with the OpenCode Playwright profile (#48)"
```

Expected: the staged diff has no profile-file launch grant, no second platform choice, no unsandboxed fallback, and no Linux launch-vector change.
