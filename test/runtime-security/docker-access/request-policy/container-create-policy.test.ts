import assert from "node:assert/strict";
import test from "node:test";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";
import type { DockerPolicyDecision } from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import { dockerRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policies.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  ParsedDockerRequest,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import { containerCreatePolicy } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/container-create/container-create-policy.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  OTHER_NETWORK_ID,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The container create route policy proved through the request policy pipeline. */

const policy = createDockerRequestPolicy([containerCreatePolicy]);

const ANONYMOUS_ONE = "nono-paseo-agenthash-anon-1";
const ANONYMOUS_TWO = "nono-paseo-agenthash-anon-2";
const ANONYMOUS_THREE = "nono-paseo-agenthash-anon-3";

const PLAIN_CONTAINER_CREATE_BODY =
  '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["echo","ok"],"Image":"alpine:3.20","Volumes":{},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":null,"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"default","PortBindings":{},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{"default":{"IPAMConfig":null,"Links":null,"Aliases":null,"DriverOpts":null,"GwPriority":0,"NetworkID":"","EndpointID":"","Gateway":"","IPAddress":"","MacAddress":"","IPPrefixLen":0,"IPv6Gateway":"","GlobalIPv6Address":"","GlobalIPv6PrefixLen":0,"DNSNames":null}}}}';

const RICH_CONTAINER_CREATE_BODY =
  '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"ExposedPorts":{"80/tcp":{}},"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["sleep","60"],"Image":"alpine:3.20","Volumes":{"/anon":{}},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":["agent-data:/data"],"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"agent-net","PortBindings":{"80/tcp":[{"HostIp":"","HostPort":"8080"}]},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"Mounts":[{"Type":"tmpfs","Target":"/scratch"}],"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{}}}';

interface CreateRequestOptions {
  readonly path?: string;
  readonly query?: string;
}

function createBody(fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ Image: "alpine:3.20", Cmd: ["true"], HostConfig: {}, ...fields });
}

function withHostConfig(hostConfig: Record<string, unknown>): string {
  return createBody({ HostConfig: hostConfig });
}

/** The expected forwarded body of a create whose only rewrite is the owner label. */
function minimalBody(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    Image: "alpine:3.20",
    Cmd: ["true"],
    HostConfig: {},
    ...fields,
    Labels: { "nono-paseo.agent": "agent-1" },
  };
}

function parseCreate(
  bodyText: string | null,
  options: CreateRequestOptions = {},
): ParsedDockerRequest {
  const matched = policy.matchDockerRoute("POST", options.path ?? "/containers/create");
  if ("outcome" in matched) assert.fail(JSON.stringify(matched));
  const parsed = policy.readDockerRequest(matched, {
    query: new URLSearchParams(options.query ?? "name=work"),
    bodyText,
    daemonApiVersion: testApiVersion("1.56"),
  });
  if ("outcome" in parsed) assert.fail(JSON.stringify(parsed));
  return parsed;
}

function decideCreate(
  bodyText: string | null,
  options: CreateRequestOptions = {},
  resolved = resolvedObjects(),
): DockerPolicyDecision {
  const matched = policy.matchDockerRoute("POST", options.path ?? "/containers/create");
  if ("outcome" in matched) return matched;
  const parsed = policy.readDockerRequest(matched, {
    query: new URLSearchParams(options.query ?? "name=work"),
    bodyText,
    daemonApiVersion: testApiVersion("1.56"),
  });
  return "outcome" in parsed ? parsed : policy.judgeDockerRequest(parsed, snapshot(), resolved);
}

function requiredVolumeName(name: string): VolumeName {
  const volumeName = parseVolumeName(name);
  assert.ok(volumeName !== null, `test volume name ${name} is invalid`);
  return volumeName;
}

/** Asserts the decision completes its anonymous volume names into the expected body. */
function assertAllowsCompleted(
  decision: DockerPolicyDecision,
  names: readonly string[],
  expected: { readonly path: string; readonly query?: string; readonly body: unknown },
): void {
  assert.equal(decision.outcome, "allow", JSON.stringify(decision));
  assert.equal(decision.request.path, expected.path);
  assert.equal(decision.request.query.toString(), expected.query ?? "");
  const forwarded = decision.request.body;
  assert.ok(typeof forwarded === "object" && forwarded !== null, "the body awaits volume names");
  let next = 0;
  const completed = forwarded.complete(() => {
    const name = names[next];
    next += 1;
    assert.ok(name !== undefined, `expected at most ${names.length} anonymous volume names`);
    return requiredVolumeName(name);
  });
  assert.equal(next, names.length);
  assert.deepEqual(JSON.parse(completed), expected.body);
}

function changes(
  daemonBody: unknown,
  request: ParsedDockerRequest,
  reservedVolumeNames: readonly string[] = [],
): readonly AgentDockerObjectChange[] {
  const handler = containerCreatePolicy.daemonResponse?.changes;
  assert.ok(handler !== undefined);
  const context: DaemonResponseContext = {
    request,
    dockerObjects: resolvedObjects(),
    daemonApiVersion: testApiVersion("1.56"),
    reservedVolumeNames: reservedVolumeNames.map(requiredVolumeName),
  };
  return handler(daemonBody, context);
}

function clientBody(text: string): Record<string, unknown> {
  const value = JSON.parse(text) as unknown;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    assert.fail("the test client body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

function labelledClientBody(text: string): Record<string, unknown> {
  const body = clientBody(text);
  const labels = body["Labels"];
  return {
    ...body,
    Labels: {
      ...(typeof labels === "object" && labels !== null ? labels : {}),
      "nono-paseo.agent": "agent-1",
    },
  };
}

test("[container-create] the registry composes the policy without an overlapping route", () => {
  assert.equal(dockerRoutePolicies.includes(containerCreatePolicy), true);
  assert.doesNotThrow(() => createDockerRequestPolicy(dockerRoutePolicies));
});

test("[container-create] a minimal create is allowed and labelled with the owning agent", () => {
  assertAllowsForwarding(decideCreate(createBody()), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody(),
  });
});

test("[container-create] name and platform are the reviewed query parameters", () => {
  const query = "name=work&platform=linux%2Famd64";
  assertAllowsForwarding(decideCreate(createBody(), { query }), {
    path: "/v1.56/containers/create",
    query: new URLSearchParams(query).toString(),
    body: minimalBody(),
  });
});

test("[container-create] an unlisted query parameter is denied forbidden", () => {
  assertDenies(decideCreate(createBody(), { query: "name=work&x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[container-create] a create without a JSON body is denied malformed", () => {
  assertDenies(decideCreate(null), {
    status: "malformed",
    reason: "a container create needs a JSON body",
  });
});

test("[container-create] the plain container create request Docker CLI sends is allowed", () => {
  assertAllowsForwarding(
    decideCreate(PLAIN_CONTAINER_CREATE_BODY, {
      path: "/v1.56/containers/create",
      query: "name=plain",
    }),
    {
      path: "/v1.56/containers/create",
      query: "name=plain",
      body: labelledClientBody(PLAIN_CONTAINER_CREATE_BODY),
    },
  );
});

test("[container-create] the rich container create request Docker CLI sends is allowed", () => {
  const expected = labelledClientBody(RICH_CONTAINER_CREATE_BODY);
  const hostConfig = expected["HostConfig"] as Record<string, unknown>;
  delete expected["Volumes"];
  hostConfig["Binds"] = ["agent-data:/data", `${ANONYMOUS_ONE}:/anon`];
  hostConfig["NetworkMode"] = AGENT_NETWORK_ID;
  assertAllowsCompleted(
    decideCreate(RICH_CONTAINER_CREATE_BODY, {
      path: "/v1.56/containers/create",
      query: "name=rich",
    }),
    [ANONYMOUS_ONE],
    {
      path: "/v1.56/containers/create",
      query: "name=rich",
      body: expected,
    },
  );
});

test("[container-create] a Binds source with a host or separator path is denied", () => {
  const bindCases: ReadonlyArray<readonly [string, string]> = [
    ["/etc:/host-data", "/etc"],
    ["./data:/data", "./data"],
    ["~/data:/data", "~/data"],
    ["evil/path:/data", "evil/path"],
  ];
  for (const [bind, source] of bindCases) {
    assertDenies(decideCreate(withHostConfig({ Binds: [bind] })), {
      status: "forbidden",
      reason: `host bind mount "${source}" is not allowed; mount one of the agent's named volumes instead`,
    });
  }
});

test("[container-create] mounting one of the agent's named volumes is allowed", () => {
  assertAllowsForwarding(decideCreate(withHostConfig({ Binds: ["agent-data:/data:ro"] })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Binds: ["agent-data:/data:ro"] } }),
  });
});

test("[container-create] mounting another agent's named volume is denied", () => {
  assertDenies(decideCreate(withHostConfig({ Binds: ["other-data:/data"] })), {
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
});

test("[container-create] a bind entry must be a non-empty string", () => {
  for (const bind of ["", 42]) {
    assertDenies(decideCreate(withHostConfig({ Binds: [bind] })), {
      status: "forbidden",
      reason: "Binds entries must be non-empty strings",
    });
  }
});

test("[container-create] an anonymous bind becomes a generated agent volume", () => {
  assertAllowsCompleted(decideCreate(withHostConfig({ Binds: ["/data"] })), [ANONYMOUS_ONE], {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Binds: [`${ANONYMOUS_ONE}:/data`] } }),
  });
});

test("[container-create] a relative anonymous bind is denied", () => {
  assertDenies(decideCreate(withHostConfig({ Binds: ["data"] })), {
    status: "forbidden",
    reason: 'anonymous volume target "data" must be an absolute container path',
  });
});

test("[container-create] an anonymous volume declared for a container path becomes a generated agent volume", () => {
  assertAllowsCompleted(decideCreate(createBody({ Volumes: { "/cache": {} } })), [ANONYMOUS_ONE], {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Binds: [`${ANONYMOUS_ONE}:/cache`] } }),
  });
});

test("[container-create] a relative anonymous volume target is denied", () => {
  assertDenies(decideCreate(createBody({ Volumes: { cache: {} } })), {
    status: "forbidden",
    reason: 'anonymous volume target "cache" must be an absolute container path',
  });
});

test("[container-create] Volumes must be an object", () => {
  assertDenies(decideCreate(createBody({ Volumes: [] })), {
    status: "forbidden",
    reason: "Volumes must be an object",
  });
});

test("[container-create] a host directory requested as a mount is denied", () => {
  assertDenies(
    decideCreate(
      withHostConfig({ Mounts: [{ Type: "bind", Source: "/etc", Target: "/host-etc" }] }),
    ),
    {
      status: "forbidden",
      reason: 'mount type "bind" is not allowed; only volume and tmpfs mounts are reviewed',
    },
  );
});

test("[container-create] a mount entry must be an object", () => {
  assertDenies(decideCreate(withHostConfig({ Mounts: ["/data"] })), {
    status: "forbidden",
    reason: "Mounts entries must be objects",
  });
});

test("[container-create] a mount of the agent's volume and a temporary in-memory mount are allowed", () => {
  const mounts = [
    { Type: "volume", Source: "agent-data", Target: "/data", VolumeOptions: { NoCopy: true } },
    { Type: "tmpfs", Target: "/scratch", TmpfsOptions: { SizeBytes: 1024 } },
  ];
  assertAllowsForwarding(decideCreate(withHostConfig({ Mounts: mounts })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Mounts: mounts } }),
  });
});

test("[container-create] a mount of a subpath of the agent's volume is allowed", () => {
  const mounts = [
    {
      Type: "volume",
      Source: "agent-data",
      Target: "/data",
      VolumeOptions: { Subpath: "cache" },
    },
  ];
  assertAllowsForwarding(decideCreate(withHostConfig({ Mounts: mounts })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Mounts: mounts } }),
  });
});

test("[container-create] a subpath of another volume is refused", () => {
  const mount = {
    Type: "volume",
    Source: "other-data",
    Target: "/data",
    VolumeOptions: { Subpath: "cache" },
  };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
});

test("[container-create] a volume mount that brings its own driver configuration is denied", () => {
  const mount = {
    Type: "volume",
    Source: "agent-data",
    Target: "/data",
    VolumeOptions: { DriverConfig: { Name: "local", Options: { device: "/etc", o: "bind" } } },
  };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: "DriverConfig must be empty for sandboxed agents",
  });
});

test("[container-create] a non-empty BindOptions is denied", () => {
  const mount = {
    Type: "volume",
    Target: "/data",
    BindOptions: { Propagation: "rshared" },
  };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: "BindOptions must be empty for sandboxed agents",
  });
});

test("[container-create] an unreviewed mount field is denied", () => {
  const mount = { Type: "volume", Target: "/data", Unexpected: true };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: 'unreviewed field "Unexpected" in mount is not allowed',
  });
});

test("[container-create] a mount of another agent's volume is denied", () => {
  const mount = { Type: "volume", Source: "other-data", Target: "/data" };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
});

test("[container-create] a tmpfs mount option that is not listed is refused", () => {
  assertDenies(decideCreate(withHostConfig({ Tmpfs: { "/scratch": "rw,bind" } })), {
    status: "forbidden",
    reason: 'tmpfs option "bind" is not allowed',
  });
  const mount = {
    Type: "tmpfs",
    Target: "/scratch",
    TmpfsOptions: { Options: [["rbind"]] },
  };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: 'tmpfs option "rbind" is not allowed',
  });
});

test("[container-create] listed tmpfs options are forwarded", () => {
  const hostConfig = {
    Tmpfs: { "/scratch": "rw,noexec,size=64m", "/empty": "" },
    Mounts: [
      {
        Type: "tmpfs",
        Target: "/cache",
        TmpfsOptions: { Options: [["noexec"], ["mode", "1770"]] },
      },
    ],
  };
  assertAllowsForwarding(decideCreate(withHostConfig(hostConfig)), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: hostConfig }),
  });
});

test("[container-create] a relative tmpfs target is refused", () => {
  assertDenies(decideCreate(withHostConfig({ Tmpfs: { scratch: "rw" } })), {
    status: "forbidden",
    reason: 'tmpfs target "scratch" must be an absolute container path',
  });
});

test("[container-create] a tmpfs mount with a Source is denied", () => {
  const mount = { Type: "tmpfs", Source: "agent-data", Target: "/scratch" };
  assertDenies(decideCreate(withHostConfig({ Mounts: [mount] })), {
    status: "forbidden",
    reason: "a tmpfs mount must not have a Source",
  });
});

test("[container-create] an anonymous volume mount becomes a generated agent volume", () => {
  const mount = { Type: "volume", Target: "/data" };
  assertAllowsCompleted(decideCreate(withHostConfig({ Mounts: [mount] })), [ANONYMOUS_ONE], {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({
      HostConfig: { Mounts: [{ Type: "volume", Target: "/data", Source: ANONYMOUS_ONE }] },
    }),
  });
});

test("[container-create] anonymous volumes in Binds, Volumes, and Mounts get names in order", () => {
  const body = createBody({
    Volumes: { "/volume": {} },
    HostConfig: {
      Binds: ["/bind"],
      Mounts: [{ Type: "volume", Target: "/mount" }],
    },
  });
  assertAllowsCompleted(decideCreate(body), [ANONYMOUS_ONE, ANONYMOUS_TWO, ANONYMOUS_THREE], {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({
      HostConfig: {
        Binds: [`${ANONYMOUS_ONE}:/bind`, `${ANONYMOUS_TWO}:/volume`],
        Mounts: [{ Type: "volume", Target: "/mount", Source: ANONYMOUS_THREE }],
      },
    }),
  });
});

test("[container-create] privileged mode is denied", () => {
  assertDenies(decideCreate(withHostConfig({ Privileged: true })), {
    status: "forbidden",
    reason: "Privileged must be empty for sandboxed agents",
  });
});

test("[container-create] a privileged flag spelled in lower case names the reviewed spelling", () => {
  assertDenies(decideCreate('{"Image":"alpine","HostConfig":{"privileged":true}}'), {
    status: "forbidden",
    reason:
      'HostConfig field "privileged" has the wrong case; the Docker API field is "Privileged"',
  });
});

test("[container-create] a repeated privileged flag is malformed", () => {
  assertDenies(
    decideCreate('{"Image":"alpine","HostConfig":{"Privileged":false,"Privileged":true}}'),
    {
      status: "malformed",
      reason: "malformed JSON request body",
    },
  );
});

test("[container-create] added capabilities, devices, device requests, and device rules are denied", () => {
  const hostConfigs: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["CapAdd", { CapAdd: ["SYS_ADMIN"] }],
    ["Devices", { Devices: [{ PathOnHost: "/dev/kvm", PathInContainer: "/dev/kvm" }] }],
    ["DeviceRequests", { DeviceRequests: [{ Driver: "nvidia" }] }],
    ["DeviceCgroupRules", { DeviceCgroupRules: ["c 1:* mr"] }],
  ];
  for (const [field, hostConfig] of hostConfigs) {
    assertDenies(decideCreate(withHostConfig(hostConfig)), {
      status: "forbidden",
      reason: `${field} must be empty for sandboxed agents`,
    });
  }
});

test("[container-create] only the no-new-privileges security option is allowed", () => {
  assertDenies(decideCreate(withHostConfig({ SecurityOpt: ["label=disable"] })), {
    status: "forbidden",
    reason: 'SecurityOpt must be one of "no-new-privileges", "no-new-privileges:true"',
  });
  assertAllowsForwarding(decideCreate(withHostConfig({ SecurityOpt: ["no-new-privileges"] })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { SecurityOpt: ["no-new-privileges"] } }),
  });
});

test("[container-create] sharing the host's process or network namespace is denied", () => {
  assertDenies(decideCreate(withHostConfig({ PidMode: "host" })), {
    status: "forbidden",
    reason: 'PidMode value "host" is not allowed for sandboxed containers',
  });
  assertDenies(decideCreate(withHostConfig({ NetworkMode: "host" })), {
    status: "forbidden",
    reason: "NetworkMode host is not allowed for sandboxed containers",
  });
});

test("[container-create] IpcMode accepts its reviewed values and denies another value", () => {
  for (const value of ["", "none", "private", "shareable"]) {
    assertAllowsForwarding(decideCreate(withHostConfig({ IpcMode: value })), {
      path: "/v1.56/containers/create",
      query: "name=work",
      body: minimalBody({ HostConfig: { IpcMode: value } }),
    });
  }
  assertDenies(decideCreate(withHostConfig({ IpcMode: "host" })), {
    status: "forbidden",
    reason: 'IpcMode value "host" is not allowed for sandboxed containers',
  });
});

test("[container-create] a namespace mode that is not a string is denied", () => {
  assertDenies(decideCreate(withHostConfig({ PidMode: 42 })), {
    status: "forbidden",
    reason: "PidMode must be a string",
  });
});

test("[container-create] namespace modes naming the agent's container are forwarded by full ID", () => {
  for (const field of ["NetworkMode", "PidMode", "IpcMode"]) {
    assertAllowsForwarding(decideCreate(withHostConfig({ [field]: "container:agent-db" })), {
      path: "/v1.56/containers/create",
      query: "name=work",
      body: minimalBody({ HostConfig: { [field]: `container:${AGENT_CONTAINER_ID}` } }),
    });
  }
});

test("[container-create] a namespace mode naming another agent's container is denied", () => {
  for (const field of ["NetworkMode", "PidMode", "IpcMode"]) {
    assertDenies(decideCreate(withHostConfig({ [field]: "container:other-db" })), {
      status: "forbidden",
      reason:
        field === "NetworkMode"
          ? "NetworkMode shares the namespace of a container that does not belong to this agent"
          : `${field} shares the namespace of a container that does not belong to this agent`,
    });
  }
});

test("[container-create] volumes-from and links naming the agent's container are forwarded by full ID", () => {
  assertAllowsForwarding(
    decideCreate(withHostConfig({ VolumesFrom: ["agent-db:ro"], Links: ["agent-db:db"] })),
    {
      path: "/v1.56/containers/create",
      query: "name=work",
      body: minimalBody({
        HostConfig: {
          VolumesFrom: [`${AGENT_CONTAINER_ID}:ro`],
          Links: [`${AGENT_CONTAINER_ID}:db`],
        },
      }),
    },
  );
});

test("[container-create] a link without an alias keeps its name as the alias", () => {
  assertAllowsForwarding(decideCreate(withHostConfig({ Links: ["agent-db"] })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { Links: [`${AGENT_CONTAINER_ID}:agent-db`] } }),
  });
});

test("[container-create] volumes-from without a suffix forwards only the full ID", () => {
  assertAllowsForwarding(decideCreate(withHostConfig({ VolumesFrom: ["agent-db"] })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { VolumesFrom: [AGENT_CONTAINER_ID] } }),
  });
});

test("[container-create] volumes-from and links naming another container are denied", () => {
  assertDenies(decideCreate(withHostConfig({ VolumesFrom: ["other-db:ro"] })), {
    status: "forbidden",
    reason: 'VolumesFrom names container "other-db", which does not belong to this agent',
  });
  assertDenies(decideCreate(withHostConfig({ Links: ["other-db:db"] })), {
    status: "forbidden",
    reason: 'Links names container "other-db", which does not belong to this agent',
  });
});

test("[container-create] a container name reused by another container is checked against its current owner", () => {
  assertDenies(decideCreate(withHostConfig({ VolumesFrom: ["reused-name"] })), {
    status: "forbidden",
    reason: 'VolumesFrom names container "reused-name", which does not belong to this agent',
  });
});

test("[container-create] fields that reach the host kernel or cgroups must stay empty", () => {
  const hostConfigs: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["CgroupParent", { CgroupParent: "/host.slice" }],
    ["Cgroup", { Cgroup: "private" }],
    ["Runtime", { Runtime: "runc" }],
    ["Sysctls", { Sysctls: { "kernel.shmmax": "1" } }],
    ["MaskedPaths", { MaskedPaths: ["/proc/kcore"] }],
    ["ReadonlyPaths", { ReadonlyPaths: ["/sys"] }],
    ["ContainerIDFile", { ContainerIDFile: "/tmp/container.id" }],
    ["StorageOpt", { StorageOpt: { size: "1G" } }],
    ["Annotations", { Annotations: { "io.kubernetes.cri-o.Devices": "/dev/fuse" } }],
  ];
  for (const [field, hostConfig] of hostConfigs) {
    assertDenies(decideCreate(withHostConfig(hostConfig)), {
      status: "forbidden",
      reason: `${field} must be empty for sandboxed agents`,
    });
  }
});

test("[container-create] client labels in the nono-paseo namespace are denied", () => {
  assertDenies(decideCreate(createBody({ Labels: { "nono-paseo.agent": "x" } })), {
    status: "forbidden",
    reason: 'label "nono-paseo.agent" is reserved for nono-paseo',
  });
  assertDenies(decideCreate(createBody({ Labels: { "nono-paseo.other": "x" } })), {
    status: "forbidden",
    reason: 'label "nono-paseo.other" is reserved for nono-paseo',
  });
});

test("[container-create] unreviewed create fields are denied at every level", () => {
  assertDenies(decideCreate(createBody({ Unexpected: true })), {
    status: "forbidden",
    reason: 'unreviewed field "Unexpected" in container-create is not allowed',
  });
  assertDenies(decideCreate(withHostConfig({ UnexpectedHostField: true })), {
    status: "forbidden",
    reason: 'unreviewed field "UnexpectedHostField" in HostConfig is not allowed',
  });
});

test("[container-create] a non-local volume driver is denied", () => {
  assertDenies(decideCreate(withHostConfig({ VolumeDriver: "evil-driver" })), {
    status: "forbidden",
    reason: 'VolumeDriver must be one of "", "local"',
  });
});

test("[container-create] a log driver other than the local ones is denied", () => {
  assertDenies(decideCreate(withHostConfig({ LogConfig: { Type: "syslog", Config: {} } })), {
    status: "forbidden",
    reason: 'Type must be one of "", "json-file", "local", "none"',
  });
});

test("[container-create] joining the host network is denied", () => {
  const body = createBody({ NetworkingConfig: { EndpointsConfig: { host: {} } } });
  assertDenies(decideCreate(body), {
    status: "forbidden",
    reason: "joining the host network is not allowed",
  });
});

test("[container-create] endpoint networks are forwarded by full ID and predefined networks stay", () => {
  const body = createBody({
    NetworkingConfig: { EndpointsConfig: { "agent-net": { Aliases: ["db"] }, bridge: {} } },
  });
  assertAllowsForwarding(decideCreate(body), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({
      NetworkingConfig: {
        EndpointsConfig: { [AGENT_NETWORK_ID]: { Aliases: ["db"] }, bridge: {} },
      },
    }),
  });
});

test("[container-create] endpoint links are forwarded by full ID and keep their alias", () => {
  const body = createBody({
    NetworkingConfig: {
      EndpointsConfig: { bridge: { Links: ["agent-db", "agent-db:db"] } },
    },
  });
  assertAllowsForwarding(decideCreate(body), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({
      NetworkingConfig: {
        EndpointsConfig: {
          bridge: { Links: [`${AGENT_CONTAINER_ID}:agent-db`, `${AGENT_CONTAINER_ID}:db`] },
        },
      },
    }),
  });
});

test("[container-create] an endpoint link naming another container is denied", () => {
  const body = createBody({
    NetworkingConfig: { EndpointsConfig: { bridge: { Links: ["other-db"] } } },
  });
  assertDenies(decideCreate(body), {
    status: "forbidden",
    reason: 'Links names container "other-db", which does not belong to this agent',
  });
});

test("[container-create] a malformed endpoint link is denied not-found", () => {
  const body = createBody({
    NetworkingConfig: { EndpointsConfig: { bridge: { Links: ["a/b"] } } },
  });
  assertDenies(decideCreate(body), {
    status: "not-found",
    reason: "no such container: a/b",
  });
});

test("[container-create] a user network in NetworkMode is forwarded as its full ID", () => {
  assertAllowsForwarding(decideCreate(withHostConfig({ NetworkMode: "agent-net" })), {
    path: "/v1.56/containers/create",
    query: "name=work",
    body: minimalBody({ HostConfig: { NetworkMode: AGENT_NETWORK_ID } }),
  });
});

test("[container-create] another agent's network is denied", () => {
  assertDenies(decideCreate(withHostConfig({ NetworkMode: "other-net" })), {
    status: "forbidden",
    reason: 'NetworkMode names network "other-net", which does not belong to this agent',
  });
  const body = createBody({ NetworkingConfig: { EndpointsConfig: { "other-net": {} } } });
  assertDenies(decideCreate(body), {
    status: "forbidden",
    reason: 'network "other-net" does not belong to this agent',
  });
});

test("[container-create] a network name that now resolves to another agent's network is denied", () => {
  const resolved = resolvedObjects({
    networks: { "agent-net": { id: OTHER_NETWORK_ID, name: "agent-net" } },
  });
  assertDenies(decideCreate(withHostConfig({ NetworkMode: "agent-net" }), {}, resolved), {
    status: "forbidden",
    reason: 'NetworkMode names network "agent-net", which does not belong to this agent',
  });
});

test("[container-create] creating a container on an unknown network is denied not-found", () => {
  assertDenies(decideCreate(withHostConfig({ NetworkMode: "missing-net" })), {
    status: "not-found",
    reason: "no such network: missing-net",
  });
});

test("[container-create] a container create naming a malformed container reference is denied not-found", () => {
  const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{ VolumesFrom: ["/etc:ro"] }, "/etc"],
    [{ VolumesFrom: [""] }, ""],
    [{ Links: ["a/b"] }, "a/b"],
    [{ NetworkMode: "container:a/b" }, "a/b"],
    [{ PidMode: "container:" }, ""],
  ];
  for (const [hostConfig, reference] of cases) {
    assertDenies(decideCreate(withHostConfig(hostConfig)), {
      status: "not-found",
      reason: `no such container: ${reference}`,
    });
  }
});

test("[container-create] a container create naming a malformed network reference is denied not-found", () => {
  const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{ HostConfig: { NetworkMode: "a/b" } }, "a/b"],
    [{ NetworkingConfig: { EndpointsConfig: { "a/b": {} } } }, "a/b"],
  ];
  for (const [fields, reference] of cases) {
    assertDenies(decideCreate(createBody(fields)), {
      status: "not-found",
      reason: `no such network: ${reference}`,
    });
  }
});

test("[container-create] a container reference the daemon could not resolve is never forwarded", () => {
  const resolved = resolvedObjects({ containers: { "agent-db": null } });
  const denied = assertDenies(
    decideCreate(withHostConfig({ VolumesFrom: ["agent-db"] }), {}, resolved),
    {
      status: "not-found",
      reason: "no such container: agent-db",
    },
  );
  assert.equal(Object.hasOwn(denied, "request"), false);
});

test("[container-create] a __proto__ endpoint key is reviewed as data, not as a prototype", () => {
  const body =
    '{"Image":"alpine","NetworkingConfig":{"EndpointsConfig":{"__proto__":{"nono":"polluted"}}}}';
  assertDenies(decideCreate(body), {
    status: "forbidden",
    reason: 'network "__proto__" does not belong to this agent',
  });
  assert.equal(({} as Record<string, unknown>)["nono"], undefined);
});

test("[container-create] an encoded path separator in the route path is denied forbidden", () => {
  assertDenies(decideCreate(createBody(), { path: "/containers%2Fcreate" }), {
    status: "forbidden",
    reason: 'path segment "containers%2Fcreate" is not allowed',
  });
});

test("[container-create] judging a create does not change the parsed request body", () => {
  const parsed = parseCreate(
    createBody({
      Volumes: { "/cache": {} },
      HostConfig: {
        Binds: ["/data", "agent-data:/data"],
        Mounts: [{ Type: "volume", Target: "/mount" }],
        NetworkMode: "container:agent-db",
        VolumesFrom: ["agent-db"],
        Links: ["agent-db"],
      },
    }),
  );
  const before = structuredClone(parsed.body);
  const decision = policy.judgeDockerRequest(parsed, snapshot(), resolvedObjects());
  assert.equal(decision.outcome, "allow", JSON.stringify(decision));
  assert.deepEqual(parsed.body, before);
});

test("[container-create] a created reply records the container and every reserved anonymous volume", () => {
  const request = parseCreate(createBody());
  assert.deepEqual(
    changes({ Id: AGENT_CONTAINER_ID }, request, [ANONYMOUS_ONE, ANONYMOUS_TWO, ANONYMOUS_THREE]),
    [
      { change: "created", object: { kind: "container", id: AGENT_CONTAINER_ID } },
      { change: "created", object: { kind: "volume", name: requiredVolumeName(ANONYMOUS_ONE) } },
      { change: "created", object: { kind: "volume", name: requiredVolumeName(ANONYMOUS_TWO) } },
      { change: "created", object: { kind: "volume", name: requiredVolumeName(ANONYMOUS_THREE) } },
    ],
  );
});

test("[container-create] a reply Id that does not parse records only the reserved volumes", () => {
  const request = parseCreate(createBody());
  assert.deepEqual(changes({ Id: "not-a-container-id" }, request, [ANONYMOUS_ONE]), [
    { change: "created", object: { kind: "volume", name: requiredVolumeName(ANONYMOUS_ONE) } },
  ]);
});

test("[container-create] a reply without a parsed Id or reserved volumes records nothing", () => {
  const request = parseCreate(createBody());
  assert.deepEqual(changes({}, request), []);
});
