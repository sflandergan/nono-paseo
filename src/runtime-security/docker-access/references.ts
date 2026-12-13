import { isJsonObject } from "./checked-json.ts";
import type { ReferenceSet, ResolvedReferences } from "./decisions.ts";

/** Network names that need no lookup; `host` is listed so the rules can refuse it by name. */
export const PREDEFINED_NETWORK_NAMES = ["", "default", "bridge", "none", "host"];

const CONTAINER_MODE_PREFIX = "container:";
const MODES_NAMING_CONTAINERS = ["PidMode", "IpcMode", "NetworkMode"] as const;

/**
 * Lists the containers and networks a container create body names: volumes-from and link
 * sources, `container:<name>` namespace modes, a user network mode, endpoint networks, and
 * endpoint links.
 */
export function containerCreateReferences(body: Record<string, unknown> | null): ReferenceSet {
  const hostConfig = objectField(body, "HostConfig");
  const containers = [
    ...stringList(hostConfig?.["VolumesFrom"]).map(sourceOf),
    ...stringList(hostConfig?.["Links"]).map(sourceOf),
    ...MODES_NAMING_CONTAINERS.flatMap((field) => containerOfMode(hostConfig?.[field])),
  ];
  const networks = networkOfMode(hostConfig?.["NetworkMode"]);
  const endpoints = objectField(objectField(body, "NetworkingConfig"), "EndpointsConfig") ?? {};
  for (const [network, endpoint] of Object.entries(endpoints)) {
    if (!PREDEFINED_NETWORK_NAMES.includes(network)) networks.push(network);
    if (isJsonObject(endpoint)) containers.push(...stringList(endpoint["Links"]).map(sourceOf));
  }
  return { containers, networks, execs: [] };
}

/** Replaces every container and network name in a container create body with the daemon's full ID. */
export function useFullIdsInContainerCreate(body: Record<string, unknown>, resolved: ResolvedReferences): void {
  const hostConfig = objectField(body, "HostConfig");
  if (hostConfig !== null) {
    replaceList(hostConfig, "VolumesFrom", (entry) => withSourceId(entry, resolved, false));
    replaceList(hostConfig, "Links", (entry) => withSourceId(entry, resolved, true));
    for (const field of MODES_NAMING_CONTAINERS) {
      if (Object.hasOwn(hostConfig, field)) hostConfig[field] = containerModeWithId(hostConfig[field], resolved);
    }
    if (Object.hasOwn(hostConfig, "NetworkMode")) {
      hostConfig["NetworkMode"] = networkModeWithId(hostConfig["NetworkMode"], resolved);
    }
  }
  const networking = objectField(body, "NetworkingConfig");
  const endpoints = objectField(networking, "EndpointsConfig");
  if (networking !== null && endpoints !== null) {
    networking["EndpointsConfig"] = endpointsWithIds(endpoints, resolved);
  }
}

/** Lists the container a network connect or disconnect body names, plus endpoint link sources. */
export function networkConnectReferences(body: Record<string, unknown> | null): ReferenceSet {
  const container = body?.["Container"];
  return {
    containers: [
      ...(typeof container === "string" ? [container] : []),
      ...stringList(objectField(body, "EndpointConfig")?.["Links"]).map(sourceOf),
    ],
    networks: [],
    execs: [],
  };
}

/** Replaces the container name and endpoint link sources of a network connect body with full IDs. */
export function useFullIdsInNetworkConnect(body: Record<string, unknown>, resolved: ResolvedReferences): void {
  const container = body["Container"];
  if (typeof container === "string") body["Container"] = resolved.containerId(container) ?? container;
  const endpoint = objectField(body, "EndpointConfig");
  if (endpoint !== null) replaceList(endpoint, "Links", (entry) => withSourceId(entry, resolved, true));
}

function endpointsWithIds(endpoints: Record<string, unknown>, resolved: ResolvedReferences): Record<string, unknown> {
  const result = Object.create(null) as Record<string, unknown>;
  for (const [network, endpoint] of Object.entries(endpoints)) {
    const key = PREDEFINED_NETWORK_NAMES.includes(network) ? network : (resolved.network(network)?.id ?? network);
    if (isJsonObject(endpoint)) replaceList(endpoint, "Links", (entry) => withSourceId(entry, resolved, true));
    result[key] = endpoint;
  }
  return result;
}

/** `<source>[:<suffix>]` with the source replaced by its full ID; a link keeps its name as alias. */
function withSourceId(entry: unknown, resolved: ResolvedReferences, keepNameAsAlias: boolean): unknown {
  if (typeof entry !== "string") return entry;
  const [source = "", ...suffix] = entry.split(":");
  const id = resolved.containerId(source) ?? source;
  const kept = suffix.length > 0 ? suffix : keepNameAsAlias ? [source] : [];
  return [id, ...kept].join(":");
}

function containerModeWithId(value: unknown, resolved: ResolvedReferences): unknown {
  if (typeof value !== "string" || !value.startsWith(CONTAINER_MODE_PREFIX)) return value;
  const reference = value.slice(CONTAINER_MODE_PREFIX.length);
  return `${CONTAINER_MODE_PREFIX}${resolved.containerId(reference) ?? reference}`;
}

function networkModeWithId(value: unknown, resolved: ResolvedReferences): unknown {
  if (typeof value !== "string" || value.startsWith(CONTAINER_MODE_PREFIX)) return value;
  return PREDEFINED_NETWORK_NAMES.includes(value) ? value : (resolved.network(value)?.id ?? value);
}

function containerOfMode(value: unknown): string[] {
  return typeof value === "string" && value.startsWith(CONTAINER_MODE_PREFIX)
    ? [value.slice(CONTAINER_MODE_PREFIX.length)]
    : [];
}

function networkOfMode(value: unknown): string[] {
  return typeof value === "string" && !value.startsWith(CONTAINER_MODE_PREFIX) && !PREDEFINED_NETWORK_NAMES.includes(value)
    ? [value]
    : [];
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
