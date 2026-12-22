import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import type { AgentDockerObjectsFiles } from "./agent-docker-objects-file.ts";
import { removeBuildxDirectory } from "./docker-builder/buildx-builder-definition.ts";
import type { DockerBuilders } from "./docker-builder/docker-builders.ts";
import { removeDockerClientConfigurationDirectory } from "./docker-client-configuration.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "./docker-daemon-client.ts";
import type { DockerDaemonSocket } from "./docker-daemon-socket.ts";
import type { ContainerId, NetworkId } from "./docker-object-id.ts";
import type { VolumeName } from "./volume-name.ts";

/**
 * Forgets an archived agent's Docker builder, waiting for any provisioning in progress, then
 * removes its Docker objects from the daemon, containers first, then networks, then volumes, then
 * the Docker workspace volume, and deletes its buildx and Docker client configuration directories
 * and file; a directory that cannot be removed is reported and keeps the agent's file for the next
 * plugin start.
 */

/** Removes an archived agent's Docker objects from the daemon. */
export interface AgentDockerObjectsRemoval {
  /**
   * Forgets the agent's Docker builder, waiting for its provisioning, then removes the objects
   * containers first, then networks, then volumes, then the Docker workspace volume, and once
   * nothing is left deletes its buildx and Docker client configuration directories before its
   * file; a directory that cannot be removed is reported and keeps the agent's file for the next
   * plugin start.
   */
  remove(agentId: AgentId): Promise<void>;
}

/** What removing an agent's Docker objects needs from the plugin process. */
export interface AgentDockerObjectsRemovalDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** Returns the shared files that keep agents' Docker objects. */
  readonly loadAgentDockerObjectsFiles: () => Promise<AgentDockerObjectsFiles>;
  /** Resolves the canonical Paseo home directory. */
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  /** Forgets an archived agent's Docker builder, waiting for any provisioning in progress. */
  readonly dockerBuilders: Pick<DockerBuilders, "forgetAgent">;
}

/**
 * Creates the removal of an archived agent's Docker objects for one plugin process.
 *
 * The agent's buildx and Docker client configuration directories and file are deleted once the
 * daemon confirms or reports missing every object; a directory that cannot be removed is reported
 * and keeps the agent's file for the next plugin start.
 */
export function createAgentDockerObjectsRemoval(
  deps: AgentDockerObjectsRemovalDependencies,
): AgentDockerObjectsRemoval {
  async function remove(agentId: AgentId): Promise<void> {
    await deps.dockerBuilders.forgetAgent(agentId);
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return;
    const daemon = createDockerDaemonClient(daemonSocket);
    const files = await deps.loadAgentDockerObjectsFiles();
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
    await removeDockerWorkspaceVolume(daemon, objects, deps.logger);
    if (hasNothingLeft(objects)) {
      const buildxGone = await removeBuildxDirectoryOf(agentId);
      const dockerClientConfigurationGone =
        await removeDockerClientConfigurationDirectoryOf(agentId);
      if (buildxGone && dockerClientConfigurationGone) await files.delete(agentId);
    }
  }
  /** Returns whether the directory is gone; on failure the agent's file stays so the plugin-start clean-up retries. */
  async function removeBuildxDirectoryOf(agentId: AgentId): Promise<boolean> {
    try {
      await removeBuildxDirectory(await deps.resolvePaseoHome(), agentId);
      return true;
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: removing the buildx directory of agent "${agentId}" failed (${describeError(error)}); it stays on disk and the next plugin start retries`,
      );
      return false;
    }
  }
  /** Returns whether the directory is gone; on failure the agent's file stays so the plugin-start clean-up retries. */
  async function removeDockerClientConfigurationDirectoryOf(agentId: AgentId): Promise<boolean> {
    try {
      await removeDockerClientConfigurationDirectory(await deps.resolvePaseoHome(), agentId);
      return true;
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: removing the Docker client configuration directory of agent "${agentId}" failed (${describeError(error)}); it stays on disk and the next plugin start retries`,
      );
      return false;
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

/** Removing this volume never deletes files of the workspace directory it is bound to. */
async function removeDockerWorkspaceVolume(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
  logger: DockerAccessLogger,
): Promise<void> {
  const volume = objects.dockerWorkspaceVolume();
  if (volume === null) return;
  if (await removeFromDaemon(daemon, volumePath(volume.name), logger)) {
    await objects.forgetDockerWorkspaceVolume();
  }
}

function hasNothingLeft(objects: AgentDockerObjects): boolean {
  const listed = objects.containers().length + objects.networks().length + objects.volumes().length;
  return listed === 0 && objects.dockerWorkspaceVolume() === null;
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
