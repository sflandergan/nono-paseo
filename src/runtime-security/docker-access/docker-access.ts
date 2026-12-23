import type { PluginHookContext, PluginLaunchWrap } from "@getpaseo/plugin/server";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import type { NonoQueryOptions } from "../profile-application/nono-directory-access.ts";
import { resolvePaseoHomeDirectory } from "../paseo-home.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "./agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "./agent-docker-objects.ts";
import { createAgentDockerObjectsRemoval } from "./agent-docker-objects-removal.ts";
import { createAgentProxyRegistry } from "./agent-proxy-registry.ts";
import { createArchivedAgentCleanUp } from "./archived-agent-clean-up.ts";
import { setupBuildxBuilderDefinition } from "./docker-builder/buildx-builder-definition.ts";
import { dockerBuilderIdleMs } from "./docker-builder/docker-builder-idle-watchdog.ts";
import { createDockerBuilders } from "./docker-builder/docker-builders.ts";
import { setupDockerClientConfiguration } from "./docker-client-configuration.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import type { AgentLaunchDockerAccess } from "./agent-launch-docker-access.ts";
import { createDockerDaemonSocket } from "./docker-daemon-socket.ts";
import { checkMountPermission } from "./docker-workspace-mounts/mount-permission-check.ts";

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
   * Starts or reuses the agent's Docker daemon proxy, saves the file that keeps the agent's Docker
   * objects before preparing its buildx builder definition and Docker client configuration
   * directory concurrently, and starts pulling the Docker builder image; `null` when Docker access
   * is unavailable, with the reason reported once per process. Writing the definition is aborted
   * by the opening's signal and stopped at `deadline`, the time by which the launch must be ready,
   * in epoch milliseconds. A failed buildx builder definition is reported and leaves `buildx`
   * null; a Docker client configuration directory that could not be created leaves
   * `dockerClientConfigurationDirectory` null. Never throws.
   */
  openAgent(
    agentId: AgentId,
    context: PluginHookContext,
    deadline: number,
  ): Promise<AgentLaunchDockerAccess | null>;
  /**
   * Checks whether the agent may use Docker workspace mounts and saves its workspace directory
   * identity. Call it after `openAgent` returned access. A refusal is logged with its reason.
   * Creates no volume. Never throws.
   */
  prepareMounts(
    agentId: AgentId,
    workspaceDirectory: DirectoryPath,
    launchWrap: PluginLaunchWrap,
    options: NonoQueryOptions,
  ): Promise<void>;
  /**
   * Stops the agent's proxy and forgets its Docker builder, waiting for its provisioning, then
   * removes its Docker objects from the daemon, containers first, then networks, then volumes,
   * then the Docker workspace volume; once nothing is left its buildx and Docker client
   * configuration directories are deleted before its file; a directory that cannot be removed is
   * reported and keeps the agent's file for the next plugin start.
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
 * watchdogs of live agents' running Docker builders in the background. Each opening saves the
 * file that keeps the agent's Docker objects, then writes its buildx builder definition and
 * prepares its Docker client configuration directory concurrently, and starts pulling the Docker
 * builder image. Archiving stops an agent's proxy and forgets its Docker builder, waiting for its
 * provisioning, before removing its Docker objects. Shutdown stops every proxy without deleting
 * any agent's Docker objects; only archiving removes them.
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
  async function agentDockerObjectsOf(agentId: AgentId): Promise<AgentDockerObjects> {
    const files = await loadAgentDockerObjectsFiles();
    return files.getOrCreate(agentId);
  }

  async function prepareMounts(
    agentId: AgentId,
    workspaceDirectory: DirectoryPath,
    launchWrap: PluginLaunchWrap,
    options: NonoQueryOptions,
  ): Promise<void> {
    try {
      const objects = await agentDockerObjectsOf(agentId);
      const { identity, permission } = await checkMountPermission(
        workspaceDirectory,
        launchWrap,
        options,
      );
      await objects.recordWorkspaceDirectory(identity, permission);
      if (!permission.allowed) warnMountsRefused(agentId, permission.reason);
    } catch (error) {
      warnMountsRefused(agentId, describeError(error));
    }
  }

  function warnMountsRefused(agentId: AgentId, reason: string): void {
    deps.logger.warn(
      `nono-paseo: agent "${agentId}" may not use Docker workspace mounts: ${reason}`,
    );
  }
  return {
    async openAgent(agentId, context, deadline) {
      cleanUp.start(context);
      const proxy = await proxyRegistry.open(agentId);
      if (proxy === null) return null;
      const objects = await agentDockerObjectsOf(agentId);
      objects.resetMountPermission();
      await objects.saveState();
      const [buildx, dockerClientConfigurationDirectory] = await Promise.all([
        setupBuildxBuilderDefinition(agentId, {
          logger: deps.logger,
          env,
          daemonSocket,
          resolvePaseoHome,
          pullImageInBackground: () => dockerBuilders.pullImageInBackground(),
          signal: context.signal,
          deadline,
        }),
        setupDockerClientConfiguration(agentId, {
          logger: deps.logger,
          env,
          daemonSocket,
          resolvePaseoHome,
          signal: context.signal,
          deadline,
        }),
      ]);
      return { socketPath: proxy.socketPath, buildx, dockerClientConfigurationDirectory };
    },
    prepareMounts,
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
