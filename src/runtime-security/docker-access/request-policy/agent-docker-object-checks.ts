import type { AgentDockerObjectsSnapshot } from "../agent-docker-objects.ts";
import { parseContainerId, type ExecId } from "../docker-object-id.ts";
import type { ContainerReference, NetworkReference } from "../docker-object-reference.ts";
import { parseVolumeName } from "../volume-name.ts";
import { deny, type Deny } from "./docker-policy-decision.ts";
import { isSharedNetwork } from "./docker-network-modes.ts";
import type { ResolvedDockerObjects } from "./resolved-docker-objects.ts";

/**
 * The agent's Docker object ownership checks: a predicate for container IDs in daemon replies, and
 * denials that accept the agent's object, shared network, or exec instance and otherwise refuse it.
 */

/** True when the value is the full ID of one of the agent's containers. */
export function isAgentContainer(value: unknown, agent: AgentDockerObjectsSnapshot): boolean {
  const id = parseContainerId(value);
  return id !== null && agent.containers.has(id);
}

/** A denial unless the container is one of the agent's, else `null`. */
export function denyUnlessAgentContainer(
  reference: ContainerReference,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const id = dockerObjects.containerId(reference);
  return id !== null && agent.containers.has(id)
    ? null
    : deny(`container "${reference}" does not belong to this agent`, "forbidden");
}

/** A denial unless the network is one of the agent's, else `null`. */
export function denyUnlessAgentNetwork(
  reference: NetworkReference,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const network = dockerObjects.network(reference);
  return network !== null && agent.networks.has(network.id)
    ? null
    : deny(`network "${reference}" does not belong to this agent`, "forbidden");
}

/** A denial unless the network is the agent's or a shared network, else `null`. */
export function denyUnlessAgentOrSharedNetwork(
  reference: NetworkReference,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const network = dockerObjects.network(reference);
  const allowed =
    network !== null && (agent.networks.has(network.id) || isSharedNetwork(network.name));
  return allowed ? null : deny(`network "${reference}" does not belong to this agent`, "forbidden");
}

/** A denial unless the volume name is one of the agent's, else `null`. */
export function denyUnlessAgentVolume(
  name: string,
  agent: AgentDockerObjectsSnapshot,
): Deny | null {
  const volumeName = parseVolumeName(name);
  return volumeName !== null && agent.volumes.has(volumeName)
    ? null
    : deny(`volume "${name}" does not belong to this agent`, "forbidden");
}

/** A denial unless the exec instance runs in one of the agent's containers, else `null`. */
export function denyUnlessExecInAgentContainer(
  execId: ExecId,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const execInstance = dockerObjects.execInstance(execId);
  if (execInstance === null) return deny(`no such exec instance: ${execId}`, "not-found");
  return agent.containers.has(execInstance.containerId)
    ? null
    : deny(
        `exec instance ${execId} runs in a container that does not belong to this agent`,
        "forbidden",
      );
}
