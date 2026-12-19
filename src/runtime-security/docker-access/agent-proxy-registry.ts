import { join } from "node:path";
import type { AgentId } from "../agent-id.ts";
import { describeError } from "../error-description.ts";
import type { DirectoryPath } from "../profile-application/directory-path.ts";
import type { AgentDockerObjectsFiles } from "./agent-docker-objects-file.ts";
import { agentPathKeyFor } from "./agent-path-key.ts";
import type { DockerBuilders } from "./docker-builder/docker-builders.ts";
import type { DockerAccessLogger } from "./docker-access-logger.ts";
import { createDockerDaemonClient } from "./docker-daemon-client.ts";
import {
  startDockerDaemonProxy,
  type DockerDaemonProxy,
} from "./docker-daemon-proxy/docker-daemon-proxy.ts";
import type { DockerDaemonSocket } from "./docker-daemon-socket.ts";
import { unixSocketPath, type UnixSocketPath } from "./unix-socket-path.ts";

/**
 * The per-agent registry of Docker daemon proxies: starts each agent's proxy once and stops every
 * listener on shutdown.
 */

/** Starts or reuses one Docker daemon proxy per agent. */
export interface AgentProxyRegistry {
  /** Starts the agent's proxy or reuses the one already listening; `null` when unavailable. */
  open(agentId: AgentId): Promise<DockerDaemonProxy | null>;
  /** Stops the agent's proxy, whether it is starting or listening. */
  stop(agentId: AgentId): Promise<void>;
  /** Stops every agent's proxy. */
  stopAll(): Promise<void>;
}

/** What the agent proxy registry needs from the plugin process. */
export interface AgentProxyRegistryDependencies {
  /** Receives warnings about Docker access; every message is prefixed with `nono-paseo:`. */
  readonly logger: DockerAccessLogger;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** Resolves the canonical Paseo home directory. */
  readonly resolvePaseoHome: () => Promise<DirectoryPath>;
  /** Returns the shared files that keep agents' Docker objects. */
  readonly loadAgentDockerObjectsFiles: () => Promise<AgentDockerObjectsFiles>;
  /** The plugin-wide Docker builders. */
  readonly dockerBuilders: DockerBuilders;
}

/**
 * Creates the per-agent Docker daemon proxy registry for one plugin process.
 *
 * A proxy stays in the registry from the agent's first opening until the agent is stopped.
 */
export function createAgentProxyRegistry(deps: AgentProxyRegistryDependencies): AgentProxyRegistry {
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

  async function stopAll(): Promise<void> {
    await Promise.all([...proxies.keys()].map((agentId) => stop(agentId)));
  }

  return { open, stop, stopAll };
}

/**
 * Returns the agent's Docker daemon proxy socket path under the Paseo home.
 *
 * Throws when the path would exceed the unix socket limit; the caller opens the agent without
 * Docker access and reports why.
 */
export function dockerDaemonProxySocketPath(
  paseoHome: DirectoryPath,
  agentId: AgentId,
): UnixSocketPath {
  const socketPath = join(paseoHome, "nono-paseo", "docker", `${agentPathKeyFor(agentId)}.sock`);
  return unixSocketPath(socketPath, "Docker daemon proxy socket");
}

async function startAgentProxy(
  deps: AgentProxyRegistryDependencies,
  agentId: AgentId,
): Promise<DockerDaemonProxy | null> {
  try {
    const daemonSocket = await deps.daemonSocket.available();
    if (daemonSocket === null) return null;
    const paseoHome = await deps.resolvePaseoHome();
    const socketPath = dockerDaemonProxySocketPath(paseoHome, agentId);
    const files = await deps.loadAgentDockerObjectsFiles();
    const objects = await files.getOrCreate(agentId);
    return await startDockerDaemonProxy({
      socketPath,
      daemon: createDockerDaemonClient(daemonSocket),
      objects,
      dockerBuilder: deps.dockerBuilders.forAgent(agentId, objects),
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
