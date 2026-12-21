# Task 03 — Launch wiring for the Docker client configuration directory

## Objective

Carry the prepared Docker client configuration directory and its linked Docker CLI plugin paths
through Docker access into the nono launch vector (`--allow` the directory, one `--read-file` per
linked real path) and the launch environment (`DOCKER_CONFIG` whenever the directory was
prepared, independent of the buildx builder definition; `BUILDX_CONFIG`/`BUILDX_BUILDER` only with
a buildx builder definition), preparing it concurrently with the buildx builder definition and
removing it on archive alongside the buildx directory.

## Files

- Modify: `src/runtime-security/docker-access/agent-launch-docker-access.ts`
- Modify: `src/runtime-security/docker-access/docker-access.ts`
- Modify: `src/runtime-security/profile-application/apply-profile.ts`
- Modify: `src/runtime-security/profile-application/nono.ts`
- Modify: `src/runtime-security/docker-access/agent-docker-objects-removal.ts`
- Modify test: `test/runtime-security/profile-application/apply-profile.test.ts`
- Modify test: `test/runtime-security/profile-application/nono.test.ts`
- Modify test: `test/runtime-security/docker-access/docker-access.test.ts`
- Modify test: `test/runtime-security/plugin-entrypoint.test.ts`

## Interfaces

- Consumes: `DockerClientConfigurationDirectory { path: DirectoryPath; dockerCliPluginPaths: readonly DockerCliPluginPath[] }`,
  `setupDockerClientConfiguration(agentId, deps)`, and
  `removeDockerClientConfigurationDirectory(paseoHome, agentId)` from Task 02
  (`docker-client-configuration.ts`); `dockerCliPluginPath` from `docker-cli-plugins.ts`. Task 02
  exports no path builder, so tests read the directory from the returned result.
- Produces:

```ts
// agent-launch-docker-access.ts
export interface AgentLaunchDockerAccess {
  readonly socketPath: UnixSocketPath;
  readonly buildx: BuildxBuilderDefinition | null;
  readonly dockerClientConfigurationDirectory: DockerClientConfigurationDirectory | null;
}

// nono.ts BuildNonoLaunchCommandInput additions
readonly dockerClientConfigurationDirectory: DirectoryPath | null;
readonly dockerCliPluginPaths: readonly DockerCliPluginPath[];
```

Environment produced by `dockerEnvironmentFor` (Task 04's scenario asserts this shape):
`DOCKER_HOST` and `TESTCONTAINERS_RYUK_DISABLED` whenever Docker access exists;
`DOCKER_CONFIG` iff `dockerClientConfigurationDirectory !== null`; `DOCKER_BUILDKIT=0` iff
`buildx === null`, otherwise `BUILDX_CONFIG` + `BUILDX_BUILDER`.

- [ ] **Step 1: Write the failing tests**

### `test/runtime-security/profile-application/nono.test.ts`

1. Mechanical: replace every occurrence of `buildxDirectory: null,` with:

```ts
buildxDirectory: null,
        dockerClientConfigurationDirectory: null,
        dockerCliPluginPaths: [],
```

(Use a replace-all edit on `buildxDirectory: null,`; indentation differs per literal and
`pnpm run format` in Step 4 normalizes it. This also covers the `launchWithGitDirectories`
helper and the ~20 inline launch-vector literals.)

2. Add the import (with the other `src/...` imports):

```ts
import { dockerCliPluginPath } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";
```

3. Add a `grantedFiles` helper next to `grantedDirectories` (line 257):

```ts
function grantedFiles(launch: readonly string[]): string[] {
  const files: string[] = [];
  for (let index = 0; index < launch.length - 1; index += 1) {
    if (launch[index] === "--read-file") {
      files.push(launch[index + 1]);
    }
  }
  return files;
}
```

4. Add this test after `the OpenCode launch vector keeps each path as one literal argument`
(line 344):

```ts
test("a Docker client configuration directory gains a read-write grant and each Docker CLI plugin a read-only file grant", async () => {
  const fixture = await createFixture({ stdout: usableProfileDescription });
  try {
    const scope = await resolveDirectoryPath(fixture.root, "agent working directory");
    const configurationDirectory = join(fixture.root, "docker-config");
    await mkdir(configurationDirectory, { recursive: true });
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationDirectory,
      "Docker client configuration directory",
    );

    const launch = await withPluginEnvironment({ PATH: fixture.binDirectory }, () =>
      buildNonoLaunchCommand({
        scope,
        openCodeRuntimeDirectory: fixture.openCodeRuntimeDirectory,
        gitDirectories: null,
        gitHubCliConfigurationDirectory: null,
        dockerProxySocketPath: null,
        buildxDirectory: null,
        dockerClientConfigurationDirectory,
        dockerCliPluginPaths: [
          dockerCliPluginPath("/usr/local/libexec/docker/cli-plugins/docker-compose"),
          dockerCliPluginPath("/usr/local/libexec/docker/cli-plugins/docker-buildx"),
        ],
      }),
    );

    assert.deepEqual(grantedDirectories(launch), [
      scope,
      "/tmp",
      fixture.openCodeRuntimeDirectory,
      dockerClientConfigurationDirectory,
    ]);
    assert.deepEqual(grantedFiles(launch), [
      "/usr/local/libexec/docker/cli-plugins/docker-compose",
      "/usr/local/libexec/docker/cli-plugins/docker-buildx",
    ]);
  } finally {
    await fixture.cleanup();
  }
});
```

### `test/runtime-security/profile-application/apply-profile.test.ts`

1. Add the import (with the other `src/...` imports) and a `readFileArguments` helper next to
`readDirectories` (line 163):

```ts
import { dockerCliPluginPath } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";
```

```ts
function readFileArguments(wrap: readonly string[]): string[] {
  return directoriesAfterFlag(wrap, "--read-file");
}
```

2. In `a supplied Docker daemon proxy socket adds its connect-only grant and environment`
(line 589), change the docker literal `{ socketPath, buildx: null }` (line 603) to:

```ts
{ docker: { socketPath, buildx: null, dockerClientConfigurationDirectory: null }, deadline: hookDeadlineFrom() }
```

Its expected `result.env` (no `DOCKER_CONFIG`) stays unchanged.

3. Replace the whole `a supplied buildx builder definition adds its read-write grant and variables`
test (lines 619-658) with:

```ts
test("a Docker client configuration is granted read-write and its plugins read-only", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const buildxPath = join(fixture.root, "buildx");
    await mkdir(buildxPath);
    const buildxDirectory = await resolveDirectoryPath(buildxPath, "buildx directory");
    const configurationPath = join(fixture.root, "docker-config");
    await mkdir(configurationPath);
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationPath,
      "Docker client configuration directory",
    );
    const composePluginPath = join(fixture.root, "docker-compose");
    const buildxPluginPath = join(fixture.root, "docker-buildx");
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: { directory: buildxDirectory, builderName: "nono-paseo" },
            dockerClientConfigurationDirectory: {
              path: dockerClientConfigurationDirectory,
              dockerCliPluginPaths: [
                dockerCliPluginPath(composePluginPath),
                dockerCliPluginPath(buildxPluginPath),
              ],
            },
          },
          deadline: hookDeadlineFrom(),
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(buildxDirectory));
    assert.ok(allowedDirectories(result.wrap).includes(dockerClientConfigurationDirectory));
    assert.deepEqual(readFileArguments(result.wrap), [composePluginPath, buildxPluginPath]);
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      DOCKER_CONFIG: dockerClientConfigurationDirectory,
      BUILDX_CONFIG: buildxDirectory,
      BUILDX_BUILDER: "nono-paseo",
    });
  } finally {
    await fixture.cleanup();
  }
});
```

4. Add these two tests right after it:

```ts
test("a Docker client configuration directory sets DOCKER_CONFIG", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const configurationPath = join(fixture.root, "docker-config");
    await mkdir(configurationPath);
    const dockerClientConfigurationDirectory = await resolveDirectoryPath(
      configurationPath,
      "Docker client configuration directory",
    );
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: null,
            dockerClientConfigurationDirectory: {
              path: dockerClientConfigurationDirectory,
              dockerCliPluginPaths: [],
            },
          },
          deadline: hookDeadlineFrom(),
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(dockerClientConfigurationDirectory));
    assert.deepEqual(readFileArguments(result.wrap), []);
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      DOCKER_CONFIG: dockerClientConfigurationDirectory,
      DOCKER_BUILDKIT: "0",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a launch whose Docker client configuration directory could not be created sets no DOCKER_CONFIG", async () => {
  const fixture = await createLaunchFixture();
  try {
    const requested = join(fixture.root, "standalone");
    await mkdir(requested, { recursive: true });
    const buildxPath = join(fixture.root, "buildx");
    await mkdir(buildxPath);
    const buildxDirectory = await resolveDirectoryPath(buildxPath, "buildx directory");
    const socketPath = unixSocketPath(
      join("/tmp", "nono-paseo", "agent.sock"),
      "Docker daemon proxy socket",
    );

    const result = await withFixtureEnvironment(fixture, () =>
      applyProfile(
        createRequest({ cwd: requested }),
        createContext({ failOnWorkspaceAccess: true }),
        {
          docker: {
            socketPath,
            buildx: { directory: buildxDirectory, builderName: "nono-paseo" },
            dockerClientConfigurationDirectory: null,
          },
          deadline: hookDeadlineFrom(),
        },
      ),
    );

    assert.ok(result.wrap);
    assert.ok(allowedDirectories(result.wrap).includes(buildxDirectory));
    assert.deepEqual(result.env, {
      DOCKER_HOST: `unix://${socketPath}`,
      TESTCONTAINERS_RYUK_DISABLED: "true",
      BUILDX_CONFIG: buildxDirectory,
      BUILDX_BUILDER: "nono-paseo",
    });
  } finally {
    await fixture.cleanup();
  }
});
```

### `test/runtime-security/docker-access/docker-access.test.ts`

1. Add `readlink` to the `node:fs/promises` import (line 3) and `dirname` to the `node:path`
import. The expected directory is the `docker-config` sibling of the agent's buildx directory
(Task 02 exports no path builder):

```ts
function dockerConfigDirectoryOf(fixture: Fixture): string {
  return join(
    dirname(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))),
    "docker-config",
  );
}
```

Add it next to `createFixture`.

2. Replace `RECORDING_DOCKER` (lines 46-49) with a dispatching fake that also answers
`docker info` (the info branch must exit before touching `$BUILDX_CONFIG`, which the info
invocation does not set):

```ts
const RECORDING_DOCKER = `#!/bin/sh
PATH=/usr/bin:/bin
if [ "$1" = "info" ]; then
  dir=$(dirname "$0")
  printf '[{"Name":"compose","Path":"%s/docker-compose"},{"Name":"buildx","Path":"%s/docker-buildx"}]' "$dir" "$dir"
  exit 0
fi
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;
```

3. In `createFixture`, after `await installDocker(binDirectory, RECORDING_DOCKER);` (line 80),
create the dummy plugin binaries the listing points at:

```ts
  await writeFile(join(binDirectory, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(binDirectory, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
```

4. Add this test after `opening an agent writes its buildx builder definition against the real
daemon socket` (ends line 361):

```ts
test("opening an agent prepares its Docker client configuration directory with the host's compose and buildx plugin links", async (t) => {
  const fixture = await createFixture(t);
  const launchAccess = await openLaunchAccess(createAccess(t, fixture));
  const directory = dockerConfigDirectoryOf(fixture);
  assert.equal(launchAccess?.dockerClientConfigurationDirectory?.path, directory);
  const realCompose = await realpath(join(fixture.binDirectory, "docker-compose"));
  const realBuildx = await realpath(join(fixture.binDirectory, "docker-buildx"));
  assert.deepEqual(launchAccess?.dockerClientConfigurationDirectory?.dockerCliPluginPaths, [
    realCompose,
    realBuildx,
  ]);
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-compose")), realCompose);
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-buildx")), realBuildx);
});
```

5. Add this test after `archiving an agent removes its Docker builder with its other containers
and deletes its buildx directory` (ends line 443):

```ts
test("archiving an agent deletes its Docker client configuration directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const launchAccess = await openLaunchAccess(access);
  const directory = launchAccess?.dockerClientConfigurationDirectory?.path;
  assert.ok(directory);
  await stat(directory);
  await archiveAgent(access, "agent-1");
  await assert.rejects(stat(directory), { code: "ENOENT" });
});
```

### `test/runtime-security/plugin-entrypoint.test.ts`

1. Add `realpath` to the `node:fs/promises` import (line 2) and `dirname` to the `node:path`
import. Add a helper next to `createFixture` that derives the expected directory as the
`docker-config` sibling of the agent's buildx directory (Task 02 exports no path builder):

```ts
function dockerConfigDirectoryOf(fixture: Fixture): string {
  return join(
    dirname(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))),
    "docker-config",
  );
}
```

2. Replace `RECORDING_DOCKER` (lines 39-42) with:

```ts
const RECORDING_DOCKER = `#!/bin/sh
PATH=/usr/bin:/bin
if [ "$1" = "info" ]; then
  dir=$(dirname "$0")
  printf '[{"Name":"compose","Path":"%s/docker-compose"},{"Name":"buildx","Path":"%s/docker-buildx"}]' "$dir" "$dir"
  exit 0
fi
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;
```

3. In `createFixture`, after `await installDocker(binDirectory, RECORDING_DOCKER);` (line 73),
create the dummy plugin binaries:

```ts
  await writeFile(join(binDirectory, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(binDirectory, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
```

4. In the first test, rename it to
`a launch of a supported provider gains the socket, Docker client configuration, and buildx grants and their environment together`
and replace its assertions (lines 224-245) with:

```ts
  const socketPath = socketArgument(result.wrap);
  const buildxDirectory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  const dockerClientConfigurationDirectory = dockerConfigDirectoryOf(fixture);
  assert.equal(
    socketPath,
    dockerDaemonProxySocketPath(fixture.canonicalHome, agentIdFrom("agent-1")),
  );
  assert.ok(
    result.wrap?.some(
      (argument, index) => argument === buildxDirectory && result.wrap?.[index - 1] === "--allow",
    ),
  );
  assert.ok(
    result.wrap?.some(
      (argument, index) =>
        argument === dockerClientConfigurationDirectory && result.wrap?.[index - 1] === "--allow",
    ),
  );
  const wrap = result.wrap ?? [];
  const readFiles = wrap.flatMap((argument, index) =>
    argument === "--read-file" ? [wrap[index + 1]] : [],
  );
  assert.deepEqual(readFiles, [
    await realpath(join(fixture.binDirectory, "docker-compose")),
    await realpath(join(fixture.binDirectory, "docker-buildx")),
  ]);
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_CONFIG: dockerClientConfigurationDirectory,
    BUILDX_CONFIG: buildxDirectory,
    BUILDX_BUILDER: "nono-paseo",
  });
  assert.equal(await pingStatus(socketPath ?? ""), 200);
  assert.match(await readFile(join(buildxDirectory, "arguments"), "utf8"), /^buildx\ncreate\n/);
  await installed.cleanup();
```

5. In the legacy-builder test (line 247), replace its `result.env` expectation (lines 257-261)
with one that also carries `DOCKER_CONFIG` (the fake docker fails every invocation, including
`docker info`, so the directory is created with no links), and add the two assertions after it:

```ts
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_CONFIG: dockerConfigDirectoryOf(fixture),
    DOCKER_BUILDKIT: "0",
  });
  assert.ok(result.wrap?.includes(dockerConfigDirectoryOf(fixture)));
  assert.equal(result.wrap?.includes("--read-file"), false);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/docker-access/docker-access.test.ts test/runtime-security/plugin-entrypoint.test.ts`
Expected: FAIL — assertion failures (`node --test` strips types and does not typecheck): the
launch access carries no `dockerClientConfigurationDirectory`, the launch vector has no
`--allow <docker-config>` or `--read-file`, and `DOCKER_CONFIG` differs (or is absent) in the
environment expectations. `pnpm run typecheck` in Step 4 reports the type-level gaps.

- [ ] **Step 3: Write the minimal implementation**

`src/runtime-security/docker-access/agent-launch-docker-access.ts` — replace the whole file
content with:

```ts
import type { BuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import type { DockerClientConfigurationDirectory } from "./docker-client-configuration.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * What Docker access gives one launch of an agent: its Docker daemon proxy socket, its buildx
 * builder definition when written, and its Docker client configuration directory when prepared.
 */

/** What Docker access gives one launch of an agent. */
export interface AgentLaunchDockerAccess {
  /** The agent's Docker daemon proxy socket. */
  readonly socketPath: UnixSocketPath;
  /** The agent's buildx builder definition; `null` when `docker buildx create` failed. */
  readonly buildx: BuildxBuilderDefinition | null;
  /**
   * The agent's Docker client configuration directory for this launch, with the real paths of
   * its linked Docker CLI plugins; `null` when the directory could not be created.
   */
  readonly dockerClientConfigurationDirectory: DockerClientConfigurationDirectory | null;
}
```

`src/runtime-security/docker-access/docker-access.ts`:

- Add the import after the `setupBuildxBuilderDefinition` import (line 12):

```ts
import { setupDockerClientConfiguration } from "./docker-client-configuration.ts";
```

- In `openAgent` (lines 107-121), replace the sequential buildx setup and return with the
concurrent form:

```ts
    async openAgent(agentId, context, deadline) {
      cleanUp.start(context);
      const proxy = await proxyRegistry.open(agentId);
      if (proxy === null) return null;
      const [buildx, dockerClientConfigurationDirectory] = await Promise.all([
        setupBuildxBuilderDefinition(agentId, {
          logger: deps.logger,
          env,
          daemonSocket,
          resolvePaseoHome,
          pullImageInBackground: () => dockerBuilders.pullImageInBackground(),
          signal: context.signal,
          deadline,
        }),
        setupDockerClientConfiguration(agentId, {
          logger: deps.logger,
          env,
          daemonSocket,
          resolvePaseoHome,
          signal: context.signal,
          deadline,
        }),
      ]);
      return { socketPath: proxy.socketPath, buildx, dockerClientConfigurationDirectory };
    },
```

- Update the `openAgent` JSDoc (lines 41-47): after "writes its buildx builder definition,"
add "and prepares its Docker client configuration directory concurrently with it," and replace
"A failed buildx builder definition is reported and leaves `buildx` null." with "A failed
buildx builder definition is reported and leaves `buildx` null; a Docker client configuration
directory that could not be created leaves `dockerClientConfigurationDirectory` null."
- Update the `createDockerAccess` JSDoc (lines 67-75): replace "Each opening writes the agent's
buildx builder definition and starts pulling the Docker builder image." with "Each opening
writes the agent's buildx builder definition, prepares its Docker client configuration
directory concurrently, and starts pulling the Docker builder image."

`src/runtime-security/profile-application/nono.ts`:

- Add the import after the `DirectoryPath` import (line 7):

```ts
import type { DockerCliPluginPath } from "../docker-access/docker-cli-plugins.ts";
```

- In `BuildNonoLaunchCommandInput`, after the `buildxDirectory` field (lines 40-44), add:

```ts
  /**
   * The agent's Docker client configuration directory, which receives read-write access so the
   * Docker CLI can use its client configuration and Docker CLI plugin links; `null` means no
   * Docker client configuration directory was prepared.
   */
  readonly dockerClientConfigurationDirectory: DirectoryPath | null;
  /**
   * The real paths of the Docker CLI plugins linked into that directory; each receives
   * read-only single-file access so the sandboxed Docker CLI can execute it through its link.
   * Empty when no Docker CLI plugin was linked.
   */
  readonly dockerCliPluginPaths: readonly DockerCliPluginPath[];
```

- In the `buildNonoLaunchCommand` JSDoc (lines 71-76), replace "a read-write grant for the
agent's buildx directory when it is not `null`, and, when not `null`, a connect-only grant for
the agent's Docker daemon proxy socket" with "a read-write grant for the agent's Docker client
configuration directory when it is not `null` plus one read-only file grant per Docker CLI
plugin path, a read-write grant for the agent's buildx directory when it is not `null`, and,
when not `null`, a connect-only grant for the agent's Docker daemon proxy socket".
- In `buildNonoArguments`, add `dockerClientConfigurationDirectory` and `dockerCliPluginPaths`
to the destructuring (lines 103-110) and replace the buildx line (line 130) with:

```ts
    ...(dockerClientConfigurationDirectory === null
      ? []
      : ["--allow", dockerClientConfigurationDirectory]),
    ...dockerCliPluginPaths.flatMap((dockerCliPluginPath) => ["--read-file", dockerCliPluginPath]),
    ...(buildxDirectory === null ? [] : ["--allow", buildxDirectory]),
```

`src/runtime-security/profile-application/apply-profile.ts`:

- In the `buildNonoLaunchCommand` call (lines 65-75), after `buildxDirectory:` add:

```ts
      dockerClientConfigurationDirectory:
        options.docker?.dockerClientConfigurationDirectory?.path ?? null,
      dockerCliPluginPaths: options.docker?.dockerClientConfigurationDirectory?.dockerCliPluginPaths ?? [],
```

- Replace the JSDoc comment of the `docker` field of `ApplyProfileOptions` (the `/** … */` block
  directly above `readonly docker: AgentLaunchDockerAccess | null;`; keep that field declaration)
  with:

```ts
  /**
   * The agent's Docker access for this launch; `null` means no Docker access. Its socket adds a
   * connect-only grant and `DOCKER_HOST`. Its Docker client configuration directory, when
   * prepared, adds a read-write grant and `DOCKER_CONFIG`, independently of the buildx builder
   * definition, and each of its linked Docker CLI plugin paths adds a read-only file grant. A
   * buildx builder definition adds a read-write grant for its directory plus `BUILDX_CONFIG`
   * and `BUILDX_BUILDER`; without one the launch keeps `DOCKER_BUILDKIT=0`, so builds use the
   * legacy builder.
   */
```

- In the `applyProfile` JSDoc, replace the Docker sentences — from "supplied for this agent" to
  "pass through unchanged." — with:

```ts
 * supplied for this agent, the launch also gains a connect-only grant for its daemon proxy socket
 * and the matching `DOCKER_HOST` environment; a prepared Docker client configuration directory
 * adds a read-write grant, one read-only file grant per linked Docker CLI plugin, and
 * `DOCKER_CONFIG`; its buildx builder definition adds a read-write grant for its directory plus
 * `BUILDX_CONFIG` and `BUILDX_BUILDER`, while without one the launch keeps `DOCKER_BUILDKIT=0`
 * so builds use the legacy builder. Without Docker access, the launch is the same as a
 * profile-only opening. Other providers, and every unrelated request field, pass through
 * unchanged.
```

(Keep the preceding sentence ("When Docker access is") unchanged; only that segment is replaced.)

- Replace `dockerEnvironmentFor` (lines 132-153) with:

```ts
function dockerEnvironmentFor(
  docker: AgentLaunchDockerAccess | null,
): Readonly<Record<string, string>> {
  if (docker === null) {
    return {};
  }
  return {
    DOCKER_HOST: `unix://${docker.socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    // The sandbox has no writable `$HOME/.docker`, so the Docker CLI's client configuration —
    // including its `cli-plugins/` links — lives in the per-agent Docker client configuration
    // directory the launch already grants read-write. It is set whenever that directory was
    // prepared, independent of the buildx builder definition below.
    ...(docker.dockerClientConfigurationDirectory === null
      ? {}
      : { DOCKER_CONFIG: docker.dockerClientConfigurationDirectory.path }),
    // Without a buildx builder definition BuildKit has nowhere to run, so builds stay on the
    // legacy builder the Docker daemon proxy still supports.
    ...(docker.buildx === null
      ? { DOCKER_BUILDKIT: "0" }
      : {
          BUILDX_CONFIG: docker.buildx.directory,
          BUILDX_BUILDER: docker.buildx.builderName,
        }),
  };
}
```

`src/runtime-security/docker-access/agent-docker-objects-removal.ts`:

- Add the import after the `removeBuildxDirectory` import (line 5):

```ts
import { removeDockerClientConfigurationDirectory } from "./docker-client-configuration.ts";
```

- Header comment (lines 13-17): replace "and deletes its buildx directory." with "and deletes
its buildx and Docker client configuration directories."
- `AgentDockerObjectsRemoval.remove` JSDoc (lines 21-26): replace "once nothing is left
deletes its buildx directory before its file." with "once nothing is left deletes its buildx
and Docker client configuration directories before its file."
- `createAgentDockerObjectsRemoval` JSDoc (lines 43-48): replace "The agent's buildx directory
and file are deleted once the daemon confirms or reports missing every object; a buildx
directory that cannot be removed is reported and left on disk." with "The agent's buildx and
Docker client configuration directories and file are deleted once the daemon confirms or
reports missing every object; a directory that cannot be removed is reported and left on disk."
- In `remove()` (lines 68-71), replace:

```ts
    if (objects.containers().length + objects.networks().length + objects.volumes().length === 0) {
      await removeBuildxDirectoryOf(agentId);
      await files.delete(agentId);
    }
```

with:

```ts
    if (objects.containers().length + objects.networks().length + objects.volumes().length === 0) {
      await removeBuildxDirectoryOf(agentId);
      await removeDockerClientConfigurationDirectoryOf(agentId);
      await files.delete(agentId);
    }
```

- After `removeBuildxDirectoryOf` (lines 73-82), add:

```ts
  /** The Docker client configuration directory goes before the file, so a failure leaves the file to retry from. */
  async function removeDockerClientConfigurationDirectoryOf(agentId: AgentId): Promise<void> {
    try {
      await removeDockerClientConfigurationDirectory(await deps.resolvePaseoHome(), agentId);
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: removing the Docker client configuration directory of agent "${agentId}" failed (${describeError(error)}); it stays on disk`,
      );
    }
  }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm run format`
Expected: succeeds (normalizes the mechanical literal edits).

Run: `node --test test/runtime-security/profile-application/nono.test.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/docker-access/docker-access.test.ts test/runtime-security/plugin-entrypoint.test.ts`
Expected: PASS (all tests in all four files).

Run: `pnpm run typecheck`
Expected: succeeds. If it reports remaining `AgentLaunchDockerAccess` literals without
`dockerClientConfigurationDirectory` elsewhere, add `dockerClientConfigurationDirectory: null` to those test
literals only; do not add production fallbacks.

Run: `pnpm test`
Expected: PASS (full unit suite).

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/agent-launch-docker-access.ts src/runtime-security/docker-access/docker-access.ts src/runtime-security/profile-application/apply-profile.ts src/runtime-security/profile-application/nono.ts src/runtime-security/docker-access/agent-docker-objects-removal.ts test/runtime-security/profile-application/apply-profile.test.ts test/runtime-security/profile-application/nono.test.ts test/runtime-security/docker-access/docker-access.test.ts test/runtime-security/plugin-entrypoint.test.ts
git commit -m "Wire the Docker client configuration directory into every launch (#36, #38)"
```
