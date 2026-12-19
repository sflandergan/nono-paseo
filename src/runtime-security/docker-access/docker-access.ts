import type { PluginHookContext } from "@getpaseo/plugin/server";
import { realpath } from "node:fs/promises";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "./agent-docker-objects-file.ts";
import { createAgentDockerObjectsRemoval } from "./agent-docker-objects-removal.ts";
import { createAgentProxyRegistry } from "./agent-proxy-registry.ts";
import { createArchivedAgentCleanUp } from "./archived-agent-clean-up.ts";
import { dockerBuilderIdleMs } from "./docker-builder/docker-builder-idle-watchdog.ts";
import {
  writeBuildxBuilderDefinition,
  type BuildxBuilderDefinition,
} from "./docker-builder/buildx-builder-definition.ts";
import { createDockerBuilders, type DockerBuilders } from "./docker-builder/docker-builders.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import type { DockerAccessOpening } from "./docker-access-opening.ts";
import { createDockerDaemonSocket, type DockerDaemonSocket } from "./docker-daemon-socket.ts";
import { unixSocketPath } from "./unix-socket-path.ts";

/**
 * The Docker access lifecycle for one plugin process: composes the daemon socket, buildx builder
 * definitions, Docker builders, proxy registry, archived-object removal, and plugin-start clean-up.
 */

/** What Docker access needs from the plugin process. */
export interface DockerAccessDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** Resolves the canonical Paseo home; defaults to the trusted plugin environment's `PASEO_HOME`. */
  readonly resolvePaseoHome?: () => Promise<DirectoryPath>;
  /** Environment read for the Docker endpoint; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Docker access across the agent lifecycle for one plugin process.
 *
 * Docker access never refuses an opening. A proxy listens from the agent's first opening until
 * the agent is archived; closing an agent leaves both the proxy and its Docker objects in place.
 */
export interface DockerAccess {
  /**
   * Starts or reuses the agent's Docker daemon proxy, writes its buildx builder definition, and
   * starts pulling the Docker builder image; `null` when Docker access is unavailable, with the
   * reason reported once per process. A failed buildx builder definition is reported and leaves
   * `buildx` null. Never throws.
   */
  openAgent(agentId: AgentId, context: PluginHookContext): Promise<DockerAccessOpening | null>;
  /**
   * Stops the agent's proxy and forgets its Docker builder, waiting for its provisioning, then
   * removes its Docker objects from the daemon, containers first, then networks, then volumes;
   * once nothing is left its buildx directory is deleted before its file.
   */
  archiveAgent(agentId: AgentId, context: PluginHookContext): Promise<void>;
  /**
   * Closes every proxy listener and keeps every agent's Docker objects, then waits for the
   * plugin-start clean-up when a hook has already started it.
   */
  shutdown(): Promise<void>;
}

/**
 * Creates Docker access for one plugin process.
 *
 * The first hook starts the clean-up of archived and missing agents' Docker objects and the idle
 * watchdogs of live agents' running Docker builders in the background. Each opening writes the
 * agent's buildx builder definition and starts pulling the Docker builder image. Archiving stops
 * an agent's proxy and forgets its Docker builder, waiting for its provisioning, before removing
 * its Docker objects. Shutdown stops every proxy without deleting any agent's Docker objects; only
 * archiving removes them.
 */
export function createDockerAccess(deps: DockerAccessDependencies): DockerAccess {
  const env = deps.env ?? process.env;
  const daemonSocket = createDockerDaemonSocket(env, deps.logger);
  const resolvePaseoHome = deps.resolvePaseoHome ?? resolvePaseoHomeDirectory;
  const loadAgentDockerObjectsFiles = memoizeAgentDockerObjectsFiles(resolvePaseoHome, deps.logger);
  const dockerBuilders = createDockerBuilders({
    logger: deps.logger,
    daemonSocket,
    idleMs: dockerBuilderIdleMs(env),
  });
  const proxyRegistry = createAgentProxyRegistry({
    logger: deps.logger,
    daemonSocket,
    resolvePaseoHome,
    loadAgentDockerObjectsFiles,
    dockerBuilders,
  });
  const removal = createAgentDockerObjectsRemoval({
    logger: deps.logger,
    daemonSocket,
    loadAgentDockerObjectsFiles,
    resolvePaseoHome,
    dockerBuilders,
  });
  const cleanUp = createArchivedAgentCleanUp({
    logger: deps.logger,
    loadAgentDockerObjectsFiles,
    removal,
    dockerBuilders,
  });
  return {
    async openAgent(agentId, context) {
      cleanUp.start(context);
      const proxy = await proxyRegistry.open(agentId);
      if (proxy === null) return null;
      const buildx = await writeBuildxDefinition(agentId, {
        logger: deps.logger,
        env,
        daemonSocket,
        resolvePaseoHome,
        dockerBuilders,
      });
      return { socketPath: proxy.socketPath, buildx };
    },
    async archiveAgent(agentId, context) {
      cleanUp.start(context);
      await proxyRegistry.stop(agentId);
      await removal.remove(agentId);
    },
    async shutdown() {
      await proxyRegistry.stopAll();
      await cleanUp.finish();
      dockerBuilders.close();
    },
  };
}

interface BuildxDefinitionDependencies {
  readonly logger: DockerAccessLogger;
  readonly env: NodeJS.ProcessEnv;
  readonly daemonSocket: DockerDaemonSocket;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly dockerBuilders: DockerBuilders;
}

/**
 * Writes the agent's buildx builder definition and, when that works, starts pulling the Docker
 * builder image. A failure is reported and returns `null`: a failed Docker access setup never
 * refuses a launch.
 */
async function writeBuildxDefinition(
  agentId: AgentId,
  deps: BuildxDefinitionDependencies,
): Promise<BuildxBuilderDefinition | null> {
  try {
    const availableSocket = await deps.daemonSocket.available();
    if (availableSocket === null) return null;
    const daemonSocket = unixSocketPath(await realpath(availableSocket), "Docker daemon socket");
    const definition = await writeBuildxBuilderDefinition({
      paseoHome: await deps.resolvePaseoHome(),
      agentId,
      daemonSocket,
      env: deps.env,
    });
    deps.dockerBuilders.pullImageInBackground();
    return definition;
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: the buildx builder definition for agent "${agentId}" could not be written (${describeError(error)}); opening with the legacy builder only`,
    );
    return null;
  }
}

/**
 * Returns the shared files that keep agents' Docker objects, resolving the Paseo home on first
 * call; a rejection is not cached.
 */
function memoizeAgentDockerObjectsFiles(
  resolvePaseoHome: () => Promise<DirectoryPath>,
  logger: DockerAccessLogger,
): () => Promise<AgentDockerObjectsFiles> {
  let pendingFiles: Promise<AgentDockerObjectsFiles> | null = null;
  return () => {
    if (pendingFiles !== null) return pendingFiles;
    const pending = resolvePaseoHome().then((paseoHome) =>
      agentDockerObjectsFiles(paseoHome, logger),
    );
    pendingFiles = pending;
    void pending.catch(() => {
      if (pendingFiles === pending) pendingFiles = null;
    });
    return pending;
  };
}
