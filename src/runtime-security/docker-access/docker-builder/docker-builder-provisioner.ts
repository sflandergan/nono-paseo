import type { AgentId } from "../../agent-id.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import type { ContainerId } from "../docker-object-id.ts";
import {
  createDockerBuilderContainer,
  findDockerBuilderContainerByName,
  inspectDockerBuilderContainer,
  isCurrentDockerBuilder,
  removeDockerBuilderContainer,
  startDockerBuilderContainer,
} from "./docker-builder-container.ts";
import type { DockerBuilderImage } from "./docker-builder-image.ts";
import { dockerBuilderNameFor } from "./docker-builder-name.ts";

/**
 * Provisions one agent's Docker builder: makes it exist from the pinned image, records it as an
 * Agent Docker object, and starts it, adopting the agent's builder when its name is held without
 * a record.
 */

/** Makes an agent's Docker builder run, adopting its unrecorded container when it holds its name. */
export interface DockerBuilderProvisioner {
  /**
   * Resolves when the Docker builder runs. Concurrent calls share one operation; a failed
   * operation is not remembered, so the next call tries again. Rejects with the reason, including
   * when a container that is not the agent's Docker builder holds the builder name.
   */
  provision(): Promise<void>;
  /** Resolves once any provisioning in progress has finished, whether it succeeded or failed. */
  settled(): Promise<void>;
}

/** What provisioning one agent's Docker builder needs. */
export interface DockerBuilderProvisionerDependencies {
  readonly agentId: AgentId;
  /**
   * The agent's Docker objects; the recorded container ID is how the builder is found afterwards,
   * and the name is consulted only to recover a lost record.
   */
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
  const id =
    (await createDockerBuilder(daemon, deps)) ??
    (await adoptUnrecordedDockerBuilder(daemon, deps)) ??
    (await createDockerBuilder(daemon, deps));
  if (id === null) throw nameHeldError(deps);
  await deps.objects.recordDockerBuilder(id);
  await startDockerBuilderContainer(daemon, id);
}

/**
 * Starts the recorded Docker builder when it is current and stopped. Returns false after it forgets
 * a builder that is missing or out of date, removing the latter.
 */
async function runRecordedBuilder(
  daemon: DockerDaemonClient,
  id: ContainerId,
  objects: AgentDockerObjects,
): Promise<boolean> {
  const state = await inspectDockerBuilderContainer(daemon, id);
  if (state !== null && isCurrentDockerBuilder(state)) {
    if (!state.running) await startDockerBuilderContainer(daemon, id);
    return true;
  }
  if (state !== null) await removeDockerBuilderContainer(daemon, id);
  await objects.remove({ kind: "container", id });
  return false;
}

/** Creates the container; `null` when the Docker builder name is already held. */
async function createDockerBuilder(
  daemon: DockerDaemonClient,
  deps: DockerBuilderProvisionerDependencies,
): Promise<ContainerId | null> {
  const creation = await createDockerBuilderContainer(daemon, deps.agentId);
  return creation.kind === "created" ? creation.id : null;
}

/**
 * Runs after a name conflict: finds the agent's Docker builder that still holds its name. Returns
 * `null` when the name is free again, because that builder was out of date and is now removed;
 * throws when another container holds the name.
 */
async function adoptUnrecordedDockerBuilder(
  daemon: DockerDaemonClient,
  deps: DockerBuilderProvisionerDependencies,
): Promise<ContainerId | null> {
  const id = await findDockerBuilderContainerByName(daemon, deps.agentId);
  if (id === null) throw nameHeldError(deps);
  const state = await inspectDockerBuilderContainer(daemon, id);
  if (state !== null && isCurrentDockerBuilder(state)) return id;
  if (state !== null) await removeDockerBuilderContainer(daemon, id);
  return null;
}

function nameHeldError(deps: DockerBuilderProvisionerDependencies): Error {
  return new Error(
    `the Docker builder name ${dockerBuilderNameFor(deps.agentId)} is held by a container that is not the agent's Docker builder`,
  );
}
