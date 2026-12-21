# Task 02 — Docker client configuration directory and Docker CLI plugin links

## Objective

Prepare each agent's Docker client configuration directory (recreated with mode `0700` at every
launch, removed on demand) holding `cli-plugins/docker-compose` and `cli-plugins/docker-buildx`
symlinks to the real paths of exactly the plugins the host's Docker CLI reports, and return the
linked real paths for read-only launch grants.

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
- Produces (Task 03 consumes these exact signatures):

```ts
// docker-cli-plugins.ts
export const DOCKER_CLI_PLUGIN_NAMES = ["compose", "buildx"] as const;
export type DockerCliPluginName = (typeof DOCKER_CLI_PLUGIN_NAMES)[number];
export type DockerCliPluginPath = string & { readonly [brand]: "DockerCliPluginPath" };
export function dockerCliPluginPath(value: string): DockerCliPluginPath;
export interface DockerCliPlugin { readonly name: DockerCliPluginName; readonly path: DockerCliPluginPath }
export interface DockerCliPluginDiscoveryRequest {
  readonly env: NodeJS.ProcessEnv;
  readonly daemonSocket: UnixSocketPath;
  readonly signal?: AbortSignal;
  readonly deadline: number;
}
export function parseDockerCliPluginListing(output: string): readonly DockerCliPlugin[];
export function discoverDockerCliPlugins(request: DockerCliPluginDiscoveryRequest): Promise<readonly DockerCliPlugin[]>;

// docker-client-configuration.ts
export type DockerClientConfigurationDirectoryPath = string & { readonly [brand]: "DockerClientConfigurationDirectoryPath" };
export interface DockerClientConfiguration {
  readonly directory: DirectoryPath;
  readonly pluginPaths: readonly DockerCliPluginPath[];
}
export function dockerClientConfigurationDirectoryFor(paseoHome: DirectoryPath, agentId: AgentId): DockerClientConfigurationDirectoryPath;
export function createDockerClientConfiguration(request: DockerClientConfigurationRequest): Promise<DockerClientConfiguration>;
export function setupDockerClientConfiguration(agentId: AgentId, deps: DockerClientConfigurationDependencies): Promise<DockerClientConfiguration | null>;
export function removeDockerClientConfigurationDirectory(paseoHome: DirectoryPath, agentId: AgentId): Promise<void>;
```

`setupDockerClientConfiguration` never rejects: a directory-creation failure warns and returns
`null`; a failed or incomplete plugin listing still returns the directory with fewer or no links
(warnings name the affected plugins). `createDockerClientConfiguration` rejects only when the
directory itself cannot be created or resolved. Host-side invariant: discovery spreads the
host's own environment and pins only `DOCKER_HOST`; it never adds a per-agent `DOCKER_CONFIG`.

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/docker-access/docker-cli-plugins.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { parseDockerCliPluginListing } from "../../../src/runtime-security/docker-access/docker-cli-plugins.ts";

/** Selecting the compose and buildx Docker CLI plugins from the host CLI's plugin listing. */

test("a listing with compose and buildx selects exactly those two Docker CLI plugins and ignores scout", () => {
  const listing = JSON.stringify([
    { Name: "scout", Path: "/usr/local/lib/docker/cli-plugins/docker-scout" },
    { Name: "buildx", Path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
    { Name: "compose", Path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
  ]);
  assert.deepEqual(parseDockerCliPluginListing(listing), [
    { name: "compose", path: "/usr/local/lib/docker/cli-plugins/docker-compose" },
    { name: "buildx", path: "/usr/local/lib/docker/cli-plugins/docker-buildx" },
  ]);
});

test("a buildx entry reported with an error is not selected", () => {
  const listing = JSON.stringify([
    { Name: "compose", Path: "/plugins/docker-compose" },
    { Name: "buildx", Path: "/plugins/docker-buildx", Err: "plugin exited with status 1" },
  ]);
  assert.deepEqual(parseDockerCliPluginListing(listing), [
    { name: "compose", path: "/plugins/docker-compose" },
  ]);
});

test("empty listing output selects no Docker CLI plugins", () => {
  assert.deepEqual(parseDockerCliPluginListing(""), []);
  assert.deepEqual(parseDockerCliPluginListing("  \n"), []);
});

test("listing output that is not JSON fails to parse", () => {
  assert.throws(() => parseDockerCliPluginListing("compose /plugins/docker-compose"), /not JSON/);
});

test("a plugin reported with a relative path is not selected", () => {
  const listing = JSON.stringify([{ Name: "compose", Path: "docker-compose" }]);
  assert.deepEqual(parseDockerCliPluginListing(listing), []);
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
  createDockerClientConfiguration,
  dockerClientConfigurationDirectoryFor,
  removeDockerClientConfigurationDirectory,
  setupDockerClientConfiguration,
  type DockerClientConfigurationRequest,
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
  const fixture: Fixture = {
    paseoHome: await resolveDirectoryPath(home, "Paseo home directory"),
    bin,
    hostPlugins,
    realPlugins,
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

function request(
  fixture: Fixture,
  overrides: Partial<DockerClientConfigurationRequest> = {},
): DockerClientConfigurationRequest {
  return {
    paseoHome: fixture.paseoHome,
    agentId: AGENT_ID,
    daemonSocket: unixSocketPath("/var/run/docker.sock", "Docker daemon socket"),
    env: { PATH: fixture.bin, DOCKER_CONFIG: HOST_DOCKER_CONFIG } as NodeJS.ProcessEnv,
    logger: { warn: (message) => fixture.warnings.push(message) },
    deadline: hookDeadlineFrom(),
    ...overrides,
  };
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

test("the Docker client configuration directory lies beside the agent's buildx directory under the Paseo home", async (t) => {
  const fixture = await createFixture(t);
  assert.equal(dockerClientConfigurationDirectoryFor(fixture.paseoHome, AGENT_ID), expectedDirectory(fixture));
});

test("preparing the directory links compose and buildx to the real paths behind the host's plugin links", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await createDockerClientConfiguration(request(fixture));
  const directory = expectedDirectory(fixture);
  assert.equal(configuration.directory, directory);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  const realCompose = await realpath(join(fixture.realPlugins, "docker-compose"));
  const realBuildx = await realpath(join(fixture.realPlugins, "docker-buildx"));
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-compose")), realCompose);
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-buildx")), realBuildx);
  assert.deepEqual(configuration.pluginPaths, [realCompose, realBuildx]);
});

test("listing the host's Docker CLI plugins uses the host's own DOCKER_CONFIG and the real daemon socket", async (t) => {
  const fixture = await createFixture(t);
  await createDockerClientConfiguration(request(fixture));
  assert.equal(
    await readFile(fixture.dockerLog, "utf8"),
    `DOCKER_HOST=unix:///var/run/docker.sock\nDOCKER_CONFIG=${HOST_DOCKER_CONFIG}\n`,
  );
});

test("preparing the directory again discards whatever the agent left in it", async (t) => {
  const fixture = await createFixture(t);
  const first = await createDockerClientConfiguration(request(fixture));
  await writeFile(join(first.directory, "agent-leftover"), "left behind");
  await createDockerClientConfiguration(request(fixture));
  await assert.rejects(stat(join(first.directory, "agent-leftover")), { code: "ENOENT" });
  assert.equal(
    await readlink(join(first.directory, "cli-plugins", "docker-compose")),
    await realpath(join(fixture.realPlugins, "docker-compose")),
  );
});

test("a host listing without buildx creates no buildx link and warns naming buildx", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, listingScript(fixture, ["compose"]));
  const configuration = await createDockerClientConfiguration(request(fixture));
  await assert.rejects(stat(join(configuration.directory, "cli-plugins", "docker-buildx")), {
    code: "ENOENT",
  });
  assert.deepEqual(configuration.pluginPaths, [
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
  const configuration = await createDockerClientConfiguration(request(fixture));
  await stat(configuration.directory);
  assert.deepEqual(configuration.pluginPaths, []);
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

test("a host listing that outlasts the remaining time budget stops and leaves the directory created with no links", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture, "#!/bin/sh\nsleep 10\n");
  const started = Date.now();
  const configuration = await createDockerClientConfiguration(
    request(fixture, { deadline: Date.now() + 200 }),
  );
  assert.ok(Date.now() - started < 2000, "the timed-out listing should stop within about 2 s");
  await stat(configuration.directory);
  assert.deepEqual(configuration.pluginPaths, []);
});

test("setup prepares no Docker client configuration when no Docker daemon socket is available", async (t) => {
  const fixture = await createFixture(t);
  const configuration = await setupDockerClientConfiguration(AGENT_ID, {
    logger: { warn: (message) => fixture.warnings.push(message) },
    env: { PATH: fixture.bin } as NodeJS.ProcessEnv,
    daemonSocket: { available: async () => null },
    resolvePaseoHome: async () => fixture.paseoHome,
    deadline: hookDeadlineFrom(),
  });
  assert.equal(configuration, null);
  await assert.rejects(stat(dockerClientConfigurationDirectoryFor(fixture.paseoHome, AGENT_ID)), {
    code: "ENOENT",
  });
});

test("setup prepares the directory through the daemon socket check", async (t) => {
  const fixture = await createFixture(t);
  const socketFile = join(fixture.bin, "docker.sock");
  await writeFile(socketFile, "");
  const socketPath = unixSocketPath(socketFile, "Docker daemon socket");
  const configuration = await setupDockerClientConfiguration(AGENT_ID, {
    logger: { warn: (message) => fixture.warnings.push(message) },
    env: { PATH: fixture.bin, DOCKER_CONFIG: HOST_DOCKER_CONFIG } as NodeJS.ProcessEnv,
    daemonSocket: { available: async () => socketPath },
    resolvePaseoHome: async () => fixture.paseoHome,
    deadline: hookDeadlineFrom(),
  });
  assert.ok(configuration);
  await stat(configuration.directory);
  assert.match(await readFile(fixture.dockerLog, "utf8"), /DOCKER_HOST=unix:\/\//);
});

test("removing the Docker client configuration directory deletes it and tolerates one that is already gone", async (t) => {
  const fixture = await createFixture(t);
  await createDockerClientConfiguration(request(fixture));
  await removeDockerClientConfigurationDirectory(fixture.paseoHome, AGENT_ID);
  await assert.rejects(stat(dockerClientConfigurationDirectoryFor(fixture.paseoHome, AGENT_ID)), {
    code: "ENOENT",
  });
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
export interface DockerCliPluginDiscoveryRequest {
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
 * Parses `docker info`'s JSON plugin listing, selecting exactly the compose and buildx
 * Docker CLI plugins in `DOCKER_CLI_PLUGIN_NAMES` order. Entries for other plugins, entries
 * reported with an error, entries without an absolute path, and later duplicates of a name are
 * ignored. Empty output selects nothing. Throws when the output is not a JSON array.
 */
export function parseDockerCliPluginListing(output: string): readonly DockerCliPlugin[] {
  const trimmed = output.trim();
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
    const plugin = selectedPluginFrom(entry);
    if (plugin !== null && !selected.has(plugin.name)) selected.set(plugin.name, plugin);
  }
  return DOCKER_CLI_PLUGIN_NAMES.flatMap((name) => {
    const plugin = selected.get(name);
    return plugin === undefined ? [] : [plugin];
  });
}

/**
 * Lists the host Docker CLI's Docker CLI plugins by running the host's `docker` with the
 * daemon's environment as-is and only `DOCKER_HOST` pinned to the real daemon socket, as
 * `docker buildx create` already does. No per-agent `DOCKER_CONFIG` is ever added, so a
 * tampered plugin link in a Docker client configuration directory never executes here.
 * Rejects with docker's own message when the listing fails, when the opening is aborted, or
 * when the deadline passes before it finishes.
 */
export async function discoverDockerCliPlugins(
  request: DockerCliPluginDiscoveryRequest,
): Promise<readonly DockerCliPlugin[]> {
  return parseDockerCliPluginListing(await runDockerInfo(request));
}

/** The selected plugin one listing entry names, or `null` when the entry is not usable. */
function selectedPluginFrom(entry: unknown): DockerCliPlugin | null {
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

declare const dockerClientConfigurationDirectoryPathBrand: unique symbol;

/**
 * An agent's Docker client configuration directory location under the Paseo home.
 *
 * The directory may not exist yet: preparing it creates it and removal deletes it. Only
 * `dockerClientConfigurationDirectoryFor` creates this value.
 */
export type DockerClientConfigurationDirectoryPath = string & {
  readonly [dockerClientConfigurationDirectoryPathBrand]: "DockerClientConfigurationDirectoryPath";
};

/** A Docker client configuration directory prepared for one launch. */
export interface DockerClientConfiguration {
  /** The directory, which the launch grants read-write and names as `DOCKER_CONFIG`. */
  readonly directory: DirectoryPath;
  /**
   * The real paths of the Docker CLI plugins linked into the directory, in
   * `DOCKER_CLI_PLUGIN_NAMES` order with duplicates removed; the launch grants each read-only.
   */
  readonly pluginPaths: readonly DockerCliPluginPath[];
}

/** What preparing an agent's Docker client configuration directory needs. */
export interface DockerClientConfigurationRequest {
  readonly paseoHome: DirectoryPath;
  readonly agentId: AgentId;
  /** The real Docker daemon socket; host `docker info` reads it from `DOCKER_HOST`. */
  readonly daemonSocket: UnixSocketPath;
  /**
   * The environment host `docker` runs in; `PATH` locates it. It stays the host's own
   * environment: preparation never adds a per-agent `DOCKER_CONFIG`.
   */
  readonly env: NodeJS.ProcessEnv;
  /** Receives warnings about skipped Docker CLI plugin links; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The opening's abort signal; aborting stops host `docker info`. */
  readonly signal?: AbortSignal;
  /** The time by which the launch must be ready, in epoch milliseconds. */
  readonly deadline: number;
}

/** What setting up an agent's Docker client configuration directory needs from the plugin process. */
export interface DockerClientConfigurationDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The environment host `docker` runs in; `PATH` locates it. */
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
 * socket. A failure to create the directory is reported and returns `null`; a failed plugin
 * listing still returns the directory with no links. It never rejects, so a failed setup never
 * refuses a launch.
 */
export async function setupDockerClientConfiguration(
  agentId: AgentId,
  deps: DockerClientConfigurationDependencies,
): Promise<DockerClientConfiguration | null> {
  try {
    const availableSocket = await deps.daemonSocket.available();
    if (availableSocket === null) return null;
    const daemonSocket = unixSocketPath(await realpath(availableSocket), "Docker daemon socket");
    return await createDockerClientConfiguration({
      paseoHome: await deps.resolvePaseoHome(),
      agentId,
      daemonSocket,
      env: deps.env,
      logger: deps.logger,
      signal: deps.signal,
      deadline: deps.deadline,
    });
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the Docker client configuration directory for agent "${agentId}" could not be prepared (${describeError(error)}); opening without DOCKER_CONFIG`,
    );
    return null;
  }
}

/** The agent's Docker client configuration directory under the Paseo home, beside its buildx directory. */
export function dockerClientConfigurationDirectoryFor(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): DockerClientConfigurationDirectoryPath {
  return join(
    paseoHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(agentId),
    "docker-config",
  ) as DockerClientConfigurationDirectoryPath;
}

/**
 * Creates the agent's Docker client configuration directory on the host. The directory is
 * deleted first, which also discards anything the sandboxed agent wrote there (for example a
 * sandboxed `docker login`), and recreated with mode `0700`. Each Docker CLI plugin the host
 * CLI reports for compose and buildx is resolved to its real path and linked as
 * `cli-plugins/docker-<name>`; a plugin that is missing, reported with an error, or cannot be
 * linked is skipped with a warning naming it. Rejects only when the directory itself cannot be
 * created or resolved.
 */
export async function createDockerClientConfiguration(
  request: DockerClientConfigurationRequest,
): Promise<DockerClientConfiguration> {
  const directory = dockerClientConfigurationDirectoryFor(request.paseoHome, request.agentId);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  const resolvedDirectory = await resolveDirectoryPath(
    directory,
    "Docker client configuration directory",
  );
  const pluginPaths = await linkDockerCliPlugins(request, resolvedDirectory);
  return { directory: resolvedDirectory, pluginPaths };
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

async function linkDockerCliPlugins(
  request: DockerClientConfigurationRequest,
  directory: DirectoryPath,
): Promise<readonly DockerCliPluginPath[]> {
  let discovered: readonly DockerCliPlugin[];
  try {
    discovered = await discoverDockerCliPlugins({
      env: request.env,
      daemonSocket: request.daemonSocket,
      signal: request.signal,
      deadline: request.deadline,
    });
  } catch (error) {
    request.logger.warn(
      `nono-paseo: the host's compose and buildx Docker CLI plugins for agent "${request.agentId}" could not be listed (${describeError(error)}); docker compose and docker buildx stay unavailable in this opening`,
    );
    return [];
  }
  const pluginPaths: DockerCliPluginPath[] = [];
  for (const name of DOCKER_CLI_PLUGIN_NAMES) {
    const plugin = discovered.find((candidate) => candidate.name === name);
    if (plugin === undefined) {
      warnPluginNotLinked(request, name, "the host Docker CLI did not report it");
      continue;
    }
    try {
      const realPath = dockerCliPluginPath(await realpath(plugin.path));
      await mkdir(join(directory, "cli-plugins"), { recursive: true, mode: DIRECTORY_MODE });
      await symlink(realPath, join(directory, "cli-plugins", `docker-${name}`));
      if (!pluginPaths.includes(realPath)) pluginPaths.push(realPath);
    } catch (error) {
      warnPluginNotLinked(request, name, describeError(error));
    }
  }
  return pluginPaths;
}

function warnPluginNotLinked(
  request: DockerClientConfigurationRequest,
  name: DockerCliPluginName,
  cause: string,
): void {
  request.logger.warn(
    `nono-paseo: the host's ${name} Docker CLI plugin could not be linked for agent "${request.agentId}" (${cause}); docker ${name} stays unavailable in this opening`,
  );
}
```

In `src/runtime-security/profile-application/directory-path.ts`, add
`"Docker client configuration directory"` to the `DirectoryRole` union, after
`"buildx directory"` (line 27):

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
