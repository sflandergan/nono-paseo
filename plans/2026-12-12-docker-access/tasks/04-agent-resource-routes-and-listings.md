# 04 — Restrict resource routes to agent Docker resources and filter listings

**Objective:** Every route that acts on an existing container, exec, network, or volume is allowed only for the agent's own Docker resources (compared by full ID), the event stream is limited to the agent's label, listing responses are filtered, and the request bodies Docker CLI 29.10 really sends pass the policy.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/resource-rules.ts`
- Create: `src/runtime-security/container-access/listing-filters.ts`
- Modify: `src/runtime-security/container-access/policy.ts` (`ROUTE_RULES` entries, `bodyReferences` cases, imports)
- Create: `test/runtime-security/container-access/resource-rules.test.ts`
- Create: `test/runtime-security/container-access/listing-filters.test.ts`
- Create: `test/runtime-security/container-access/docker-cli-requests.test.ts`

**Interfaces:**
- Consumes: `decisions.ts`, `field-rules.ts`, `checked-json.ts`, `general-rules.ts` (`allowAsRequested`), `policy-test-support.ts` from task 02; `create-rules.ts` (`OWNER_LABEL`, `ENDPOINT_FIELDS`, `RESOURCE_LIMIT_FIELDS`, `pathContainerProblem`) and `references.ts` (`networkConnectReferences`, `useFullIdsInNetworkConnect`) from task 03.
- Produces `[resource-rules.ts]`: `decideContainerOperation`, `decideContainerUpdate`, `decideExecStart`, `decideExecOperation`, `decideNetworkInspect`, `decideNetworkRemove`, `decideNetworkConnect`, `decideNetworkDisconnect`, `decideVolumeOperation`, `decideEvents`.
- Produces `[listing-filters.ts]`: `filterContainerList(body, resources)`, `filterNetworkList(body, resources)`, `filterVolumeList(body, resources)`, `filterNetworkInspect(body, resources)`. Each takes the parsed daemon response and an `AgentResourceView` and returns the body to send; a body of an unexpected shape (for example a daemon error) is returned unchanged. Task 05 applies them.

Ownership is always decided on full IDs: the proxy has already resolved every container and network
name in the path or body (task 02), so a name, a short ID, and a full ID of another agent's
container are refused the same way. Exec IDs and volume names are not resolved; an exec ID must be
one the agent created through its proxy, and a volume name must be one of the agent's volumes.

- [ ] **Step 1: Write the failing resource route tests**

Create `test/runtime-security/container-access/resource-rules.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { DockerDecision } from "../../../src/runtime-security/container-access/decisions.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_EXEC_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  OTHER_CONTAINER_ID,
  assertAllowed,
  assertOutcome,
  assertRefused,
  decide,
  forwardedField,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
}

function forwardedFilters(decision: DockerDecision): unknown {
  return JSON.parse(assertAllowed(decision).forwardQuery.get("filters") ?? "null");
}

test("inspecting the agent's container by name, short ID, or full ID is forwarded by full ID", () => {
  for (const reference of ["agent-db", "cccccccccccc", AGENT_CONTAINER_ID]) {
    const decision = assertAllowed(request("GET", `/containers/${reference}/json`));
    assert.equal(decision.forwardPath, `/v1.56/containers/${AGENT_CONTAINER_ID}/json`);
  }
});

test("inspecting another container by name, short ID, or full ID is refused", () => {
  for (const reference of ["other-db", "dddddddddddd", OTHER_CONTAINER_ID]) {
    assertRefused(request("GET", `/containers/${reference}/json`), /does not belong to this agent/);
  }
});

test("reading logs, files, and statistics of the agent's container and controlling it are allowed", () => {
  const allowed: Array<[string, string, string]> = [
    ["GET", "logs", "stdout=1&tail=10"],
    ["GET", "archive", "path=/data/file.txt"],
    ["HEAD", "archive", "path=/data"],
    ["GET", "stats", "stream=0"],
    ["GET", "top", ""],
    ["GET", "changes", ""],
    ["POST", "start", ""],
    ["POST", "stop", "t=1"],
    ["POST", "kill", "signal=KILL"],
    ["POST", "restart", ""],
    ["POST", "pause", ""],
    ["POST", "unpause", ""],
    ["POST", "wait", "condition=not-running"],
    ["POST", "attach", "stream=1&stdout=1"],
    ["POST", "resize", "h=24&w=80"],
    ["POST", "rename", "name=agent-db-2"],
  ];
  for (const [method, action, query] of allowed) {
    assertAllowed(request(method, `/containers/agent-db/${action}`, { query }));
  }
});

test("reading logs or files of another container is refused", () => {
  assertRefused(request("GET", "/containers/other-db/logs", { query: "stdout=1" }), /does not belong/);
  assertRefused(request("GET", "/containers/other-db/archive", { query: "path=/etc" }), /does not belong/);
});

test("copying files into the agent's container is allowed and into another container is refused", () => {
  assertAllowed(request("PUT", "/containers/agent-db/archive", { query: "path=/data" }));
  assertRefused(request("PUT", "/containers/other-db/archive", { query: "path=/data" }), /does not belong/);
});

test("removing the agent's container is allowed and removing another container is refused", () => {
  assertAllowed(request("DELETE", "/containers/agent-db", { query: "force=1&v=1" }));
  assertRefused(request("DELETE", "/containers/other-db", { query: "force=1" }), /does not belong/);
});

test("changing the resource limits and restart policy of the agent's container is allowed", () => {
  const body = '{"Memory":268435456,"CpuShares":512,"RestartPolicy":{"Name":"on-failure","MaximumRetryCount":2}}';
  assertAllowed(request("POST", "/containers/agent-db/update", { body }));
});

test("moving the agent's container to another cgroup or giving it devices is refused", () => {
  assertRefused(request("POST", "/containers/agent-db/update", { body: '{"CgroupParent":"/host.slice"}' }), /CgroupParent/);
  assertRefused(
    request("POST", "/containers/agent-db/update", { body: '{"Devices":[{"PathOnHost":"/dev/sda"}]}' }),
    /Devices/,
  );
});

test("changing another container's resource limits is refused", () => {
  assertRefused(request("POST", "/containers/other-db/update", { body: '{"Memory":1}' }), /does not belong/);
});

test("starting, inspecting, and resizing a command the agent created is allowed", () => {
  assertAllowed(request("POST", `/exec/${AGENT_EXEC_ID}/start`, { body: '{"Detach":false,"Tty":false}' }));
  assertAllowed(request("GET", `/exec/${AGENT_EXEC_ID}/json`));
  assertAllowed(request("POST", `/exec/${AGENT_EXEC_ID}/resize`, { query: "h=24&w=80" }));
});

test("starting or inspecting a command the agent did not create is refused", () => {
  const unknownExec = "9".repeat(64);
  assertRefused(request("POST", `/exec/${unknownExec}/start`, { body: '{"Detach":false}' }), /exec .* does not belong/);
  assertRefused(request("GET", `/exec/${unknownExec}/json`), /exec .* does not belong/);
});

test("inspecting the agent's network and the predefined bridge network is allowed by full ID", () => {
  assert.equal(assertAllowed(request("GET", "/networks/agent-net")).forwardPath, `/v1.56/networks/${AGENT_NETWORK_ID}`);
  assert.equal(assertAllowed(request("GET", "/networks/bridge")).forwardPath, `/v1.56/networks/${BRIDGE_NETWORK_ID}`);
});

test("inspecting the host network or another agent's network is refused", () => {
  assertRefused(request("GET", "/networks/host"), /network "host" does not belong/);
  assertRefused(request("GET", "/networks/other-net"), /network "other-net" does not belong/);
});

test("inspecting a network the daemon does not know is reported as not found", () => {
  assertOutcome(request("GET", "/networks/missing-net"), "not-found");
});

test("removing the agent's network is allowed and removing the bridge network is refused", () => {
  assertAllowed(request("DELETE", "/networks/agent-net"));
  assertRefused(request("DELETE", "/networks/bridge"), /does not belong/);
});

test("connecting the agent's container to the agent's network is forwarded by full IDs", () => {
  const decision = request("POST", "/networks/agent-net/connect", { body: '{"Container":"agent-db","EndpointConfig":{"Aliases":["db"]}}' });
  assert.equal(assertAllowed(decision).forwardPath, `/v1.56/networks/${AGENT_NETWORK_ID}/connect`);
  assert.equal(forwardedField(decision, "Container"), AGENT_CONTAINER_ID);
});

test("connecting another container to the agent's network is refused", () => {
  assertRefused(request("POST", "/networks/agent-net/connect", { body: '{"Container":"other-db"}' }), /does not belong/);
});

test("connecting the agent's container to the host network is refused", () => {
  assertRefused(request("POST", "/networks/host/connect", { body: '{"Container":"agent-db"}' }), /does not belong/);
});

test("a connection that links to another container is refused", () => {
  const body = '{"Container":"agent-db","EndpointConfig":{"Links":["other-db:db"]}}';
  assertRefused(request("POST", "/networks/agent-net/connect", { body }), /does not belong/);
});

test("disconnecting the agent's container from the bridge network is allowed", () => {
  assertAllowed(request("POST", "/networks/bridge/disconnect", { body: '{"Container":"agent-db","Force":false}' }));
});

test("inspecting and removing the agent's volume is allowed and another volume is refused", () => {
  assertAllowed(request("GET", "/volumes/agent-data"));
  assertAllowed(request("DELETE", "/volumes/agent-data", { query: "force=1" }));
  assertRefused(request("GET", "/volumes/other-data"), /volume "other-data" does not belong/);
  assertRefused(request("DELETE", "/volumes/other-data"), /volume "other-data" does not belong/);
});

test("listing containers, networks, and volumes is allowed", () => {
  assertAllowed(request("GET", "/containers/json", { query: "all=1" }));
  assertAllowed(request("GET", "/networks"));
  assertAllowed(request("GET", "/volumes"));
});

test("an event stream is limited to events about the agent's resources", () => {
  assert.deepEqual(forwardedFilters(request("GET", "/events")), { label: { "nono-paseo.agent=agent-1": true } });
});

test("an event stream keeps the client's filters and adds the agent's label", () => {
  const filters = JSON.stringify({ type: ["container"], label: ["role=db"] });
  assert.deepEqual(forwardedFilters(request("GET", "/events", { query: `filters=${encodeURIComponent(filters)}` })), {
    type: ["container"],
    label: { "role=db": true, "nono-paseo.agent=agent-1": true },
  });
});

test("an event stream with malformed filters is rejected as malformed", () => {
  assertOutcome(request("GET", "/events", { query: "filters=not-json" }), "bad-request");
});
```

- [ ] **Step 2: Write the failing listing filter tests**

Create `test/runtime-security/container-access/listing-filters.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  filterContainerList,
  filterNetworkInspect,
  filterNetworkList,
  filterVolumeList,
} from "../../../src/runtime-security/container-access/listing-filters.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  HOST_NETWORK_ID,
  OTHER_CONTAINER_ID,
  OTHER_NETWORK_ID,
  agentResources,
} from "./policy-test-support.ts";

test("a container listing keeps the agent's rows whole and shows other containers only by name, image, and state", () => {
  const agentRow = { Id: AGENT_CONTAINER_ID, Names: ["/agent-db"], Mounts: [{ Source: "agent-data" }], Labels: {} };
  const otherRow = {
    Id: OTHER_CONTAINER_ID,
    Names: ["/other-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 1 minute",
    Ports: [],
    Mounts: [{ Source: "/home/user/secrets" }],
    Labels: { secret: "value" },
    Command: "postgres --password=x",
  };
  assert.deepEqual(filterContainerList([agentRow, otherRow], agentResources()), [
    agentRow,
    { Id: OTHER_CONTAINER_ID, Names: ["/other-db"], Image: "postgres", State: "running", Status: "Up 1 minute", Ports: [] },
  ]);
});

test("a network listing keeps the agent's networks and the predefined networks", () => {
  const rows = [
    { Id: AGENT_NETWORK_ID, Name: "agent-net" },
    { Id: OTHER_NETWORK_ID, Name: "other-net" },
    { Id: BRIDGE_NETWORK_ID, Name: "bridge" },
    { Id: HOST_NETWORK_ID, Name: "host" },
  ];
  assert.deepEqual(
    (filterNetworkList(rows, agentResources()) as Array<{ Name: string }>).map((row) => row.Name),
    ["agent-net", "bridge", "host"],
  );
});

test("a volume listing keeps only the agent's volumes", () => {
  const body = { Volumes: [{ Name: "agent-data" }, { Name: "other-data" }], Warnings: [] };
  assert.deepEqual(filterVolumeList(body, agentResources()), { Volumes: [{ Name: "agent-data" }], Warnings: [] });
});

test("inspecting a shared network shows only the agent's containers on it", () => {
  const body = { Id: BRIDGE_NETWORK_ID, Name: "bridge", Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" }, [OTHER_CONTAINER_ID]: { Name: "other-db" } } };
  assert.deepEqual(filterNetworkInspect(body, agentResources()), {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  });
});

test("a daemon error body is passed through every listing filter unchanged", () => {
  const error = { message: "daemon error" };
  assert.deepEqual(filterContainerList(error, agentResources()), error);
  assert.deepEqual(filterNetworkList(error, agentResources()), error);
  assert.deepEqual(filterVolumeList(error, agentResources()), error);
  assert.deepEqual(filterNetworkInspect(error, agentResources()), error);
});
```

- [ ] **Step 3: Write the failing real client request tests**

Create `test/runtime-security/container-access/docker-cli-requests.test.ts`. The request bodies
below are the exact bytes Docker CLI 29.10 sent to a fake daemon socket during plan review
(`docker run`, `docker run` with `--network agent-net -v agent-data:/data -v /anon --mount
type=tmpfs,target=/scratch -p 8080:80`, `docker exec`, `docker network create`, `docker network
connect`, `docker volume create`). Only the exec ID in the exec start path is replaced with the
agent's recorded exec ID.

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { DockerDecision } from "../../../src/runtime-security/container-access/decisions.ts";
import { AGENT_EXEC_ID, AGENT_NETWORK_ID, assertAllowed, decide, forwardedField } from "./policy-test-support.ts";

interface ClientRequest {
  readonly situation: string;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

const DOCKER_CLI_REQUESTS: readonly ClientRequest[] = [
  {
    situation: "plain container create",
    method: "POST",
    path: "/v1.56/containers/create?name=plain",
    body: "{\"Hostname\":\"\",\"Domainname\":\"\",\"User\":\"\",\"AttachStdin\":false,\"AttachStdout\":true,\"AttachStderr\":true,\"Tty\":false,\"OpenStdin\":false,\"StdinOnce\":false,\"Env\":null,\"Cmd\":[\"echo\",\"ok\"],\"Image\":\"alpine:3.20\",\"Volumes\":{},\"WorkingDir\":\"\",\"Entrypoint\":null,\"Labels\":{},\"HostConfig\":{\"Binds\":null,\"ContainerIDFile\":\"\",\"LogConfig\":{\"Type\":\"\",\"Config\":{}},\"NetworkMode\":\"default\",\"PortBindings\":{},\"RestartPolicy\":{\"Name\":\"no\",\"MaximumRetryCount\":0},\"AutoRemove\":false,\"VolumeDriver\":\"\",\"VolumesFrom\":null,\"ConsoleSize\":[0,0],\"CapAdd\":null,\"CapDrop\":null,\"CgroupnsMode\":\"\",\"Dns\":null,\"DnsOptions\":[],\"DnsSearch\":[],\"ExtraHosts\":null,\"GroupAdd\":null,\"IpcMode\":\"\",\"Cgroup\":\"\",\"Links\":null,\"OomScoreAdj\":0,\"PidMode\":\"\",\"Privileged\":false,\"PublishAllPorts\":false,\"ReadonlyRootfs\":false,\"SecurityOpt\":null,\"UTSMode\":\"\",\"UsernsMode\":\"\",\"ShmSize\":0,\"Isolation\":\"\",\"CpuShares\":0,\"Memory\":0,\"NanoCpus\":0,\"CgroupParent\":\"\",\"BlkioWeight\":0,\"BlkioWeightDevice\":[],\"BlkioDeviceReadBps\":[],\"BlkioDeviceWriteBps\":[],\"BlkioDeviceReadIOps\":[],\"BlkioDeviceWriteIOps\":[],\"CpuPeriod\":0,\"CpuQuota\":0,\"CpuRealtimePeriod\":0,\"CpuRealtimeRuntime\":0,\"CpusetCpus\":\"\",\"CpusetMems\":\"\",\"Devices\":[],\"DeviceCgroupRules\":null,\"DeviceRequests\":null,\"MemoryReservation\":0,\"MemorySwap\":0,\"MemorySwappiness\":-1,\"OomKillDisable\":false,\"PidsLimit\":0,\"Ulimits\":null,\"CpuCount\":0,\"CpuPercent\":0,\"IOMaximumIOps\":0,\"IOMaximumBandwidth\":0,\"MaskedPaths\":null,\"ReadonlyPaths\":null},\"NetworkingConfig\":{\"EndpointsConfig\":{\"default\":{\"IPAMConfig\":null,\"Links\":null,\"Aliases\":null,\"DriverOpts\":null,\"GwPriority\":0,\"NetworkID\":\"\",\"EndpointID\":\"\",\"Gateway\":\"\",\"IPAddress\":\"\",\"MacAddress\":\"\",\"IPPrefixLen\":0,\"IPv6Gateway\":\"\",\"GlobalIPv6Address\":\"\",\"GlobalIPv6PrefixLen\":0,\"DNSNames\":null}}}}",
  },
  {
    situation: "container create with a network, a named volume, an anonymous volume, a tmpfs mount, and a published port",
    method: "POST",
    path: "/v1.56/containers/create?name=rich",
    body: "{\"Hostname\":\"\",\"Domainname\":\"\",\"User\":\"\",\"AttachStdin\":false,\"AttachStdout\":true,\"AttachStderr\":true,\"ExposedPorts\":{\"80/tcp\":{}},\"Tty\":false,\"OpenStdin\":false,\"StdinOnce\":false,\"Env\":null,\"Cmd\":[\"sleep\",\"60\"],\"Image\":\"alpine:3.20\",\"Volumes\":{\"/anon\":{}},\"WorkingDir\":\"\",\"Entrypoint\":null,\"Labels\":{},\"HostConfig\":{\"Binds\":[\"agent-data:/data\"],\"ContainerIDFile\":\"\",\"LogConfig\":{\"Type\":\"\",\"Config\":{}},\"NetworkMode\":\"agent-net\",\"PortBindings\":{\"80/tcp\":[{\"HostIp\":\"\",\"HostPort\":\"8080\"}]},\"RestartPolicy\":{\"Name\":\"no\",\"MaximumRetryCount\":0},\"AutoRemove\":false,\"VolumeDriver\":\"\",\"VolumesFrom\":null,\"ConsoleSize\":[0,0],\"CapAdd\":null,\"CapDrop\":null,\"CgroupnsMode\":\"\",\"Dns\":null,\"DnsOptions\":[],\"DnsSearch\":[],\"ExtraHosts\":null,\"GroupAdd\":null,\"IpcMode\":\"\",\"Cgroup\":\"\",\"Links\":null,\"OomScoreAdj\":0,\"PidMode\":\"\",\"Privileged\":false,\"PublishAllPorts\":false,\"ReadonlyRootfs\":false,\"SecurityOpt\":null,\"UTSMode\":\"\",\"UsernsMode\":\"\",\"ShmSize\":0,\"Isolation\":\"\",\"CpuShares\":0,\"Memory\":0,\"NanoCpus\":0,\"CgroupParent\":\"\",\"BlkioWeight\":0,\"BlkioWeightDevice\":[],\"BlkioDeviceReadBps\":[],\"BlkioDeviceWriteBps\":[],\"BlkioDeviceReadIOps\":[],\"BlkioDeviceWriteIOps\":[],\"CpuPeriod\":0,\"CpuQuota\":0,\"CpuRealtimePeriod\":0,\"CpuRealtimeRuntime\":0,\"CpusetCpus\":\"\",\"CpusetMems\":\"\",\"Devices\":[],\"DeviceCgroupRules\":null,\"DeviceRequests\":null,\"MemoryReservation\":0,\"MemorySwap\":0,\"MemorySwappiness\":-1,\"OomKillDisable\":false,\"PidsLimit\":0,\"Ulimits\":null,\"CpuCount\":0,\"CpuPercent\":0,\"IOMaximumIOps\":0,\"IOMaximumBandwidth\":0,\"Mounts\":[{\"Type\":\"tmpfs\",\"Target\":\"/scratch\"}],\"MaskedPaths\":null,\"ReadonlyPaths\":null},\"NetworkingConfig\":{\"EndpointsConfig\":{}}}",
  },
  {
    situation: "exec create",
    method: "POST",
    path: "/v1.56/containers/plain/exec",
    body: "{\"User\":\"\",\"Privileged\":false,\"Tty\":false,\"AttachStdin\":false,\"AttachStderr\":true,\"AttachStdout\":true,\"DetachKeys\":\"\",\"Env\":null,\"WorkingDir\":\"\",\"Cmd\":[\"true\"]}",
  },
  {
    situation: "exec start",
    method: "POST",
    path: `/v1.56/exec/${AGENT_EXEC_ID}/start`,
    body: "{\"Detach\":false,\"Tty\":false}",
  },
  {
    situation: "network create",
    method: "POST",
    path: "/v1.56/networks/create",
    body: "{\"Name\":\"agent-net\",\"Driver\":\"bridge\",\"Scope\":\"\",\"IPAM\":{\"Driver\":\"default\",\"Options\":{},\"Config\":[]},\"Internal\":false,\"Attachable\":false,\"Ingress\":false,\"ConfigOnly\":false,\"ConfigFrom\":null,\"Options\":{},\"Labels\":{}}",
  },
  {
    situation: "network connect",
    method: "POST",
    path: "/v1.56/networks/agent-net/connect",
    body: "{\"Container\":\"plain\",\"EndpointConfig\":{\"IPAMConfig\":{},\"Links\":null,\"Aliases\":[],\"DriverOpts\":{},\"GwPriority\":0,\"NetworkID\":\"\",\"EndpointID\":\"\",\"Gateway\":\"\",\"IPAddress\":\"\",\"MacAddress\":\"\",\"IPPrefixLen\":0,\"IPv6Gateway\":\"\",\"GlobalIPv6Address\":\"\",\"GlobalIPv6PrefixLen\":0,\"DNSNames\":null}}",
  },
  {
    situation: "volume create",
    method: "POST",
    path: "/v1.56/volumes/create",
    body: "{\"Driver\":\"local\",\"Name\":\"agent-data\"}",
  },
];

function decideClientRequest(clientRequest: ClientRequest): DockerDecision {
  const url = new URL(clientRequest.path, "http://docker");
  return decide({ method: clientRequest.method, path: url.pathname, query: url.searchParams, body: clientRequest.body });
}

for (const clientRequest of DOCKER_CLI_REQUESTS) {
  test(`the ${clientRequest.situation} request Docker CLI sends is allowed`, () => {
    assertAllowed(decideClientRequest(clientRequest));
  });
}

test("the Docker CLI container create with a network and volumes keeps its meaning when forwarded", () => {
  const clientRequest = DOCKER_CLI_REQUESTS.find((entry) => entry.path.endsWith("name=rich"));
  assert.ok(clientRequest !== undefined);
  const decision = decideClientRequest(clientRequest);
  assert.equal(forwardedField(decision, "HostConfig", "NetworkMode"), AGENT_NETWORK_ID);
  assert.deepEqual(forwardedField(decision, "HostConfig", "Binds"), [
    "agent-data:/data",
    "nono-paseo-agenthash-anon-1:/anon",
  ]);
  assert.deepEqual(forwardedField(decision, "HostConfig", "Mounts"), [{ Type: "tmpfs", Target: "/scratch" }]);
  assert.deepEqual(forwardedField(decision, "HostConfig", "PortBindings"), { "80/tcp": [{ HostIp: "", HostPort: "8080" }] });
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/resource-rules.test.ts test/runtime-security/container-access/listing-filters.test.ts test/runtime-security/container-access/docker-cli-requests.test.ts`
Expected: FAIL — `listing-filters.ts` does not exist, and resource routes are refused with `not allowed for sandboxed agents`.

- [ ] **Step 5: Write the resource route rules**

Create `src/runtime-security/container-access/resource-rules.ts`:

```ts
import { isJsonObject, parseCheckedJson } from "./checked-json.ts";
import { ENDPOINT_FIELDS, OWNER_LABEL, RESOURCE_LIMIT_FIELDS, pathContainerProblem } from "./create-rules.ts";
import {
  allow,
  badRequest,
  deny,
  unreviewedParameter,
  type DockerDecision,
  type PreparedDockerRequest,
  type RouteRule,
  type RuleContext,
} from "./decisions.ts";
import { anyValue, checkFields, objectWith, stringValue, type FieldRules } from "./field-rules.ts";
import { useFullIdsInNetworkConnect } from "./references.ts";

/** Predefined networks any agent may inspect and connect its containers to. */
const SHARED_PREDEFINED_NETWORKS = ["bridge", "none"];

const CONTAINER_UPDATE_FIELDS: FieldRules = { ...RESOURCE_LIMIT_FIELDS, RestartPolicy: anyValue };
const EXEC_START_FIELDS: FieldRules = { Detach: anyValue, Tty: anyValue, ConsoleSize: anyValue };
const NETWORK_CONNECT_FIELDS: FieldRules = { Container: stringValue, EndpointConfig: objectWith(ENDPOINT_FIELDS) };
const NETWORK_DISCONNECT_FIELDS: FieldRules = { Container: stringValue, Force: anyValue };

/** Reads, lifecycle actions, attach, archive upload, and remove on the agent's container. */
export const decideContainerOperation: RouteRule = (request, context) => {
  const problem = pathContainerProblem(request, context);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideContainerUpdate: RouteRule = (request, context) => {
  const problem = pathContainerProblem(request, context);
  return problem === null ? checkedBody(request, context, CONTAINER_UPDATE_FIELDS, "container update") : deny(problem);
};

export const decideExecStart: RouteRule = (request, context) => {
  const problem = execProblem(request, context);
  return problem === null ? checkedBody(request, context, EXEC_START_FIELDS, "exec start") : deny(problem);
};

export const decideExecOperation: RouteRule = (request, context) => {
  const problem = execProblem(request, context);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideNetworkInspect: RouteRule = (request, context) => {
  const problem = networkProblem(request, context, SHARED_PREDEFINED_NETWORKS);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideNetworkRemove: RouteRule = (request, context) => {
  const problem = networkProblem(request, context, []);
  return problem === null ? allow(request, context) : deny(problem);
};

export const decideNetworkConnect = networkMembershipChange(NETWORK_CONNECT_FIELDS, "network connect");
export const decideNetworkDisconnect = networkMembershipChange(NETWORK_DISCONNECT_FIELDS, "network disconnect");

/** Inspect and remove of the agent's volume, by exact name. */
export const decideVolumeOperation: RouteRule = (request, context) => {
  const name = request.route.reference?.value ?? "";
  return context.resources.hasVolume(name) ? allow(request, context) : deny(`volume "${name}" does not belong to this agent`);
};

/** The event stream, limited to resources carrying the agent's owner label. */
export const decideEvents: RouteRule = (request, context) => {
  const problem = unreviewedParameter(request.query, ["since", "until", "filters"]);
  if (problem !== null) return deny(problem);
  const filters = filtersWithOwnerLabel(request.query.get("filters"), context.resources.agentId);
  if (typeof filters === "string") return badRequest(filters);
  const query = new URLSearchParams(request.query);
  query.set("filters", JSON.stringify(filters));
  return allow(request, context, { query });
};

function checkedBody(
  request: PreparedDockerRequest,
  context: RuleContext,
  fields: FieldRules,
  label: string,
): DockerDecision {
  if (request.body === null) return badRequest(`a ${label} needs a JSON body`);
  const problem = checkFields(request.body, fields, label, context.resources);
  return problem === null ? allow(request, context, { body: request.body }) : deny(problem);
}

function execProblem(request: PreparedDockerRequest, context: RuleContext): string | null {
  const execId = request.route.reference?.value ?? "";
  return context.resources.containerOfExec(execId) === null ? `exec "${execId}" does not belong to this agent` : null;
}

/** Refusal reason unless the path network is the agent's or one of `sharedNames`, or `null`. */
function networkProblem(request: PreparedDockerRequest, context: RuleContext, sharedNames: readonly string[]): string | null {
  const reference = request.route.reference?.value ?? "";
  const network = context.resolved.network(reference);
  if (network !== null && (context.resources.hasNetwork(network.id) || sharedNames.includes(network.name))) return null;
  return `network "${reference}" does not belong to this agent`;
}

/** Connect or disconnect: the network is the agent's or shared, and the container is the agent's. */
function networkMembershipChange(fields: FieldRules, label: string): RouteRule {
  return (request, context) => {
    const problem = networkProblem(request, context, SHARED_PREDEFINED_NETWORKS);
    if (problem !== null) return deny(problem);
    if (request.body === null) return badRequest(`a ${label} needs a JSON body`);
    const body = structuredClone(request.body);
    useFullIdsInNetworkConnect(body, context.resolved);
    const fieldProblem = checkFields(body, fields, label, context.resources);
    if (fieldProblem !== null) return deny(fieldProblem);
    const container = typeof body["Container"] === "string" ? body["Container"] : "";
    if (!context.resources.hasContainer(container)) return deny(`container "${container}" does not belong to this agent`);
    return allow(request, context, { body });
  };
}

/** The client's event filters plus the owner label, or a malformed-request reason. */
function filtersWithOwnerLabel(text: string | null, agentId: string): Record<string, unknown> | string {
  let filters: unknown = {};
  if (text !== null && text !== "") {
    try {
      filters = parseCheckedJson(text);
    } catch {
      return "events filters must be a JSON object";
    }
  }
  if (!isJsonObject(filters)) return "events filters must be a JSON object";
  const labels = labelSet(filters["label"]);
  if (labels === null) return "events label filter must be a list or a map of labels";
  return { ...filters, label: { ...labels, [`${OWNER_LABEL}=${agentId}`]: true } };
}

/** Docker accepts label filters as a list or as a map from label to `true`. */
function labelSet(value: unknown): Record<string, boolean> | null {
  if (value === undefined) return {};
  const labels = Array.isArray(value) ? value : isJsonObject(value) ? Object.keys(value) : null;
  if (labels === null || !labels.every((label) => typeof label === "string")) return null;
  return Object.fromEntries(labels.map((label) => [label, true]));
}
```

- [ ] **Step 6: Write the listing filters**

Create `src/runtime-security/container-access/listing-filters.ts`:

```ts
import { isJsonObject } from "./checked-json.ts";
import type { AgentResourceView } from "./decisions.ts";

/** The fields of another container's listing row the agent may see. */
const VISIBLE_FIELDS_OF_OTHER_CONTAINERS = ["Id", "Names", "Image", "State", "Status", "Ports"];

/** The daemon's predefined networks, listed for every agent; user networks cannot take these names. */
const LISTED_PREDEFINED_NETWORKS = ["bridge", "host", "none"];

/** `GET /containers/json`: the agent's rows whole, other rows reduced to name, image, state, and ports. */
export function filterContainerList(body: unknown, resources: AgentResourceView): unknown {
  if (!Array.isArray(body)) return body;
  return body.map((row) => (isJsonObject(row) && resources.hasContainer(String(row["Id"])) ? row : visiblePart(row)));
}

/** `GET /networks`: the agent's networks and the predefined networks, each showing only the agent's containers. */
export function filterNetworkList(body: unknown, resources: AgentResourceView): unknown {
  if (!Array.isArray(body)) return body;
  return body
    .filter(
      (row) =>
        isJsonObject(row) &&
        (resources.hasNetwork(String(row["Id"])) || LISTED_PREDEFINED_NETWORKS.includes(String(row["Name"]))),
    )
    .map((row) => filterNetworkInspect(row, resources));
}

/** `GET /volumes`: only the agent's volumes. */
export function filterVolumeList(body: unknown, resources: AgentResourceView): unknown {
  if (!isJsonObject(body) || !Array.isArray(body["Volumes"])) return body;
  const volumes = body["Volumes"].filter((row) => isJsonObject(row) && resources.hasVolume(String(row["Name"])));
  return { ...body, Volumes: volumes };
}

/** `GET /networks/{id}`: the attached-container map reduced to the agent's containers. */
export function filterNetworkInspect(body: unknown, resources: AgentResourceView): unknown {
  if (!isJsonObject(body) || !isJsonObject(body["Containers"])) return body;
  const containers = Object.entries(body["Containers"]).filter(([id]) => resources.hasContainer(id));
  return { ...body, Containers: Object.fromEntries(containers) };
}

function visiblePart(row: unknown): Record<string, unknown> {
  if (!isJsonObject(row)) return {};
  return Object.fromEntries(
    VISIBLE_FIELDS_OF_OTHER_CONTAINERS.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]]),
  );
}
```

- [ ] **Step 7: Register the resource rules**

In `src/runtime-security/container-access/policy.ts`:

1. Add the imports:

```ts
import {
  decideContainerOperation,
  decideContainerUpdate,
  decideEvents,
  decideExecOperation,
  decideExecStart,
  decideNetworkConnect,
  decideNetworkDisconnect,
  decideNetworkInspect,
  decideNetworkRemove,
  decideVolumeOperation,
} from "./resource-rules.ts";
```

and add `networkConnectReferences` to the existing `./references.ts` import.

2. Add these entries to `ROUTE_RULES` after `"volume-create": decideVolumeCreate,`:

```ts
  "container-list": allowAsRequested,
  "container-operation": decideContainerOperation,
  "container-archive-upload": decideContainerOperation,
  "container-update": decideContainerUpdate,
  "container-remove": decideContainerOperation,
  "exec-start": decideExecStart,
  "exec-operation": decideExecOperation,
  "network-list": allowAsRequested,
  "network-inspect": decideNetworkInspect,
  "network-remove": decideNetworkRemove,
  "network-connect": decideNetworkConnect,
  "network-disconnect": decideNetworkDisconnect,
  "volume-list": allowAsRequested,
  "volume-inspect": decideVolumeOperation,
  "volume-remove": decideVolumeOperation,
  events: decideEvents,
```

3. In `bodyReferences`, add before `default:`:

```ts
    case "network-connect":
    case "network-disconnect":
      return networkConnectReferences(body);
```

After this step every `RouteKind` has a rule; the policy still refuses every path that
`matchRoute` does not know.

- [ ] **Step 8: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/*.test.ts`
Expected: PASS (checked JSON 6, policy 28, creation 40, resource routes 25, listing filters 5, Docker CLI requests 8, plus task 01's 18).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/runtime-security/container-access/resource-rules.ts src/runtime-security/container-access/listing-filters.ts src/runtime-security/container-access/policy.ts test/runtime-security/container-access/resource-rules.test.ts test/runtime-security/container-access/listing-filters.test.ts test/runtime-security/container-access/docker-cli-requests.test.ts
git commit -m "feat: restrict Docker resource routes to the agent's resources and filter listings"
```
