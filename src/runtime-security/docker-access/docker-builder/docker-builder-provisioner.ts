import type { AgentId } from "../../agent-id.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { ContainerId } from "../docker-object-id.ts";
import {
  createDockerBuilderContainer,
  inspectDockerBuilderContainer,
  removeDockerBuilderContainer,
  startDockerBuilderContainer,
} from "./docker-builder-container.ts";
import { DOCKER_BUILDER_IMAGE, type DockerBuilderImage } from "./docker-builder-image.ts";

/**
 * Provisions one agent's Docker builder: makes it exist from the pinned image, be recorded as an
 * Agent Docker object, and run.
 */

/** Makes an agent's Docker builder run. */
export interface DockerBuilderProvisioner {
  /**
   * Resolves when the Docker builder runs. Concurrent calls share one operation; a failed
   * operation is not remembered, so the next call tries again. Rejects with the reason.
   */
  provision(): Promise<void>;
  /** Resolves once any provisioning in progress has finished, whether it succeeded or failed. */
  settled(): Promise<void>;
}

/** What provisioning one agent's Docker builder needs. */
export interface DockerBuilderProvisionerDependencies {
  readonly agentId: AgentId;
  /** The agent's Docker objects; the recorded container ID is the only way the builder is found. */
  readonly objects: AgentDockerObjects;
  /** Resolves the host Docker daemon; rejects when it is unavailable. */
  readonly daemon: () => Promise<DockerDaemonClient>;
  readonly image: DockerBuilderImage;
}

/** Creates the provisioner of one agent's Docker builder. */
export function createDockerBuilderProvisioner(
  deps: DockerBuilderProvisionerDependencies,
): DockerBuilderProvisioner {
  let inFlight: Promise<void> | null = null;
  return {
    provision() {
      inFlight ??= provisionDockerBuilder(deps).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    settled() {
      return inFlight === null
        ? Promise.resolve()
        : inFlight.then(
            () => {},
            () => {},
          );
    },
  };
}

async function provisionDockerBuilder(deps: DockerBuilderProvisionerDependencies): Promise<void> {
  const daemon = await deps.daemon();
  const recorded = deps.objects.dockerBuilder();
  if (recorded !== null && (await runRecordedBuilder(daemon, recorded, deps.objects))) return;
  await deps.image.ensurePresent(daemon);
  const id = await createDockerBuilderContainer(daemon, deps.agentId);
  await deps.objects.recordDockerBuilder(id);
  await startDockerBuilderContainer(daemon, id);
}

/**
 * Starts the recorded Docker builder when it is current and stopped. Returns false after it
 * forgets a builder that is missing or created from another image, removing the latter.
 */
async function runRecordedBuilder(
  daemon: DockerDaemonClient,
  id: ContainerId,
  objects: AgentDockerObjects,
): Promise<boolean> {
  const state = await inspectDockerBuilderContainer(daemon, id);
  if (state?.image === DOCKER_BUILDER_IMAGE) {
    if (!state.running) await startDockerBuilderContainer(daemon, id);
    return true;
  }
  if (state !== null) await removeDockerBuilderContainer(daemon, id);
  await objects.remove({ kind: "container", id });
  return false;
}
