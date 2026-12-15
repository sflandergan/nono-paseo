import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agentIdFrom, type AgentId } from "../agent-id.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
  type AgentDockerObjectsState,
} from "./agent-docker-objects.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import { describeError } from "../error-description.ts";
import { parseVolumeName } from "./volume-name.ts";

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

/** Loads, lists, and deletes the file that keeps each agent's Docker objects. */
export interface AgentDockerObjectsFiles {
  /** Returns the agent's Docker objects; every caller in this process shares one instance per agent. */
  load(agentId: AgentId): Promise<AgentDockerObjects>;
  /** Lists the agents that have a readable file. */
  agentsWithFiles(): Promise<readonly AgentId[]>;
  /** Deletes the file that keeps the agent's Docker objects and forgets the loaded instance. */
  delete(agentId: AgentId): Promise<void>;
}

/**
 * Creates access to the files that keep agents' Docker objects under
 * `<paseoHome>/nono-paseo/docker/agents/`, created mode 0700 on first use.
 *
 * An unreadable file loads as empty and is reported once through `logger`; no object from it
 * becomes reachable.
 */
export function agentDockerObjectsFiles(
  paseoHome: DirectoryPath,
  logger: DockerAccessLogger,
): AgentDockerObjectsFiles {
  const directory = join(paseoHome, "nono-paseo", "docker", "agents");
  const loadsInProgress = new Map<AgentId, Promise<AgentDockerObjects>>();
  const fileOf = (agentId: AgentId): string => join(directory, `${agentPathKeyFor(agentId)}.json`);
  return {
    load(agentId) {
      let loading = loadsInProgress.get(agentId);
      if (loading === undefined) {
        const path = fileOf(agentId);
        const loadingForAgent = readState(directory, path, agentId, logger).then((state) =>
          createAgentDockerObjects(state, saveQueue(path, logger)),
        );
        loading = loadingForAgent;
        loadsInProgress.set(agentId, loading);
        void loadingForAgent.catch(() => {
          if (loadsInProgress.get(agentId) === loadingForAgent) loadsInProgress.delete(agentId);
        });
      }
      return loading;
    },
    agentsWithFiles: () => listAgentIds(directory, logger),
    async delete(agentId) {
      loadsInProgress.delete(agentId);
      await rm(fileOf(agentId), { force: true });
    },
  };
}

async function readState(
  directory: string,
  path: string,
  agentId: AgentId,
  logger: DockerAccessLogger,
): Promise<AgentDockerObjectsState> {
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) logger.warn(unreadableFileMessage(agentId));
    return emptyState(agentId);
  }
  const state = parseState(text);
  if (state === null || state.agentId !== agentId) {
    logger.warn(unreadableFileMessage(agentId));
    return emptyState(agentId);
  }
  return state;
}

async function listAgentIds(
  directory: string,
  logger: DockerAccessLogger,
): Promise<readonly AgentId[]> {
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  const agentIds: AgentId[] = [];
  for (const entry of await readdir(directory)) {
    if (!entry.endsWith(".json")) continue;
    let text: string;
    try {
      text = await readFile(join(directory, entry), "utf8");
    } catch (error) {
      logger.warn(
        `nono-paseo: the file that keeps an agent's Docker objects ${entry} could not be read (${describeError(error)}); skipping it`,
      );
      continue;
    }
    const state = parseState(text);
    if (state === null) {
      logger.warn(
        `nono-paseo: the file that keeps an agent's Docker objects ${entry} is unreadable; skipping it`,
      );
      continue;
    }
    agentIds.push(state.agentId);
  }
  return agentIds.sort();
}

/**
 * Serialises saves of the file that keeps an agent's Docker objects. Every save writes the full
 * state, so a failed save is healed by the next one. Failures are reported and never reject, so a
 * full disk cannot crash the Paseo daemon process the proxy runs in.
 */
function saveQueue(
  path: string,
  logger: DockerAccessLogger,
): (state: AgentDockerObjectsState) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (state) => {
    tail = tail
      .then(() => writeStateAtomically(path, state))
      .catch((error: unknown) => {
        logger.warn(
          `nono-paseo: could not save the file that keeps an agent's Docker objects ${path}: ${describeError(error)}`,
        );
      });
    return tail;
  };
}

async function writeStateAtomically(path: string, state: AgentDockerObjectsState): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(state)}\n`, {
    encoding: "utf8",
    mode: FILE_MODE,
  });
  await rename(temporaryPath, path);
}

function parseState(text: string): AgentDockerObjectsState | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const agentId = parseAgentId(candidate["agentId"]);
  const containers = parseList(candidate["containers"], parseContainerId);
  const networks = parseList(candidate["networks"], parseNetworkId);
  const volumes = parseList(candidate["volumes"], parseVolumeName);
  if (agentId === null || containers === null || networks === null || volumes === null) return null;
  const count = candidate["anonymousVolumeCount"];
  const anonymousVolumeCount =
    typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : 0;
  return { agentId, containers, networks, volumes, anonymousVolumeCount };
}

function parseAgentId(value: unknown): AgentId | null {
  return typeof value === "string" && value !== "" ? agentIdFrom(value) : null;
}

function parseList<T>(value: unknown, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const entries: T[] = [];
  for (const entry of value) {
    const parsed = parse(entry);
    if (parsed === null) return null;
    entries.push(parsed);
  }
  return entries;
}

function emptyState(agentId: AgentId): AgentDockerObjectsState {
  return { agentId, containers: [], networks: [], volumes: [], anonymousVolumeCount: 0 };
}

function unreadableFileMessage(agentId: AgentId): string {
  return `nono-paseo: the file that keeps the Docker objects of agent "${agentId}" is unreadable; treating it as empty`;
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT"
  );
}
