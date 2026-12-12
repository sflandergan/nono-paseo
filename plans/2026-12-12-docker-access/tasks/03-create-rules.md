# 03 — Enforce creation rules for containers, execs, networks, and volumes

**Objective:** Container, exec, network, and volume creation is checked against the Docker API 1.56 field names, every container and network a create body names is replaced with its full ID before the ownership check, anonymous volumes become generated agent volumes, and created resources carry the owning agent's label.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/references.ts`
- Create: `src/runtime-security/container-access/create-rules.ts`
- Modify: `src/runtime-security/container-access/policy.ts` (`ROUTE_RULES` entries, `bodyReferences` case, imports)
- Create: `test/runtime-security/container-access/create-rules.test.ts`

**Interfaces:**
- Consumes: `decisions.ts`, `field-rules.ts`, `checked-json.ts`, `policy-test-support.ts` from task 02.
- Produces `[references.ts]`: `PREDEFINED_NETWORK_NAMES`, `containerCreateReferences(body)`, `useFullIdsInContainerCreate(body, resolved)`, `networkConnectReferences(body)`, `useFullIdsInNetworkConnect(body, resolved)`.
- Produces `[create-rules.ts]`: `OWNER_LABEL = "nono-paseo.agent"`, `SHARED_NETWORK_NAMES`, `agentContainerEntry`, `RESOURCE_LIMIT_FIELDS`, `ENDPOINT_FIELDS`, `pathContainerProblem(request, context)`, `decideContainerCreate`, `decideExecCreate`, `decideNetworkCreate`, `decideVolumeCreate`.

Why names become IDs first: a container name can be reused after the container it named is
removed (for example by `--rm`) or renamed. Checking a remembered name would let a body such as
`VolumesFrom: ["db"]` reach someone else's new `db` container and inherit its host mounts. The
proxy therefore asks the daemon what each name means right now, the rule rewrites the body to
those full IDs, and the ownership check compares IDs. The daemon receives the IDs, so the checked
container and the used container are the same.

- [ ] **Step 1: Write the failing creation tests**

Create `test/runtime-security/container-access/create-rules.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { DockerDecision } from "../../../src/runtime-security/container-access/decisions.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  assertAllowed,
  assertOutcome,
  assertRefused,
  decide,
  forwardedField,
} from "./policy-test-support.ts";

function containerCreateRequestBody(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ Image: "alpine:3.20", Cmd: ["true"], HostConfig: {}, ...fields });
}

function withHostConfig(hostConfig: Record<string, unknown>): string {
  return containerCreateRequestBody({ HostConfig: hostConfig });
}

function decideContainerCreate(body: string): DockerDecision {
  return decide({ method: "POST", path: "/containers/create", query: new URLSearchParams("name=work"), body });
}

function decideJsonPost(path: string, body: string): DockerDecision {
  return decide({ method: "POST", path, body });
}

test("a minimal container create is allowed and labelled with the owning agent", () => {
  const decision = decideContainerCreate(containerCreateRequestBody());
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});

test("mounting a host directory into a container is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ Binds: ["/etc:/host-data"] })), /host bind mount/);
});

test("mounting a relative host path is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ Binds: ["./data:/data"] })), /host bind mount/);
});

test("mounting a home-relative host path is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ Binds: ["~/data:/data"] })), /host bind mount/);
});

test("mounting one of the agent's named volumes is allowed", () => {
  const decision = decideContainerCreate(withHostConfig({ Binds: ["agent-data:/data:ro"] }));
  assert.deepEqual(forwardedField(decision, "HostConfig", "Binds"), ["agent-data:/data:ro"]);
});

test("mounting another agent's named volume is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ Binds: ["other-data:/data"] })), /does not belong/);
});

test("an anonymous volume given as a bare container path becomes a generated agent volume", () => {
  const decision = assertAllowed(decideContainerCreate(withHostConfig({ Binds: ["/data"] })));
  assert.deepEqual(forwardedField(decision, "HostConfig", "Binds"), ["nono-paseo-agenthash-anon-1:/data"]);
  assert.deepEqual(decision.anonymousVolumes, ["nono-paseo-agenthash-anon-1"]);
});

test("an anonymous volume declared for a container path becomes a generated agent volume", () => {
  const decision = decideContainerCreate(containerCreateRequestBody({ Volumes: { "/cache": {} } }));
  assert.deepEqual(forwardedField(decision, "HostConfig", "Binds"), ["nono-paseo-agenthash-anon-1:/cache"]);
  assert.equal(forwardedField(decision, "Volumes"), undefined);
});

test("a host directory requested as a mount is refused", () => {
  assertRefused(
    decideContainerCreate(withHostConfig({ Mounts: [{ Type: "bind", Source: "/etc", Target: "/host-etc" }] })),
    /mount type "bind" is not allowed/,
  );
});

test("a mount of the agent's volume and a temporary in-memory mount are allowed", () => {
  const decision = decideContainerCreate(
    withHostConfig({
      Mounts: [
        { Type: "volume", Source: "agent-data", Target: "/data", VolumeOptions: { NoCopy: true } },
        { Type: "tmpfs", Target: "/scratch", TmpfsOptions: { SizeBytes: 1024 } },
      ],
    }),
  );
  assertAllowed(decision);
});

test("a volume mount that brings its own driver configuration is refused", () => {
  const mount = {
    Type: "volume",
    Source: "agent-data",
    Target: "/data",
    VolumeOptions: { DriverConfig: { Name: "local", Options: { device: "/etc", o: "bind" } } },
  };
  assertRefused(decideContainerCreate(withHostConfig({ Mounts: [mount] })), /DriverConfig must be empty/);
});

test("an anonymous volume mount becomes a generated agent volume", () => {
  const decision = decideContainerCreate(withHostConfig({ Mounts: [{ Type: "volume", Target: "/data" }] }));
  const mounts = forwardedField(decision, "HostConfig", "Mounts") as Array<Record<string, unknown>>;
  assert.equal(mounts[0]?.["Source"], "nono-paseo-agenthash-anon-1");
});

test("privileged mode is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ Privileged: true })), /Privileged must be empty/);
});

test("a privileged flag spelled in lower case is refused", () => {
  assertRefused(decideContainerCreate('{"Image":"alpine","HostConfig":{"privileged":true}}'), /wrong case/);
});

test("a repeated privileged flag is malformed", () => {
  assertOutcome(
    decideContainerCreate('{"Image":"alpine","HostConfig":{"Privileged":false,"Privileged":true}}'),
    "bad-request",
  );
});

test("added capabilities devices device requests and device rules are refused", () => {
  for (const hostConfig of [
    { CapAdd: ["SYS_ADMIN"] },
    { Devices: [{ PathOnHost: "/dev/kvm", PathInContainer: "/dev/kvm" }] },
    { DeviceRequests: [{ Driver: "nvidia" }] },
    { DeviceCgroupRules: ["c 1:* mr"] },
  ]) {
    assertRefused(decideContainerCreate(withHostConfig(hostConfig)), /must be empty/);
  }
});

test("only the no-new-privileges security option is allowed", () => {
  assertRefused(decideContainerCreate(withHostConfig({ SecurityOpt: ["label=disable"] })), /SecurityOpt/);
  assertAllowed(decideContainerCreate(withHostConfig({ SecurityOpt: ["no-new-privileges"] })));
});

test("sharing the host's process or network namespace is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ PidMode: "host" })), /PidMode/);
  assertRefused(decideContainerCreate(withHostConfig({ NetworkMode: "host" })), /NetworkMode host/);
});

test("sharing a namespace with the agent's own container is allowed and forwarded by full ID", () => {
  const decision = decideContainerCreate(withHostConfig({ NetworkMode: "container:agent-db" }));
  assert.equal(forwardedField(decision, "HostConfig", "NetworkMode"), `container:${AGENT_CONTAINER_ID}`);
});

test("sharing a namespace with another container is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ PidMode: "container:other-db" })), /does not belong/);
});

test("a name that now belongs to another container is checked against that container", () => {
  assertRefused(decideContainerCreate(withHostConfig({ VolumesFrom: ["reused-name"] })), /does not belong/);
});

test("volumes and links from the agent's container are forwarded by full ID", () => {
  const decision = decideContainerCreate(withHostConfig({ VolumesFrom: ["agent-db:ro"], Links: ["agent-db"] }));
  assert.deepEqual(forwardedField(decision, "HostConfig", "VolumesFrom"), [`${AGENT_CONTAINER_ID}:ro`]);
  assert.deepEqual(forwardedField(decision, "HostConfig", "Links"), [`${AGENT_CONTAINER_ID}:agent-db`]);
});

test("volumes and links from another container are refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ VolumesFrom: ["other-db:ro"] })), /does not belong/);
  assertRefused(decideContainerCreate(withHostConfig({ Links: ["other-db:db"] })), /does not belong/);
});

test("fields that reach the host kernel or cgroups must stay empty", () => {
  for (const hostConfig of [
    { CgroupParent: "/host.slice" },
    { Runtime: "runc" },
    { Sysctls: { "kernel.shmmax": "1" } },
    { MaskedPaths: ["/proc/kcore"] },
    { ReadonlyPaths: ["/sys"] },
    { ContainerIDFile: "/tmp/container.id" },
    { StorageOpt: { size: "1G" } },
    { Annotations: { "io.kubernetes.cri-o.Devices": "/dev/fuse" } },
  ]) {
    assertRefused(decideContainerCreate(withHostConfig(hostConfig)), new RegExp(`${Object.keys(hostConfig)[0]} must be empty`));
  }
});

test("client labels in the nono-paseo namespace are refused", () => {
  assertRefused(decideContainerCreate(containerCreateRequestBody({ Labels: { "nono-paseo.agent": "x" } })), /reserved/);
  assertRefused(decideContainerCreate(containerCreateRequestBody({ Labels: { "nono-paseo.other": "x" } })), /reserved/);
});

test("unreviewed create fields are refused at every level", () => {
  assertRefused(decideContainerCreate(containerCreateRequestBody({ Unexpected: true })), /unreviewed field "Unexpected"/);
  assertRefused(decideContainerCreate(withHostConfig({ UnexpectedHostField: true })), /unreviewed field "UnexpectedHostField"/);
});

test("a non-local volume driver is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ VolumeDriver: "evil-driver" })), /VolumeDriver/);
});

test("a log driver other than the local ones is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ LogConfig: { Type: "syslog", Config: {} } })), /Type must be one of/);
});

test("joining the host network is refused", () => {
  const body = containerCreateRequestBody({ NetworkingConfig: { EndpointsConfig: { host: {} } } });
  assertRefused(decideContainerCreate(body), /host network/);
});

test("joining the agent's network is forwarded by its full ID and the default bridge is allowed", () => {
  const decision = decideContainerCreate(
    containerCreateRequestBody({
      HostConfig: { NetworkMode: "agent-net" },
      NetworkingConfig: { EndpointsConfig: { "agent-net": { Aliases: ["db"] }, bridge: {} } },
    }),
  );
  assert.equal(forwardedField(decision, "HostConfig", "NetworkMode"), AGENT_NETWORK_ID);
  const endpoints = forwardedField(decision, "NetworkingConfig", "EndpointsConfig") as Record<string, unknown>;
  assert.deepEqual(Object.keys(endpoints).sort(), [AGENT_NETWORK_ID, "bridge"].sort());
});

test("joining another agent's network is refused", () => {
  assertRefused(decideContainerCreate(withHostConfig({ NetworkMode: "other-net" })), /does not belong/);
});

test("creating a container on an unknown network is reported as not found", () => {
  assertOutcome(decideContainerCreate(withHostConfig({ NetworkMode: "missing-net" })), "not-found");
});

test("running a command in the agent's container is allowed", () => {
  assertAllowed(decideJsonPost("/containers/agent-db/exec", '{"Cmd":["true"],"AttachStdout":true,"WorkingDir":""}'));
});

test("running a privileged command is refused", () => {
  assertRefused(decideJsonPost("/containers/agent-db/exec", '{"Cmd":["true"],"Privileged":true}'), /Privileged/);
});

test("running a command in another container is refused", () => {
  assertRefused(decideJsonPost("/containers/other-db/exec", '{"Cmd":["true"]}'), /does not belong/);
});

test("a bridge network labelled with the owning agent can be created", () => {
  const decision = decideJsonPost("/networks/create", '{"Name":"agent-net-2","Driver":"bridge","IPAM":{"Driver":"default","Options":{},"Config":[]}}');
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});

test("a network with another driver, copied configuration, or interface options is refused", () => {
  assertRefused(decideJsonPost("/networks/create", '{"Name":"x","Driver":"macvlan"}'), /Driver/);
  assertRefused(decideJsonPost("/networks/create", '{"Name":"x","ConfigFrom":{"Network":"bridge"}}'), /ConfigFrom/);
  assertRefused(
    decideJsonPost("/networks/create", '{"Name":"x","Options":{"com.docker.network.bridge.name":"docker0"}}'),
    /unreviewed field "com\.docker\.network\.bridge\.name"/,
  );
});

test("a local volume labelled with the owning agent can be created", () => {
  const decision = decideJsonPost("/volumes/create", '{"Name":"agent-cache","Driver":"local"}');
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});

test("a volume backed by a host device or bind options is refused", () => {
  assertRefused(decideJsonPost("/volumes/create", '{"Name":"v","DriverOpts":{"device":"/etc"}}'), /DriverOpts must be empty/);
  assertRefused(decideJsonPost("/volumes/create", '{"Name":"v","DriverOpts":{"o":"bind"}}'), /DriverOpts must be empty/);
});

test("a volume with another driver is refused", () => {
  assertRefused(decideJsonPost("/volumes/create", '{"Name":"v","Driver":"nfs"}'), /Driver/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/create-rules.test.ts`
Expected: FAIL — create routes have no rule yet, so allowed cases are refused with `not allowed for sandboxed agents`.

- [ ] **Step 3: Write the reference collection and rewriting**

Create `src/runtime-security/container-access/references.ts`:

```ts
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
  return { containers, networks };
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
```

- [ ] **Step 4: Write the creation rules**

Create `src/runtime-security/container-access/create-rules.ts`:

```ts
import { isJsonObject } from "./checked-json.ts";
import {
  allow,
  badRequest,
  deny,
  unreviewedParameter,
  type AgentResourceView,
  type PreparedDockerRequest,
  type RouteRule,
  type RuleContext,
} from "./decisions.ts";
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

/** The label that marks a container, network, or volume with the agent that created it. */
export const OWNER_LABEL = "nono-paseo.agent";

/** Networks any container may join; everything else must be one of the agent's networks. */
export const SHARED_NETWORK_NAMES = ["", "default", "bridge", "none"];

const RESERVED_LABEL_PREFIX = "nono-paseo.";
const CONTAINER_MODE_PREFIX = "container:";

/** A `<container>[:<suffix>]` entry, already rewritten to a full ID, naming one of the agent's containers. */
export const agentContainerEntry: FieldRule = (value, field, resources) => {
  const source = typeof value === "string" ? (value.split(":")[0] ?? "") : "";
  return resources.hasContainer(source) ? null : `${field} names container "${source}", which does not belong to this agent`;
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
      return resources.hasContainer(value.slice(CONTAINER_MODE_PREFIX.length))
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
  return resources.hasNetwork(value) ? null : `NetworkMode names network "${value}", which does not belong to this agent`;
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
  return resources.hasVolume(source) ? null : `volume "${source}" does not belong to this agent`;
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
  return !hasSource || resources.hasVolume(source) ? null : `volume "${String(source)}" does not belong to this agent`;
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
 * label. The generated names travel in the decision so the proxy records them after success.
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
  const id = context.resolved.containerId(reference);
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

function endpointNetworkProblem(network: string, resources: AgentResourceView): string | null {
  if (SHARED_NETWORK_NAMES.includes(network)) return null;
  if (network === "host") return "joining the host network is not allowed";
  return resources.hasNetwork(network) ? null : `network "${network}" does not belong to this agent`;
}

/**
 * Rewrites anonymous volumes — bare container paths in `Binds`, `Volumes` entries, and volume
 * mounts without a source — to generated agent volumes, and returns the generated names.
 */
function assignAnonymousVolumes(body: Record<string, unknown>, resources: AgentResourceView): string[] {
  const generated: string[] = [];
  const nextName = (): string => {
    const name = resources.nextAnonymousVolumeName();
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
```

Field names follow the Docker Engine API 1.56 JSON wire names (for example `Dns`, `NanoCpus`,
`CpuPercent`, `TmpfsOptions.SizeBytes`), which differ from the Go struct field names. Task 04 adds
the request bodies Docker CLI 29.10 actually sends as fixtures that must pass.

- [ ] **Step 5: Register the creation rules**

In `src/runtime-security/container-access/policy.ts`:

1. Add the imports:

```ts
import { decideContainerCreate, decideExecCreate, decideNetworkCreate, decideVolumeCreate } from "./create-rules.ts";
import { containerCreateReferences } from "./references.ts";
```

2. Add these entries to `ROUTE_RULES` after `build: decideBuild,`:

```ts
  "container-create": decideContainerCreate,
  "exec-create": decideExecCreate,
  "network-create": decideNetworkCreate,
  "volume-create": decideVolumeCreate,
```

3. In `bodyReferences`, add before `default:`:

```ts
    case "container-create":
      return containerCreateReferences(body);
```

- [ ] **Step 6: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/create-rules.test.ts test/runtime-security/container-access/policy.test.ts`
Expected: PASS (40 + 28 tests).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/runtime-security/container-access/references.ts src/runtime-security/container-access/create-rules.ts src/runtime-security/container-access/policy.ts test/runtime-security/container-access/create-rules.test.ts
git commit -m "feat: enforce Docker creation rules with full-ID ownership checks"
```
