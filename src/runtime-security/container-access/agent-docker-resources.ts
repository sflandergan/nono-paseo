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
