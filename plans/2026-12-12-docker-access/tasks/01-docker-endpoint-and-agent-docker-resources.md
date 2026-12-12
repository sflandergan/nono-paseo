# 01 — Resolve the Docker daemon endpoint and record agent Docker resources

**Objective:** The upstream daemon socket resolution (with a reason when Docker access is unavailable) and the per-agent record of Docker resources (containers and networks by full ID, volumes by name, exec IDs in memory, atomic writes that never crash the Paseo daemon) exist and are tested.

**Branch:** `feature/14-docker-access` (already checked out; never commit to `main`).

**Files:**
- Create: `src/runtime-security/container-access/docker-endpoint.ts`
- Create: `src/runtime-security/container-access/agent-docker-resources.ts`
- Create: `test/runtime-security/container-access/docker-endpoint.test.ts`
- Create: `test/runtime-security/container-access/agent-docker-resources.test.ts`
- Modify: `package.json:9` (`test` script gains the container-access glob)

**Interfaces:**
- Produces `[docker-endpoint.ts]`:
  - `DEFAULT_DOCKER_SOCKET_PATH = "/var/run/docker.sock"` — the daemon's standard socket, used when `DOCKER_HOST` is unset or empty.
  - `type DockerEndpoint = { available: true; socketPath: string } | { available: false; reason: string }`.
  - `dockerEndpointFromEnvironment(env: NodeJS.ProcessEnv): DockerEndpoint` — parsing only, no filesystem access.
  - `resolveDockerEndpoint(env?: NodeJS.ProcessEnv): Promise<DockerEndpoint>` — parse, then `stat` (follows symlinks); available only when the path exists and is a socket. Never throws.
- Produces `[agent-docker-resources.ts]`:
  - `shortAgentHash(agentId: string): string` — first 16 hex characters of SHA-256(agentId).
  - `interface AgentDockerResources` — `agentId`, `hasContainer(id)`, `hasNetwork(id)`, `hasVolume(name)`, `containerOfExec(execId)`, `addExec(execId, containerId)`, `addContainer(id)`, `addNetwork(id)`, `addVolume(name)`, `removeContainer(id)`, `removeNetwork(id)`, `removeVolume(name)`, `nextAnonymousVolumeName()`, `containers()`, `networks()`, `volumes()`. Containers and networks are full IDs only. `add*`/`remove*` return promises that always resolve.
  - `interface AgentDockerResourceStore { load(agentId): Promise<AgentDockerResources>; listAgentIds(): Promise<string[]>; delete(agentId): Promise<void> }` and `createAgentDockerResourceStore(directory: string, onWarning?: (message: string) => void): AgentDockerResourceStore`.
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing endpoint tests**

Create `test/runtime-security/container-access/docker-endpoint.test.ts`:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_DOCKER_SOCKET_PATH,
  dockerEndpointFromEnvironment,
  resolveDockerEndpoint,
} from "../../../src/runtime-security/container-access/docker-endpoint.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

async function createSocketFixture(): Promise<{
  readonly directory: string;
  readonly socketPath: string;
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const directory = await mkdtemp(join(fixtureParent, "docker-endpoint-"));
  const socketPath = join(directory, "docker.sock");
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    directory,
    socketPath,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("an unset Docker host uses the default daemon socket", () => {
  assert.deepEqual(dockerEndpointFromEnvironment({}), {
    available: true,
    socketPath: DEFAULT_DOCKER_SOCKET_PATH,
  });
  assert.deepEqual(dockerEndpointFromEnvironment({ DOCKER_HOST: "" }), {
    available: true,
    socketPath: DEFAULT_DOCKER_SOCKET_PATH,
  });
});

test("a unix Docker host names its socket", () => {
  assert.deepEqual(dockerEndpointFromEnvironment({ DOCKER_HOST: "unix:///run/user/docker.sock" }), {
    available: true,
    socketPath: "/run/user/docker.sock",
  });
});

test("a tcp Docker host leaves Docker access unavailable and says why", () => {
  const endpoint = dockerEndpointFromEnvironment({ DOCKER_HOST: "tcp://127.0.0.1:2375" });
  assert.equal(endpoint.available, false);
  assert.match(endpoint.available ? "" : endpoint.reason, /tcp:\/\/.*only a local unix socket/);
});

test("an ssh Docker host leaves Docker access unavailable", () => {
  const endpoint = dockerEndpointFromEnvironment({ DOCKER_HOST: "ssh://user@host" });
  assert.equal(endpoint.available, false);
});

test("a relative unix Docker host leaves Docker access unavailable", () => {
  assert.equal(dockerEndpointFromEnvironment({ DOCKER_HOST: "unix://relative.sock" }).available, false);
  assert.equal(dockerEndpointFromEnvironment({ DOCKER_HOST: "unix://" }).available, false);
});

test("an existing daemon socket is available", async () => {
  const fixture = await createSocketFixture();
  try {
    assert.deepEqual(await resolveDockerEndpoint({ DOCKER_HOST: `unix://${fixture.socketPath}` }), {
      available: true,
      socketPath: fixture.socketPath,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon socket is unavailable", async () => {
  const fixture = await createSocketFixture();
  try {
    const endpoint = await resolveDockerEndpoint({
      DOCKER_HOST: `unix://${join(fixture.directory, "absent.sock")}`,
    });
    assert.equal(endpoint.available, false);
    assert.match(endpoint.available ? "" : endpoint.reason, /absent\.sock/);
  } finally {
    await fixture.cleanup();
  }
});

test("a regular file at the daemon socket path is unavailable", async () => {
  const fixture = await createSocketFixture();
  const regularFile = join(fixture.directory, "not-a-socket");
  try {
    await writeFile(regularFile, "plain file");
    const endpoint = await resolveDockerEndpoint({ DOCKER_HOST: `unix://${regularFile}` });
    assert.equal(endpoint.available, false);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Run the endpoint tests to verify they fail**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts`
Expected: FAIL with `Cannot find module .../docker-endpoint.ts`.

- [ ] **Step 3: Write the endpoint implementation**

Create `src/runtime-security/container-access/docker-endpoint.ts`:

```ts
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

/** The Docker daemon's standard socket, used when `DOCKER_HOST` is unset or empty. */
export const DEFAULT_DOCKER_SOCKET_PATH = "/var/run/docker.sock";

const UNIX_SCHEME = "unix://";

/** Where the upstream daemon socket is, or why Docker access is unavailable. */
export type DockerEndpoint =
  | { readonly available: true; readonly socketPath: string }
  | { readonly available: false; readonly reason: string };

/**
 * Reads the daemon socket path from `DOCKER_HOST` without touching the filesystem.
 *
 * Unset or empty uses the default socket and `unix://<absolute path>` names a socket. Any other
 * value — tcp or ssh (including Docker-in-Docker over TCP), npipe, or a relative path — leaves
 * Docker access unavailable, with a reason naming the value's scheme for the launch log.
 */
export function dockerEndpointFromEnvironment(env: NodeJS.ProcessEnv): DockerEndpoint {
  const dockerHost = env["DOCKER_HOST"];
  if (dockerHost === undefined || dockerHost === "") {
    return { available: true, socketPath: DEFAULT_DOCKER_SOCKET_PATH };
  }
  if (!dockerHost.startsWith(UNIX_SCHEME)) {
    return {
      available: false,
      reason: `DOCKER_HOST uses ${schemeOf(dockerHost)}; Docker access supports only a local unix socket`,
    };
  }
  const socketPath = dockerHost.slice(UNIX_SCHEME.length);
  return isAbsolute(socketPath)
    ? { available: true, socketPath }
    : { available: false, reason: "DOCKER_HOST names a relative unix socket path" };
}

/**
 * Resolves the upstream daemon socket, following symbolic links so Docker Desktop's
 * `/var/run/docker.sock` link resolves. Never throws: a missing daemon must never refuse a launch,
 * so every failure becomes an unavailable endpoint with a reason.
 */
export async function resolveDockerEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): Promise<DockerEndpoint> {
  const endpoint = dockerEndpointFromEnvironment(env);
  if (!endpoint.available) {
    return endpoint;
  }
  try {
    const entry = await stat(endpoint.socketPath);
    return entry.isSocket()
      ? endpoint
      : { available: false, reason: `${endpoint.socketPath} is not a socket` };
  } catch {
    return { available: false, reason: `no Docker daemon socket at ${endpoint.socketPath}` };
  }
}

function schemeOf(value: string): string {
  const separator = value.indexOf("://");
  return separator === -1 ? "no scheme" : value.slice(0, separator + 3);
}
```

- [ ] **Step 4: Run the endpoint tests to verify they pass**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Write the failing record tests**

Create `test/runtime-security/container-access/agent-docker-resources.test.ts`:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createAgentDockerResourceStore,
  shortAgentHash,
} from "../../../src/runtime-security/container-access/agent-docker-resources.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const CONTAINER_ID = "a".repeat(64);
const NETWORK_ID = "b".repeat(64);

async function createRecordDirectory(): Promise<{
  readonly directory: string;
  readonly warnings: string[];
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "agent-docker-resources-"));
  return {
    directory: join(root, "records"),
    warnings: [],
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("recorded containers networks and volumes are remembered after a restart", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    await resources.addNetwork(NETWORK_ID);
    await resources.addVolume("agent-data");

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
    assert.deepEqual(reloaded.volumes(), ["agent-data"]);
    assert.equal(reloaded.hasContainer(CONTAINER_ID), true);
    assert.equal(reloaded.hasNetwork(NETWORK_ID), true);
    assert.equal(reloaded.hasVolume("agent-data"), true);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent with no record has no Docker resources", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-new");
    assert.equal(resources.hasContainer(CONTAINER_ID), false);
    assert.equal(resources.hasNetwork(NETWORK_ID), false);
    assert.equal(resources.hasVolume("agent-data"), false);
    assert.deepEqual(resources.containers(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("a container is recognised only by its full ID", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    assert.equal(resources.hasContainer(CONTAINER_ID.slice(0, 12)), false);
  } finally {
    await fixture.cleanup();
  }
});

test("exec IDs are remembered only while the plugin process runs", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    resources.addExec("exec-1", CONTAINER_ID);
    assert.equal(resources.containerOfExec("exec-1"), CONTAINER_ID);
    assert.equal(resources.containerOfExec("exec-other"), null);

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.equal(reloaded.containerOfExec("exec-1"), null);
  } finally {
    await fixture.cleanup();
  }
});

test("an unreadable record is treated as empty and reported", async () => {
  const fixture = await createRecordDirectory();
  try {
    await mkdir(fixture.directory, { recursive: true });
    await writeFile(join(fixture.directory, `${shortAgentHash("agent-1")}.json`), "{not json", "utf8");
    const store = createAgentDockerResourceStore(fixture.directory, (m) => fixture.warnings.push(m));
    const resources = await store.load("agent-1");
    assert.deepEqual(resources.containers(), []);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("generated volume names carry the agent hash and continue after a restart", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    const prefix = `nono-paseo-${shortAgentHash("agent-1")}-anon-`;
    assert.equal(resources.nextAnonymousVolumeName(), `${prefix}1`);
    const second = resources.nextAnonymousVolumeName();
    assert.equal(second, `${prefix}2`);
    await resources.addVolume(second);

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.equal(reloaded.nextAnonymousVolumeName(), `${prefix}3`);
  } finally {
    await fixture.cleanup();
  }
});

test("removing a container also forgets the execs that ran in it", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    resources.addExec("exec-1", CONTAINER_ID);
    await resources.removeContainer(CONTAINER_ID);
    assert.equal(resources.hasContainer(CONTAINER_ID), false);
    assert.equal(resources.containerOfExec("exec-1"), null);
  } finally {
    await fixture.cleanup();
  }
});

test("deleting a record removes its file and the agent from the listing", async () => {
  const fixture = await createRecordDirectory();
  try {
    const store = createAgentDockerResourceStore(fixture.directory);
    const resources = await store.load("agent-1");
    await resources.addVolume("agent-data");
    assert.deepEqual(await store.listAgentIds(), ["agent-1"]);
    await store.delete("agent-1");
    assert.deepEqual(await store.listAgentIds(), []);
    assert.deepEqual(await readdir(fixture.directory), []);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent changes leave one complete record file in a private directory", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await Promise.all([
      resources.addContainer(CONTAINER_ID),
      resources.addNetwork(NETWORK_ID),
      resources.addVolume("agent-data"),
      resources.addVolume("agent-cache"),
    ]);
    const files = await readdir(fixture.directory);
    assert.deepEqual(files, [`${shortAgentHash("agent-1")}.json`]);
    const stored = JSON.parse(await readFile(join(fixture.directory, files[0] ?? ""), "utf8")) as {
      volumes: string[];
    };
    assert.deepEqual([...stored.volumes].sort(), ["agent-cache", "agent-data"]);
    assert.equal((await stat(fixture.directory)).mode & 0o777, 0o700);
  } finally {
    await fixture.cleanup();
  }
});

test("a failed save is reported and later saves still succeed", async () => {
  const fixture = await createRecordDirectory();
  try {
    const store = createAgentDockerResourceStore(fixture.directory, (m) => fixture.warnings.push(m));
    const resources = await store.load("agent-1");
    await rm(fixture.directory, { recursive: true, force: true });
    await resources.addContainer(CONTAINER_ID);
    assert.equal(fixture.warnings.length, 1);
    assert.equal(resources.hasContainer(CONTAINER_ID), true);

    await mkdir(fixture.directory, { recursive: true, mode: 0o700 });
    await resources.addNetwork(NETWORK_ID);
    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 6: Run the record tests to verify they fail**

Run: `node --test test/runtime-security/container-access/agent-docker-resources.test.ts`
Expected: FAIL with `Cannot find module .../agent-docker-resources.ts`.

- [ ] **Step 7: Write the record implementation**

Create `src/runtime-security/container-access/agent-docker-resources.ts`:

```ts
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const RECORD_DIRECTORY_MODE = 0o700;
const RECORD_FILE_MODE = 0o600;
const AGENT_HASH_LENGTH = 16;

/** Receives a human-readable warning about an agent Docker resource record. */
export type RecordWarning = (message: string) => void;

/**
 * One agent's Docker resources, the agent Docker resources of the Runtime Security glossary.
 *
 * Containers and networks are identified by full ID only: a name can be reused after the
 * container it named is removed or renamed, so a remembered name would hand another container to
 * the agent. Volumes have no ID and are identified by name. Docker addresses exec instances by
 * their own ID, and exec start, inspect, and resize name only that ID, so the record remembers
 * which container each exec runs in — for this plugin process only. Changes are saved in the
 * background; their promises always resolve, and a failed save is reported, never thrown.
 */
export interface AgentDockerResources {
  readonly agentId: string;
  hasContainer(id: string): boolean;
  hasNetwork(id: string): boolean;
  hasVolume(name: string): boolean;
  /** Returns the container a recorded exec runs in, or `null` for an exec the agent did not create. */
  containerOfExec(execId: string): string | null;
  addExec(execId: string, containerId: string): void;
  addContainer(id: string): Promise<void>;
  addNetwork(id: string): Promise<void>;
  addVolume(name: string): Promise<void>;
  /** Drops a container Docker no longer has, together with the execs that ran in it. */
  removeContainer(id: string): Promise<void>;
  removeNetwork(id: string): Promise<void>;
  removeVolume(name: string): Promise<void>;
  /**
   * Returns the next generated name for an anonymous volume. The counter is saved with the next
   * change, which is the `addVolume` for that name once the container create succeeds.
   */
  nextAnonymousVolumeName(): string;
  containers(): string[];
  networks(): string[];
  volumes(): string[];
}

/** Loads, lists, and deletes per-agent records stored as one JSON file per agent. */
export interface AgentDockerResourceStore {
  /** Returns the agent's record; every caller in this process shares one instance per agent. */
  load(agentId: string): Promise<AgentDockerResources>;
  /** Lists the agents that have a readable record. */
  listAgentIds(): Promise<string[]>;
  /** Deletes the agent's record file and forgets the loaded instance. */
  delete(agentId: string): Promise<void>;
}

interface StoredRecord {
  readonly agentId: string;
  readonly containers: readonly string[];
  readonly networks: readonly string[];
  readonly volumes: readonly string[];
  readonly anonymousVolumeCount: number;
}

/**
 * Returns a short, stable, file-name-safe hash of an agent ID. Agent IDs can be long or contain
 * characters unsafe in file names; the hash keeps per-agent socket paths under the 104-byte macOS
 * limit and names record files and generated volumes.
 */
export function shortAgentHash(agentId: string): string {
  return createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, AGENT_HASH_LENGTH);
}

/**
 * Creates the store for records under `directory` (created mode 0700). Files are written
 * atomically (temporary file, then rename). An unreadable record loads as empty and is reported
 * once through `onWarning`, so ownership checks fail closed.
 */
export function createAgentDockerResourceStore(
  directory: string,
  onWarning: RecordWarning = () => undefined,
): AgentDockerResourceStore {
  const loaded = new Map<string, Promise<AgentDockerResources>>();
  const recordPath = (agentId: string): string => join(directory, `${shortAgentHash(agentId)}.json`);
  return {
    load(agentId) {
      let pending = loaded.get(agentId);
      if (pending === undefined) {
        pending = readAgentRecord(directory, recordPath(agentId), agentId, onWarning).then((stored) =>
          createAgentDockerResources(stored, recordPath(agentId), onWarning),
        );
        loaded.set(agentId, pending);
      }
      return pending;
    },
    listAgentIds: () => listRecordedAgentIds(directory, onWarning),
    async delete(agentId) {
      loaded.delete(agentId);
      await rm(recordPath(agentId), { force: true });
    },
  };
}

function createAgentDockerResources(
  stored: StoredRecord,
  path: string,
  onWarning: RecordWarning,
): AgentDockerResources {
  const containers = new Set(stored.containers);
  const networks = new Set(stored.networks);
  const volumes = new Set(stored.volumes);
  const execContainers = new Map<string, string>();
  let anonymousVolumeCount = stored.anonymousVolumeCount;
  const save = createSaveQueue(path, onWarning);
  const change = (apply: () => void): Promise<void> => {
    apply();
    return save({
      agentId: stored.agentId,
      containers: [...containers],
      networks: [...networks],
      volumes: [...volumes],
      anonymousVolumeCount,
    });
  };
  const forgetExecsOf = (containerId: string): void => {
    for (const [execId, owner] of execContainers) {
      if (owner === containerId) execContainers.delete(execId);
    }
  };
  return {
    agentId: stored.agentId,
    hasContainer: (id) => containers.has(id),
    hasNetwork: (id) => networks.has(id),
    hasVolume: (name) => volumes.has(name),
    containerOfExec: (execId) => execContainers.get(execId) ?? null,
    addExec: (execId, containerId) => {
      execContainers.set(execId, containerId);
    },
    addContainer: (id) => change(() => containers.add(id)),
    addNetwork: (id) => change(() => networks.add(id)),
    addVolume: (name) => change(() => volumes.add(name)),
    removeContainer: (id) =>
      change(() => {
        containers.delete(id);
        forgetExecsOf(id);
      }),
    removeNetwork: (id) => change(() => networks.delete(id)),
    removeVolume: (name) => change(() => volumes.delete(name)),
    nextAnonymousVolumeName: () => {
      anonymousVolumeCount += 1;
      return `nono-paseo-${shortAgentHash(stored.agentId)}-anon-${anonymousVolumeCount}`;
    },
    containers: () => [...containers],
    networks: () => [...networks],
    volumes: () => [...volumes],
  };
}

/**
 * Serialises record writes. Every write stores the full current record, so a failed write is
 * healed by the next one; failures are reported and never reject, so a full disk cannot crash
 * the Paseo daemon process the proxy runs in.
 */
function createSaveQueue(path: string, onWarning: RecordWarning): (record: StoredRecord) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (record) => {
    tail = tail
      .then(() => writeRecordAtomically(path, record))
      .catch((error: unknown) => {
        onWarning(`nono-paseo: could not save the Docker resource record ${path}: ${describeError(error)}`);
      });
    return tail;
  };
}

async function readAgentRecord(
  directory: string,
  path: string,
  agentId: string,
  onWarning: RecordWarning,
): Promise<StoredRecord> {
  await mkdir(directory, { recursive: true, mode: RECORD_DIRECTORY_MODE });
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) {
      onWarning(`nono-paseo: Docker resource record for agent "${agentId}" is unreadable; treating it as empty`);
    }
    return emptyRecord(agentId);
  }
  const stored = parseStoredRecord(text);
  if (stored === null || stored.agentId !== agentId) {
    onWarning(`nono-paseo: Docker resource record for agent "${agentId}" is unreadable; treating it as empty`);
    return emptyRecord(agentId);
  }
  return stored;
}

async function listRecordedAgentIds(directory: string, onWarning: RecordWarning): Promise<string[]> {
  await mkdir(directory, { recursive: true, mode: RECORD_DIRECTORY_MODE });
  const agentIds: string[] = [];
  for (const entry of await readdir(directory)) {
    if (!entry.endsWith(".json")) continue;
    const stored = parseStoredRecord(await readFile(join(directory, entry), "utf8").catch(() => ""));
    if (stored === null) {
      onWarning(`nono-paseo: Docker resource record ${entry} is unreadable; skipping it`);
      continue;
    }
    agentIds.push(stored.agentId);
  }
  return agentIds.sort();
}

async function writeRecordAtomically(path: string, record: StoredRecord): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: RECORD_FILE_MODE });
  await rename(temporaryPath, path);
}

function parseStoredRecord(text: string): StoredRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const { agentId, containers, networks, volumes, anonymousVolumeCount } = candidate;
  if (typeof agentId !== "string" || agentId === "") return null;
  if (!isStringList(containers) || !isStringList(networks) || !isStringList(volumes)) return null;
  const count =
    typeof anonymousVolumeCount === "number" && Number.isSafeInteger(anonymousVolumeCount) && anonymousVolumeCount >= 0
      ? anonymousVolumeCount
      : 0;
  return { agentId, containers, networks, volumes, anonymousVolumeCount: count };
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" && entry !== "");
}

function emptyRecord(agentId: string): StoredRecord {
  return { agentId, containers: [], networks: [], volumes: [], anonymousVolumeCount: 0 };
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
```

- [ ] **Step 8: Extend the unit test script to the new directory**

Modify `package.json:9` from
`"test": "node --test test/runtime-security/profile-application/*.test.ts",` to:

```json
"test": "node --test test/runtime-security/profile-application/*.test.ts test/runtime-security/container-access/*.test.ts",
```

- [ ] **Step 9: Run the focused tests and typecheck**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/agent-docker-resources.test.ts`
Expected: PASS (18 tests).

Run: `pnpm run typecheck`
Expected: PASS, no errors.

- [ ] **Step 10: Commit**

```bash
git add package.json src/runtime-security/container-access/docker-endpoint.ts src/runtime-security/container-access/agent-docker-resources.ts test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/agent-docker-resources.test.ts
git commit -m "feat: resolve the Docker endpoint and record agent Docker resources"
```
