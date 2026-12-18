# Task 07: Launch with a buildx builder definition

**Objective:** Every launch with Docker access gets a freshly written per-agent buildx builder definition that points at the agent's Docker builder, a read-write grant for its directory, `BUILDX_CONFIG` and `BUILDX_BUILDER`, and no `DOCKER_BUILDKIT=0`; a failed definition degrades to the legacy builder.

**Dependencies:** tasks 01 (`BUILDX_BUILDER_NAME`), 03 (`dockerBuilderNameFor`, `DOCKER_BUILDER_IMAGE`), 06 (`DockerBuilders.pullImageInBackground`, `createDockerAccess` wiring).

**Files:**
- Create: `src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts`
- Create: `src/runtime-security/docker-access/docker-access-opening.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts` (`DirectoryRole`)
- Modify: `src/runtime-security/profile-application/nono.ts` (`BuildNonoLaunchCommandInput`, `buildNonoArguments`)
- Modify: `src/runtime-security/profile-application/apply-profile.ts` (`ApplyProfileOptions`, `applyProfile`, `dockerEnvironmentForSocket`)
- Modify: `src/runtime-security/docker-access/docker-access.ts` (`DockerAccess.openAgent`)
- Modify: `src/index.server.ts`
- Test: `test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts` (create)
- Test: `test/runtime-security/profile-application/apply-profile.test.ts`
- Test: `test/runtime-security/docker-access/docker-access.test.ts`
- Test: `test/runtime-security/plugin-entrypoint.test.ts`

**Interfaces:**
- Consumes: `BUILDX_BUILDER_NAME` (task 01), `dockerBuilderNameFor` (task 03), `DockerBuilders.pullImageInBackground` (task 06), `agentPathKeyFor`, `resolveDirectoryPath`.
- Produces (used by tasks 08, 09):
  - `interface BuildxBuilderDefinition { readonly directory: DirectoryPath; readonly builderName: typeof BUILDX_BUILDER_NAME }`
  - `buildxDirectoryFor(paseoHome: DirectoryPath, agentId: AgentId): string` — `<paseoHome>/nono-paseo/docker/agents/<agent path key>/buildx`.
  - `writeBuildxBuilderDefinition(request: { paseoHome: DirectoryPath; agentId: AgentId; daemonSocket: UnixSocketPath; env: NodeJS.ProcessEnv }): Promise<BuildxBuilderDefinition>` — deletes the agent's buildx directory, creates it mode 0700, runs `docker buildx create --name nono-paseo --driver remote --driver-opt default-load=true docker-container://<Docker builder name>` with `BUILDX_CONFIG=<directory>` and `DOCKER_HOST=unix://<daemonSocket>`; rejects with docker's stderr (or the spawn error) when it fails.
  - `removeBuildxDirectory(paseoHome, agentId): Promise<void>` — deletes the directory; a missing one is not an error.
  - `DirectoryRole` gains `"buildx directory"`.
  - `ApplyProfileOptions.docker?: DockerAccessOpening | null`, which replaces `ApplyProfileOptions.dockerDaemonProxySocket`, so a buildx builder definition can never reach a launch without the Docker daemon proxy socket; `BuildNonoLaunchCommandInput.buildxDirectory?: DirectoryPath` (adds `--allow <directory>` after the git `--read` grants and before `--allow-unix-socket`).
  - `interface DockerAccessOpening { readonly socketPath: UnixSocketPath; readonly buildx: BuildxBuilderDefinition | null }` in its own value module `docker-access/docker-access-opening.ts`, so `apply-profile.ts` imports the type without importing the `docker-access.ts` feature module; `DockerAccess.openAgent(agentId, context): Promise<DockerAccessOpening | null>`.
  - Launch environment with Docker access: `DOCKER_HOST`, `TESTCONTAINERS_RYUK_DISABLED=true`, and either `BUILDX_CONFIG` + `BUILDX_BUILDER` (definition written) or `DOCKER_BUILDKIT=0` (no definition).

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  buildxDirectoryFor,
  removeBuildxDirectory,
  writeBuildxBuilderDefinition,
} from "../../../../src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../../src/runtime-security/profile-application/directory-path.ts";

const AGENT_ID = agentIdFrom("agent-1");
const RECORDING_DOCKER = `#!/bin/sh
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;

interface Fixture {
  readonly paseoHome: DirectoryPath;
  readonly bin: string;
}

async function createFixture(t: TestContext, dockerScript?: string): Promise<Fixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "buildx-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  if (dockerScript !== undefined) await writeFile(join(bin, "docker"), dockerScript, { mode: 0o755 });
  const home = join(root, "home");
  await mkdir(home);
  return { paseoHome: await resolveDirectoryPath(home, "Paseo home directory"), bin };
}

function request(fixture: Fixture) {
  return {
    paseoHome: fixture.paseoHome,
    agentId: AGENT_ID,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    env: { PATH: fixture.bin } as NodeJS.ProcessEnv,
  };
}

test("the buildx directory lies beside the agent's file of Docker objects under the Paseo home", async (t) => {
  const fixture = await createFixture(t);
  assert.equal(
    buildxDirectoryFor(fixture.paseoHome, AGENT_ID),
    join(fixture.paseoHome, "nono-paseo", "docker", "agents", agentPathKeyFor(AGENT_ID), "buildx"),
  );
});

test("writing the definition runs docker buildx create for the agent's Docker builder against the real daemon socket", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  const definition = await writeBuildxBuilderDefinition(request(fixture));
  const directory = buildxDirectoryFor(fixture.paseoHome, AGENT_ID);
  assert.deepEqual(definition, { directory, builderName: "nono-paseo" });
  assert.equal(
    await readFile(join(directory, "arguments"), "utf8"),
    [
      "buildx",
      "create",
      "--name",
      "nono-paseo",
      "--driver",
      "remote",
      "--driver-opt",
      "default-load=true",
      `docker-container://${dockerBuilderNameFor(AGENT_ID)}`,
      "",
    ].join("\n"),
  );
  assert.equal(await readFile(join(directory, "docker-host"), "utf8"), "unix:///var/run/docker.sock");
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
});

test("writing the definition again discards whatever the agent left in the buildx directory", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  const directory = buildxDirectoryFor(fixture.paseoHome, AGENT_ID);
  await mkdir(join(directory, "instances"), { recursive: true });
  await writeFile(join(directory, "instances", "agent-added"), "{}");
  await writeBuildxBuilderDefinition(request(fixture));
  await assert.rejects(stat(join(directory, "instances", "agent-added")), { code: "ENOENT" });
});

test("a docker that fails reports its own message", async (t) => {
  const fixture = await createFixture(
    t,
    "#!/bin/sh\necho \"docker: 'buildx' is not a docker command\" >&2\nexit 1\n",
  );
  await assert.rejects(
    writeBuildxBuilderDefinition(request(fixture)),
    /'buildx' is not a docker command/,
  );
});

test("a missing docker executable fails the definition", async (t) => {
  const fixture = await createFixture(t);
  await assert.rejects(writeBuildxBuilderDefinition(request(fixture)), /docker/);
});

test("removing the buildx directory deletes it and tolerates one that is already gone", async (t) => {
  const fixture = await createFixture(t, RECORDING_DOCKER);
  await writeBuildxBuilderDefinition(request(fixture));
  await removeBuildxDirectory(fixture.paseoHome, AGENT_ID);
  await assert.rejects(stat(buildxDirectoryFor(fixture.paseoHome, AGENT_ID)), { code: "ENOENT" });
  await removeBuildxDirectory(fixture.paseoHome, AGENT_ID);
});
```

In `apply-profile.test.ts` add imports `resolveDirectoryPath` (from `../../../src/runtime-security/profile-application/directory-path.ts`). In the existing test `a supplied Docker daemon proxy socket adds its connect-only grant and environment`, replace the options argument `{ dockerDaemonProxySocket: socketPath }` with `{ docker: { socketPath, buildx: null } }`; its assertions, including `DOCKER_BUILDKIT: "0"`, stay unchanged and now cover a launch without a buildx builder definition. Append after it:

```ts
test("a supplied buildx builder definition adds its read-write grant and variables and no legacy-builder switch", async () => {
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
          },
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

In `docker-access.test.ts`:

1. Add imports: `import { DOCKER_BUILDER_IMAGE } from "…/docker-builder/docker-builder-image.ts"`, `buildxDirectoryFor` from `…/docker-builder/buildx-builder-definition.ts`, `dockerBuilderNameFor` from `…/docker-builder/docker-builder-name.ts`, `readFile`, `realpath` (already imported), and `eventually` from `./docker-daemon-proxy/proxy-test-support.ts`.
2. Add `readonly binDirectory: string;` to `Fixture`; in `createFixture`, create `join(root, "bin")`, write `docker` there with `installDocker(binDirectory, RECORDING_DOCKER)` (see below), and return `binDirectory`.
3. `createAccess` default env becomes `{ DOCKER_HOST: \`unix://${fixture.daemon.socketPath}\`, PATH: fixture.binDirectory }`.
4. Replace the `openAgent` helper and add `openOpening`:

```ts
async function openAgent(
  access: DockerAccess,
  agentId = "agent-1",
  context = hookContext(),
): Promise<string | null> {
  return (await openOpening(access, agentId, context))?.socketPath ?? null;
}

function openOpening(
  access: DockerAccess,
  agentId = "agent-1",
  context = hookContext(),
): Promise<DockerAccessOpening | null> {
  return access.openAgent(agentIdFrom(agentId), context);
}
```

(import `type DockerAccessOpening` from `…/docker-access/docker-access-opening.ts`), and the helpers:

```ts
const RECORDING_DOCKER = `#!/bin/sh
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;

async function installDocker(binDirectory: string, script: string): Promise<void> {
  await writeFile(join(binDirectory, "docker"), script, { mode: 0o755 });
}
```

5. Append tests:

```ts
test("opening an agent writes its buildx builder definition against the real daemon socket", async (t) => {
  const fixture = await createFixture(t);
  const opening = await openOpening(createAccess(t, fixture));
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  assert.deepEqual(opening?.buildx, { directory, builderName: "nono-paseo" });
  assert.match(
    await readFile(join(directory, "arguments"), "utf8"),
    new RegExp(`docker-container://${dockerBuilderNameFor(agentIdFrom("agent-1"))}\\n$`),
  );
  assert.equal(
    await readFile(join(directory, "docker-host"), "utf8"),
    `unix://${await realpath(fixture.daemon.socketPath)}`,
  );
});

test("opening an agent starts pulling the Docker builder image in the background", async (t) => {
  const fixture = await createFixture(t);
  await openOpening(createAccess(t, fixture));
  await eventually(() => fixture.daemon.hasImage(DOCKER_BUILDER_IMAGE), "the image pull");
});

test("a failing docker buildx create opens the agent without a buildx definition and reports why", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture.binDirectory, "#!/bin/sh\necho 'buildx is not installed' >&2\nexit 1\n");
  const opening = await openOpening(createAccess(t, fixture));
  assert.equal(opening?.buildx, null);
  assert.ok(opening?.socketPath);
  assert.equal(await pingStatus(opening.socketPath), 200);
  assert.ok(
    fixture.warnings.some(
      (message) =>
        message.includes('buildx builder definition for agent "agent-1"') &&
        message.includes("buildx is not installed"),
    ),
  );
  assert.equal(fixture.daemon.pulls.length, 0);
});

test("opening an agent whose DOCKER_HOST is not a unix socket gives no Docker access", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, { DOCKER_HOST: "tcp://127.0.0.1:2375" });
  assert.equal(await openOpening(access), null);
});
```

In `plugin-entrypoint.test.ts`:

1. Add imports `buildxDirectoryFor` (from `../../src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts`) and `readFile`.
2. In `createFixture`, after writing `nono`, install a recording fake `docker` with `installDocker(binDirectory, RECORDING_DOCKER)` (same helper and script constants as in `docker-access.test.ts`, defined at the top of this file).
3. Replace the test `a launch of a supported provider gains the Docker socket grant and environment together` with:

```ts
test("a launch of a supported provider gains the Docker socket grant, the buildx grant, and their environment together", async (t) => {
  const fixture = await createFixture(t);
  const installed = installContribution(t);
  const result = await openThroughContribution(fixture, installed, openRequest(fixture), {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
  });
  const socketPath = socketArgument(result.wrap);
  const buildxDirectory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  assert.equal(
    socketPath,
    dockerDaemonProxySocketPath(fixture.canonicalHome, agentIdFrom("agent-1")),
  );
  assert.ok(result.wrap?.some((argument, index) => argument === buildxDirectory && result.wrap?.[index - 1] === "--allow"));
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    BUILDX_CONFIG: buildxDirectory,
    BUILDX_BUILDER: "nono-paseo",
  });
  assert.equal(await pingStatus(socketPath ?? ""), 200);
  assert.match(await readFile(join(buildxDirectory, "arguments"), "utf8"), /^buildx\ncreate\n/);
  await installed.cleanup();
});

test("a launch whose buildx builder definition cannot be written keeps the legacy builder and gains no buildx grant", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture.binDirectory, "#!/bin/sh\necho 'no buildx' >&2\nexit 1\n");
  const installed = installContribution(t);
  const { result, warnings } = await captureWarnings(() =>
    openThroughContribution(fixture, installed, openRequest(fixture), {
      DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    }),
  );
  const socketPath = socketArgument(result.wrap);
  assert.deepEqual(result.env, {
    DOCKER_HOST: `unix://${socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    DOCKER_BUILDKIT: "0",
  });
  assert.equal(result.wrap?.includes(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))), false);
  assert.ok(warnings.some((message) => message.includes("no buildx")));
  await installed.cleanup();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm run typecheck; node --test test/runtime-security/docker-access/docker-builder/buildx-builder-definition.test.ts`
Expected: FAIL — `Cannot find module …/buildx-builder-definition.ts`; typecheck also reports the missing `docker` option and `DockerAccessOpening`.

- [ ] **Step 3: Implement the buildx builder definition**

In `directory-path.ts` add `| "buildx directory"` to `DirectoryRole`.

Create `src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts`:

```ts
import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentId } from "../../agent-id.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../profile-application/directory-path.ts";
import { agentPathKeyFor } from "../agent-path-key.ts";
import type { UnixSocketPath } from "../unix-socket-path.ts";
import { BUILDX_BUILDER_NAME } from "./buildx-builder-name.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";

/**
 * The per-agent buildx builder definition: plumbing that makes the agent's buildx reach its Docker
 * builder through an exec into the Docker builder's container.
 */

/** A buildx builder definition written for one launch. */
export interface BuildxBuilderDefinition {
  /** The agent's buildx directory, which the launch grants read-write and names as `BUILDX_CONFIG`. */
  readonly directory: DirectoryPath;
  /** The builder the launch selects with `BUILDX_BUILDER`. */
  readonly builderName: typeof BUILDX_BUILDER_NAME;
}

/** What writing an agent's buildx builder definition needs. */
export interface BuildxBuilderDefinitionRequest {
  readonly paseoHome: DirectoryPath;
  readonly agentId: AgentId;
  /** The real Docker daemon socket; `docker buildx create` reads it from `DOCKER_HOST`. */
  readonly daemonSocket: UnixSocketPath;
  /** The environment `docker` runs in; `PATH` locates it. */
  readonly env: NodeJS.ProcessEnv;
}

const DIRECTORY_MODE = 0o700;
const BUILDX_CREATE_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** The agent's buildx directory under the Paseo home, beside the file of its Docker objects. */
export function buildxDirectoryFor(paseoHome: DirectoryPath, agentId: AgentId): string {
  return join(paseoHome, "nono-paseo", "docker", "agents", agentPathKeyFor(agentId), "buildx");
}

/**
 * Writes the agent's buildx builder definition on the host. The directory is deleted first, which
 * also discards anything the sandboxed agent wrote there, and `docker buildx create` then
 * registers the `remote` driver for the agent's Docker builder; it only needs the container's
 * name, so the container may not exist yet. Rejects with docker's own message when that fails.
 */
export async function writeBuildxBuilderDefinition(
  request: BuildxBuilderDefinitionRequest,
): Promise<BuildxBuilderDefinition> {
  const directory = buildxDirectoryFor(request.paseoHome, request.agentId);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  await runBuildxCreate(
    [
      "buildx",
      "create",
      "--name",
      BUILDX_BUILDER_NAME,
      "--driver",
      "remote",
      "--driver-opt",
      "default-load=true",
      `docker-container://${dockerBuilderNameFor(request.agentId)}`,
    ],
    { ...request.env, BUILDX_CONFIG: directory, DOCKER_HOST: `unix://${request.daemonSocket}` },
  );
  return {
    directory: await resolveDirectoryPath(directory, "buildx directory"),
    builderName: BUILDX_BUILDER_NAME,
  };
}

/** Deletes the agent's buildx directory; one that is already gone is not an error. */
export async function removeBuildxDirectory(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): Promise<void> {
  await rm(buildxDirectoryFor(paseoHome, agentId), { recursive: true, force: true });
}

function runBuildxCreate(args: readonly string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      [...args],
      { env, encoding: "utf8", timeout: BUILDX_CREATE_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT_BYTES },
      (error, _stdout, stderr) => {
        if (error === null) {
          resolve();
          return;
        }
        reject(new Error(stderr.trim() === "" ? error.message : stderr.trim()));
      },
    );
  });
}
```

- [ ] **Step 4: Implement the launch changes**

`nono.ts`: add to `BuildNonoLaunchCommandInput`:

```ts
  /**
   * The agent's buildx directory, which receives read-write access so buildx can keep its state.
   * Omitted means the vector is exactly as without it.
   */
  readonly buildxDirectory?: DirectoryPath;
```

destructure `buildxDirectory` in `buildNonoArguments` and add, between the git `--read` spread and the `--allow-unix-socket` spread:

```ts
    ...(buildxDirectory ? ["--allow", buildxDirectory] : []),
```

Update the `buildNonoLaunchCommand` doc comment to mention the buildx directory grant.

Create `src/runtime-security/docker-access/docker-access-opening.ts`:

```ts
import type { BuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * What an opening with Docker access hands to the agent's launch.
 */

/** What an opening with Docker access gives the launch. */
export interface DockerAccessOpening {
  /** The agent's Docker daemon proxy socket. */
  readonly socketPath: UnixSocketPath;
  /** The agent's buildx builder definition; `null` when `docker buildx create` failed. */
  readonly buildx: BuildxBuilderDefinition | null;
}
```

`apply-profile.ts`: add `import type { DockerAccessOpening } from "../docker-access/docker-access-opening.ts";` (drop the `UnixSocketPath` import once nothing else in the file uses it) and replace the `dockerDaemonProxySocket` field of `ApplyProfileOptions` with:

```ts
  /**
   * The agent's Docker access for this launch; omitted or `null` without it. Its socket adds a
   * connect-only grant and `DOCKER_HOST`. Its buildx builder definition adds a read-write grant for
   * its directory plus `BUILDX_CONFIG` and `BUILDX_BUILDER`; without one the launch keeps
   * `DOCKER_BUILDKIT=0`, so builds use the legacy builder.
   */
  readonly docker?: DockerAccessOpening | null;
```

In `applyProfile`, replace the Docker lines with:

```ts
  const docker = options.docker ?? null;
  const launch = await buildNonoLaunchCommand(
    {
      scope,
      openCodeRuntimeDirectory,
      gitReadDirectories,
      dockerProxySocketPath: docker?.socketPath,
      buildxDirectory: docker?.buildx?.directory,
    },
    { signal: context.signal },
  );
  const dockerEnvironment = dockerEnvironmentFor(docker);
```

and replace `dockerEnvironmentForSocket` with:

```ts
function dockerEnvironmentFor(docker: DockerAccessOpening | null): Readonly<Record<string, string>> {
  if (docker === null) {
    return {};
  }
  return {
    DOCKER_HOST: `unix://${docker.socketPath}`,
    TESTCONTAINERS_RYUK_DISABLED: "true",
    // Without a buildx builder definition BuildKit has nowhere to run, so builds stay on the
    // legacy builder the Docker daemon proxy still supports.
    ...(docker.buildx === null
      ? { DOCKER_BUILDKIT: "0" }
      : { BUILDX_CONFIG: docker.buildx.directory, BUILDX_BUILDER: docker.buildx.builderName }),
  };
}
```

Update the `applyProfile` doc comment sentence about Docker to mention the buildx grant and variables.

`docker-access.ts`: add imports

```ts
import { describeError } from "../error-description.ts";
import {
  writeBuildxBuilderDefinition,
  type BuildxBuilderDefinition,
} from "./docker-builder/buildx-builder-definition.ts";
import type { DockerBuilders } from "./docker-builder/docker-builders.ts";
import type { DockerAccessOpening } from "./docker-access-opening.ts";
```

change `openAgent` in the interface to `Promise<DockerAccessOpening | null>` and update its doc: "Starts or reuses the agent's Docker daemon proxy, writes its buildx builder definition, and starts pulling the Docker builder image; `null` when Docker access is unavailable… A failed buildx builder definition is reported and leaves `buildx` null. Never throws."

In `createDockerAccess`, replace `openAgent`:

```ts
    async openAgent(agentId, context) {
      cleanUp.start(context);
      const proxy = await proxyRegistry.open(agentId);
      if (proxy === null) return null;
      const buildx = await writeBuildxDefinition(agentId, {
        logger: deps.logger,
        env,
        daemonSocket,
        resolvePaseoHome,
        dockerBuilders,
      });
      return { socketPath: proxy.socketPath, buildx };
    },
```

and add the private helper after `createDockerAccess`:

```ts
interface BuildxDefinitionDependencies {
  readonly logger: DockerAccessLogger;
  readonly env: NodeJS.ProcessEnv;
  readonly daemonSocket: DockerDaemonSocket;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly dockerBuilders: DockerBuilders;
}

/**
 * Writes the agent's buildx builder definition and, when that works, starts pulling the Docker
 * builder image. A failure is reported and returns `null`: a failed Docker access setup never
 * refuses a launch.
 */
async function writeBuildxDefinition(
  agentId: AgentId,
  deps: BuildxDefinitionDependencies,
): Promise<BuildxBuilderDefinition | null> {
  try {
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return null;
    const definition = await writeBuildxBuilderDefinition({
      paseoHome: await deps.resolvePaseoHome(),
      agentId,
      daemonSocket,
      env: deps.env,
    });
    deps.dockerBuilders.pullImageInBackground();
    return definition;
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the buildx builder definition for agent "${agentId}" could not be written (${describeError(error)}); opening with the legacy builder only`,
    );
    return null;
  }
}
```

(`env` was introduced in task 06 as `const env = deps.env ?? process.env`.) Update the file's header and `createDockerAccess` doc to mention the buildx definition. Import `DockerDaemonSocket` type (already imported as `createDockerDaemonSocket`; add `type DockerDaemonSocket`).

`src/index.server.ts`: replace the open hook body with:

```ts
    server.addHook("agent.open.before", async ({ request }, context) => {
      if (!isSupportedProvider(request)) return request;
      const docker = await dockerAccess.openAgent(agentIdFrom(request.agentId), context);
      return applyProfile(request, context, { docker });
    }),
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `pnpm test && pnpm run typecheck`
Expected: PASS. Any existing test that asserted `DOCKER_BUILDKIT: "0"` for a fully successful launch now expects the buildx variables (only the entrypoint test above did); tests that open agents with Docker access but no `docker` on `PATH` still see `DOCKER_BUILDKIT: "0"` and a warning. Typecheck names every remaining caller that passes `dockerDaemonProxySocket`; pass `docker` instead.

- [ ] **Step 6: Commit**

```bash
pnpm run format
git add src test
git commit -m "Give launches a per-agent buildx builder definition for BuildKit builds"
```
