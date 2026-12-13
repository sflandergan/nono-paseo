import assert from "node:assert/strict";
import test from "node:test";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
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

function decideClientRequest(clientRequest: ClientRequest): DockerPolicyDecision {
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
