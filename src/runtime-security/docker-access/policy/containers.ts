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
import { parseContainerId, parseNetworkId, type ContainerId } from "../docker-object-id.ts";
import {
  containerReference,
  networkReference,
  type ContainerReference,
  type NetworkReference,
} from "../docker-object-reference.ts";
import {
  resolvedContainerId,
  resolvedNetworkId,
  type ReferenceSet,
  type ResolvedDockerObjects,
} from "../docker-object-resolution.ts";
import { allow, deny, type DockerPolicyDecision } from "../docker-policy-decision.ts";
import { clientLabels, withOwnerLabel } from "../owner-label.ts";
import { isJsonObject } from "../strict-json.ts";
import { parseVolumeName, type VolumeName } from "../volume-name.ts";
import {
  isDaemonDefaultNetworkMode,
  isDefaultDockerBridgeNetwork,
  isHostNetwork,
  isNoNetworking,
  networkEndpoints,
} from "./networks.ts";
import { anonymousVolumeNames } from "./volumes.ts";

/** The prefix of a Docker mode that names another container, such as `container:<id>`. */
export const CONTAINER_MODE_PREFIX = "container:";

const MODES_NAMING_CONTAINERS = ["PidMode", "IpcMode", "NetworkMode"] as const;

const RESOURCE_LIMIT_FIELDS: AllowedFieldTable = {
  CpuShares: anyValue,
  Memory: anyValue,
  NanoCpus: anyValue,
  CgroupParent: mustBeEmpty,
  BlkioWeight: anyValue,
  BlkioWeightDevice: anyValue,
  BlkioDeviceReadBps: anyValue,
  BlkioDeviceWriteBps: anyValue,
  BlkioDeviceReadIOps: anyValue,
  BlkioDeviceWriteIOps: anyValue,
  CpuPeriod: anyValue,
  CpuQuota: anyValue,
  CpuRealtimePeriod: anyValue,
  CpuRealtimeRuntime: anyValue,
  CpusetCpus: anyValue,
  CpusetMems: anyValue,
  Devices: mustBeEmpty,
  DeviceCgroupRules: mustBeEmpty,
  DeviceRequests: mustBeEmpty,
  MemoryReservation: anyValue,
  MemorySwap: anyValue,
  MemorySwappiness: anyValue,
  OomKillDisable: anyValue,
  PidsLimit: anyValue,
  Ulimits: anyValue,
  CpuCount: anyValue,
  CpuPercent: anyValue,
  IOMaximumIOps: anyValue,
  IOMaximumBandwidth: anyValue,
};

const CONTAINER_UPDATE_FIELDS: AllowedFieldTable = { ...RESOURCE_LIMIT_FIELDS, RestartPolicy: anyValue };

/** The fields of another container's listing row the agent may see. */
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = ["Id", "Names", "Image", "State", "Status", "Ports"];

/** A namespace mode limited to the listed values or `container:<agent container>`. */
function namespaceMode(allowedModes: readonly string[]): AllowedFieldCheck {
  return (value, field, objects) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") return `${field} must be a string`;
    if (allowedModes.includes(value)) return null;
    if (value.startsWith(CONTAINER_MODE_PREFIX)) {
      const id = parseContainerId(value.slice(CONTAINER_MODE_PREFIX.length));
      return id !== null && objects.hasContainer(id)
        ? null
        : `${field} shares the namespace of a container that does not belong to this agent`;
    }
    return `${field} value "${value}" is not allowed for sandboxed containers`;
  };
}

/** The container's network mode after rewriting: shared modes stay, and any other must be the agent's. */
const networkMode: AllowedFieldCheck = (value, field, objects) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return `${field} must be a string`;
  if (isDaemonDefaultNetworkMode(value) || isDefaultDockerBridgeNetwork(value) || isNoNetworking(value)) return null;
  if (isHostNetwork(value)) return "NetworkMode host is not allowed for sandboxed containers";
  if (value.startsWith(CONTAINER_MODE_PREFIX)) return namespaceMode([])(value, field, objects);
  const id = parseNetworkId(value);
  return id !== null && objects.hasNetwork(id)
    ? null
    : `NetworkMode names network "${value}", which does not belong to this agent`;
};

/** A `Binds` entry: a bare container path (anonymous volume) or one of the agent's named volumes. */
const bindEntry: AllowedFieldCheck = (value, _field, objects) => {
  if (typeof value !== "string" || value === "") return "Binds entries must be non-empty strings";
  const [source = "", ...rest] = value.split(":");
  if (rest.length === 0) {
    return source.startsWith("/") ? null : `anonymous volume target "${value}" must be an absolute container path`;
  }
  if (source === "" || /^[/~.]/.test(source) || /[/\\]/.test(source)) {
    return `host bind mount "${source}" is not allowed; mount one of the agent's named volumes instead`;
  }
  const id = parseVolumeName(source);
  return id !== null && objects.hasVolume(id) ? null : `volume "${source}" does not belong to this agent`;
};

/** Anonymous volumes declared by container path; each becomes a generated agent volume. */
const anonymousVolumeTargets: AllowedFieldCheck = (value) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return "Volumes must be an object";
  const relative = Object.keys(value).find((target) => !target.startsWith("/"));
  return relative === undefined ? null : `anonymous volume target "${relative}" must be an absolute container path`;
};

const mountType: AllowedFieldCheck = (value) =>
  value === "volume" || value === "tmpfs"
    ? null
    : `mount type "${String(value)}" is not allowed; only volume and tmpfs mounts are reviewed`;

const MOUNT_FIELDS: AllowedFieldTable = {
  Type: mountType,
  Source: stringValue,
  Target: stringValue,
  ReadOnly: anyValue,
  Consistency: anyValue,
  VolumeOptions: objectWith({ NoCopy: anyValue, Labels: anyValue, DriverConfig: mustBeEmpty, Subpath: mustBeEmpty }),
  TmpfsOptions: objectWith({ SizeBytes: anyValue, Mode: anyValue, Options: anyValue }),
  BindOptions: mustBeEmpty,
  ImageOptions: mustBeEmpty,
  ClusterOptions: mustBeEmpty,
};

const mountEntry: AllowedFieldCheck = (value, field, objects) => {
  if (!isJsonObject(value)) return `${field} entries must be objects`;
  const denial = checkAllowedFields(value, MOUNT_FIELDS, "mount", objects);
  if (denial !== null) return denial;
  const source = value["Source"];
  const hasSource = typeof source === "string" && source !== "";
  if (value["Type"] === "tmpfs") return hasSource ? "a tmpfs mount must not have a Source" : null;
  const name = parseVolumeName(source);
  return !hasSource || (name !== null && objects.hasVolume(name))
    ? null
    : `volume "${String(source)}" does not belong to this agent`;
};

const HOST_CONFIG_FIELDS: AllowedFieldTable = {
  ...RESOURCE_LIMIT_FIELDS,
  Binds: listOf(bindEntry),
  ContainerIDFile: mustBeEmpty,
  LogConfig: objectWith({ Type: oneOf(["", "json-file", "local", "none"]), Config: anyValue }),
  NetworkMode: networkMode,
  PortBindings: anyValue,
  RestartPolicy: anyValue,
  AutoRemove: anyValue,
  VolumeDriver: oneOf(["", "local"]),
  VolumesFrom: listOf(agentContainerEntry),
  Mounts: listOf(mountEntry),
  ConsoleSize: anyValue,
  Annotations: mustBeEmpty,
  CapAdd: mustBeEmpty,
  CapDrop: anyValue,
  CgroupnsMode: oneOf(["", "private"]),
  Dns: anyValue,
  DnsOptions: anyValue,
  DnsSearch: anyValue,
  ExtraHosts: anyValue,
  GroupAdd: anyValue,
  IpcMode: namespaceMode(["", "none", "private", "shareable"]),
  Cgroup: mustBeEmpty,
  Links: listOf(agentContainerEntry),
  OomScoreAdj: anyValue,
  PidMode: namespaceMode([""]),
  Privileged: mustBeEmpty,
  PublishAllPorts: anyValue,
  ReadonlyRootfs: anyValue,
  SecurityOpt: listOf(oneOf(["no-new-privileges", "no-new-privileges:true"])),
  StorageOpt: mustBeEmpty,
  Tmpfs: anyValue,
  UTSMode: oneOf([""]),
  UsernsMode: oneOf([""]),
  ShmSize: anyValue,
  Sysctls: mustBeEmpty,
  Runtime: mustBeEmpty,
  Isolation: mustBeEmpty,
  MaskedPaths: mustBeEmpty,
  ReadonlyPaths: mustBeEmpty,
  Init: anyValue,
};

const CONTAINER_CREATE_FIELDS: AllowedFieldTable = {
  Hostname: anyValue,
  Domainname: anyValue,
  User: anyValue,
  AttachStdin: anyValue,
  AttachStdout: anyValue,
  AttachStderr: anyValue,
  ExposedPorts: anyValue,
  Tty: anyValue,
  OpenStdin: anyValue,
  StdinOnce: anyValue,
  Env: anyValue,
  Cmd: anyValue,
  Healthcheck: anyValue,
  ArgsEscaped: anyValue,
  Image: stringValue,
  Volumes: anonymousVolumeTargets,
  WorkingDir: anyValue,
  Entrypoint: anyValue,
  NetworkDisabled: anyValue,
  MacAddress: anyValue,
  OnBuild: anyValue,
  Labels: clientLabels,
  StopSignal: anyValue,
  StopTimeout: anyValue,
  Shell: anyValue,
  HostConfig: objectWith(HOST_CONFIG_FIELDS),
  NetworkingConfig: objectWith({ EndpointsConfig: networkEndpoints }),
};

/**
 * Decides a container create: replaces every named container and network with its full ID, checks
 * every field, prepares anonymous volumes for generated agent volumes, and adds the owner label.
 * The generated volume slots travel in the allow so the proxy reserves the names.
 */
export const decideContainerCreate: RouteRule = (reading, objects, resolved) => {
  if (reading.body === null) return deny("a container create needs a JSON body", "malformed");
  const body = structuredClone(reading.body);
  useFullIdsInContainerCreate(body, resolved);
  const denial =
    unreviewedParameter(reading.query, ["name", "platform"]) ??
    checkAllowedFields(body, CONTAINER_CREATE_FIELDS, "container create", objects);
  if (denial !== null) return deny(denial, "forbidden");
  const anonymous = anonymousVolumeNames(body);
  withOwnerLabel(body, objects.agentId);
  return allow(reading, resolved, { anonymousVolumeSlots: anonymous.slots, completeBody: anonymous.complete });
};

/** Reads, lifecycle actions, attach, archive upload, and remove on the agent's container. */
export const decideContainerOperation: RouteRule = (reading, objects, resolved) => {
  const denial = containerOwnershipDenial(reading, objects, resolved);
  return denial === null ? allow(reading, resolved) : deny(denial, "forbidden");
};

/** Changing the resource limits and restart policy of the agent's container, after field review. */
export const decideContainerUpdate: RouteRule = (reading, objects, resolved) => {
  const denial = containerOwnershipDenial(reading, objects, resolved);
  return denial === null
    ? reviewedBody(reading, objects, resolved, CONTAINER_UPDATE_FIELDS, "container update")
    : deny(denial, "forbidden");
};

/** A denial reason when the container a route path names is not one of the agent's, or `null`. */
export function containerOwnershipDenial(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
): string | null {
  const reference = reading.route.reference?.type === "container" ? reading.route.reference.value : null;
  const id = reference === null ? null : resolved.containerId(reference);
  return id !== null && objects.hasContainer(id) ? null : `container "${reference ?? ""}" does not belong to this agent`;
}

/**
 * Lists the containers and networks a container create body names: volumes-from and link
 * sources, `container:<name>` namespace modes, a user network mode, endpoint networks, and
 * endpoint links.
 */
export function containerCreateReferences(body: Record<string, unknown> | null): ReferenceSet {
  const hostConfig = objectField(body, "HostConfig");
  const containers = [
    ...containerReferences(stringList(hostConfig?.["VolumesFrom"]).map(sourceOf)),
    ...containerReferences(stringList(hostConfig?.["Links"]).map(sourceOf)),
    ...MODES_NAMING_CONTAINERS.flatMap((field) => containerReferences(containerOfMode(hostConfig?.[field]))),
  ];
  const networks = networkOfMode(hostConfig?.["NetworkMode"]);
  const endpoints = objectField(objectField(body, "NetworkingConfig"), "EndpointsConfig") ?? {};
  for (const [network, endpoint] of Object.entries(endpoints)) {
    if (!isPredefinedNetworkName(network)) {
      const reference = networkReference(network);
      if (reference !== null) networks.push(reference);
    }
    if (isJsonObject(endpoint)) {
      containers.push(...containerReferences(stringList(endpoint["Links"]).map(sourceOf)));
    }
  }
  return { containers, networks, execs: [] };
}

/** Replaces every container and network name in a container create body with the daemon's full ID. */
export function useFullIdsInContainerCreate(body: Record<string, unknown>, resolved: ResolvedDockerObjects): void {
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

/** `GET /containers/json`: the agent's rows whole, other rows reduced to name, image, state, and ports. */
export function filterContainerList(body: unknown, objects: AgentDockerObjectsView): unknown {
  if (!Array.isArray(body)) return body;
  return body.map((row) => (isJsonObject(row) && isAgentContainer(row["Id"], objects) ? row : visiblePart(row)));
}

/** Records a created container and the generated anonymous volumes the create reserved. */
export async function afterContainerCreate(
  objects: AgentDockerObjects,
  daemonBody: unknown,
  anonymousVolumes: readonly VolumeName[],
): Promise<void> {
  const id = parseContainerId(stringField(daemonBody, "Id"));
  if (id === null) return;
  await objects.add({ kind: "container", id });
  for (const name of anonymousVolumes) await objects.add({ kind: "volume", name });
}

/** Forgets a container the daemon removed. */
export async function afterContainerRemove(objects: AgentDockerObjects, id: ContainerId | null): Promise<void> {
  if (id !== null) await objects.remove({ kind: "container", id });
}

/** True for the network names that need no daemon lookup: the daemon default, bridge, none, and host. */
function isPredefinedNetworkName(name: string): boolean {
  return (
    isDaemonDefaultNetworkMode(name) ||
    isDefaultDockerBridgeNetwork(name) ||
    isNoNetworking(name) ||
    isHostNetwork(name)
  );
}

function reviewedBody(
  reading: DockerRequestReading,
  objects: AgentDockerObjectsView,
  resolved: ResolvedDockerObjects,
  fields: AllowedFieldTable,
  label: string,
): DockerPolicyDecision {
  if (reading.body === null) return deny(`a ${label} needs a JSON body`, "malformed");
  const denial = checkAllowedFields(reading.body, fields, label, objects);
  return denial === null ? allow(reading, resolved, { body: reading.body }) : deny(denial, "forbidden");
}

function isAgentContainer(value: unknown, objects: AgentDockerObjectsView): boolean {
  const id = parseContainerId(value);
  return id !== null && objects.hasContainer(id);
}

function visiblePart(row: unknown): Record<string, unknown> {
  if (!isJsonObject(row)) return {};
  return Object.fromEntries(
    VISIBLE_FIELDS_OF_OTHER_CONTAINERS.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]]),
  );
}

function endpointsWithIds(endpoints: Record<string, unknown>, resolved: ResolvedDockerObjects): Record<string, unknown> {
  const result = Object.create(null) as Record<string, unknown>;
  for (const [network, endpoint] of Object.entries(endpoints)) {
    const key = isPredefinedNetworkName(network) ? network : forwardedNetworkReference(network, resolved);
    if (isJsonObject(endpoint)) replaceList(endpoint, "Links", (entry) => withSourceId(entry, resolved, true));
    result[key] = endpoint;
  }
  return result;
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

function containerModeWithId(value: unknown, resolved: ResolvedDockerObjects): unknown {
  if (typeof value !== "string" || !value.startsWith(CONTAINER_MODE_PREFIX)) return value;
  const reference = containerReference(value.slice(CONTAINER_MODE_PREFIX.length));
  return reference === null ? value : `${CONTAINER_MODE_PREFIX}${resolvedContainerId(reference, resolved)}`;
}

function networkModeWithId(value: unknown, resolved: ResolvedDockerObjects): unknown {
  if (typeof value !== "string" || value.startsWith(CONTAINER_MODE_PREFIX) || isPredefinedNetworkName(value)) return value;
  return forwardedNetworkReference(value, resolved);
}

function forwardedNetworkReference(value: string, resolved: ResolvedDockerObjects): string {
  const reference = networkReference(value);
  return reference === null ? value : resolvedNetworkId(reference, resolved);
}

function containerReferences(values: readonly string[]): ContainerReference[] {
  return values.flatMap((value) => {
    const reference = containerReference(value);
    return reference === null ? [] : [reference];
  });
}

function containerOfMode(value: unknown): string[] {
  return typeof value === "string" && value.startsWith(CONTAINER_MODE_PREFIX)
    ? [value.slice(CONTAINER_MODE_PREFIX.length)]
    : [];
}

function networkOfMode(value: unknown): NetworkReference[] {
  if (typeof value !== "string" || value.startsWith(CONTAINER_MODE_PREFIX) || isPredefinedNetworkName(value)) return [];
  const reference = networkReference(value);
  return reference === null ? [] : [reference];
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
