import { mkdir, realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import { resolveDirectoryPath, type DirectoryPath } from "../profile-application/directory-path.ts";
import type { FilePath } from "../profile-application/file-path.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import type { DockerDaemonSocket } from "./docker-daemon-socket.ts";
import {
  discoverDockerCliPlugins,
  type DockerCliPluginDiscovery,
  type DockerCliPluginName,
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
   * The resolved files of the Docker CLI plugins linked into the directory, in
   * `DOCKER_CLI_PLUGIN_NAMES` order with duplicates removed; the launch grants each read-only.
   */
  readonly dockerCliPluginFiles: readonly FilePath[];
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
 * plugin the host CLI reports for compose and buildx is resolved to its real file and linked as
 * `cli-plugins/docker-<name>`; one that is not reported, reported with an error, reported without
 * a path, not resolvable to a regular file, or unable to be linked is skipped with a warning
 * naming it, and a failed listing leaves the directory with no links. A failure to create the
 * directory is reported and returns `null`. It never rejects, so a failed setup never refuses a
 * launch.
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
    const dockerCliPluginFiles = await linkDockerCliPlugins(path, agentId, daemonSocket, deps);
    return { path, dockerCliPluginFiles };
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
  return join(
    paseoHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(agentId),
    "docker-config",
  );
}

async function recreateDirectory(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): Promise<DirectoryPath> {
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
): Promise<readonly FilePath[]> {
  let discovered: readonly DockerCliPluginDiscovery[];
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
  const linkedFiles: FilePath[] = [];
  for (const discovery of discovered) {
    if ("unusableBecause" in discovery) {
      warnDockerCliPluginNotLinked(deps.logger, agentId, discovery.name, discovery.unusableBecause);
      continue;
    }
    try {
      await linkDockerCliPlugin(directory, discovery.name, discovery.file);
      if (!linkedFiles.includes(discovery.file)) linkedFiles.push(discovery.file);
    } catch (error) {
      warnDockerCliPluginNotLinked(deps.logger, agentId, discovery.name, describeError(error));
    }
  }
  return linkedFiles;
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

async function linkDockerCliPlugin(
  directory: DirectoryPath,
  name: DockerCliPluginName,
  file: FilePath,
): Promise<void> {
  await mkdir(join(directory, "cli-plugins"), { recursive: true, mode: DIRECTORY_MODE });
  await symlink(file, join(directory, "cli-plugins", `docker-${name}`));
}
