import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type AbsolutePath, joinAbsolutePath } from "../absolute-path.ts";
import { type AgentId } from "../agent-id.ts";
import { writeFileAtomically } from "../atomic-file.ts";
import { hasErrorCode } from "../error-code.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
  type AgentDockerObjectsState,
} from "./agent-docker-objects.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { parseSavedAgentDockerObjects } from "./saved-agent-docker-objects.ts";
import { describeError } from "../error-description.ts";

/**
 * Reads, caches, lists, and deletes the files that keep each agent's Docker objects under the
 * Paseo home.
 */

/** Reads, caches, lists, and deletes the file that keeps each agent's Docker objects. */
export interface AgentDockerObjectsFiles {
  /**
   * Returns the agent's cached Docker objects, reading the file or creating empty ones once per
   * agent.
   */
  getOrCreate(agentId: AgentId): Promise<AgentDockerObjects>;
  /** Lists the agents that have a readable file. */
  agentsWithFiles(): Promise<readonly AgentId[]>;
  /** Deletes the file that keeps the agent's Docker objects and forgets the cached instance. */
  delete(agentId: AgentId): Promise<void>;
}

/**
 * Creates access to the files that keep agents' Docker objects under
 * `<paseoHome>/nono-paseo/docker/agents/`, created mode 0700 when an agent's Docker objects are
 * first saved.
 *
 * Reading or listing never creates the directory. An unreadable file loads as empty and is
 * reported once through `logger`; no object from it becomes reachable.
 */
export function agentDockerObjectsFiles(
  paseoHome: DirectoryPath,
  logger: DockerAccessLogger,
): AgentDockerObjectsFiles {
  const directory = joinAbsolutePath(paseoHome, "nono-paseo", "docker", "agents");
  const cachedAgentDockerObjects = new Map<AgentId, Promise<AgentDockerObjects>>();
  const fileOf = (agentId: AgentId): AbsolutePath =>
    joinAbsolutePath(directory, `${agentPathKeyFor(agentId)}.json`);
  return {
    getOrCreate(agentId) {
      let cached = cachedAgentDockerObjects.get(agentId);
      if (cached === undefined) {
        const path = fileOf(agentId);
        const objectsForAgent = readState(path, agentId, logger).then((state) =>
          createAgentDockerObjects(state, saveQueue(path, logger)),
        );
        cached = objectsForAgent;
        cachedAgentDockerObjects.set(agentId, cached);
        void objectsForAgent.catch(() => {
          if (cachedAgentDockerObjects.get(agentId) === objectsForAgent) {
            cachedAgentDockerObjects.delete(agentId);
          }
        });
      }
      return cached;
    },
    agentsWithFiles: () => listAgentIds(directory, logger),
    async delete(agentId) {
      cachedAgentDockerObjects.delete(agentId);
      await rm(fileOf(agentId), { force: true });
    },
  };
}

async function readState(
  path: string,
  agentId: AgentId,
  logger: DockerAccessLogger,
): Promise<AgentDockerObjectsState> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) logger.warn(unreadableFileMessage(agentId));
    return emptyState(agentId);
  }
  const state = parseSavedAgentDockerObjects(text);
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
  let entries: string[];
  try {
    entries = await readdir(directory);
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return [];
    throw error;
  }
  const agentIds: AgentId[] = [];
  for (const entry of entries) {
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
    const state = parseSavedAgentDockerObjects(text);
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
  path: AbsolutePath,
  logger: DockerAccessLogger,
): (state: AgentDockerObjectsState) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (state) => {
    tail = tail
      .then(() => writeFileAtomically(path, `${JSON.stringify(state)}\n`))
      .catch((error: unknown) => {
        logger.warn(
          `nono-paseo: could not save the file that keeps an agent's Docker objects ${path}: ${describeError(error)}`,
        );
      });
    return tail;
  };
}

function emptyState(agentId: AgentId): AgentDockerObjectsState {
  return {
    agentId,
    containers: [],
    networks: [],
    volumes: [],
    anonymousVolumeCount: 0,
    dockerBuilder: null,
    workspaceDirectoryIdentity: null,
    dockerWorkspaceVolume: null,
  };
}

function unreadableFileMessage(agentId: AgentId): string {
  return `nono-paseo: the file that keeps the Docker objects of agent "${agentId}" is unreadable; treating it as empty`;
}
