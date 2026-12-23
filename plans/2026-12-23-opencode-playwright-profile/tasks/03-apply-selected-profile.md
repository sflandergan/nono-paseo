# Task 03 — Apply the selected profile

**Objective:** Thread the selected `OpenCodeProfile` through profile application and nono launch construction, and make Docker mount permission checks inspect the exact profile carried by that launch.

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

**Dependencies:** Task 02's `OPENCODE_PACK`, `OpenCodeProfile`, `PluginLogger`, and `selectOpenCodeProfile`.

**Interfaces:**
- Consumes:
  - `selectOpenCodeProfile(paseoHome: DirectoryPath, logger: PluginLogger, platform?: NodeJS.Platform): Promise<OpenCodeProfile>`.
  - `resolvePaseoHomeDirectory(): Promise<DirectoryPath>`.
- Produces:
  - `ApplyProfileOptions` gains `readonly logger: PluginLogger`.
  - `BuildNonoLaunchCommandInput` gains `readonly profile: OpenCodeProfile`.
  - `buildNonoLaunchCommand` emits `--profile <input.profile>` but still checks/pulls `OPENCODE_PACK`.
  - `readNonoDirectoryAccess` runs `nono profile show <launch --profile value> --format manifest` and rejects with `the agent launch has no nono profile` when the argument or its value is absent.

## Constraints

- Only `selectOpenCodeProfile` chooses a platform profile; `applyProfile` merely resolves the trusted Paseo home and calls it.
- Missing or invalid `PASEO_HOME` still rejects before launch construction. Profile-file failure is already contained by the selector.
- No extra grant names the profile file. No retry occurs if nono later rejects it.
- Every non-macOS launch vector remains byte-for-byte the old vector with `nolabs-ai/opencode`.
- The `why` query and `profile show --format manifest` query must use the same launch profile.

- [ ] **Step 1: Add a failing launch test for a selected profile file**

In `test/runtime-security/profile-application/nono.test.ts`, add a separate import:

```ts
import { OPENCODE_PACK } from "../../../src/runtime-security/profile-application/opencode-profile.ts";
import { selectOpenCodeProfile } from "../../../src/runtime-security/profile-application/select-opencode-profile.ts";
```

Add `profile: OPENCODE_PACK,` immediately after every `scope,` property in every `buildNonoLaunchCommand` input object, including `launchWithGitDirectories`. Use the exact recurring replacement:

```ts
      scope,
      profile: OPENCODE_PACK,
      openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
```

Prettier will normalize indentation where a call is nested differently. Do not change `buildExpectedLaunchVector`: its expected `--profile nolabs-ai/opencode` arguments are the non-macOS regression contract.

Add this test after `checking the official OpenCode profile runs nono profile show`:

```ts
test("a macOS selection writes and launches with opencode-playwright.json while the prerequisite check still reads nolabs-ai/opencode", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const paseoHome = await resolveDirectoryPath(
      join(fixture.root, "Paseo Home $draft; & cache"),
      "Paseo home directory",
    );
    const warnings: string[] = [];
    const profile = await selectOpenCodeProfile(
      paseoHome,
      { warn: (message) => warnings.push(message) },
      "darwin",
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

    assert.deepEqual(warnings, []);
    assert.match(profile, /opencode-playwright\.json$/);
    assert.deepEqual(argumentsAfter(launch, "--profile"), [profile]);
    assert.deepEqual(await readArgumentLog(fixture.argumentLog), [
      "profile",
      "show",
      OPENCODE_PACK,
      "--json",
    ]);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Add failing same-profile mount-query tests**

In `test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts`, add:

```ts
import { readNonoDirectoryAccess } from "../../../../src/runtime-security/profile-application/nono-directory-access.ts";
```

Change the fake nono's `else` branch so it records manifest arguments as well as its working directory:

```sh
else
  printf '%s\n' "$@" > "$directory/manifest-arguments"
  pwd -P > "$directory/manifest-directory"
  cat "$directory/manifest.json"
fi
```

Change the fixture signature and launch construction to permit a file profile or no profile, and return the launch:

```ts
async function createFixture(
  t: TestContext,
  options: { readonly profile?: string | null } = {},
) {
```

Replace the current fixed `launchWrap` initializer with:

```ts
  const launchWrap: PluginLaunchWrap = [
    nono,
    "run",
    "--silent",
    ...(options.profile === null
      ? []
      : ["--profile", options.profile ?? "nolabs-ai/opencode"]),
    "--workdir",
    workspace,
    "--allow",
    workspace,
    "--",
  ];
```

Change the fixture return to:

```ts
  return { root, workspace, launchWrap, answer, check };
```

In the existing test `nono is asked about the workspace directory with the profile and grants the agent runs with`, append:

```ts
  assert.deepEqual(
    (await readFile(join(root, "manifest-arguments"), "utf8")).trim().split("\n"),
    ["profile", "show", "nolabs-ai/opencode", "--format", "manifest"],
  );
```

Add these two tests immediately after it:

```ts
test("the denied-path manifest comes from the opencode-playwright.json named by the agent launch", async (t) => {
  const profile = "/paseo/home/nono-paseo/profiles/opencode-playwright.json";
  const { root, check } = await createFixture(t, { profile });

  await check();

  assert.deepEqual(
    (await readFile(join(root, "manifest-arguments"), "utf8")).trim().split("\n"),
    ["profile", "show", profile, "--format", "manifest"],
  );
});

test("a launch with no --profile cannot have its nono directory access determined", async (t) => {
  const { workspace, launchWrap } = await createFixture(t, { profile: null });

  await assert.rejects(
    readNonoDirectoryAccess(launchWrap, workspace, { deadline: hookDeadlineFrom() }),
    /the agent launch has no nono profile/,
  );
});
```

- [ ] **Step 3: Run the two test files and verify the new behavior fails**

```bash
node --test test/runtime-security/profile-application/nono.test.ts
node --test test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
```

Expected: the actual macOS-selected file launch still names `nolabs-ai/opencode`; the custom-profile manifest query still names the official pack; the no-profile launch does not yet produce the required error. Existing tests may also report TypeScript editor diagnostics until the production interface is changed, but Node's runtime failures must demonstrate the two behavior gaps.

- [ ] **Step 4: Thread `OpenCodeProfile` through nono launch construction**

In `src/runtime-security/profile-application/nono.ts`, change the moved-pack import to:

```ts
import { OPENCODE_PACK, type OpenCodeProfile } from "./opencode-profile.ts";
```

Add this field to `BuildNonoLaunchCommandInput` immediately after `scope`:

```ts
  /** The official pack name or validated OpenCode Playwright profile path selected for this launch. */
  readonly profile: OpenCodeProfile;
```

In `buildNonoArguments`, replace only the hard-coded profile value:

```ts
    "--profile",
    input.profile,
    "--workdir",
```

Leave `ensureOpenCodePack`, `inspectOpenCodeProfile`, `pullOpenCodePackOnce`, and all diagnostics using `OPENCODE_PACK` unchanged. Update the exported builder's JSDoc to state that prerequisite inspection always reads the official pack while `input.profile` alone supplies the launch's `--profile` value.

- [ ] **Step 5: Select once during profile application and pass the entrypoint logger**

In `src/runtime-security/profile-application/apply-profile.ts`, add:

```ts
import type { PluginLogger } from "../plugin-logger.ts";
import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import { selectOpenCodeProfile } from "./select-opencode-profile.ts";
```

Add to `ApplyProfileOptions`:

```ts
  /** Receives the single warning when macOS profile-file preparation falls back to the official pack. */
  readonly logger: PluginLogger;
```

At the start of the supported-provider path, immediately before resolving `openCodeRuntimeDirectory`, add:

```ts
  const paseoHome = await resolvePaseoHomeDirectory();
  const profile = await selectOpenCodeProfile(paseoHome, options.logger);
```

Pass `profile` in the builder input immediately after `scope`:

```ts
      scope,
      profile,
      openCodeRuntimeDirectory,
```

Update `applyProfile` JSDoc so it says supported-provider openings use the platform-selected profile: the OpenCode Playwright profile on macOS, the official pack elsewhere, and the official pack after a warned profile-file preparation failure.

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

In `test/runtime-security/profile-application/apply-profile.test.ts`, add:

```ts
import type { PluginLogger } from "../../../src/runtime-security/plugin-logger.ts";

const silentLogger: PluginLogger = { warn: () => {} };
```

Add `logger: silentLogger,` to every options object passed directly to `applyProfile`, including inline compact objects. For example:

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

Expected: all four files PASS and typecheck exits 0. The existing exact official launch vectors pass unchanged; the new file-profile launch and manifest query name the selected path; no-profile directory access rejects; Paseo-home failures still refuse openings.

- [ ] **Step 9: Format, re-run focused verification, and commit**

```bash
pnpm run format
node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts test/runtime-security/plugin-entrypoint.test.ts
pnpm run typecheck
git add src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/nono.ts src/runtime-security/profile-application/nono-directory-access.ts src/index.server.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/plugin-entrypoint.test.ts test/runtime-security/docker-access/docker-workspace-mounts/mount-permission-check.test.ts
git diff --cached --check
git commit -m "feat: apply the selected profile throughout agent launch (#48)"
```

Expected: the staged diff has no profile-file launch grant, no alternate selection logic, no unsandboxed fallback, and no Linux launch-vector change.
