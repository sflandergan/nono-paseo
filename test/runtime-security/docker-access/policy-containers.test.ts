import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjectsState,
} from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../../src/runtime-security/docker-access/docker-object-resolution.ts";
import {
  isDenied,
  judgeDockerRequest,
  readDockerRequest,
} from "../../../src/runtime-security/docker-access/docker-request-policy.ts";
import { filterContainerList } from "../../../src/runtime-security/docker-access/policy/containers.ts";
import { filterNetworkInspect, filterNetworkList } from "../../../src/runtime-security/docker-access/policy/networks.ts";
import { filterVolumeList } from "../../../src/runtime-security/docker-access/policy/volumes.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  OTHER_CONTAINER_ID,
  agentResources,
  assertAllowed,
  assertStatus,
  assertRefused,
  daemonLookups,
  decide,
  forwardedField,
  testApiVersion,
} from "./policy-test-support.ts";

function containerCreateRequestBody(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ Image: "alpine:3.20", Cmd: ["true"], HostConfig: {}, ...fields });
}

function withHostConfig(hostConfig: Record<string, unknown>): string {
  return containerCreateRequestBody({ HostConfig: hostConfig });
}

function decideContainerCreate(body: string): DockerPolicyDecision {
  return decide({ method: "POST", path: "/containers/create", query: new URLSearchParams("name=work"), body });
}

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerPolicyDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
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
  assertStatus(
    decideContainerCreate('{"Image":"alpine","HostConfig":{"Privileged":false,"Privileged":true}}'),
    "malformed",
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
  assertStatus(decideContainerCreate(withHostConfig({ NetworkMode: "missing-net" })), "not-found");
});

test("a container create naming a malformed container reference is reported as not found", () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ VolumesFrom: ["/etc:ro"] }, "/etc"],
    [{ VolumesFrom: [""] }, ""],
    [{ NetworkMode: "container:a/b" }, "a/b"],
    [{ PidMode: "container:" }, ""],
  ];
  for (const [hostConfig, reference] of cases) {
    const denied = assertStatus(decideContainerCreate(withHostConfig(hostConfig)), "not-found");
    assert.equal(denied.reason, `no such container: ${reference}`);
  }
  const endpoint = containerCreateRequestBody({
    NetworkingConfig: { EndpointsConfig: { bridge: { Links: ["a/b"] } } },
  });
  const endpointDenial = assertStatus(decideContainerCreate(endpoint), "not-found");
  assert.equal(endpointDenial.reason, "no such container: a/b");
});

test("a container create naming a malformed network reference is reported as not found", () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ HostConfig: { NetworkMode: "a/b" } }, "a/b"],
    [{ NetworkingConfig: { EndpointsConfig: { "a/b": {} } } }, "a/b"],
  ];
  for (const [fields, reference] of cases) {
    const denied = assertStatus(
      decideContainerCreate(containerCreateRequestBody(fields)),
      "not-found",
    );
    assert.equal(denied.reason, `no such network: ${reference}`);
  }
});

test("judging a container create with anonymous volumes reserves no names", async () => {
  const saved: AgentDockerObjectsState[] = [];
  const objects = createAgentDockerObjects(
    { agentId: agentIdFrom("agent-1"), containers: [], networks: [], volumes: [], anonymousVolumeCount: 0 },
    async (state) => {
      saved.push(state);
    },
  );
  const reading = readDockerRequest({
    method: "POST",
    path: "/containers/create",
    query: new URLSearchParams("name=work"),
    body: containerCreateRequestBody({ HostConfig: { Binds: ["/data"] } }),
    daemonApiVersion: testApiVersion("1.56"),
  });
  if (isDenied(reading)) assert.fail(`the container create was denied: ${reading.reason}`);
  assert.equal(judgeDockerRequest(reading, objects, daemonLookups()).outcome, "allow");
  await objects.add({ kind: "container", id: AGENT_CONTAINER_ID });
  assert.equal(saved.at(-1)?.anonymousVolumeCount, 0);
});

test("a container reference the daemon could not resolve is never forwarded", () => {
  const lookups: ResolvedDockerObjects = { ...daemonLookups(), containerId: () => null };
  const judged = decide(
    {
      method: "POST",
      path: "/containers/create",
      query: new URLSearchParams("name=work"),
      body: containerCreateRequestBody({ HostConfig: { VolumesFrom: ["agent-db"] } }),
    },
    agentResources(),
    lookups,
  );
  const denied = assertStatus(judged, "not-found");
  assert.equal(Object.hasOwn(denied, "forwardBody"), false);
});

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

test("a daemon error body is passed through every listing filter unchanged", () => {
  const error = { message: "daemon error" };
  assert.deepEqual(filterContainerList(error, agentResources()), error);
  assert.deepEqual(filterNetworkList(error, agentResources()), error);
  assert.deepEqual(filterVolumeList(error, agentResources()), error);
  assert.deepEqual(filterNetworkInspect(error, agentResources()), error);
});
