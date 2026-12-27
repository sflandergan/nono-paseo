import type { AgentId } from "../../agent-id.ts";
import { describeError } from "../../error-description.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { PluginLogger } from "../../plugin-logger.ts";
import { createDockerDaemonClient, type DockerDaemonClient } from "../docker-daemon-client.ts";
import type { DockerDaemonSocket } from "../docker-daemon-socket.ts";
import type { ContainerId } from "../docker-object-id.ts";
import {
  inspectDockerBuilderContainer,
  stopDockerBuilderContainer,
} from "./docker-builder-container.ts";
import { createDockerBuilderIdleWatchdog } from "./docker-builder-idle-watchdog.ts";
import { createDockerBuilderImage } from "./docker-builder-image.ts";
import { dockerBuilderNameFor, type DockerBuilderName } from "./docker-builder-name.ts";
import {
  createDockerBuilderProvisioner,
  type DockerBuilderProvisioner,
} from "./docker-builder-provisioner.ts";
import { createDockerImageMirror, type DockerImageMirror } from "./docker-image-mirror.ts";

/**
 * The plugin-wide Docker builders: composes the pinned image, each agent's provisioning and Docker
 * image mirror, and the idle watchdog, and gives each agent's Docker daemon proxy its view of its
 * own Docker builder.
 */

/** One agent's Docker builder as its Docker daemon proxy sees it. */
export interface AgentDockerBuilder {
  readonly name: DockerBuilderName;
  /**
   * Waits for any stop of the Docker builder in progress, provisions it (it exists, is current,
   * and runs), then starts its idle watchdog's countdown unless an exec connection is open, the
   * agent was forgotten, or the plugin is closed. Rejects with the reason when it cannot.
   */
  provision(): Promise<void>;
  /**
   * Provisions the Docker builder and makes its Docker image mirror ready, so the build that
   * connects next can use the daemon's images as bases. Rejects only when provisioning does.
   */
  ensureReadyForBuild(): Promise<void>;
  /**
   * Counts an exec connection into `containerId` as Docker builder activity when it is the
   * agent's recorded Docker builder; returns the function to call when the connection closes, or
   * `null` for any other container.
   */
  watchExecConnection(containerId: ContainerId): (() => void) | null;
}

/** The Docker builders of every agent in one plugin process. */
export interface DockerBuilders {
  /**
   * Returns the agent's Docker builder, bound to the agent's Docker objects. Reuses the agent's
   * provisioner while its Docker objects are unchanged, so concurrent reopenings share one
   * provisioning.
   */
  forAgent(agentId: AgentId, objects: AgentDockerObjects): AgentDockerBuilder;
  /** Starts pulling the pinned image; a failed pull is reported and otherwise ignored. */
  pullImageInBackground(): void;
  /**
   * Starts the agent's idle watchdog when its recorded Docker builder is running. Never rejects: a
   * failed check is reported.
   */
  startIdleWatchdog(agentId: AgentId, objects: AgentDockerObjects): Promise<void>;
  /**
   * Forgets an archived agent: closes its Docker image mirror channel for good, stops its idle
   * watchdog, so no countdown runs for it again, and resolves once any provisioning in progress
   * has finished, so the caller sees every container that provisioning recorded.
   */
  forgetAgent(agentId: AgentId): Promise<void>;
  /**
   * Closes every Docker image mirror channel for good, cancels every idle countdown, and prevents
   * a later provisioning from starting another; running Docker builders are left running.
   */
  close(): void;
}

/** What the Docker builders need from the plugin process. */
export interface DockerBuildersDependencies {
  readonly logger: PluginLogger;
  /** The host's Docker daemon socket check. */
  readonly daemonSocket: DockerDaemonSocket;
  /** How long a Docker builder may have no exec connection before it is stopped. */
  readonly idleMs: number;
}

/** Creates the Docker builders of one plugin process. */
export function createDockerBuilders(deps: DockerBuildersDependencies): DockerBuilders {
  const image = createDockerBuilderImage();
  const objectsByAgent = new Map<AgentId, AgentDockerObjects>();
  const provisioners = new Map<AgentId, DockerBuilderProvisioner>();
  const mirrors = new Map<AgentId, DockerImageMirror>();
  const stopsInFlight = new Map<AgentId, Promise<void>>();
  let closed = false;

  const idleWatchdog = createDockerBuilderIdleWatchdog({
    idleMs: deps.idleMs,
    stopDockerBuilder,
    logger: deps.logger,
  });

  return {
    forAgent,
    pullImageInBackground,
    startIdleWatchdog,
    forgetAgent,
    close,
  };

  async function daemon(): Promise<DockerDaemonClient> {
    const socket = await deps.daemonSocket.available();
    if (socket === null) throw new Error("the Docker daemon is unavailable");
    return createDockerDaemonClient(socket);
  }

  async function stopDockerBuilder(agentId: AgentId): Promise<void> {
    mirrors.get(agentId)?.closeChannel();
    const id = objectsByAgent.get(agentId)?.dockerBuilder() ?? null;
    const stopping =
      id === null
        ? Promise.resolve()
        : daemon().then((client) => stopDockerBuilderContainer(client, id));
    stopsInFlight.set(agentId, stopping);
    try {
      await stopping;
    } finally {
      if (stopsInFlight.get(agentId) === stopping) stopsInFlight.delete(agentId);
    }
  }

  function forAgent(agentId: AgentId, objects: AgentDockerObjects): AgentDockerBuilder {
    const provisioner = provisionerFor(agentId, objects);
    return {
      name: dockerBuilderNameFor(agentId),
      provision: () => provisionAgentDockerBuilder(agentId, objects, provisioner),
      async ensureReadyForBuild() {
        await provisionAgentDockerBuilder(agentId, objects, provisioner);
        const id = objects.dockerBuilder();
        if (id !== null) await mirrors.get(agentId)?.ensureReady(id);
      },
      watchExecConnection: (containerId) =>
        objects.dockerBuilder() === containerId ? idleWatchdog.connectionOpened(agentId) : null,
    };
  }

  function provisionerFor(agentId: AgentId, objects: AgentDockerObjects): DockerBuilderProvisioner {
    const existing = provisioners.get(agentId);
    if (existing !== undefined && objectsByAgent.get(agentId) === objects) return existing;

    objectsByAgent.set(agentId, objects);
    const provisioner = createDockerBuilderProvisioner({ agentId, objects, daemon, image });
    provisioners.set(agentId, provisioner);
    mirrors.get(agentId)?.shutDown();
    const hasOpenConnection = (): boolean => idleWatchdog.hasOpenConnection(agentId);
    mirrors.set(
      agentId,
      createDockerImageMirror({ agentId, daemon, hasOpenConnection, logger: deps.logger }),
    );
    return provisioner;
  }

  async function provisionAgentDockerBuilder(
    agentId: AgentId,
    objects: AgentDockerObjects,
    provisioner: DockerBuilderProvisioner,
  ): Promise<void> {
    await stopsInFlight.get(agentId)?.catch(() => {});
    await provisioner.provision();
    if (!closed && objectsByAgent.get(agentId) === objects) idleWatchdog.start(agentId);
  }

  function pullImageInBackground(): void {
    void daemon()
      .then((client) => image.ensurePresent(client))
      .catch((error: unknown) => {
        deps.logger.warn(
          `nono-paseo: pulling the Docker builder image failed (${describeError(error)}); it is pulled again when a build needs it`,
        );
      });
  }

  async function startIdleWatchdog(agentId: AgentId, objects: AgentDockerObjects): Promise<void> {
    objectsByAgent.set(agentId, objects);
    const id = objects.dockerBuilder();
    if (id === null) return;
    try {
      const state = await inspectDockerBuilderContainer(await daemon(), id);
      if (state?.running === true) idleWatchdog.start(agentId);
    } catch (error) {
      deps.logger.warn(
        `nono-paseo: could not check the Docker builder of agent "${agentId}" at plugin start (${describeError(error)}); it is checked again when the agent builds`,
      );
    }
  }

  async function forgetAgent(agentId: AgentId): Promise<void> {
    mirrors.get(agentId)?.shutDown();
    mirrors.delete(agentId);
    const provisioner = provisioners.get(agentId);
    objectsByAgent.delete(agentId);
    provisioners.delete(agentId);
    idleWatchdog.stop(agentId);
    await provisioner?.settled();
    idleWatchdog.stop(agentId);
  }

  function close(): void {
    closed = true;
    for (const mirror of mirrors.values()) mirror.shutDown();
    idleWatchdog.close();
  }
}
