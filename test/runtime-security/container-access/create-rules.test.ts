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
