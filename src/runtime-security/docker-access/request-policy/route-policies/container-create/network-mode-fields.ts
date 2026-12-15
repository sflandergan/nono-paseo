import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import { networkReference } from "../../../docker-object-reference.ts";
import {
  isDaemonDefaultNetworkMode,
  isDefaultDockerBridgeNetwork,
  isHostNetwork,
  isNoNetworking,
} from "../../docker-network-modes.ts";
import { CONTAINER_MODE_PREFIX, parseContainerMode } from "../../docker-namespace-modes.ts";
import { nestedFields, objectKeyedBy } from "../../docker-field-policy-combinators.ts";
import type { DockerFieldPolicy } from "../../docker-field-policy.ts";
import { noDockerObjectReferences } from "../../docker-object-references.ts";
import { deny, type Deny } from "../../docker-policy-decision.ts";
import { networkEndpointFields } from "../../network-endpoint-fields.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";

/**
 * The network mode fields of a container create: the network mode, the namespace modes that name a
 * container, and the endpoint map keyed by network.
 */

/** The container's network mode: a predefined mode, the agent's network, or the agent's container. */
export const networkMode: DockerFieldPolicy = {
  references: (value) => {
    if (typeof value !== "string") return noDockerObjectReferences;
    if (value.startsWith(CONTAINER_MODE_PREFIX)) {
      const reference = parseContainerMode(value);
      return reference === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, containers: [reference] };
    }
    if (isPredefinedNetworkName(value)) return noDockerObjectReferences;
    const reference = networkReference(value);
    return reference === null
      ? noDockerObjectReferences
      : { ...noDockerObjectReferences, networks: [reference] };
  },
  review: (value, field, agent, dockerObjects) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
    if (
      isDaemonDefaultNetworkMode(value) ||
      isDefaultDockerBridgeNetwork(value) ||
      isNoNetworking(value)
    ) {
      return null;
    }
    if (isHostNetwork(value)) {
      return deny("NetworkMode host is not allowed for sandboxed containers", "forbidden");
    }
    if (value.startsWith(CONTAINER_MODE_PREFIX)) {
      return reviewContainerMode(
        value,
        "NetworkMode shares the namespace of a container that does not belong to this agent",
        agent,
        dockerObjects,
      );
    }
    return reviewNetworkReference(
      value,
      `NetworkMode names network "${value}", which does not belong to this agent`,
      agent,
      dockerObjects,
    );
  },
  forward: (value, dockerObjects) =>
    forwardContainerMode(value, dockerObjects) ?? forwardNetworkMode(value, dockerObjects),
};

/** The endpoint map of `NetworkingConfig`, keyed by network name and forwarded by network ID. */
export const endpointsConfig: DockerFieldPolicy = objectKeyedBy(
  endpointNetworkKey(),
  nestedFields(networkEndpointFields),
);

/** A `PidMode` or `IpcMode` value limited to the listed modes or the agent's container. */
export function containerNamespaceMode(allowedModes: readonly string[]): DockerFieldPolicy {
  return {
    references: (value) => {
      if (typeof value !== "string" || !value.startsWith(CONTAINER_MODE_PREFIX)) {
        return noDockerObjectReferences;
      }
      const reference = parseContainerMode(value);
      return reference === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, containers: [reference] };
    },
    review: (value, field, agent, dockerObjects) => {
      if (value === undefined || value === null) return null;
      if (typeof value !== "string") return deny(`${field} must be a string`, "forbidden");
      if (allowedModes.includes(value)) return null;
      if (value.startsWith(CONTAINER_MODE_PREFIX)) {
        return reviewContainerMode(
          value,
          `${field} shares the namespace of a container that does not belong to this agent`,
          agent,
          dockerObjects,
        );
      }
      return deny(`${field} value "${value}" is not allowed for sandboxed containers`, "forbidden");
    },
    forward: (value, dockerObjects) => forwardContainerMode(value, dockerObjects),
  };
}

/** The endpoint map key: a predefined network stays, and another key must be the agent's network. */
function endpointNetworkKey(): DockerFieldPolicy {
  return {
    references: (value) => {
      if (typeof value !== "string" || isPredefinedNetworkName(value)) {
        return noDockerObjectReferences;
      }
      const reference = networkReference(value);
      return reference === null
        ? noDockerObjectReferences
        : { ...noDockerObjectReferences, networks: [reference] };
    },
    review: (value, _field, agent, dockerObjects) => {
      if (typeof value !== "string") return deny("network name must be a string", "forbidden");
      if (
        isDaemonDefaultNetworkMode(value) ||
        isDefaultDockerBridgeNetwork(value) ||
        isNoNetworking(value)
      ) {
        return null;
      }
      if (isHostNetwork(value)) {
        return deny("joining the host network is not allowed", "forbidden");
      }
      const reference = networkReference(value);
      if (reference === null) return deny(`no such network: ${value}`, "not-found");
      const network = dockerObjects.network(reference);
      if (network === null) return deny(`no such network: ${value}`, "not-found");
      return agent.networks.has(network.id)
        ? null
        : deny(`network "${value}" does not belong to this agent`, "forbidden");
    },
    forward: (value, dockerObjects) => forwardNetworkMode(value, dockerObjects),
  };
}

/**
 * A denial unless `container:<reference>` names one of the agent's containers. The reason for a
 * container that belongs to another agent is the caller's, because each mode words it differently.
 */
function reviewContainerMode(
  mode: string,
  notAgentReason: string,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const source = mode.slice(CONTAINER_MODE_PREFIX.length);
  const reference = parseContainerMode(mode);
  if (reference === null) return deny(`no such container: ${source}`, "not-found");
  const id = dockerObjects.containerId(reference);
  if (id === null) return deny(`no such container: ${source}`, "not-found");
  return agent.containers.has(id) ? null : deny(notAgentReason, "forbidden");
}

/** A denial unless the network reference names one of the agent's networks, else `null`. */
function reviewNetworkReference(
  value: string,
  notAgentReason: string,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const reference = networkReference(value);
  if (reference === null) return deny(`no such network: ${value}`, "not-found");
  const network = dockerObjects.network(reference);
  if (network === null) return deny(`no such network: ${value}`, "not-found");
  return agent.networks.has(network.id) ? null : deny(notAgentReason, "forbidden");
}

/** The forwarded `container:<full ID>` mode, or `null` when the value is not a container mode. */
function forwardContainerMode(value: unknown, dockerObjects: ResolvedDockerObjects): string | null {
  if (typeof value !== "string" || !value.startsWith(CONTAINER_MODE_PREFIX)) return null;
  const reference = parseContainerMode(value);
  const id = reference === null ? null : dockerObjects.containerId(reference);
  return id === null ? value : `${CONTAINER_MODE_PREFIX}${id}`;
}

/** The network's full ID, or the value unchanged when it names no resolved network. */
function forwardNetworkMode(value: unknown, dockerObjects: ResolvedDockerObjects): unknown {
  if (typeof value !== "string" || isPredefinedNetworkName(value)) return value;
  const reference = networkReference(value);
  const network = reference === null ? null : dockerObjects.network(reference);
  return network === null ? value : network.id;
}

/** True for the network names a mode may carry without a daemon lookup, including the host. */
function isPredefinedNetworkName(value: string): boolean {
  return (
    isDaemonDefaultNetworkMode(value) ||
    isDefaultDockerBridgeNetwork(value) ||
    isNoNetworking(value) ||
    isHostNetwork(value)
  );
}
