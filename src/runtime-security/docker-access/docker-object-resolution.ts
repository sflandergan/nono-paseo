import { isJsonObject } from "./strict-json.ts";
import {
  parseContainerId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "./docker-object-id.ts";
import type { ContainerReference, NetworkReference } from "./docker-object-reference.ts";
import { upstreamJsonRequest } from "./upstream.ts";

/** A network as the daemon identifies it: its full ID and its name. */
export interface NetworkIdentity {
  readonly id: NetworkId;
  readonly name: string;
}

/** Every container and network reference and exec instance one request names. */
export interface ReferenceSet {
  readonly containers: readonly ContainerReference[];
  readonly networks: readonly NetworkReference[];
  readonly execs: readonly ExecId[];
  /** Raw values from the request that are not container references; each is denied as not found. */
  readonly unknownContainers: readonly string[];
  /** Raw values from the request that are not network references; each is denied as not found. */
  readonly unknownNetworks: readonly string[];
}

/** A request that names no container, network, or exec instance. */
export const NO_REFERENCES: ReferenceSet = {
  containers: [],
  networks: [],
  execs: [],
  unknownContainers: [],
  unknownNetworks: [],
};

/**
 * The daemon's answers for the references a request uses, looked up by the proxy before judging.
 * `null` means the daemon knows no such container, network, or exec instance.
 */
export interface ResolvedDockerObjects {
  containerId(reference: ContainerReference): ContainerId | null;
  network(reference: NetworkReference): NetworkIdentity | null;
  /** The container an exec instance runs in, as the daemon reports it. */
  containerOfExec(execId: ExecId): ContainerId | null;
}

/** The daemon's answers, or why they could not be read. */
export type DockerObjectResolution =
  | { readonly reachable: true; readonly resolved: ResolvedDockerObjects }
  | { readonly reachable: false; readonly reason: string };

/**
 * Asks the daemon what each container and network name means right now and which container each
 * exec instance runs in, with one inspect per distinct reference. A reference the daemon does not
 * answer with `200` resolves to `null`.
 */
export async function resolveDockerObjectReferences(
  socketPath: string,
  references: ReferenceSet,
): Promise<DockerObjectResolution> {
  const containers = new Map<ContainerReference, ContainerId | null>();
  const networks = new Map<NetworkReference, NetworkIdentity | null>();
  const execs = new Map<ExecId, ContainerId | null>();
  for (const reference of new Set(references.containers)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/containers/${encodeURIComponent(reference)}/json`);
    if (!result.reachable) return result;
    containers.set(reference, result.status === 200 ? parseContainerId(stringField(result.json, "Id")) : null);
  }
  for (const reference of new Set(references.networks)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/networks/${encodeURIComponent(reference)}`);
    if (!result.reachable) return result;
    networks.set(reference, result.status === 200 ? networkIdentity(result.json) : null);
  }
  for (const execId of new Set(references.execs)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/exec/${encodeURIComponent(execId)}/json`);
    if (!result.reachable) return result;
    execs.set(execId, result.status === 200 ? parseContainerId(stringField(result.json, "ContainerID")) : null);
  }
  return {
    reachable: true,
    resolved: {
      containerId: (reference) => containers.get(reference) ?? null,
      network: (reference) => networks.get(reference) ?? null,
      containerOfExec: (execId) => execs.get(execId) ?? null,
    },
  };
}

/**
 * The full ID of a container reference the proxy already resolved. Throws instead of forwarding a
 * name: the request policy denies an unknown reference before any rule can allow the request.
 */
export function resolvedContainerId(reference: ContainerReference, resolved: ResolvedDockerObjects): ContainerId {
  const id = resolved.containerId(reference);
  if (id === null) throw new Error(`The container reference "${reference}" was not resolved before it was used.`);
  return id;
}

/**
 * The full ID of a network reference the proxy already resolved. Throws instead of forwarding a
 * name, for the same reason as `resolvedContainerId`.
 */
export function resolvedNetworkId(reference: NetworkReference, resolved: ResolvedDockerObjects): NetworkId {
  const network = resolved.network(reference);
  if (network === null) throw new Error(`The network reference "${reference}" was not resolved before it was used.`);
  return network.id;
}

function networkIdentity(json: unknown): NetworkIdentity | null {
  const id = parseNetworkId(stringField(json, "Id"));
  const name = stringField(json, "Name");
  return id === null || name === null ? null : { id, name };
}

function stringField(json: unknown, field: string): string | null {
  return isJsonObject(json) && typeof json[field] === "string" ? json[field] : null;
}
