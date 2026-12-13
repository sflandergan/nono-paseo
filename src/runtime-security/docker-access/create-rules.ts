import { isJsonObject } from "./checked-json.ts";
import {
  allow,
  badRequest,
  deny,
  unreviewedParameter,
  type AgentDockerObjectsView,
  type PreparedDockerRequest,
  type RouteRule,
  type RuleContext,
} from "./decisions.ts";
import { parseContainerId, parseNetworkId } from "./docker-object-id.ts";
import {
  anyValue,
  checkFields,
  listOf,
  mustBeEmpty,
  objectWith,
  oneOf,
  stringValue,
  type FieldRule,
  type FieldRules,
} from "./field-rules.ts";
import { useFullIdsInContainerCreate } from "./references.ts";
import { parseVolumeName, type VolumeName } from "./volume-name.ts";

/** The label that marks a container, network, or volume with the agent that created it. */
export const OWNER_LABEL = "nono-paseo.agent";

/** Networks any container may join; everything else must be one of the agent's networks. */
export const SHARED_NETWORK_NAMES = ["", "default", "bridge", "none"];

const RESERVED_LABEL_PREFIX = "nono-paseo.";
const CONTAINER_MODE_PREFIX = "container:";

/** A `<container>[:<suffix>]` entry, already rewritten to a full ID, naming one of the agent's containers. */
export const agentContainerEntry: FieldRule = (value, field, resources) => {
  const source = typeof value === "string" ? (value.split(":")[0] ?? "") : "";
  const id = parseContainerId(source);
  return id !== null && resources.hasContainer(id) ? null : `${field} names container "${source}", which does not belong to this agent`;
};

/** Client labels; the `nono-paseo.` namespace is reserved so the owner label cannot be spoofed. */
const clientLabels: FieldRule = (value, field) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return `${field} must be an object`;
  const reserved = Object.keys(value).find((key) => key.startsWith(RESERVED_LABEL_PREFIX));
  if (reserved !== undefined) return `label "${reserved}" is reserved for nono-paseo`;
  return Object.values(value).every((entry) => typeof entry === "string") ? null : "label values must be strings";
};

/** A namespace mode limited to the listed values or `container:<agent container>`. */
function namespaceMode(allowedModes: readonly string[]): FieldRule {
  return (value, field, resources) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") return `${field} must be a string`;
    if (allowedModes.includes(value)) return null;
    if (value.startsWith(CONTAINER_MODE_PREFIX)) {
      const id = parseContainerId(value.slice(CONTAINER_MODE_PREFIX.length));
      return id !== null && resources.hasContainer(id)
        ? null
        : `${field} shares the namespace of a container that does not belong to this agent`;
    }
    return `${field} value "${value}" is not allowed for sandboxed containers`;
  };
}

const networkMode: FieldRule = (value, field, resources) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return `${field} must be a string`;
  if (SHARED_NETWORK_NAMES.includes(value)) return null;
  if (value === "host") return "NetworkMode host is not allowed for sandboxed containers";
  if (value.startsWith(CONTAINER_MODE_PREFIX)) return namespaceMode([])(value, field, resources);
  const id = parseNetworkId(value);
  return id !== null && resources.hasNetwork(id)
    ? null
    : `NetworkMode names network "${value}", which does not belong to this agent`;
};

/** A `Binds` entry: a bare container path (anonymous volume) or one of the agent's named volumes. */
const bindEntry: FieldRule = (value, _field, resources) => {
  if (typeof value !== "string" || value === "") return "Binds entries must be non-empty strings";
  const [source = "", ...rest] = value.split(":");
  if (rest.length === 0) {
    return source.startsWith("/") ? null : `anonymous volume target "${value}" must be an absolute container path`;
  }
  if (source === "" || /^[/~.]/.test(source) || /[/\\]/.test(source)) {
    return `host bind mount "${source}" is not allowed; mount one of the agent's named volumes instead`;
  }
  const name = parseVolumeName(source);
  return name !== null && resources.hasVolume(name) ? null : `volume "${source}" does not belong to this agent`;
};

/** Anonymous volumes declared by container path; each becomes a generated agent volume. */
const anonymousVolumeTargets: FieldRule = (value) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return "Volumes must be an object";
  const relative = Object.keys(value).find((target) => !target.startsWith("/"));
  return relative === undefined ? null : `anonymous volume target "${relative}" must be an absolute container path`;
};

const mountType: FieldRule = (value) =>
  value === "volume" || value === "tmpfs"
    ? null
    : `mount type "${String(value)}" is not allowed; only volume and tmpfs mounts are reviewed`;

const MOUNT_FIELDS: FieldRules = {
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

const mountEntry: FieldRule = (value, field, resources) => {
  if (!isJsonObject(value)) return `${field} entries must be objects`;
  const problem = checkFields(value, MOUNT_FIELDS, "mount", resources);
  if (problem !== null) return problem;
  const source = value["Source"];
  const hasSource = typeof source === "string" && source !== "";
  if (value["Type"] === "tmpfs") return hasSource ? "a tmpfs mount must not have a Source" : null;
  const name = parseVolumeName(source);
  return !hasSource || (name !== null && resources.hasVolume(name))
    ? null
    : `volume "${String(source)}" does not belong to this agent`;
};

/** Resource limits shared by container create and container update. */
export const RESOURCE_LIMIT_FIELDS: FieldRules = {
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

/** Endpoint settings for a network a container joins; the ID fields are daemon output and must stay empty. */
export const ENDPOINT_FIELDS: FieldRules = {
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

const endpointsConfig: FieldRule = (value, field, resources) => {
  if (value === undefined || value === null) return null;
  if (!isJsonObject(value)) return `${field} must be an object`;
  for (const [network, endpoint] of Object.entries(value)) {
    const problem =
      endpointNetworkProblem(network, resources) ??
      objectWith(ENDPOINT_FIELDS)(endpoint, `endpoint "${network}"`, resources);
    if (problem !== null) return problem;
  }
  return null;
};

const HOST_CONFIG_FIELDS: FieldRules = {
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

const CONTAINER_CREATE_FIELDS: FieldRules = {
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
  NetworkingConfig: objectWith({ EndpointsConfig: endpointsConfig }),
};

const EXEC_CREATE_FIELDS: FieldRules = {
  AttachStdin: anyValue,
  AttachStdout: anyValue,
  AttachStderr: anyValue,
  ConsoleSize: anyValue,
  DetachKeys: anyValue,
  Tty: anyValue,
  Env: anyValue,
  Cmd: anyValue,
  User: anyValue,
  WorkingDir: anyValue,
  Privileged: mustBeEmpty,
};

const NETWORK_CREATE_FIELDS: FieldRules = {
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

const VOLUME_CREATE_FIELDS: FieldRules = {
  Name: stringValue,
  Driver: oneOf(["", "local"]),
  DriverOpts: mustBeEmpty,
  Labels: clientLabels,
  ClusterVolumeSpec: mustBeEmpty,
};

/**
 * Decides a container create: replaces every named container and network with its full ID,
 * checks every field, turns anonymous volumes into generated agent volumes, and adds the owner
 * label. The generated names travel in the decision so the proxy adds them after success.
 */
export const decideContainerCreate: RouteRule = (request, context) => {
  if (request.body === null) return badRequest("a container create needs a JSON body");
  const body = structuredClone(request.body);
  useFullIdsInContainerCreate(body, context.resolved);
  const problem =
    unreviewedParameter(request.query, ["name", "platform"]) ??
    checkFields(body, CONTAINER_CREATE_FIELDS, "container create", context.resources);
  if (problem !== null) return deny(problem);
  const anonymousVolumes = assignAnonymousVolumes(body, context.resources);
  return allow(request, context, { body: withOwnerLabel(body, context.resources.agentId), anonymousVolumes });
};

export const decideExecCreate: RouteRule = (request, context) => {
  const ownership = pathContainerProblem(request, context);
  if (ownership !== null) return deny(ownership);
  if (request.body === null) return badRequest("an exec create needs a JSON body");
  const problem =
    unreviewedParameter(request.query, []) ??
    checkFields(request.body, EXEC_CREATE_FIELDS, "exec create", context.resources);
  return problem === null ? allow(request, context, { body: request.body }) : deny(problem);
};

export const decideNetworkCreate = labelledCreate(NETWORK_CREATE_FIELDS, "network create");
export const decideVolumeCreate = labelledCreate(VOLUME_CREATE_FIELDS, "volume create");

/** Refusal reason when the container a route path names is not one of the agent's, or `null`. */
export function pathContainerProblem(request: PreparedDockerRequest, context: RuleContext): string | null {
  const reference = request.route.reference?.value ?? "";
  const id = parseContainerId(context.resolved.containerId(reference));
  return id !== null && context.resources.hasContainer(id) ? null : `container "${reference}" does not belong to this agent`;
}

function labelledCreate(fields: FieldRules, label: string): RouteRule {
  return (request, context) => {
    if (request.body === null) return badRequest(`a ${label} needs a JSON body`);
    const problem = unreviewedParameter(request.query, []) ?? checkFields(request.body, fields, label, context.resources);
    if (problem !== null) return deny(problem);
    return allow(request, context, { body: withOwnerLabel(structuredClone(request.body), context.resources.agentId) });
  };
}

function endpointNetworkProblem(network: string, resources: AgentDockerObjectsView): string | null {
  if (SHARED_NETWORK_NAMES.includes(network)) return null;
  if (network === "host") return "joining the host network is not allowed";
  const id = parseNetworkId(network);
  return id !== null && resources.hasNetwork(id) ? null : `network "${network}" does not belong to this agent`;
}

/**
 * Rewrites anonymous volumes — bare container paths in `Binds`, `Volumes` entries, and volume
 * mounts without a source — to generated agent volumes, and returns the generated names.
 */
function assignAnonymousVolumes(body: Record<string, unknown>, resources: AgentDockerObjectsView): VolumeName[] {
  const generated: VolumeName[] = [];
  const nextName = (): VolumeName => {
    const name = resources.reserveAnonymousVolumeName();
    generated.push(name);
    return name;
  };
  const hostConfig = isJsonObject(body["HostConfig"]) ? body["HostConfig"] : {};
  body["HostConfig"] = hostConfig;
  const binds = Array.isArray(hostConfig["Binds"]) ? hostConfig["Binds"] : [];
  const declared = isJsonObject(body["Volumes"]) ? Object.keys(body["Volumes"]) : [];
  const assigned = [
    ...binds.map((entry) => (typeof entry === "string" && !entry.includes(":") ? `${nextName()}:${entry}` : entry)),
    ...declared.map((target) => `${nextName()}:${target}`),
  ];
  if (assigned.length > 0) hostConfig["Binds"] = assigned;
  delete body["Volumes"];
  for (const mount of Array.isArray(hostConfig["Mounts"]) ? hostConfig["Mounts"] : []) {
    if (isJsonObject(mount) && mount["Type"] === "volume" && !mount["Source"]) mount["Source"] = nextName();
  }
  return generated;
}

function withOwnerLabel(body: Record<string, unknown>, agentId: string): Record<string, unknown> {
  const labels = isJsonObject(body["Labels"]) ? body["Labels"] : {};
  return { ...body, Labels: { ...labels, [OWNER_LABEL]: agentId } };
}
