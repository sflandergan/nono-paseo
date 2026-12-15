import type { AgentId } from "../agent-id.ts";
import type { AgentDockerObjectsFiles } from "./agent-docker-objects-file.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "./docker-daemon-client.ts";
import type { DockerDaemonSocket } from "./docker-daemon-socket.ts";
import type { ContainerId, NetworkId } from "./docker-object-id.ts";
import type { VolumeName } from "./volume-name.ts";

/**
 * Removes an archived agent's Docker objects from the daemon, containers first, then networks,
 * then volumes.
 */

/** Removes an archived agent's Docker objects from the daemon. */
export interface AgentDockerObjectsRemoval {
  /** Removes the objects containers first, then networks, then volumes. */
  remove(agentId: AgentId): Promise<void>;
}

/** What removing an agent's Docker objects needs from the plugin process. */
export interface AgentDockerObjectsRemovalDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /**
   * Returns the shared files that keep agents' Docker objects, resolving the Paseo home on first
   * call; a rejection is not cached.
   */
  readonly agentDockerObjectsFilesOnce: () => Promise<AgentDockerObjectsFiles>;
}

/**
 * Creates the removal of an archived agent's Docker objects for one plugin process.
 *
 * The agent's file is deleted once the daemon confirms or reports missing every object.
 */
export function createAgentDockerObjectsRemoval(
  deps: AgentDockerObjectsRemovalDependencies,
): AgentDockerObjectsRemoval {
  async function remove(agentId: AgentId): Promise<void> {
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return;
    const daemon = createDockerDaemonClient(daemonSocket);
    const files = await deps.agentDockerObjectsFilesOnce();
    const objects = await files.getOrCreate(agentId);
    await removeEach(daemon, objects.containers(), containerPath, deps.logger, (id) =>
      objects.remove({ kind: "container", id }),
    );
    await removeEach(daemon, objects.networks(), networkPath, deps.logger, (id) =>
      objects.remove({ kind: "network", id }),
    );
    await removeEach(daemon, objects.volumes(), volumePath, deps.logger, (name) =>
      objects.remove({ kind: "volume", name }),
    );
    if (objects.containers().length + objects.networks().length + objects.volumes().length === 0) {
      await files.delete(agentId);
    }
  }
  return { remove };
}

async function removeEach<Id>(
  daemon: DockerDaemonClient,
  ids: readonly Id[],
  pathOf: (id: Id) => string,
  logger: DockerAccessLogger,
  remove: (id: Id) => Promise<void>,
): Promise<void> {
  for (const id of ids) {
    if (await removeFromDaemon(daemon, pathOf(id), logger)) await remove(id);
  }
}

function containerPath(id: ContainerId): string {
  return `/containers/${encodeURIComponent(id)}?force=1&v=1`;
}

function networkPath(id: NetworkId): string {
  return `/networks/${encodeURIComponent(id)}`;
}

function volumePath(name: VolumeName): string {
  return `/volumes/${encodeURIComponent(name)}`;
}

async function removeFromDaemon(
  daemon: DockerDaemonClient,
  path: string,
  logger: DockerAccessLogger,
): Promise<boolean> {
  const result = await daemon.requestJson("DELETE", path);
  if (result.reachable && (result.status < 300 || result.status === 404)) return true;
  const cause = result.reachable ? `status ${result.status}` : result.reason;
  logger.warn(
    `nono-paseo: removing the agent's Docker object ${path} failed (${cause}); it stays saved for the next plugin start`,
  );
  return false;
}
