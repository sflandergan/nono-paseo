# 01 — Resolve upstream Docker endpoint and persist owned objects

**Objective:** The upstream daemon socket resolution rules and the per-agent ownership record (persisted containers/networks/volumes, in-memory exec IDs, atomic writes) exist and are tested.

**Branch:** `feature/14-docker-access` (already checked out; never commit to `main`).

**Files:**
- Create: `src/runtime-security/container-access/docker-endpoint.ts`
- Create: `src/runtime-security/container-access/ownership.ts`
- Create: `test/runtime-security/container-access/docker-endpoint.test.ts`
- Create: `test/runtime-security/container-access/ownership.test.ts`
- Modify: `package.json:9` (`test` script gains the container-access glob)

**Interfaces:**
- Produces `[docker-endpoint.ts]`:
  - `FALLBACK_DOCKER_SOCKET: "/var/run/docker.sock"`
  - `dockerSocketPathFromEnvironment(env?: NodeJS.ProcessEnv): string | null` — parsing only, no filesystem access. Unset/empty `DOCKER_HOST` → fallback; `unix://<absolute path>` → that path; anything else (tcp, ssh, relative, empty after scheme) → `null`.
  - `resolveDockerEndpoint(env?: NodeJS.ProcessEnv): Promise<string | null>` — parse, then `stat` (follows symlinks); returns the path only when it exists and is a socket, else `null`. Never throws.
- Produces `[ownership.ts]`:
  - `shortAgentHash(agentId: string): string` — first 16 hex chars of SHA-256(agentId); used for socket file names and anonymous volume names.
  - `class OwnershipStore { constructor(directory: string, onWarning?: (message: string) => void); load(agentId: string): Promise<OwnershipRecord>; listAgentIds(): Promise<string[]>; delete(agentId: string): Promise<void> }`
    - One JSON file per agent in `directory`; `load` caches one `OwnershipRecord` instance per agent per store. Unreadable/corrupt file → empty record plus one warning through `onWarning`.
    - `listAgentIds` returns agent IDs parsed from record files (skips temp/unreadable files with a warning).
  - `class OwnershipRecord` with:
    - `readonly agentId: string`
    - `ownsContainerRef(ref: string): boolean` (full ID or recorded name)
    - `ownsNetworkRef(ref: string): boolean` (ID or name)
    - `ownsVolumeName(name: string): boolean`
    - `execContainerId(execId: string): string | null` (in-memory only)
    - `recordExec(execId: string, containerId: string): void`
    - `recordContainer(id: string, name: string | null): Promise<void>`
    - `recordNetwork(id: string, name: string): Promise<void>`
    - `recordVolume(name: string): Promise<void>`
    - `anonymousVolumeName(): string` — returns `nono-paseo-<shortAgentHash>-anon-<n>` with `n` from the persisted sequence (starting at 1); the increment is saved through the same write queue.
    - `listContainers(): string[]`, `listNetworks(): string[]`, `listVolumes(): string[]` (IDs/names, insertion order)
    - `forgetContainer(id: string): Promise<void>` (also drops its name index entry and exec IDs), `forgetNetwork(id: string): Promise<void>`, `forgetVolume(name: string): Promise<void>`
- Consumes: nothing from earlier tasks.

- [ ] **Step 1: Write the failing tests for endpoint resolution**

Create `test/runtime-security/container-access/docker-endpoint.test.ts`:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  dockerSocketPathFromEnvironment,
  FALLBACK_DOCKER_SOCKET,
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

test("a unix Docker host value resolves to its socket path", () => {
  assert.equal(
    dockerSocketPathFromEnvironment({ DOCKER_HOST: "unix:///run/user/docker.sock" }),
    "/run/user/docker.sock",
  );
});

test("a tcp Docker host value resolves to no socket path", () => {
  assert.equal(dockerSocketPathFromEnvironment({ DOCKER_HOST: "tcp://127.0.0.1:2375" }), null);
});

test("an ssh Docker host value resolves to no socket path", () => {
  assert.equal(dockerSocketPathFromEnvironment({ DOCKER_HOST: "ssh://user@host" }), null);
});

test("an unset Docker host value resolves to the default socket path", () => {
  assert.equal(dockerSocketPathFromEnvironment({}), FALLBACK_DOCKER_SOCKET);
  assert.equal(dockerSocketPathFromEnvironment({ DOCKER_HOST: "" }), FALLBACK_DOCKER_SOCKET);
});

test("a relative unix Docker host value resolves to no socket path", () => {
  assert.equal(dockerSocketPathFromEnvironment({ DOCKER_HOST: "unix://relative.sock" }), null);
  assert.equal(dockerSocketPathFromEnvironment({ DOCKER_HOST: "unix://" }), null);
});

test("an existing daemon socket resolves to its path", async () => {
  const fixture = await createSocketFixture();
  try {
    assert.equal(
      await resolveDockerEndpoint({ DOCKER_HOST: `unix://${fixture.socketPath}` }),
      fixture.socketPath,
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon socket resolves to no endpoint", async () => {
  const fixture = await createSocketFixture();
  try {
    assert.equal(
      await resolveDockerEndpoint({ DOCKER_HOST: `unix://${join(fixture.directory, "absent.sock")}` }),
      null,
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a regular file at the daemon socket path resolves to no endpoint", async () => {
  const fixture = await createSocketFixture();
  const regularFile = join(fixture.directory, "not-a-socket");
  try {
    await writeFile(regularFile, "plain file");
    assert.equal(await resolveDockerEndpoint({ DOCKER_HOST: `unix://${regularFile}` }), null);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 2: Run the endpoint tests to verify they fail**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts`
Expected: FAIL with `Cannot find module .../docker-endpoint.ts` (or missing exports).

- [ ] **Step 3: Write the minimal endpoint implementation**

Create `src/runtime-security/container-access/docker-endpoint.ts`:

```ts
import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

/** The daemon socket used when `DOCKER_HOST` does not name a unix socket. */
export const FALLBACK_DOCKER_SOCKET = "/var/run/docker.sock";

const DOCKER_HOST_VARIABLE = "DOCKER_HOST";
const UNIX_SCHEME = "unix://";

/**
 * Reads the upstream daemon socket path from a Docker host environment value.
 *
 * Only a `unix://` value naming an absolute path resolves; an unset or empty value falls back to
 * `/var/run/docker.sock`, and any other scheme (tcp, ssh, npipe) or a relative path resolves to
 * `null`, meaning no Docker access. This function performs no filesystem access; existence and
 * socket type are `resolveDockerEndpoint`'s contract.
 */
export function dockerSocketPathFromEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const dockerHost = env[DOCKER_HOST_VARIABLE];
  if (dockerHost === undefined || dockerHost === "") {
    return FALLBACK_DOCKER_SOCKET;
  }
  if (!dockerHost.startsWith(UNIX_SCHEME)) {
    return null;
  }
  const socketPath = dockerHost.slice(UNIX_SCHEME.length);
  return socketPath !== "" && isAbsolute(socketPath) ? socketPath : null;
}

/**
 * Resolves a usable upstream daemon socket path, or `null` when there is none.
 *
 * The parsed path must exist and be a socket (symlinks followed, so Docker Desktop's
 * `/var/run/docker.sock` link resolves). Every failure — unparseable scheme, missing path, IO
 * error — returns `null` rather than throwing, because a missing daemon must never refuse a
 * launch; callers log once and proceed without Docker access.
 */
export async function resolveDockerEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const socketPath = dockerSocketPathFromEnvironment(env);
  if (socketPath === null) {
    return null;
  }
  try {
    const entry = await stat(socketPath);
    return entry.isSocket() ? socketPath : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run the endpoint tests to verify they pass**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Write the failing tests for the ownership store**

Create `test/runtime-security/container-access/ownership.test.ts`:

```ts
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OwnershipStore } from "../../../src/runtime-security/container-access/ownership.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const CONTAINER_ID = "a".repeat(64);
const NETWORK_ID = "b".repeat(64);

async function createStoreFixture(): Promise<{
  readonly directory: string;
  readonly warnings: string[];
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const directory = await mkdtemp(join(fixtureParent, "ownership-"));
  return {
    directory,
    warnings: [],
    cleanup: async () => {
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("recorded containers networks and volumes survive a store restart", async () => {
  const fixture = await createStoreFixture();
  try {
    const store = new OwnershipStore(fixture.directory, (m) => fixture.warnings.push(m));
    const record = await store.load("agent-1");
    await record.recordContainer(CONTAINER_ID, "agent-db");
    await record.recordNetwork(NETWORK_ID, "agent-net");
    await record.recordVolume("agent-data");

    const restarted = new OwnershipStore(fixture.directory);
    const reloaded = await restarted.load("agent-1");
    assert.deepEqual(reloaded.listContainers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.listNetworks(), [NETWORK_ID]);
    assert.deepEqual(reloaded.listVolumes(), ["agent-data"]);
    assert.equal(reloaded.ownsContainerRef(CONTAINER_ID), true);
    assert.equal(reloaded.ownsContainerRef("agent-db"), true);
    assert.equal(reloaded.ownsNetworkRef("agent-net"), true);
    assert.equal(reloaded.ownsVolumeName("agent-data"), true);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent with no record owns nothing", async () => {
  const fixture = await createStoreFixture();
  try {
    const record = await new OwnershipStore(fixture.directory).load("agent-unknown");
    assert.equal(record.ownsContainerRef(CONTAINER_ID), false);
    assert.equal(record.ownsNetworkRef(NETWORK_ID), false);
    assert.equal(record.ownsVolumeName("agent-data"), false);
    assert.deepEqual(record.listContainers(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("exec ownership is remembered for the owning container only in memory", async () => {
  const fixture = await createStoreFixture();
  try {
    const store = new OwnershipStore(fixture.directory);
    const record = await store.load("agent-1");
    record.recordExec("exec-1", CONTAINER_ID);
    assert.equal(record.execContainerId("exec-1"), CONTAINER_ID);
    assert.equal(record.execContainerId("exec-other"), null);

    const reloaded = await new OwnershipStore(fixture.directory).load("agent-1");
    assert.equal(reloaded.execContainerId("exec-1"), null);
  } finally {
    await fixture.cleanup();
  }
});

test("an unreadable record is treated as empty and warned about once", async () => {
  const fixture = await createStoreFixture();
  try {
    await writeFile(join(fixture.directory, "agent-1.json"), "{not json", "utf8");
    const store = new OwnershipStore(fixture.directory, (m) => fixture.warnings.push(m));
    const record = await store.load("agent-1");
    assert.deepEqual(record.listContainers(), []);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0], /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("anonymous volume names carry the agent prefix and never repeat across restarts", async () => {
  const fixture = await createStoreFixture();
  try {
    const first = await new OwnershipStore(fixture.directory).load("agent-1");
    const name1 = first.anonymousVolumeName();
    const name2 = first.anonymousVolumeName();
    assert.match(name1, /^nono-paseo-[0-9a-f]{16}-anon-1$/);
    assert.match(name2, /^nono-paseo-[0-9a-f]{16}-anon-2$/);

    const reloaded = await new OwnershipStore(fixture.directory).load("agent-1");
    assert.match(reloaded.anonymousVolumeName(), /-anon-3$/);
  } finally {
    await fixture.cleanup();
  }
});

test("forgetting a container drops its name and exec ids", async () => {
  const fixture = await createStoreFixture();
  try {
    const record = await new OwnershipStore(fixture.directory).load("agent-1");
    await record.recordContainer(CONTAINER_ID, "agent-db");
    record.recordExec("exec-1", CONTAINER_ID);
    await record.forgetContainer(CONTAINER_ID);
    assert.equal(record.ownsContainerRef(CONTAINER_ID), false);
    assert.equal(record.ownsContainerRef("agent-db"), false);
    assert.equal(record.execContainerId("exec-1"), null);
    assert.deepEqual(record.listContainers(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("deleting a record removes its file and forgets the agent", async () => {
  const fixture = await createStoreFixture();
  try {
    const store = new OwnershipStore(fixture.directory);
    const record = await store.load("agent-1");
    await record.recordVolume("agent-data");
    await store.delete("agent-1");
    assert.deepEqual(await store.listAgentIds(), []);
    assert.equal((await readdir(fixture.directory)).length, 0);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent records leave a complete record file and a private directory", async () => {
  const fixture = await createStoreFixture();
  try {
    const store = new OwnershipStore(fixture.directory);
    const record = await store.load("agent-1");
    await Promise.all([
      record.recordContainer(CONTAINER_ID, "agent-db"),
      record.recordNetwork(NETWORK_ID, "agent-net"),
      record.recordVolume("agent-data"),
      record.recordVolume("agent-cache"),
    ]);
    const files = await readdir(fixture.directory);
    assert.deepEqual(files, ["agent-1.json"]);
    const parsed = JSON.parse(await readFile(join(fixture.directory, "agent-1.json"), "utf8")) as {
      volumes: string[];
    };
    assert.deepEqual([...parsed.volumes].sort(), ["agent-cache", "agent-data"]);
    assert.equal((await stat(fixture.directory)).mode & 0o777, 0o700);
  } finally {
    await fixture.cleanup();
  }
});
```

- [ ] **Step 6: Run the ownership tests to verify they fail**

Run: `node --test test/runtime-security/container-access/ownership.test.ts`
Expected: FAIL with `Cannot find module .../ownership.ts`.

- [ ] **Step 7: Write the ownership store implementation**

Create `src/runtime-security/container-access/ownership.ts`:

```ts
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const OWNERSHIP_DIRECTORY_MODE = 0o700;
const OWNERSHIP_FILE_MODE = 0o600;
const SAFE_AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const HASH_PREFIX_LENGTH = 16;

interface PersistedContainer {
  readonly id: string;
  readonly name: string | null;
}

interface PersistedNetwork {
  readonly id: string;
  readonly name: string;
}

interface PersistedRecord {
  readonly agentId: string;
  readonly containers: readonly PersistedContainer[];
  readonly networks: readonly PersistedNetwork[];
  readonly volumes: readonly string[];
  readonly anonymousVolumeSequence: number;
}

/** Receives a human-readable warning about an ownership record problem. */
export type OwnershipWarning = (message: string) => void;

/** Returns a short stable hash of an agent id, safe for socket and volume names. */
export function shortAgentHash(agentId: string): string {
  return createHash("sha256").update(agentId, "utf8").digest("hex").slice(0, HASH_PREFIX_LENGTH);
}

/**
 * Host-side store of per-agent ownership records, one JSON file per agent.
 *
 * Files live directly in the given directory (typically
 * `<paseo-home>/nono-paseo/docker/ownership`, created mode 0700) and are written atomically
 * (temp file, then rename) so a crash mid-write never leaves a torn record. An unreadable or
 * malformed record loads as empty and is reported once through `onWarning`; ownership checks
 * therefore fail closed. `load` caches one record instance per agent so the proxy and the
 * lifecycle handlers share mutations such as in-memory exec IDs.
 */
export class OwnershipStore {
  readonly #directory: string;
  readonly #onWarning: OwnershipWarning;
  readonly #records = new Map<string, Promise<OwnershipRecord>>();

  constructor(directory: string, onWarning: OwnershipWarning = () => undefined) {
    this.#directory = directory;
    this.#onWarning = onWarning;
  }

  /** Loads (or returns the cached) ownership record for one agent. */
  load(agentId: string): Promise<OwnershipRecord> {
    let pending = this.#records.get(agentId);
    if (pending === undefined) {
      pending = this.#readRecord(agentId);
      this.#records.set(agentId, pending);
    }
    return pending;
  }

  /** Lists the agent ids that have a record file, skipping unreadable files. */
  async listAgentIds(): Promise<string[]> {
    await this.#ensureDirectory();
    const agentIds: string[] = [];
    for (const entry of await readdir(this.#directory)) {
      if (!entry.endsWith(".json")) {
        continue;
      }
      const agentId = await this.#readAgentId(join(this.#directory, entry));
      if (agentId !== null) {
        agentIds.push(agentId);
      }
    }
    return agentIds.sort();
  }

  /** Deletes one agent's record file and cached record. */
  async delete(agentId: string): Promise<void> {
    this.#records.delete(agentId);
    await rm(this.#filePath(agentId), { force: true });
  }

  async #readRecord(agentId: string): Promise<OwnershipRecord> {
    await this.#ensureDirectory();
    let persisted: PersistedRecord | null = null;
    try {
      persisted = parsePersistedRecord(await readFile(this.#filePath(agentId), "utf8"));
    } catch {
      persisted = null;
    }
    if (persisted === null) {
      // A missing file is a fresh agent; only warn when a file exists but cannot be used.
      const exists = await fileExists(this.#filePath(agentId));
      if (exists) {
        this.#onWarning(`nono-paseo: ownership record for agent "${agentId}" is unreadable; treating it as empty`);
      }
      persisted = emptyRecord(agentId);
    }
    return new OwnershipRecord({
      agentId,
      directory: this.#directory,
      filePath: this.#filePath(agentId),
      persisted,
    });
  }

  async #readAgentId(path: string): Promise<string | null> {
    try {
      const value: unknown = JSON.parse(await readFile(path, "utf8"));
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        const agentId = (value as Record<string, unknown>)["agentId"];
        if (typeof agentId === "string" && agentId !== "") {
          return agentId;
        }
      }
    } catch {
      this.#onWarning(`nono-paseo: ownership record at "${path}" is unreadable; skipping it`);
    }
    return null;
  }

  #filePath(agentId: string): string {
    const stem = SAFE_AGENT_ID.test(agentId) ? agentId : shortAgentHash(agentId);
    return join(this.#directory, `${stem}.json`);
  }

  async #ensureDirectory(): Promise<void> {
    await mkdir(this.#directory, { recursive: true, mode: OWNERSHIP_DIRECTORY_MODE });
  }
}

/**
 * One agent's owned containers, networks, and volumes, plus in-memory exec IDs.
 *
 * Containers are keyed by full ID with their recorded name as a secondary ref; networks by ID
 * and name; volumes by name (Docker volumes have no separate ID). Exec IDs map to their owning
 * container for this process only and are never persisted. Every mutation is saved through a
 * per-record queue, so concurrent updates cannot interleave file writes.
 */
export class OwnershipRecord {
  readonly agentId: string;
  readonly #filePath: string;
  readonly #containers = new Map<string, string | null>();
  readonly #containerIdByName = new Map<string, string>();
  readonly #networks = new Map<string, string>();
  readonly #networkIdByName = new Map<string, string>();
  readonly #volumes = new Set<string>();
  readonly #execContainerById = new Map<string, string>();
  #anonymousVolumeSequence: number;
  #saveQueue: Promise<void> = Promise.resolve();

  constructor(options: {
    readonly agentId: string;
    readonly directory: string;
    readonly filePath: string;
    readonly persisted: PersistedRecord;
  }) {
    this.agentId = options.agentId;
    this.#filePath = options.filePath;
    for (const container of options.persisted.containers) {
      this.#containers.set(container.id, container.name);
      if (container.name !== null) {
        this.#containerIdByName.set(container.name, container.id);
      }
    }
    for (const network of options.persisted.networks) {
      this.#networks.set(network.id, network.name);
      this.#networkIdByName.set(network.name, network.id);
    }
    for (const volume of options.persisted.volumes) {
      this.#volumes.add(volume);
    }
    this.#anonymousVolumeSequence = options.persisted.anonymousVolumeSequence;
  }

  /** Reports whether a container full ID or recorded name belongs to this agent. */
  ownsContainerRef(ref: string): boolean {
    return this.#containers.has(ref) || this.#containerIdByName.has(ref);
  }

  /** Reports whether a network ID or recorded name belongs to this agent. */
  ownsNetworkRef(ref: string): boolean {
    return this.#networks.has(ref) || this.#networkIdByName.has(ref);
  }

  /** Reports whether a volume name belongs to this agent. */
  ownsVolumeName(name: string): boolean {
    return this.#volumes.has(name);
  }

  /** Returns the owning container for a recorded exec ID, or `null` when not recorded. */
  execContainerId(execId: string): string | null {
    return this.#execContainerById.get(execId) ?? null;
  }

  /** Records an exec ID against its container for this process only. */
  recordExec(execId: string, containerId: string): void {
    this.#execContainerById.set(execId, containerId);
  }

  /** Records a created container by full ID and, when known, its name. */
  async recordContainer(id: string, name: string | null): Promise<void> {
    this.#containers.set(id, name);
    if (name !== null) {
      this.#containerIdByName.set(name, id);
    }
    await this.#save();
  }

  /** Records a created network by ID and name. */
  async recordNetwork(id: string, name: string): Promise<void> {
    this.#networks.set(id, name);
    this.#networkIdByName.set(name, id);
    await this.#save();
  }

  /** Records a created (or rewritten anonymous) volume by name. */
  async recordVolume(name: string): Promise<void> {
    this.#volumes.add(name);
    await this.#save();
  }

  /**
   * Returns the next generated anonymous volume name for this agent.
   *
   * The policy rewrites anonymous mounts to this prefixed name before forwarding a container
   * create, and the proxy records the volume as owned once the create succeeds. The sequence is
   * persisted so names never repeat across restarts.
   */
  anonymousVolumeName(): string {
    this.#anonymousVolumeSequence += 1;
    const sequence = this.#anonymousVolumeSequence;
    void this.#save();
    return `nono-paseo-${shortAgentHash(this.agentId)}-anon-${sequence}`;
  }

  /** Lists owned container full IDs in recording order. */
  listContainers(): string[] {
    return [...this.#containers.keys()];
  }

  /** Lists owned network IDs in recording order. */
  listNetworks(): string[] {
    return [...this.#networks.keys()];
  }

  /** Lists owned volume names in recording order. */
  listVolumes(): string[] {
    return [...this.#volumes];
  }

  /** Forgets a container, its name, and every exec recorded against it. */
  async forgetContainer(id: string): Promise<void> {
    const name = this.#containers.get(id);
    this.#containers.delete(id);
    if (name !== null && name !== undefined) {
      this.#containerIdByName.delete(name);
    }
    for (const [execId, containerId] of this.#execContainerById) {
      if (containerId === id) {
        this.#execContainerById.delete(execId);
      }
    }
    await this.#save();
  }

  /** Forgets a network by ID (and its recorded name). */
  async forgetNetwork(id: string): Promise<void> {
    const name = this.#networks.get(id);
    this.#networks.delete(id);
    if (name !== undefined) {
      this.#networkIdByName.delete(name);
    }
    await this.#save();
  }

  /** Forgets a volume by name. */
  async forgetVolume(name: string): Promise<void> {
    this.#volumes.delete(name);
    await this.#save();
  }

  #snapshot(): PersistedRecord {
    return {
      agentId: this.agentId,
      containers: [...this.#containers.entries()].map(([id, name]) => ({ id, name })),
      networks: [...this.#networks.entries()].map(([id, name]) => ({ id, name })),
      volumes: [...this.#volumes],
      anonymousVolumeSequence: this.#anonymousVolumeSequence,
    };
  }

  #save(): Promise<void> {
    const snapshot = this.#snapshot();
    this.#saveQueue = this.#saveQueue.then(() => writeRecordAtomically(this.#filePath, snapshot));
    return this.#saveQueue;
  }
}

function emptyRecord(agentId: string): PersistedRecord {
  return {
    agentId,
    containers: [],
    networks: [],
    volumes: [],
    anonymousVolumeSequence: 0,
  };
}

async function writeRecordAtomically(path: string, record: PersistedRecord): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(record)}\n`, {
    encoding: "utf8",
    mode: OWNERSHIP_FILE_MODE,
  });
  await rename(temporaryPath, path);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

function parsePersistedRecord(raw: string): PersistedRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate["agentId"] !== "string" || candidate["agentId"] === "") {
    return null;
  }
  const containers = parseContainers(candidate["containers"]);
  const networks = parseNetworks(candidate["networks"]);
  const volumes = parseStringArray(candidate["volumes"]);
  const sequence = candidate["anonymousVolumeSequence"];
  if (containers === null || networks === null || volumes === null) {
    return null;
  }
  return {
    agentId: candidate["agentId"],
    containers,
    networks,
    volumes,
    anonymousVolumeSequence:
      typeof sequence === "number" && Number.isSafeInteger(sequence) && sequence >= 0
        ? sequence
        : 0,
  };
}

function parseContainers(value: unknown): PersistedContainer[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const containers: PersistedContainer[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return null;
    }
    const record = entry as Record<string, unknown>;
    const id = record["id"];
    const name = record["name"];
    if (typeof id !== "string" || id === "" || (name !== null && typeof name !== "string")) {
      return null;
    }
    containers.push({ id, name });
  }
  return containers;
}

function parseNetworks(value: unknown): PersistedNetwork[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const networks: PersistedNetwork[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return null;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record["id"] !== "string" || record["id"] === "" || typeof record["name"] !== "string") {
      return null;
    }
    networks.push({ id: record["id"], name: record["name"] });
  }
  return networks;
}

function parseStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    return null;
  }
  return value;
}
```

Note: `anonymousVolumeName` saves fire-and-forget through the queue; the increment is captured in
the snapshot taken synchronously inside `#save`, so a following `recordVolume` for the generated
name cannot lose the sequence bump.

- [ ] **Step 8: Extend the unit test script to the new directory**

Modify `package.json` `test` script from
`node --test test/runtime-security/profile-application/*.test.ts` to:

```json
"test": "node --test test/runtime-security/profile-application/*.test.ts test/runtime-security/container-access/*.test.ts",
```

- [ ] **Step 9: Run the focused tests and typecheck**

Run: `node --test test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/ownership.test.ts`
Expected: PASS (16 tests).

Run: `pnpm run typecheck`
Expected: PASS, no errors.

- [ ] **Step 10: Commit**

```bash
git add package.json src/runtime-security/container-access/docker-endpoint.ts src/runtime-security/container-access/ownership.ts test/runtime-security/container-access/docker-endpoint.test.ts test/runtime-security/container-access/ownership.test.ts
git commit -m "feat: resolve Docker endpoint and persist owned objects"
```
