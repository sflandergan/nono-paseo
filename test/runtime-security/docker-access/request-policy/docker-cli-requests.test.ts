import assert from "node:assert/strict";
import test from "node:test";
import {
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import { dockerRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policies.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_EXEC_ID,
  AGENT_NETWORK_ID,
  assertAllowsForwarding,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The requests Docker CLI 29 sends, proved allowed and forwarded with their exact request body. */

const policy = createDockerRequestPolicy(dockerRoutePolicies);
const OWNER_LABEL = "nono-paseo.agent";

interface ClientRequest {
  readonly situation: string;
  readonly method: string;
  readonly path: string;
  readonly body: string;
  /** The path the proxy forwards after resolving every Docker object reference. */
  readonly forwardedPath: string;
  /** The query the proxy forwards; `""` when the request has none. */
  readonly forwardedQuery?: string;
  /** The body the proxy forwards, given the body Docker CLI sent. */
  readonly forwardedBody: (body: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

const DOCKER_CLI_REQUESTS: readonly ClientRequest[] = [
  {
    situation: "plain container create",
    forwardedPath: "/v1.56/containers/create",
    forwardedQuery: "name=plain",
    forwardedBody: withOwnerLabels,
    method: "POST",
    path: "/v1.56/containers/create?name=plain",
    body: '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["echo","ok"],"Image":"alpine:3.20","Volumes":{},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":null,"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"default","PortBindings":{},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{"default":{"IPAMConfig":null,"Links":null,"Aliases":null,"DriverOpts":null,"GwPriority":0,"NetworkID":"","EndpointID":"","Gateway":"","IPAddress":"","MacAddress":"","IPPrefixLen":0,"IPv6Gateway":"","GlobalIPv6Address":"","GlobalIPv6PrefixLen":0,"DNSNames":null}}}}',
  },
  {
    situation:
      "container create with a network, a named volume, an anonymous volume, a tmpfs mount, and a published port",
    forwardedPath: "/v1.56/containers/create",
    forwardedQuery: "name=rich",
    forwardedBody: richCreateBody,
    method: "POST",
    path: "/v1.56/containers/create?name=rich",
    body: '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"ExposedPorts":{"80/tcp":{}},"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["sleep","60"],"Image":"alpine:3.20","Volumes":{"/anon":{}},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":["agent-data:/data"],"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"agent-net","PortBindings":{"80/tcp":[{"HostIp":"","HostPort":"8080"}]},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"Mounts":[{"Type":"tmpfs","Target":"/scratch"}],"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{}}}',
  },
  {
    situation: "container create with tmpfs options given through --tmpfs",
    forwardedPath: "/v1.56/containers/create",
    forwardedQuery: "name=tmpfs-flags",
    forwardedBody: withOwnerLabels,
    method: "POST",
    path: "/v1.56/containers/create?name=tmpfs-flags",
    body: '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["true"],"Image":"alpine:latest","Volumes":{},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":null,"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"default","PortBindings":{},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"Tmpfs":{"/scratch":"rw,noexec,size=64m"},"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{"default":{"IPAMConfig":null,"Links":null,"Aliases":null,"DriverOpts":null,"GwPriority":0,"NetworkID":"","EndpointID":"","Gateway":"","IPAddress":"","MacAddress":"","IPPrefixLen":0,"IPv6Gateway":"","GlobalIPv6Address":"","GlobalIPv6PrefixLen":0,"DNSNames":null}}}}',
  },
  {
    situation: "container create with tmpfs options given through --mount",
    forwardedPath: "/v1.56/containers/create",
    forwardedQuery: "name=tmpfs-mount",
    forwardedBody: withOwnerLabels,
    method: "POST",
    path: "/v1.56/containers/create?name=tmpfs-mount",
    body: '{"Hostname":"","Domainname":"","User":"","AttachStdin":false,"AttachStdout":true,"AttachStderr":true,"Tty":false,"OpenStdin":false,"StdinOnce":false,"Env":null,"Cmd":["true"],"Image":"alpine:latest","Volumes":{},"WorkingDir":"","Entrypoint":null,"Labels":{},"HostConfig":{"Binds":null,"ContainerIDFile":"","LogConfig":{"Type":"","Config":{}},"NetworkMode":"default","PortBindings":{},"RestartPolicy":{"Name":"no","MaximumRetryCount":0},"AutoRemove":false,"VolumeDriver":"","VolumesFrom":null,"ConsoleSize":[0,0],"CapAdd":null,"CapDrop":null,"CgroupnsMode":"","Dns":null,"DnsOptions":[],"DnsSearch":[],"ExtraHosts":null,"GroupAdd":null,"IpcMode":"","Cgroup":"","Links":null,"OomScoreAdj":0,"PidMode":"","Privileged":false,"PublishAllPorts":false,"ReadonlyRootfs":false,"SecurityOpt":null,"UTSMode":"","UsernsMode":"","ShmSize":0,"Isolation":"","CpuShares":0,"Memory":0,"NanoCpus":0,"CgroupParent":"","BlkioWeight":0,"BlkioWeightDevice":[],"BlkioDeviceReadBps":[],"BlkioDeviceWriteBps":[],"BlkioDeviceReadIOps":[],"BlkioDeviceWriteIOps":[],"CpuPeriod":0,"CpuQuota":0,"CpuRealtimePeriod":0,"CpuRealtimeRuntime":0,"CpusetCpus":"","CpusetMems":"","Devices":[],"DeviceCgroupRules":null,"DeviceRequests":null,"MemoryReservation":0,"MemorySwap":0,"MemorySwappiness":-1,"OomKillDisable":false,"PidsLimit":0,"Ulimits":null,"CpuCount":0,"CpuPercent":0,"IOMaximumIOps":0,"IOMaximumBandwidth":0,"Mounts":[{"Type":"tmpfs","Target":"/scratch","TmpfsOptions":{"SizeBytes":67108864,"Mode":1016}}],"MaskedPaths":null,"ReadonlyPaths":null},"NetworkingConfig":{"EndpointsConfig":{"default":{"IPAMConfig":null,"Links":null,"Aliases":null,"DriverOpts":null,"GwPriority":0,"NetworkID":"","EndpointID":"","Gateway":"","IPAddress":"","MacAddress":"","IPPrefixLen":0,"IPv6Gateway":"","GlobalIPv6Address":"","GlobalIPv6PrefixLen":0,"DNSNames":null}}}}',
  },
  {
    situation: "exec create",
    forwardedPath: `/v1.56/containers/${AGENT_CONTAINER_ID}/exec`,
    forwardedBody: unchangedBody,
    method: "POST",
    path: "/v1.56/containers/plain/exec",
    body: '{"User":"","Privileged":false,"Tty":false,"AttachStdin":false,"AttachStderr":true,"AttachStdout":true,"DetachKeys":"","Env":null,"WorkingDir":"","Cmd":["true"]}',
  },
  {
    situation: "exec start",
    forwardedPath: `/v1.56/exec/${AGENT_EXEC_ID}/start`,
    forwardedBody: unchangedBody,
    method: "POST",
    path: `/v1.56/exec/${AGENT_EXEC_ID}/start`,
    body: '{"Detach":false,"Tty":false}',
  },
  {
    situation: "network create",
    forwardedPath: "/v1.56/networks/create",
    forwardedBody: withOwnerLabels,
    method: "POST",
    path: "/v1.56/networks/create",
    body: '{"Name":"agent-net","Driver":"bridge","Scope":"","IPAM":{"Driver":"default","Options":{},"Config":[]},"Internal":false,"Attachable":false,"Ingress":false,"ConfigOnly":false,"ConfigFrom":null,"Options":{},"Labels":{}}',
  },
  {
    situation: "network connect",
    forwardedPath: `/v1.56/networks/${AGENT_NETWORK_ID}/connect`,
    forwardedBody: withContainerId,
    method: "POST",
    path: "/v1.56/networks/agent-net/connect",
    body: '{"Container":"plain","EndpointConfig":{"IPAMConfig":{},"Links":null,"Aliases":[],"DriverOpts":{},"GwPriority":0,"NetworkID":"","EndpointID":"","Gateway":"","IPAddress":"","MacAddress":"","IPPrefixLen":0,"IPv6Gateway":"","GlobalIPv6Address":"","GlobalIPv6PrefixLen":0,"DNSNames":null}}',
  },
  {
    situation: "volume create",
    forwardedPath: "/v1.56/volumes/create",
    forwardedBody: withOwnerLabels,
    method: "POST",
    path: "/v1.56/volumes/create",
    body: '{"Driver":"local","Name":"agent-data"}',
  },
];

function decideClientRequest(clientRequest: ClientRequest): DockerPolicyDecision {
  const url = new URL(clientRequest.path, "http://docker");
  const matched = policy.matchDockerRoute(clientRequest.method, url.pathname);
  if (isDeny(matched)) assert.fail(JSON.stringify(matched));
  const request = policy.readDockerRequest(matched, {
    query: url.searchParams,
    bodyText: clientRequest.body,
    daemonApiVersion: testApiVersion("1.56"),
  });
  if (isDeny(request)) assert.fail(JSON.stringify(request));
  return completeAnonymousVolumes(
    policy.judgeDockerRequest(request, snapshot(), resolvedObjects()),
  );
}

for (const clientRequest of DOCKER_CLI_REQUESTS) {
  test(`the ${clientRequest.situation} request Docker CLI sends is forwarded with its object references resolved and owner labels added`, () => {
    const decision = decideClientRequest(clientRequest);
    assertAllowsForwarding(decision, {
      path: clientRequest.forwardedPath,
      ...(clientRequest.forwardedQuery === undefined
        ? {}
        : { query: clientRequest.forwardedQuery }),
      body: clientRequest.forwardedBody(
        JSON.parse(clientRequest.body) as Readonly<Record<string, unknown>>,
      ),
    });
  });
}

/** Reserves the anonymous volume names exactly as the Docker daemon proxy does. */
function completeAnonymousVolumes(decision: DockerPolicyDecision): DockerPolicyDecision {
  if (decision.decision !== "allow") return decision;
  const body = decision.request.body;
  if (body === null || typeof body === "string") return decision;
  let index = 0;
  const completed = body.complete(() => {
    index += 1;
    return anonymousVolumeName(index);
  });
  return { ...decision, request: { ...decision.request, body: completed } };
}

function anonymousVolumeName(index: number): VolumeName {
  const name = parseVolumeName(`nono-paseo-agenthash-anon-${index}`);
  assert.ok(name !== null);
  return name;
}

function unchangedBody(body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return structuredClone(body) as Record<string, unknown>;
}

/** A container, network, or volume create body with the owning agent's label. */
function withOwnerLabels(body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...body, Labels: { [OWNER_LABEL]: "agent-1" } };
}

/** The rich container create: its network and anonymous volume resolved to the reviewed names. */
function richCreateBody(body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const hostConfig = body["HostConfig"] as Readonly<Record<string, unknown>>;
  const { Volumes: _volumes, ...withoutVolumes } = body;
  return {
    ...withoutVolumes,
    Labels: { [OWNER_LABEL]: "agent-1" },
    HostConfig: {
      ...hostConfig,
      NetworkMode: AGENT_NETWORK_ID,
      Binds: ["agent-data:/data", `${anonymousVolumeName(1)}:/anon`],
    },
  };
}

/** A network connect body with the container resolved to its full ID. */
function withContainerId(body: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...body, Container: AGENT_CONTAINER_ID };
}
