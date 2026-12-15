import { join } from "node:path";
import type { PluginHookContext } from "@getpaseo/plugin/server";
import { agentIdFrom, type AgentId } from "../agent-id.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import { resolvePaseoHomeDirectory } from "../profile-application/opencode-runtime-directory.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "./agent-docker-objects-file.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "./docker-daemon-client.ts";
import { startDockerDaemonProxy, type DockerDaemonProxy } from "./docker-daemon-proxy.ts";
import { resolveDockerEndpoint } from "./docker-endpoint.ts";
import type { ContainerId, NetworkId } from "./docker-object-id.ts";
import { describeError } from "../error-description.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";
import type { VolumeName } from "./volume-name.ts";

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
   * Starts or reuses the agent's Docker daemon proxy and returns its socket path; `null` when
   * Docker access is unavailable, with the reason reported once per process. Never throws.
   */
  openAgent(agentId: AgentId, context: PluginHookContext): Promise<UnixSocketPath | null>;
  /**
   * Stops the agent's proxy, then removes its Docker objects from the daemon, containers first,
   * then networks, then volumes; the agent's file is deleted once nothing is left.
   */
  archiveAgent(agentId: AgentId, context: PluginHookContext): Promise<void>;
  /**
   * Closes every proxy listener and keeps every agent's Docker objects, then waits for the
   * plugin-start clean-up when a hook has already started it.
   */
  shutdown(): Promise<void>;
}

/** The host's Docker daemon socket that Docker access binds to when available. */
interface DockerDaemonSocket {
  /** The socket, or `null`; the reason for `null` is reported once per process. */
  available(): Promise<UnixSocketPath | null>;
}

/** Starts or reuses one Docker daemon proxy per agent. */
interface AgentProxyRegistry {
  /** Starts the agent's proxy or reuses the one already listening; `null` when unavailable. */
  open(agentId: AgentId): Promise<DockerDaemonProxy | null>;
  /** Stops the agent's proxy, whether it is starting or listening. */
  stop(agentId: AgentId): Promise<void>;
  /** Stops every agent's proxy. */
  closeAll(): Promise<void>;
}

/** Removes an archived agent's Docker objects from the daemon. */
interface AgentObjectsRemoval {
  /** Removes the objects containers first, then networks, then volumes. */
  remove(agentId: AgentId): Promise<void>;
}

/** The plugin-start clean-up of archived and missing agents' Docker objects. */
interface ArchivedAgentCleanUp {
  /** Starts the clean-up on the first call; later calls do nothing. */
  start(context: PluginHookContext): void;
  /** Resolves when the started clean-up finishes; resolves immediately when none started. */
  finish(): Promise<void>;
}

interface ProxyRegistryDependencies {
  readonly logger: DockerAccessLogger;
  readonly daemonSocket: DockerDaemonSocket;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly filesFor: (paseoHome: DirectoryPath) => AgentDockerObjectsFiles;
}

interface ObjectsRemovalDependencies {
  readonly logger: DockerAccessLogger;
  readonly daemonSocket: DockerDaemonSocket;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly filesFor: (paseoHome: DirectoryPath) => AgentDockerObjectsFiles;
}

interface ArchivedAgentCleanUpDependencies {
  readonly logger: DockerAccessLogger;
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  readonly filesFor: (paseoHome: DirectoryPath) => AgentDockerObjectsFiles;
  readonly removal: AgentObjectsRemoval;
}

/**
 * Returns the agent's Docker daemon proxy socket path under the Paseo home.
 *
 * Throws when the path would exceed the unix socket limit; the caller opens the agent without
 * Docker access and reports why.
 */
export function dockerSocketPathForAgent(paseoHome: string, agentId: string): UnixSocketPath {
  const socketPath = join(
    paseoHome,
    "nono-paseo",
    "docker",
    `${agentPathKeyFor(agentIdFrom(agentId))}.sock`,
  );
  return unixSocketPath(socketPath, "Docker daemon proxy socket");
}

/**
 * Creates Docker access for one plugin process.
 *
 * The first hook starts the clean-up of archived and missing agents in the background. Shutdown
 * stops every proxy without deleting any agent's Docker objects; only archiving removes them.
 */
export function createDockerAccess(deps: DockerAccessDependencies): DockerAccess {
  const daemonSocket = createDockerDaemonSocket(deps.env ?? process.env, deps.logger);
  const resolvePaseoHome = deps.resolvePaseoHome ?? resolvePaseoHomeDirectory;
  let files: AgentDockerObjectsFiles | null = null;
  const filesFor = (paseoHome: DirectoryPath): AgentDockerObjectsFiles => {
    files ??= agentDockerObjectsFiles(paseoHome, deps.logger);
    return files;
  };
  const proxies = createProxyRegistry({
    logger: deps.logger,
    daemonSocket,
    resolvePaseoHome,
    filesFor,
  });
  const removal = createAgentObjectsRemoval({
    logger: deps.logger,
    daemonSocket,
    resolvePaseoHome,
    filesFor,
  });
  const cleanUp = createArchivedAgentCleanUp({
    logger: deps.logger,
    resolvePaseoHome,
    filesFor,
    removal,
  });
  return {
    async openAgent(agentId, context) {
      cleanUp.start(context);
      const proxy = await proxies.open(agentId);
      return proxy?.socketPath ?? null;
    },
    async archiveAgent(agentId, context) {
      cleanUp.start(context);
      await proxies.stop(agentId);
      await removal.remove(agentId);
    },
    async shutdown() {
      await proxies.closeAll();
      await cleanUp.finish();
    },
  };
}

function createDockerDaemonSocket(
  env: NodeJS.ProcessEnv,
  logger: DockerAccessLogger,
): DockerDaemonSocket {
  let reportedUnavailable = false;
  return {
    async available() {
      const endpoint = await resolveDockerEndpoint(env);
      if (endpoint.available) return endpoint.socketPath;
      if (!reportedUnavailable) {
        reportedUnavailable = true;
        logger.warn(`nono-paseo: ${endpoint.reason}; covered agents open without Docker access`);
      }
      return null;
    },
  };
}

function createProxyRegistry(deps: ProxyRegistryDependencies): AgentProxyRegistry {
  const proxies = new Map<AgentId, Promise<DockerDaemonProxy | null>>();

  async function open(agentId: AgentId): Promise<DockerDaemonProxy | null> {
    let pending = proxies.get(agentId);
    if (pending === undefined) {
      pending = startAgentProxy(deps, agentId);
      proxies.set(agentId, pending);
    }
    const proxy = await pending;
    if (proxy === null && proxies.get(agentId) === pending) proxies.delete(agentId);
    return proxy;
  }

  async function stop(agentId: AgentId): Promise<void> {
    const pending = proxies.get(agentId);
    proxies.delete(agentId);
    const proxy = await pending;
    await proxy?.close();
  }

  async function closeAll(): Promise<void> {
    await Promise.all([...proxies.keys()].map((agentId) => stop(agentId)));
  }

  return { open, stop, closeAll };
}

async function startAgentProxy(
  deps: ProxyRegistryDependencies,
  agentId: AgentId,
): Promise<DockerDaemonProxy | null> {
  try {
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return null;
    const paseoHome = await deps.resolvePaseoHome();
    const socketPath = dockerSocketPathForAgent(paseoHome, agentId);
    const objects = await deps.filesFor(paseoHome).getOrCreate(agentId);
    return await startDockerDaemonProxy({
      socketPath,
      daemon: createDockerDaemonClient(daemonSocket),
      objects,
      logger: deps.logger,
    });
  } catch (error) {
    deps.logger.warn(
      `nono-paseo: Docker daemon proxy for agent "${agentId}" could not start ` +
        `(${describeError(error)}); opening without Docker access`,
    );
    return null;
  }
}

function createAgentObjectsRemoval(deps: ObjectsRemovalDependencies): AgentObjectsRemoval {
  async function remove(agentId: AgentId): Promise<void> {
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return;
    const daemon = createDockerDaemonClient(daemonSocket);
    const files = deps.filesFor(await deps.resolvePaseoHome());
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

function createArchivedAgentCleanUp(deps: ArchivedAgentCleanUpDependencies): ArchivedAgentCleanUp {
  let running: Promise<void> | null = null;
  function start(context: PluginHookContext): void {
    running ??= cleanUpArchivedAgents(context, deps).catch((error: unknown) => {
      deps.logger.warn(
        `nono-paseo: the clean-up of agents' Docker objects failed: ${describeError(error)}`,
      );
    });
  }
  return {
    start,
    async finish() {
      await running;
    },
  };
}

/** Removes the Docker objects of archived and missing agents; started by the first hook. */
async function cleanUpArchivedAgents(
  context: PluginHookContext,
  deps: ArchivedAgentCleanUpDependencies,
): Promise<void> {
  const files = deps.filesFor(await deps.resolvePaseoHome());
  for (const agentId of await files.agentsWithFiles()) {
    if (await isArchivedOrMissing(agentId, context, deps.logger))
      await deps.removal.remove(agentId);
  }
}

async function isArchivedOrMissing(
  agentId: AgentId,
  context: PluginHookContext,
  logger: DockerAccessLogger,
): Promise<boolean> {
  try {
    const result = await context.paseo.agents.ref(agentId).refresh();
    return result === null || Boolean(result.agent.archivedAt);
  } catch (error) {
    logger.warn(
      `nono-paseo: could not check agent "${agentId}" for Docker object cleanup (${describeError(error)}); keeping its Docker objects`,
    );
    return false;
  }
}
