import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import {
  agentContainerEntry,
  anyValue,
  checkAllowedFields,
  listOf,
  mustBeEmpty,
  objectWith,
  oneOf,
  stringValue,
  unreviewedParameter,
  type AllowedFieldCheck,
  type AllowedFieldTable,
} from "../allowed-fields.ts";
import type { AgentDockerObjectsView, DockerRequestReading, RouteRule } from "../docker-request-policy.ts";
import { parseContainerId, parseNetworkId, type NetworkId } from "../docker-object-id.ts";
import { containerReference, networkReference, type ContainerReference, type NetworkReference } from "../docker-object-reference.ts";
import {
  resolvedContainerId,
  type ReferenceSet,
  type ResolvedDockerObjects,
} from "../docker-object-resolution.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import { clientLabels, withOwnerLabel } from "../owner-label.ts";
import { isJsonObject } from "../strict-json.ts";

/** The daemon's default bridge network: any agent may join, inspect, or connect to it without owning it. */
export const DEFAULT_DOCKER_BRIDGE_NETWORK = "bridge";

/** The mode that turns container networking off; always allowed as a network mode. */
export const NO_NETWORKING_MODE = "none";

/** The host's own network; never allowed for a sandboxed container. */
export const HOST_NETWORK_MODE = "host";

/** The mode that asks the daemon for its default network. */
const DAEMON_DEFAULT_NETWORK_MODE = "default";

/** True for the default Docker bridge network. */
export function isDefaultDockerBridgeNetwork(name: string): boolean {
  return name === DEFAULT_DOCKER_BRIDGE_NETWORK;
}

/** True for the "no networking" mode. */
export function isNoNetworking(name: string): boolean {
  return name === NO_NETWORKING_MODE;
}

/** True for the host network, which the policy always denies. */
export function isHostNetwork(name: string): boolean {
  return name === HOST_NETWORK_MODE;
}

/** True for `""` and `default`, which both mean the daemon's default network. */
export function isDaemonDefaultNetworkMode(name: string): boolean {
  return name === "" || name === DAEMON_DEFAULT_NETWORK_MODE;
}

/** True when a build's network mode names no network the proxy must look up. */
export function isBuildNetworkModeWithoutLookup(mode: string): boolean {
  return isDaemonDefaultNetworkMode(mode) || isDefaultDockerBridgeNetwork(mode) || isNoNetworking(mode);
}

/** The full ID of the agent-owned network a name refers to, or `null` when it is not the agent's. */
export function ownedNetworkId(
  name: string,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): NetworkId | null {
  const reference = networkReference(name);
  const network = reference === null ? null : resolved.network(reference);
  return network !== null && objects.hasNetwork(network.id) ? network.id : null;
}

/** Endpoint settings for a network a container joins; the ID fields are daemon output and must stay empty. */
const ENDPOINT_FIELDS: AllowedFieldTable = {
  IPAMConfig: objectWith({ IPv4Address: stringValue, IPv6Address: stringValue, LinkLocalIPs: anyValue }),
  Links: listOf(agentContainerEntry),
  Aliases: anyValue,
  DriverOpts: mustBeEmpty,
  GwPriority: anyValue,
  MacAddress: anyValue,
  NetworkID: mustBeEmpty,
  EndpointID: mustBeEmpty,
  Gateway: anyValue,
  IPAddress: anyValue,
  IPPrefixLen: anyValue,
  IPv6Gateway: anyValue,
  GlobalIPv6Address: anyValue,
  GlobalIPv6PrefixLen: anyValue,
  DNSNames: anyValue,
};

/**
 * Checks a container create's `EndpointsConfig` map: every endpoint network must be the agent's or
 * one the agent may share, and every endpoint must carry only reviewed settings.
 */
export const networkEndpoints: AllowedFieldCheck = (value, field, objects) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return `${field} must be an object`;
  for (const [network, endpoint] of Object.entries(value)) {
    const denial =
      endpointNetworkDenial(network, objects) ??
      objectWith(ENDPOINT_FIELDS)(endpoint, `endpoint "${network}"`, objects);
    if (denial !== null) return denial;
  }
  return null;
};

const NETWORK_CREATE_FIELDS: AllowedFieldTable = {
  Name: stringValue,
  Driver: oneOf(["", "bridge"]),
  Scope: oneOf(["", "local"]),
  EnableIPv4: anyValue,
  EnableIPv6: anyValue,
  IPAM: objectWith({
    Driver: oneOf(["", "default"]),
    Options: mustBeEmpty,
    Config: listOf(objectWith({ Subnet: stringValue, IPRange: stringValue, Gateway: stringValue, AuxiliaryAddresses: anyValue })),
  }),
  Internal: anyValue,
  Attachable: anyValue,
  Ingress: mustBeEmpty,
  ConfigOnly: mustBeEmpty,
  ConfigFrom: mustBeEmpty,
  Options: objectWith({ "com.docker.network.driver.mtu": stringValue }),
  Labels: clientLabels,
};

const NETWORK_CONNECT_FIELDS: AllowedFieldTable = {
  Container: stringValue,
  EndpointConfig: objectWith(ENDPOINT_FIELDS),
};

const NETWORK_DISCONNECT_FIELDS: AllowedFieldTable = { Container: stringValue, Force: anyValue };

/** Allows a network create after field review and adds the owning agent's label. */
export const decideNetworkCreate: RouteRule = (reading, objects, resolved) =>
  labelledCreate(reading, objects, resolved);

/** Inspect of the agent's network or of a network any agent may share: the default bridge or none. */
export const decideNetworkInspect: RouteRule = (reading, objects, resolved) =>
  ownershipDecision(reading, objects, resolved, true);

/** Remove of the agent's network only; a shared network cannot be removed. */
export const decideNetworkRemove: RouteRule = (reading, objects, resolved) =>
  ownershipDecision(reading, objects, resolved, false);

/** Connects the agent's container to a network it owns or may share. */
export const decideNetworkConnect = networkMembershipChange(NETWORK_CONNECT_FIELDS, "network connect");
/** Disconnects the agent's container from a network it owns or may share. */
export const decideNetworkDisconnect = networkMembershipChange(NETWORK_DISCONNECT_FIELDS, "network disconnect");

/** Lists the container a network connect or disconnect body names, plus endpoint link sources. */
export function networkConnectReferences(body: Record<string, unknown> | null): ReferenceSet {
  const container = body?.["Container"];
  const fromContainer = typeof container === "string" ? containerReferences([container]) : [];
  return {
    containers: [
      ...fromContainer,
      ...containerReferences(stringList(objectField(body, "EndpointConfig")?.["Links"]).map(sourceOf)),
    ],
    networks: [],
    execs: [],
  };
}

/** Replaces the container name and endpoint link sources of a network connect body with full IDs. */
export function useFullIdsInNetworkConnect(body: Record<string, unknown>, resolved: ResolvedDockerObjects): void {
  const container = body["Container"];
  if (typeof container === "string") {
    const reference = containerReference(container);
    if (reference !== null) body["Container"] = resolvedContainerId(reference, resolved);
  }
  const endpoint = objectField(body, "EndpointConfig");
  if (endpoint !== null) replaceList(endpoint, "Links", (entry) => withSourceId(entry, resolved, true));
}

/** `GET /networks`: the agent's networks and the daemon's predefined networks, with only the agent's containers. */
export function filterNetworkList(body: unknown, objects: AgentDockerObjectsView): unknown {
  if (!Array.isArray(body)) return body;
  return body
    .filter(
      (row) =>
        isJsonObject(row) &&
        (isAgentNetwork(row["Id"], objects) || isListedPredefinedNetwork(String(row["Name"]))),
    )
    .map((row) => filterNetworkInspect(row, objects));
}

/** `GET /networks/{id}`: the attached-container map reduced to the agent's containers. */
export function filterNetworkInspect(body: unknown, objects: AgentDockerObjectsView): unknown {
  if (!isJsonObject(body) || !isJsonObject(body["Containers"])) return body;
  const containers = Object.entries(body["Containers"]).filter(([id]) => isAgentContainer(id, objects));
  return { ...body, Containers: Object.fromEntries(containers) };
}

/** Records a network the daemon created. */
export async function afterNetworkCreate(objects: AgentDockerObjects, daemonBody: unknown): Promise<void> {
  const id = parseNetworkId(stringField(daemonBody, "Id"));
  if (id !== null) await objects.add({ kind: "network", id });
}

/** Forgets a network the daemon removed. */
export async function afterNetworkRemove(objects: AgentDockerObjects, id: NetworkId | null): Promise<void> {
  if (id !== null) await objects.remove({ kind: "network", id });
}

function labelledCreate(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): DockerPolicyDecision {
  if (reading.body === null) return deny("a network create needs a JSON body", "malformed");
  const denial =
    unreviewedParameter(reading.query, []) ??
    checkAllowedFields(reading.body, NETWORK_CREATE_FIELDS, "network create", objects);
  if (denial !== null) return deny(denial, "forbidden");
  return allow(reading, resolved, { body: withOwnerLabel(structuredClone(reading.body), objects.agentId) });
}

function ownershipDecision(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
  allowShared: boolean,
): DockerPolicyDecision {
  const denial = networkOwnershipDenial(reading, objects, resolved, allowShared);
  return denial === null ? allow(reading, resolved) : deny(denial, "forbidden");
}

/** A denial reason unless the route's network is the agent's, or shared when `allowShared` is set. */
function networkOwnershipDenial(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
  allowShared: boolean,
): string | null {
  const reference = reading.route.reference?.type === "network" ? reading.route.reference.value : null;
  const network = reference === null ? null : resolved.network(reference);
  const shared = allowShared && network !== null && isSharedNetwork(network.name);
  if (network !== null && (objects.hasNetwork(network.id) || shared)) return null;
  return `network "${reference ?? ""}" does not belong to this agent`;
}

/** True for the networks any agent may inspect or connect to without owning them. */
function isSharedNetwork(name: string): boolean {
  return isDefaultDockerBridgeNetwork(name) || isNoNetworking(name);
}

/** True for the daemon's predefined networks that every agent's listing includes. */
function isListedPredefinedNetwork(name: string): boolean {
  return isDefaultDockerBridgeNetwork(name) || isHostNetwork(name) || isNoNetworking(name);
}

function isAgentNetwork(value: unknown, objects: AgentDockerObjectsView): boolean {
  const id = parseNetworkId(value);
  return id !== null && objects.hasNetwork(id);
}

function isAgentContainer(value: unknown, objects: AgentDockerObjectsView): boolean {
  const id = parseContainerId(value);
  return id !== null && objects.hasContainer(id);
}

/** Connect or disconnect: the network is the agent's or shared, and the container is the agent's. */
function networkMembershipChange(fields: AllowedFieldTable, label: string): RouteRule {
  return (reading, objects, resolved) => {
    const denial = networkOwnershipDenial(reading, objects, resolved, true);
    if (denial !== null) return deny(denial, "forbidden");
    if (reading.body === null) return deny(`a ${label} needs a JSON body`, "malformed");
    const body = structuredClone(reading.body);
    useFullIdsInNetworkConnect(body, resolved);
    const fieldDenial = checkAllowedFields(body, fields, label, objects);
    if (fieldDenial !== null) return deny(fieldDenial, "forbidden");
    const container = typeof body["Container"] === "string" ? body["Container"] : "";
    const id = parseContainerId(container);
    if (id === null || !objects.hasContainer(id)) {
      return deny(`container "${container}" does not belong to this agent`, "forbidden");
    }
    return allow(reading, resolved, { body });
  };
}

/** The endpoint network check: the daemon default, bridge, and none are shared, and host is denied. */
function endpointNetworkDenial(network: string, objects: AgentDockerObjectsView): string | null {
  if (
    isDaemonDefaultNetworkMode(network) ||
    isDefaultDockerBridgeNetwork(network) ||
    isNoNetworking(network)
  ) {
    return null;
  }
  if (isHostNetwork(network)) return "joining the host network is not allowed";
  const id = parseNetworkId(network);
  return id !== null && objects.hasNetwork(id) ? null : `network "${network}" does not belong to this agent`;
}

/** `<source>[:<suffix>]` with the source replaced by its full ID; a link keeps its name as alias. */
function withSourceId(entry: unknown, resolved: ResolvedDockerObjects, keepNameAsAlias: boolean): unknown {
  if (typeof entry !== "string") return entry;
  const [source = "", ...suffix] = entry.split(":");
  const reference = containerReference(source);
  if (reference === null) return entry;
  const id = resolvedContainerId(reference, resolved);
  const kept = suffix.length > 0 ? suffix : keepNameAsAlias ? [source] : [];
  return [id, ...kept].join(":");
}

function containerReferences(values: readonly string[]): ContainerReference[] {
  return values.flatMap((value) => {
    const reference = containerReference(value);
    return reference === null ? [] : [reference];
  });
}

function replaceList(object: Record<string, unknown>, field: string, map: (entry: unknown) => unknown): void {
  const value = object[field];
  if (Array.isArray(value)) object[field] = value.map(map);
}

function objectField(object: Record<string, unknown> | null | undefined, field: string): Record<string, unknown> | null {
  const value = object?.[field];
  return isJsonObject(value) ? value : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function sourceOf(entry: string): string {
  return entry.split(":")[0] ?? "";
}

function stringField(body: unknown, field: string): string | null {
  return isJsonObject(body) && typeof body[field] === "string" ? body[field] : null;
}
