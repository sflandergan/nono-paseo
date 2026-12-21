# Task 02 — Docker client configuration directory and Docker CLI plugin links

## Objective

Prepare each agent's Docker client configuration directory (recreated with mode `0700` at every
launch, removed when the agent is archived) holding `cli-plugins/docker-compose` and
`cli-plugins/docker-buildx` symlinks to the real paths of exactly the Docker CLI plugins the
host's Docker CLI reports, and return the directory with the linked real paths for the launch's
read-write and read-only grants.

## Files

- Create: `src/runtime-security/docker-access/docker-cli-plugins.ts`
- Create: `src/runtime-security/docker-access/docker-client-configuration.ts`
- Modify: `src/runtime-security/profile-application/directory-path.ts` (add one `DirectoryRole`)
- Create test: `test/runtime-security/docker-access/docker-cli-plugins.test.ts`
- Create test: `test/runtime-security/docker-access/docker-client-configuration.test.ts`

Both test files match the existing `pnpm test` glob
(`test/runtime-security/docker-access/*.test.ts`); no `package.json` change.

## Interfaces

- Consumes: `resolveDirectoryPath(directory, role)` and `DirectoryPath`
  (`profile-application/directory-path.ts`); `agentPathKeyFor(agentId)` (`agent-path-key.ts`);
  `unixSocketPath(value, role)` and `UnixSocketPath` (`unix-socket-path.ts`);
  `DockerDaemonSocket.available(): Promise<UnixSocketPath | null>` (`docker-daemon-socket.ts`);
  `DockerAccessLogger.warn(message)` (`docker-access-logger.ts`);
  `isJsonObject` (`strict-json.ts`); `describeError` (`error-description.ts`).
- Produces (Task 03 consumes exactly these exports; every other declaration in the two modules is
  module-private):

```ts
// docker-cli-plugins.ts
export const DOCKER_CLI_PLUGIN_NAMES = ["compose", "buildx"] as const;
export type DockerCliPluginName = (typeof DOCKER_CLI_PLUGIN_NAMES)[number];
export type DockerCliPluginPath = string & { readonly [brand]: "DockerCliPluginPath" };
export function dockerCliPluginPath(value: string): DockerCliPluginPath;
export interface DockerCliPlugin { readonly name: DockerCliPluginName; readonly path: DockerCliPluginPath }
export function discoverDockerCliPlugins(request: {
  readonly env: NodeJS.ProcessEnv;
  readonly daemonSocket: UnixSocketPath;
  readonly signal?: AbortSignal;
  readonly deadline: number;
}): Promise<readonly DockerCliPlugin[]>;

// docker-client-configuration.ts
export interface DockerClientConfigurationDirectory {
  readonly path: DirectoryPath;
  readonly dockerCliPluginPaths: readonly DockerCliPluginPath[];
}
export function setupDockerClientConfiguration(
  agentId: AgentId,
  deps: {
    readonly logger: DockerAccessLogger;
    readonly env: NodeJS.ProcessEnv;
    readonly daemonSocket: DockerDaemonSocket;
    readonly resolvePaseoHome: () => Promise<DirectoryPath>;
    readonly signal?: AbortSignal;
    readonly deadline: number;
  },
): Promise<DockerClientConfigurationDirectory | null>;
export function removeDockerClientConfigurationDirectory(paseoHome: DirectoryPath, agentId: AgentId): Promise<void>;
```

`setupDockerClientConfiguration` never rejects: a directory-creation failure warns and returns
`null`; a failed or incomplete plugin listing still returns the directory with fewer or no links
(warnings name the affected Docker CLI plugins). Host-side invariant: discovery spreads the host's
own environment and pins only `DOCKER_HOST`; it never adds a per-agent `DOCKER_CONFIG`.
Parsing the plugin listing is private to `docker-cli-plugins.ts` and is tested through
`discoverDockerCliPlugins` with a fake `docker` on `PATH`.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-cli-plugins.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { discoverDockerCliPlugins } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";

/** Selecting the compose and buildx Docker CLI plugins from the host CLI's plugin listing. */

/** Runs discovery against a fake host `docker` whose `docker info` prints `listing`. */
async function discoverFromListing(t: TestContext, listing: string) {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const bin = await mkdtemp(join(parent, "docker-cli-plugins-"));
  t.after(() => rm(bin, { recursive: true, force: true }));
  await writeFile(join(bin, "docker"), `#!/bin/sh\nprintf '%s' '${listing}'\n`, { mode: 0o755 });
  return discoverDockerCliPlugins({
    env: { PATH: bin } as NodeJS.ProcessEnv,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    deadline: hookDeadlineFrom(),
  });
}

test("a listing with compose and buildx selects exactly those two Docker CLI plugins and ignores scout", async (t) => {
  const listing = JSON.stringify([
    { Name: "scout", Path: "/usr/local/lib/docker/cli-plugins/docker-scout" },
    { Name: "buildx", Path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
    { Name: "compose", Path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
  ]);
  assert.deepEqual(await discoverFromListing(t, listing), [
    { name: "compose", path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
    { name: "buildx", path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
  ]);
});

test("a buildx entry reported with an error is not selected", async (t) => {
  const listing = JSON.stringify([
    { Name: "compose", Path: "/plugins/docker-compose" },
    { Name: "buildx", Path: "/plugins/docker-buildx", Err: "plugin exited with status 1" },
  ]);
  assert.deepEqual(await discoverFromListing(t, listing), [
    { name: "compose", path: "/plugins/docker-compose" },
  ]);
});

test("an empty listing selects no Docker CLI plugins", async (t) => {
  assert.deepEqual(await discoverFromListing(t, ""), []);
  assert.deepEqual(await discoverFromListing(t, "  "), []);
});

test("a host listing that is not JSON is rejected", async (t) => {
  await assert.rejects(discoverFromListing(t, "compose /plugins/docker-compose"), /not JSON/);
});

test("a plugin reported with a relative path is not selected", async (t) => {
  const listing = JSON.stringify([{ Name: "compose", Path: "docker-compose" }]);
  assert.deepEqual(await discoverFromListing(t, listing), []);
});
```

Create `test/runtime-security/docker-access/docker-client-configuration.test.ts`:

```ts
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  removeDockerClientConfigurationDirectory,
  setupDockerClientConfiguration,
} from "../../../src/runtime-security/docker-access/docker-client-configuration.ts";
import { unixSocketPath } from "../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";

/** Preparing, linking, and removing an agent's Docker client configuration directory. */

const AGENT_ID = agentIdFrom("agent-1");
const HOST_DOCKER_CONFIG = "/host/docker-config";

interface Fixture {
  readonly paseoHome: DirectoryPath;
  readonly bin: string;
  /** The plugin links the fake host Docker CLI reports; each links into `realPlugins`. */
  readonly hostPlugins: string;
  readonly realPlugins: string;
  /** A regular file standing in for the Docker daemon socket; kept short for the socket path limit. */
  readonly socketFile: string;
  readonly dockerLog: string;
  readonly warnings: string[];
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "docker-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  const realPlugins = join(root, "real-plugins");
  await mkdir(realPlugins);
  await writeFile(join(realPlugins, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(realPlugins, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
  const hostPlugins = join(root, "host-plugins");
  await mkdir(hostPlugins);
  await symlink(join(realPlugins, "docker-compose"), join(hostPlugins, "docker-compose"));
  await symlink(join(realPlugins, "docker-buildx"), join(hostPlugins, "docker-buildx"));
  const home = join(root, "home");
  await mkdir(home);
  const socketFile = join(root, "s");
  await writeFile(socketFile, "");
  const fixture: Fixture = {
    paseoHome: await resolveDirectoryPath(home, "Paseo home directory"),
    bin,
    hostPlugins,
    realPlugins,
    socketFile,
    dockerLog: join(root, "docker-invocation.log"),
    warnings: [],
  };
  await installDocker(fixture, listingScript(fixture, ["compose", "buildx"]));
  return fixture;
}

function listingScript(fixture: Fixture, names: readonly ("compose" | "buildx")[]): string {
  const entries = names.map(
    (name) => `{"Name":"${name}","Path":"${join(fixture.hostPlugins, `docker-${name}`)}"}`,
  );
  return [
    "#!/bin/sh",
    `printf 'DOCKER_HOST=%s\\nDOCKER_CONFIG=%s\\n' "$DOCKER_HOST" "$DOCKER_CONFIG" > "${fixture.dockerLog}"`,
    `printf '%s' '[${entries.join(",")}]'`,
    "",
  ].join("\n");
}

async function installDocker(fixture: Fixture, script: string): Promise<void> {
  await writeFile(join(fixture.bin, "docker"), script, { mode: 0o755 });
}

/** Sets up the agent's directory against the fixture; `overrides` replace the default dependencies. */
function setup(
  fixture: Fixture,
  overrides: Partial<Parameters<typeof setupDockerClientConfiguration>[1]> = {},
) {
  return setupDockerClientConfiguration(AGENT_ID, {
    logger: { warn: (message) => fixture.warnings.push(message) },
    env: { PATH: fixture.bin, DOCKER_CONFIG: HOST_DOCKER_CONFIG } as NodeJS.ProcessEnv,
    daemonSocket: {
      available: async () => unixSocketPath(fixture.socketFile, "Docker daemon socket"),
    },
    resolvePaseoHome: async () => fixture.paseoHome,
    deadline: hookDeadlineFrom(),
    ...overrides,
  });
}

function expectedDirectory(fixture: Fixture): string {
  return join(
    fixture.paseoHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(AGENT_ID),
    "docker-config",
  );
}

test("the prepared directory lies beside the agent's buildx directory under the Paseo home", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture);
  assert.equal(configuration?.path, expectedDirectory(fixture));
});

test("preparing the directory links compose and buildx to the real paths behind the host's plugin links", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture);
  assert.ok(configuration);
  assert.equal((await stat(configuration.path)).mode & 0o777, 0o700);
  const realCompose = await realpath(join(fixture.realPlugins, "docker-compose"));
  const realBuildx = await realpath(join(fixture.realPlugins, "docker-buildx"));
  assert.equal(
    await readlink(join(configuration.path, "cli-plugins", "docker-compose")),
    realCompose,
  );
  assert.equal(
    await readlink(join(configuration.path, "cli-plugins", "docker-buildx")),
    realBuildx,
  );
  assert.deepEqual(configuration.dockerCliPluginPaths, [realCompose, realBuildx]);
});

test("listing the host's Docker CLI plugins uses the host's own DOCKER_CONFIG and the real daemon socket", async (t) => {
  const fixture = await createFixture(t);
  await setup(fixture);
  assert.equal(
    await readFile(fixture.dockerLog, "utf8"),
    `DOCKER_HOST=unix://${await realpath(fixture.socketFile)}\nDOCKER_CONFIG=${HOST_DOCKER_CONFIG}\n`,
  );
});

test("preparing the directory again discards whatever the agent left in it", async (t) => {
  const fixture = await createFixture(t);
  const first = await setup(fixture);
  assert.ok(first);
  await writeFile(join(first.path, "agent-leftover"), "left behind");
  await setup(fixture);
  await assert.rejects(stat(join(first.path, "agent-leftover")), { code: "ENOENT" });
  assert.equal(
    await readlink(join(first.path, "cli-plugins", "docker-compose")),
    await realpath(join(fixture.realPlugins, "docker-compose")),
  );
});

test("a host listing without buildx creates no buildx link and warns naming buildx", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, listingScript(fixture, ["compose"]));
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await assert.rejects(stat(join(configuration.path, "cli-plugins", "docker-buildx")), {
    code: "ENOENT",
  });
  assert.deepEqual(configuration.dockerCliPluginPaths, [
    await realpath(join(fixture.realPlugins, "docker-compose")),
  ]);
  assert.ok(
    fixture.warnings.some(
      (message) => message.startsWith("nono-paseo:") && message.includes("buildx"),
    ),
    `expected a buildx warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a host listing that fails still creates the directory with no plugin links and warns naming compose and buildx", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\necho 'docker info unavailable' >&2\nexit 1\n");
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginPaths, []);
  assert.ok(
    fixture.warnings.some(
      (message) =>
        message.includes("compose") &&
        message.includes("buildx") &&
        message.includes("docker info unavailable"),
    ),
    `expected a listing warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a host listing that is not JSON leaves no plugin links", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\nprintf 'compose /plugins/docker-compose'\n");
  const configuration = await setup(fixture);
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginPaths, []);
  assert.ok(
    fixture.warnings.some((message) => message.startsWith("nono-paseo:")),
    `expected a warning: ${fixture.warnings.join("\n")}`,
  );
});

test("a host listing that outlasts the remaining time budget stops and leaves the directory created with no links", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\nPATH=/usr/bin:/bin\nexec sleep 10\n");
  const started = Date.now();
  const configuration = await setup(fixture, { deadline: Date.now() + 200 });
  assert.ok(Date.now() - started < 2000, "the timed-out listing should stop within about 2 s");
  assert.ok(configuration);
  await stat(configuration.path);
  assert.deepEqual(configuration.dockerCliPluginPaths, []);
});

test("no Docker client configuration is prepared when no Docker daemon socket is available", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setup(fixture, { daemonSocket: { available: async () => null } });
  assert.equal(configuration, null);
  await assert.rejects(stat(expectedDirectory(fixture)), { code: "ENOENT" });
});

test("a directory that cannot be created yields no Docker client configuration and a warning", async (t) => {
  const fixture = await createFixture(t);
  await writeFile(join(fixture.paseoHome, "nono-paseo"), "a file where a directory must go");
  const configuration = await setup(fixture);
  assert.equal(configuration, null);
  assert.ok(
    fixture.warnings.some((message) => message.startsWith("nono-paseo:")),
    `expected a warning: ${fixture.warnings.join("\n")}`,
  );
});

test("removing the Docker client configuration directory deletes it and tolerates one that is already gone", async (t) => {
  const fixture = await createFixture(t);
  await setup(fixture);
  await removeDockerClientConfigurationDirectory(fixture.paseoHome, AGENT_ID);
  await assert.rejects(stat(expectedDirectory(fixture)), { code: "ENOENT" });
  await removeDockerClientConfigurationDirectory(fixture.paseoHome, AGENT_ID);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-cli-plugins.test.ts test/runtime-security/docker-access/docker-client-configuration.test.ts`
Expected: FAIL — both modules are missing (`ERR_MODULE_NOT_FOUND` for
`docker-client-configuration.ts` / `docker-cli-plugins.ts`).

- [ ] **Step 3: Write the minimal implementation**

Create `src/runtime-security/docker-access/docker-cli-plugins.ts`:

```ts
import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { isJsonObject } from "./strict-json.ts";
import type { UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The host Docker CLI's Docker CLI plugins: listing them through `docker info`, selecting the
 * compose and buildx plugins, and validating their paths.
 */

declare const dockerCliPluginPathBrand: unique symbol;

/**
 * A Docker CLI plugin binary path as the host Docker CLI reported it.
 *
 * Only `dockerCliPluginPath` creates this value, from a host plugin listing or a resolved real
 * path.
 */
export type DockerCliPluginPath = string & {
  readonly [dockerCliPluginPathBrand]: "DockerCliPluginPath";
};

/** The Docker CLI plugins a launch exposes inside the sandbox, by the name the Docker CLI calls them. */
export const DOCKER_CLI_PLUGIN_NAMES = ["compose", "buildx"] as const;

/** One of the Docker CLI plugins a launch exposes inside the sandbox. */
export type DockerCliPluginName = (typeof DOCKER_CLI_PLUGIN_NAMES)[number];

/** A selected host Docker CLI plugin: its Docker CLI name and its reported path. */
export interface DockerCliPlugin {
  readonly name: DockerCliPluginName;
  /** The path the host Docker CLI reported; preparation resolves it to its real path before linking. */
  readonly path: DockerCliPluginPath;
}

/** What listing the host's Docker CLI plugins needs. */
interface DockerCliPluginDiscoveryRequest {
  /** The environment `docker` runs in; `PATH` locates it and it is otherwise the host's own. */
  readonly env: NodeJS.ProcessEnv;
  /** The real Docker daemon socket; `docker info` reads it from `DOCKER_HOST`. */
  readonly daemonSocket: UnixSocketPath;
  /** The opening's abort signal; aborting stops `docker info`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const DOCKER_INFO_TIMEOUT_MS = 15_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** Validates an absolute Docker CLI plugin path from a host plugin listing or a resolved real path. */
export function dockerCliPluginPath(value: string): DockerCliPluginPath {
  if (!isAbsolute(value)) {
    throw new Error(`The Docker CLI plugin path "${value}" is not an absolute path.`);
  }
  return value as DockerCliPluginPath;
}

/**
 * Lists the host Docker CLI's Docker CLI plugins by running the host's `docker` with the
 * daemon's environment as-is and only `DOCKER_HOST` pinned to the real daemon socket, as
 * `docker buildx create` already does. No per-agent `DOCKER_CONFIG` is ever added, so a
 * tampered plugin link in a Docker client configuration directory never executes here.
 *
 * Selects exactly the compose and buildx plugins in `DOCKER_CLI_PLUGIN_NAMES` order; entries for
 * other plugins, entries reported with an error, entries without an absolute path, and later
 * duplicates of a name are ignored, and an empty listing selects nothing. Rejects with docker's
 * own message when the listing fails, when the listing is not a JSON array, when the opening is
 * aborted, or when the deadline passes before it finishes.
 */
export async function discoverDockerCliPlugins(
  request: DockerCliPluginDiscoveryRequest,
): Promise<readonly DockerCliPlugin[]> {
  return parseDockerCliPluginListing(await runDockerInfo(request));
}

function parseDockerCliPluginListing(listing: string): readonly DockerCliPlugin[] {
  const trimmed = listing.trim();
  if (trimmed === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("the Docker CLI plugin listing is not JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("the Docker CLI plugin listing is not a JSON array");
  }
  const selected = new Map<DockerCliPluginName, DockerCliPlugin>();
  for (const entry of parsed) {
    const dockerCliPlugin = selectedDockerCliPluginFrom(entry);
    if (dockerCliPlugin !== null && !selected.has(dockerCliPlugin.name)) {
      selected.set(dockerCliPlugin.name, dockerCliPlugin);
    }
  }
  return DOCKER_CLI_PLUGIN_NAMES.flatMap((name) => {
    const dockerCliPlugin = selected.get(name);
    return dockerCliPlugin === undefined ? [] : [dockerCliPlugin];
  });
}

/** The selected Docker CLI plugin one listing entry names, or `null` when the entry is not usable. */
function selectedDockerCliPluginFrom(entry: unknown): DockerCliPlugin | null {
  if (!isJsonObject(entry)) return null;
  const name = entry["Name"];
  if (name !== "compose" && name !== "buildx") return null;
  const reportedError = entry["Err"];
  if (typeof reportedError === "string" && reportedError !== "") return null;
  const path = entry["Path"];
  if (typeof path !== "string" || path === "") return null;
  try {
    return { name, path: dockerCliPluginPath(path) };
  } catch {
    return null;
  }
}

function runDockerInfo(request: DockerCliPluginDiscoveryRequest): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "docker",
      ["info", "--format", "{{json .ClientInfo.Plugins}}"],
      {
        env: { ...request.env, DOCKER_HOST: `unix://${request.daemonSocket}` },
        encoding: "utf8",
        timeout: Math.max(1, Math.min(DOCKER_INFO_TIMEOUT_MS, request.deadline - Date.now())),
        maxBuffer: OUTPUT_LIMIT_BYTES,
        signal: request.signal,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        reject(new Error(stderr.trim() === "" ? error.message : stderr.trim()));
      },
    );
  });
}
```

Create `src/runtime-security/docker-access/docker-client-configuration.ts`:

```ts
import { mkdir, realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import {
  resolveDirectoryPath,
  type DirectoryPath,
} from "../profile-application/directory-path.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import type { DockerDaemonSocket } from "./docker-daemon-socket.ts";
import {
  discoverDockerCliPlugins,
  dockerCliPluginPath,
  DOCKER_CLI_PLUGIN_NAMES,
  type DockerCliPlugin,
  type DockerCliPluginName,
  type DockerCliPluginPath,
} from "./docker-cli-plugins.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The per-agent Docker client configuration directory: preparing it for a launch, linking the
 * host's compose and buildx Docker CLI plugins into it, and removing it on archive.
 */

/** A Docker client configuration directory prepared for one launch. */
export interface DockerClientConfigurationDirectory {
  /** The directory, which the launch grants read-write and names as `DOCKER_CONFIG`. */
  readonly path: DirectoryPath;
  /**
   * The real paths of the Docker CLI plugins linked into the directory, in
   * `DOCKER_CLI_PLUGIN_NAMES` order with duplicates removed; the launch grants each read-only.
   */
  readonly dockerCliPluginPaths: readonly DockerCliPluginPath[];
}

/** What setting up an agent's Docker client configuration directory needs from the plugin process. */
interface DockerClientConfigurationDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /**
   * The environment host `docker` runs in; `PATH` locates it. It stays the host's own
   * environment: preparation never adds a per-agent `DOCKER_CONFIG`.
   */
  readonly env: NodeJS.ProcessEnv;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** Resolves the canonical Paseo home directory. */
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  /** The opening's abort signal; aborting stops host `docker info`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

const DIRECTORY_MODE = 0o700;

/**
 * Sets up the agent's Docker client configuration directory against the real Docker daemon
 * socket. The directory is deleted first, which also discards anything the sandboxed agent wrote
 * there (for example a sandboxed `docker login`), and recreated with mode `0700`. Each Docker CLI
 * plugin the host CLI reports for compose and buildx is resolved to its real path and linked as
 * `cli-plugins/docker-<name>`; one that is missing, reported with an error, or cannot be linked
 * is skipped with a warning naming it, and a failed listing leaves the directory with no links.
 * A failure to create the directory is reported and returns `null`. It never rejects, so a
 * failed setup never refuses a launch.
 */
export async function setupDockerClientConfiguration(
  agentId: AgentId,
  deps: DockerClientConfigurationDependencies,
): Promise<DockerClientConfigurationDirectory | null> {
  try {
    const availableSocket = await deps.daemonSocket.available();
    if (availableSocket === null) return null;
    const daemonSocket = unixSocketPath(await realpath(availableSocket), "Docker daemon socket");
    const path = await recreateDirectory(await deps.resolvePaseoHome(), agentId);
    const dockerCliPluginPaths = await linkDockerCliPlugins(path, agentId, daemonSocket, deps);
    return { path, dockerCliPluginPaths };
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the Docker client configuration directory for agent "${agentId}" could not be prepared (${describeError(error)}); opening without DOCKER_CONFIG`,
    );
    return null;
  }
}

/** Deletes the agent's Docker client configuration directory; one that is already gone is not an error. */
export async function removeDockerClientConfigurationDirectory(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): Promise<void> {
  await rm(dockerClientConfigurationDirectoryFor(paseoHome, agentId), {
    recursive: true,
    force: true,
  });
}

/** The agent's Docker client configuration directory under the Paseo home, beside its buildx directory. */
function dockerClientConfigurationDirectoryFor(paseoHome: DirectoryPath, agentId: AgentId): string {
  return join(paseoHome, "nono-paseo", "docker", "agents", agentPathKeyFor(agentId), "docker-config");
}

async function recreateDirectory(paseoHome: DirectoryPath, agentId: AgentId): Promise<DirectoryPath> {
  const directory = dockerClientConfigurationDirectoryFor(paseoHome, agentId);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  return resolveDirectoryPath(directory, "Docker client configuration directory");
}

async function linkDockerCliPlugins(
  directory: DirectoryPath,
  agentId: AgentId,
  daemonSocket: UnixSocketPath,
  deps: DockerClientConfigurationDependencies,
): Promise<readonly DockerCliPluginPath[]> {
  let discovered: readonly DockerCliPlugin[];
  try {
    discovered = await discoverDockerCliPlugins({
      env: deps.env,
      daemonSocket,
      signal: deps.signal,
      deadline: deps.deadline,
    });
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the host's compose and buildx Docker CLI plugins for agent "${agentId}" could not be listed (${describeError(error)}); docker compose and docker buildx stay unavailable in this opening`,
    );
    return [];
  }
  const linkedPaths: DockerCliPluginPath[] = [];
  for (const name of DOCKER_CLI_PLUGIN_NAMES) {
    const dockerCliPlugin = discovered.find((candidate) => candidate.name === name);
    if (dockerCliPlugin === undefined) {
      warnDockerCliPluginNotLinked(deps.logger, agentId, name, "the host Docker CLI did not report it");
      continue;
    }
    try {
      const realPath = dockerCliPluginPath(await realpath(dockerCliPlugin.path));
      await mkdir(join(directory, "cli-plugins"), { recursive: true, mode: DIRECTORY_MODE });
      await symlink(realPath, join(directory, "cli-plugins", `docker-${name}`));
      if (!linkedPaths.includes(realPath)) linkedPaths.push(realPath);
    } catch (error) {
      warnDockerCliPluginNotLinked(deps.logger, agentId, name, describeError(error));
    }
  }
  return linkedPaths;
}

function warnDockerCliPluginNotLinked(
  logger: DockerAccessLogger,
  agentId: AgentId,
  name: DockerCliPluginName,
  cause: string,
): void {
  logger.warn(
    `nono-paseo: the host's ${name} Docker CLI plugin could not be linked for agent "${agentId}" (${cause}); docker ${name} stays unavailable in this opening`,
  );
}
```

In `src/runtime-security/profile-application/directory-path.ts`, add
`"Docker client configuration directory"` to the `DirectoryRole` union, after
`"buildx directory"`:

```ts
  | "buildx directory"
  | "Docker client configuration directory"
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test test/runtime-security/docker-access/docker-cli-plugins.test.ts test/runtime-security/docker-access/docker-client-configuration.test.ts`
Expected: PASS (all tests in both files).

Then run: `pnpm run format` and `pnpm run typecheck`
Expected: both succeed.

Run: `pnpm test`
Expected: PASS (full unit suite; the new files are inside the existing test globs).

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/docker-access/docker-cli-plugins.ts src/runtime-security/docker-access/docker-client-configuration.ts src/runtime-security/profile-application/directory-path.ts test/runtime-security/docker-access/docker-cli-plugins.test.ts test/runtime-security/docker-access/docker-client-configuration.test.ts
git commit -m "Prepare the per-agent Docker client configuration directory with plugin links (#36, #38)"
```
