# 03 — Enforce container creation rules

**Objective:** Container/exec/network/volume create validation per the spec tables, ownership-label injection, and anonymous-volume rewrite to prefixed owned names are implemented in the policy and tested.

**Branch:** `feature/14-docker-access`.

**Files:**
- Modify: `src/runtime-security/container-access/policy.ts` (add create classifications, decision branches, and validation helpers from task 02's file)
- Modify: `test/runtime-security/container-access/policy.test.ts` (append cases)

**Interfaces:**
- Consumes: `decideDockerRequest`, `checkedJsonObject`, `reviewedKeysProblem`, `querySubsetProblem`, `allow/deny/badRequest` from task 02; `PolicyOwnershipView` including `anonymousVolumeName()`.
- Produces (in addition to task 02):
  - `PREDEFINED_NETWORK_NAMES = ["bridge", "host", "none"]` and `CONNECTABLE_PREDEFINED_NETWORK_NAMES = ["bridge", "none", "default"]` (used by container-create endpoint references; task 04 reuses them for network routes).
  - Allowed decisions for routes `container-create`, `exec-create`, `network-create`, `volume-create` carry re-serialised bodies with label injection applied; container-create may rewrite anonymous volumes and lists their generated names in `anonymousVolumes`.

- [ ] **Step 1: Append the failing create-rule tests**

Append to `test/runtime-security/container-access/policy.test.ts`:

```ts
function createOwnership(overrides: Partial<PolicyOwnershipView> = {}): PolicyOwnershipView {
  let anonymousCounter = 0;
  return fakeOwnership({
    ownsContainerRef: (ref) => ref === "owned-container-id" || ref === "owned-db",
    ownsNetworkRef: (ref) => ref === "owned-network-id" || ref === "agent-net",
    ownsVolumeName: (name) => name.startsWith("agent-"),
    anonymousVolumeName: () => `nono-paseo-testhash000-anon-${(anonymousCounter += 1)}`,
    ...overrides,
  });
}

function decideCreate(
  body: string,
  overrides: Partial<DockerRequestInput> = {},
  ownership: PolicyOwnershipView = createOwnership(),
): PolicyDecision {
  return decide(
    {
      method: "POST",
      path: "/containers/create",
      query: new URLSearchParams("name=agent-work"),
      body,
      contentType: "application/json",
      ...overrides,
    },
    ownership,
  );
}

function createBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ Image: "alpine:3.20", Cmd: ["true"], HostConfig: {}, ...overrides });
}

function forwardJson(decision: PolicyDecision): Record<string, any> {
  const allowed = assertAllowed(decision);
  assert.ok(allowed.forwardBody, "checked create routes forward a body");
  return JSON.parse(allowed.forwardBody) as Record<string, any>;
}

test("a minimal container create is allowed and carries the agent ownership label", () => {
  const forwarded = forwardJson(decideCreate(createBody()));
  assert.equal(forwarded["Labels"]["nono-paseo.agent"], "agent-1");
});

test("a host bind in Binds is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { Binds: ["/etc:/host-data"] } })),
    /host bind|host path/,
  );
});

test("a relative bind in Binds is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { Binds: ["./data:/data"] } })),
    /host bind|host path|not owned/,
  );
});

test("a tilde bind in Binds is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { Binds: ["~/data:/data"] } })),
    /host bind|host path/,
  );
});

test("an owned named volume bind is allowed", () => {
  const forwarded = forwardJson(
    decideCreate(createBody({ HostConfig: { Binds: ["agent-data:/data:ro"] } })),
  );
  assert.deepEqual(forwarded["HostConfig"]["Binds"], ["agent-data:/data:ro"]);
});

test("an unowned named volume bind is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { Binds: ["someone-elses-volume:/data"] } })),
    /not owned/,
  );
});

test("an anonymous Binds volume is rewritten to a prefixed owned name", () => {
  const decision = assertAllowed(decideCreate(createBody({ HostConfig: { Binds: ["/data"] } })));
  const forwarded = JSON.parse(decision.forwardBody ?? "{}") as Record<string, any>;
  assert.deepEqual(forwarded["HostConfig"]["Binds"], [
    "nono-paseo-testhash000-anon-1:/data",
  ]);
  assert.deepEqual(decision.anonymousVolumes, ["nono-paseo-testhash000-anon-1"]);
});

test("a top-level anonymous volume is rewritten into Binds", () => {
  const decision = assertAllowed(decideCreate(createBody({ Volumes: { "/cache": {} } })));
  const forwarded = JSON.parse(decision.forwardBody ?? "{}") as Record<string, any>;
  assert.deepEqual(forwarded["HostConfig"]["Binds"], ["nono-paseo-testhash000-anon-1:/cache"]);
  assert.equal(forwarded["Volumes"], undefined);
});

test("a bind mount through Mounts is refused even when Binds is clean", () => {
  assertDenied(
    decideCreate(
      createBody({
        HostConfig: {
          Mounts: [{ Type: "bind", Source: "/etc", Target: "/host-etc" }],
        },
      }),
    ),
    /mount type "bind"/,
  );
});

test("an owned volume mount without driver configuration is allowed", () => {
  const forwarded = forwardJson(
    decideCreate(
      createBody({
        HostConfig: {
          Mounts: [
            {
              Type: "volume",
              Source: "agent-data",
              Target: "/data",
              VolumeOptions: { NoCopy: true },
            },
            { Type: "tmpfs", Target: "/run/cache", TmpfsOptions: { Size: 1024 } },
          ],
        },
      }),
    ),
  );
  assert.equal(forwarded["HostConfig"]["Mounts"][0]["Source"], "agent-data");
});

test("a volume mount with driver configuration is refused", () => {
  assertDenied(
    decideCreate(
      createBody({
        HostConfig: {
          Mounts: [
            {
              Type: "volume",
              Source: "agent-data",
              Target: "/data",
              VolumeOptions: { DriverConfig: { Name: "local", Options: { device: "/etc" } } },
            },
          ],
        },
      }),
    ),
    /driver configuration/,
  );
});

test("an anonymous volume mount is rewritten to a prefixed owned name", () => {
  const forwarded = forwardJson(
    decideCreate(
      createBody({
        HostConfig: { Mounts: [{ Type: "volume", Source: "", Target: "/data" }] },
      }),
    ),
  );
  assert.equal(forwarded["HostConfig"]["Mounts"][0]["Source"], "nono-paseo-testhash000-anon-1");
});

test("privileged mode is refused", () => {
  assertDenied(decideCreate(createBody({ HostConfig: { Privileged: true } })), /Privileged/);
});

test("a case-variant privileged field is refused", () => {
  assertDenied(
    decideCreate('{"Image":"alpine","HostConfig":{"privileged":true}}'),
    /wrong case/,
  );
});

test("a duplicated privileged field is a malformed body", () => {
  const decision = decideCreate(
    '{"Image":"alpine","HostConfig":{"Privileged":true,"Privileged":false}}',
  );
  assert.equal(decision.outcome, "bad-request");
});

test("added capabilities devices and device requests are refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { CapAdd: ["SYS_ADMIN"] } })),
    /CapAdd/,
  );
  assertDenied(
    decideCreate(
      createBody({ HostConfig: { Devices: [{ PathOnHost: "/dev/kvm", PathInContainer: "/dev/kvm" }] } }),
    ),
    /Devices/,
  );
  assertDenied(
    decideCreate(createBody({ HostConfig: { DeviceRequests: [{ Driver: "nvidia" }] } })),
    /DeviceRequests/,
  );
  assertDenied(
    decideCreate(createBody({ HostConfig: { DeviceCgroupRules: ["c 1:* mr"] } })),
    /DeviceCgroupRules/,
  );
});

test("only the no-new-privileges security option is allowed", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { SecurityOpt: ["label=disable"] } })),
    /SecurityOpt/,
  );
  assertAllowed(
    decideCreate(createBody({ HostConfig: { SecurityOpt: ["no-new-privileges"] } })),
  );
});

test("host pid and network modes are refused", () => {
  assertDenied(decideCreate(createBody({ HostConfig: { PidMode: "host" } })), /PidMode/);
  assertDenied(
    decideCreate(createBody({ HostConfig: { NetworkMode: "host" } })),
    /NetworkMode/,
  );
});

test("sharing another owned container namespace is allowed and sharing a foreign one is refused", () => {
  assertAllowed(
    decideCreate(createBody({ HostConfig: { NetworkMode: "container:owned-db" } })),
  );
  assertDenied(
    decideCreate(createBody({ HostConfig: { NetworkMode: "container:someone-db" } })),
    /not owned/,
  );
});

test("a namespace path mode is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { PidMode: "ns:/var/run/netns/host" } })),
    /PidMode/,
  );
});

test("volumes-from and links to foreign containers are refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { VolumesFrom: ["someone-db:ro"] } })),
    /VolumesFrom|not owned/,
  );
  assertDenied(
    decideCreate(createBody({ HostConfig: { Links: ["someone-db:db"] } })),
    /Links|not owned/,
  );
  assertAllowed(
    decideCreate(
      createBody({ HostConfig: { VolumesFrom: ["owned-db:ro"], Links: ["owned-db:db"] } }),
    ),
  );
});

test("host-reaching host config fields must be unset", () => {
  for (const hostConfig of [
    { CgroupParent: "/host.slice" },
    { Runtime: "runc" },
    { Sysctls: { "kernel.shmmax": "1" } },
    { MaskedPaths: ["/proc/kcore"] },
    { ReadonlyPaths: ["/sys"] },
    { ContainerIDFile: "/tmp/container.id" },
  ]) {
    assertDenied(
      decideCreate(createBody({ HostConfig: hostConfig })),
      new RegExp(Object.keys(hostConfig)[0]),
    );
  }
});

test("reserved ownership labels from the client are refused", () => {
  assertDenied(
    decideCreate(createBody({ Labels: { "nono-paseo.agent": "spoofed" } })),
    /reserved/,
  );
  assertDenied(
    decideCreate(createBody({ Labels: { "nono-paseo.evil": "x" } })),
    /reserved/,
  );
});

test("unreviewed create fields are refused at every level", () => {
  assertDenied(decideCreate(createBody({ Unexpected: true })), /unreviewed field "Unexpected"/);
  assertDenied(
    decideCreate(createBody({ HostConfig: { UnexpectedHostField: true } })),
    /unreviewed field "UnexpectedHostField"/,
  );
});

test("a non-local volume driver on the container is refused", () => {
  assertDenied(
    decideCreate(createBody({ HostConfig: { VolumeDriver: "evil-driver" } })),
    /VolumeDriver/,
  );
});

test("joining the host network through endpoint config is refused", () => {
  assertDenied(
    decideCreate(
      createBody({ NetworkingConfig: { EndpointsConfig: { host: {} } } }),
    ),
    /host/,
  );
  assertAllowed(
    decideCreate(
      createBody({
        NetworkingConfig: { EndpointsConfig: { "agent-net": {}, bridge: {} } },
      }),
    ),
  );
});

test("exec creation on an owned container without privilege is allowed", () => {
  const decision = decide(
    {
      method: "POST",
      path: "/containers/owned-db/exec",
      body: '{"Cmd":["true"],"AttachStdout":true}',
      contentType: "application/json",
    },
    createOwnership(),
  );
  assertAllowed(decision);
});

test("privileged exec creation is refused", () => {
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/containers/owned-db/exec",
        body: '{"Cmd":["true"],"Privileged":true}',
        contentType: "application/json",
      },
      createOwnership(),
    ),
    /Privileged/,
  );
});

test("exec creation on a foreign container is refused", () => {
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/containers/someone-db/exec",
        body: '{"Cmd":["true"]}',
        contentType: "application/json",
      },
      createOwnership(),
    ),
    /not owned/,
  );
});

test("network creation as a bridge with the ownership label is allowed", () => {
  const decision = decide(
    {
      method: "POST",
      path: "/networks/create",
      body: '{"Name":"agent-net","Driver":"bridge"}',
      contentType: "application/json",
    },
    createOwnership(),
  );
  const forwarded = forwardJson(decision);
  assert.equal(forwarded["Labels"]["nono-paseo.agent"], "agent-1");
});

test("network creation with a non-bridge driver or copied config is refused", () => {
  const ownership = createOwnership();
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/networks/create",
        body: '{"Name":"x","Driver":"macvlan"}',
        contentType: "application/json",
      },
      ownership,
    ),
    /Driver/,
  );
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/networks/create",
        body: '{"Name":"x","ConfigFrom":{"Network":"bridge"}}',
        contentType: "application/json",
      },
      ownership,
    ),
    /ConfigFrom/,
  );
});

test("volume creation with the local driver and ownership label is allowed", () => {
  const decision = decide(
    {
      method: "POST",
      path: "/volumes/create",
      body: '{"Name":"agent-data","Driver":"local"}',
      contentType: "application/json",
    },
    createOwnership(),
  );
  const forwarded = forwardJson(decision);
  assert.equal(forwarded["Labels"]["nono-paseo.agent"], "agent-1");
});

test("volume creation with device driver options is refused", () => {
  const ownership = createOwnership();
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/volumes/create",
        body: '{"Name":"agent-data","DriverOpts":{"device":"/etc"}}',
        contentType: "application/json",
      },
      ownership,
    ),
    /driver options/,
  );
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/volumes/create",
        body: '{"Name":"agent-data","DriverOpts":{"o":"bind"}}',
        contentType: "application/json",
      },
      ownership,
    ),
    /driver options/,
  );
});

test("volume creation with a non-local driver is refused", () => {
  assertDenied(
    decide(
      {
        method: "POST",
        path: "/volumes/create",
        body: '{"Name":"agent-data","Driver":"nfs"}',
        contentType: "application/json",
      },
      createOwnership(),
    ),
    /Driver/,
  );
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: FAIL — create routes currently fall into the task-02 default deny with `not allowed` reasons that do not match the new patterns (and label/anonymous assertions fail).

- [ ] **Step 3: Add create classifications and decision branches**

In `classifyRoute` in `policy.ts`, insert before the `distribution` branch:

```ts
  if (segments.length === 2 && first === "containers" && second === "create" && method === "POST") {
    return "container-create";
  }
  if (segments.length === 3 && first === "containers" && third === "exec" && method === "POST") {
    return "exec-create";
  }
  if (segments.length === 2 && first === "networks" && second === "create" && method === "POST") {
    return "network-create";
  }
  if (segments.length === 2 && first === "volumes" && second === "create" && method === "POST") {
    return "volume-create";
  }
```

In the `decideDockerRequest` switch, replace the `default:` branch with create branches plus the
retained default:

```ts
    case "container-create":
      return decideContainerCreate(input, normalized.path, ownership);
    case "exec-create": {
      const ref = decodePathRef(normalized.segments[1]);
      if (ref === null || !ownership.ownsContainerRef(ref)) {
        return deny(`container "${normalized.segments[1]}" is not owned by this agent`);
      }
      return decideExecCreate(input, normalized.path);
    }
    case "network-create":
      return decideNetworkCreate(input, normalized.path, ownership);
    case "volume-create":
      return decideVolumeCreate(input, normalized.path, ownership);
    default:
      // Owned-object routes are decided in the task 04 extension below.
      return deny(`route ${input.method} ${normalized.path} is not allowed for sandboxed agents`);
```

- [ ] **Step 4: Add the create validation helpers**

Append the following to `policy.ts` (before the parser class definitions is fine; order does not
matter for function declarations):

```ts
/** Predefined Docker network names; `host` is never a connectable reference. */
export const PREDEFINED_NETWORK_NAMES = ["bridge", "host", "none"] as const;

/** Predefined networks a container may join or a client may connect to. */
export const CONNECTABLE_PREDEFINED_NETWORK_NAMES = ["bridge", "none", "default"] as const;

const OWNER_LABEL = "nono-paseo.agent";
const CONTAINER_CREATE_FIELDS = [
  "Hostname", "Domainname", "User", "AttachStdin", "AttachStdout", "AttachStderr",
  "ExposedPorts", "Tty", "OpenStdin", "StdinOnce", "Env", "Cmd", "Healthcheck",
  "ArgsEscaped", "Image", "Volumes", "WorkingDir", "Entrypoint", "NetworkDisabled",
  "MacAddress", "Labels", "StopSignal", "StopTimeout", "Shell", "HostConfig",
  "NetworkingConfig",
] as const;

const HOST_CONFIG_FIELDS = [
  "Binds", "ContainerIDFile", "Links", "Privileged", "PortBindings", "PublishAllPorts",
  "RestartPolicy", "AutoRemove", "VolumeDriver", "VolumesFrom", "Mounts", "CapAdd",
  "CapDrop", "DNS", "DNSOpts", "DNSSearch", "ExtraHosts", "IpcMode", "Cgroup",
  "SecurityOpt", "StorageOpt", "Ulimits", "Sysctls", "Runtime", "Isolation", "PidMode",
  "UTSMode", "UsernsMode", "CgroupnsMode", "NetworkMode", "ShmSize", "ConsoleSize",
  "Interactive", "Init", "ReadonlyRootfs", "Tmpfs", "GroupAdd", "MaskedPaths",
  "ReadonlyPaths", "CgroupParent", "BlkioWeight", "BlkioWeightDevice",
  "BlkioDeviceReadBps", "BlkioDeviceWriteBps", "BlkioDeviceReadIOps",
  "BlkioDeviceWriteIOps", "Memory", "MemorySwap", "MemoryReservation", "CpuShares",
  "CpuSet", "CpusetCpus", "CpusetMems", "CPUPercent", "CPURealtimePeriod",
  "CPURealtimeRuntime", "CPUCount", "Devices", "DeviceRequests", "DeviceCgroupRules",
  "DeviceCredentials", "LxcConf", "OomKillDisable", "OomScoreAdj", "PidsLimit",
] as const;

const MOUNT_FIELDS = [
  "Target", "Source", "Type", "ReadOnly", "Consistency", "BindOptions", "VolumeOptions",
  "TmpfsOptions", "ImageOptions",
] as const;

const EXEC_CREATE_FIELDS = [
  "AttachStdin", "AttachStdout", "AttachStderr", "DetachKeys", "Tty", "Env", "Cmd",
  "Privileged", "User",
] as const;

const NETWORK_CREATE_FIELDS = [
  "Name", "Id", "CheckDuplicate", "Driver", "Scope", "EnableIPv6", "IPAM", "Internal",
  "Attachable", "Ingress", "ConfigFrom", "ConfigOnly", "Options", "Labels", "AuxAddrs",
  "GwPriority",
] as const;

const VOLUME_CREATE_FIELDS = ["Name", "Driver", "DriverOpts", "Labels", "Options"] as const;

function decideContainerCreate(
  input: DockerRequestInput,
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const parameterProblem = querySubsetProblem(input.query, ["name", "platform"]);
  if (parameterProblem !== null) return deny(parameterProblem);
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  const keyProblem = reviewedKeysProblem(body.value, CONTAINER_CREATE_FIELDS, "container create body");
  if (keyProblem !== null) return deny(keyProblem);

  const forwarded = structuredClone(body.value) as Record<string, unknown>;
  const anonymousVolumes: string[] = [];

  const labelsProblem = injectOwnerLabel(forwarded, ownership);
  if (labelsProblem !== null) return deny(labelsProblem);

  const hostConfig = mutableObjectField(forwarded, "HostConfig");
  if (hostConfig === null) return deny("HostConfig must be an object");
  const hostKeysProblem = reviewedKeysProblem(hostConfig, HOST_CONFIG_FIELDS, "HostConfig");
  if (hostKeysProblem !== null) return deny(hostKeysProblem);
  const hostProblem = validateHostConfigForCreate(hostConfig, ownership, anonymousVolumes);
  if (hostProblem !== null) return deny(hostProblem);

  const volumesProblem = rewriteTopLevelVolumes(forwarded, hostConfig, ownership, anonymousVolumes);
  if (volumesProblem !== null) return deny(volumesProblem);

  const networkingProblem = validateNetworkingConfig(forwarded["NetworkingConfig"], ownership);
  if (networkingProblem !== null) return deny(networkingProblem);

  return allow("container-create", path, input.query, JSON.stringify(forwarded), anonymousVolumes);
}

function decideExecCreate(input: DockerRequestInput, path: string): PolicyDecision {
  const parameterProblem = querySubsetProblem(input.query, []);
  if (parameterProblem !== null) return deny(parameterProblem);
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  const keyProblem = reviewedKeysProblem(body.value, EXEC_CREATE_FIELDS, "exec create body");
  if (keyProblem !== null) return deny(keyProblem);
  if (body.value["Privileged"] !== undefined && body.value["Privileged"] !== false) {
    return deny("Privileged exec is not allowed; Privileged must be false");
  }
  return allow("exec-create", path, input.query, JSON.stringify(body.value));
}

function decideNetworkCreate(
  input: DockerRequestInput,
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  const keyProblem = reviewedKeysProblem(body.value, NETWORK_CREATE_FIELDS, "network create body");
  if (keyProblem !== null) return deny(keyProblem);
  if (body.value["ConfigFrom"] != null) {
    return deny("network creation with ConfigFrom is not allowed");
  }
  if (body.value["ConfigOnly"] != null) {
    return deny("network creation with ConfigOnly is not allowed");
  }
  const driver = body.value["Driver"];
  if (driver !== undefined && driver !== null && driver !== "" && driver !== "bridge") {
    return deny('network Driver must be "bridge"');
  }
  const scope = body.value["Scope"];
  if (scope !== undefined && scope !== null && scope !== "" && scope !== "local") {
    return deny('network Scope must be "local"');
  }
  if (body.value["Ingress"] === true) {
    return deny("ingress networks are not allowed");
  }
  const ipam = body.value["IPAM"];
  if (ipam !== undefined && ipam !== null) {
    if (!isRecord(ipam)) return deny("IPAM must be an object");
    const ipamProblem = reviewedKeysProblem(ipam, ["Subnet", "Gateway", "AuxiliaryAddresses", "Config"], "IPAM");
    if (ipamProblem !== null) return deny(ipamProblem);
  }
  const forwarded = structuredClone(body.value) as Record<string, unknown>;
  const labelsProblem = injectOwnerLabel(forwarded, ownership);
  if (labelsProblem !== null) return deny(labelsProblem);
  return allow("network-create", path, input.query, JSON.stringify(forwarded));
}

function decideVolumeCreate(
  input: DockerRequestInput,
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  const keyProblem = reviewedKeysProblem(body.value, VOLUME_CREATE_FIELDS, "volume create body");
  if (keyProblem !== null) return deny(keyProblem);
  const driver = body.value["Driver"];
  if (driver !== undefined && driver !== null && driver !== "" && driver !== "local") {
    return deny('volume Driver must be "local"');
  }
  for (const field of ["DriverOpts", "Options"] as const) {
    const options = body.value[field];
    if (options === undefined || options === null) continue;
    if (!isRecord(options) || Object.keys(options).length > 0) {
      return deny(`volume ${field} driver options are not allowed; the local driver needs none`);
    }
  }
  const forwarded = structuredClone(body.value) as Record<string, unknown>;
  const labelsProblem = injectOwnerLabel(forwarded, ownership);
  if (labelsProblem !== null) return deny(labelsProblem);
  return allow("volume-create", path, input.query, JSON.stringify(forwarded));
}

/**
 * Validates label maps and stamps the ownership label.
 *
 * Client-supplied `nono-paseo.` keys are denied outright so the injected label (and the events
 * filter built on it) can never be spoofed. Mutates the already-cloned forwarded body.
 */
function injectOwnerLabel(
  body: Record<string, unknown>,
  ownership: PolicyOwnershipView,
): string | null {
  const existing = body["Labels"];
  const labels: Record<string, unknown> =
    existing === undefined || existing === null ? {} : existing;
  if (!isRecord(labels)) {
    return "Labels must be an object";
  }
  for (const [key, value] of Object.entries(labels)) {
    if (key.startsWith("nono-paseo.")) {
      return `label "${key}" is reserved for nono-paseo ownership`;
    }
    if (typeof value !== "string") {
      return `label "${key}" must have a string value`;
    }
  }
  labels[OWNER_LABEL] = ownership.agentId;
  body["Labels"] = labels;
  return null;
}

function validateHostConfigForCreate(
  hostConfig: Record<string, unknown>,
  ownership: PolicyOwnershipView,
  anonymousVolumes: string[],
): string | null {
  if (hostConfig["Privileged"] !== undefined && hostConfig["Privileged"] !== false) {
    return "Privileged containers are not allowed; Privileged must be false";
  }
  for (const field of ["CapAdd", "Devices", "DeviceRequests", "DeviceCgroupRules"] as const) {
    const value = hostConfig[field];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value) || value.length > 0) {
      return `${field} must be empty; ${field} is not allowed for sandboxed containers`;
    }
  }
  for (const field of [
    "CgroupParent", "Runtime", "Sysctls", "MaskedPaths", "ReadonlyPaths", "Cgroup",
    "ContainerIDFile", "LxcConf", "DeviceCredentials", "Isolation",
  ] as const) {
    if (!isUnsetValue(hostConfig[field])) {
      return `${field} must be unset for sandboxed containers`;
    }
  }
  const securityOpt = hostConfig["SecurityOpt"];
  if (securityOpt !== undefined && securityOpt !== null) {
    if (!Array.isArray(securityOpt)) {
      return "SecurityOpt must be an array";
    }
    for (const entry of securityOpt) {
      if (entry !== "no-new-privileges") {
        return `SecurityOpt entry "${String(entry)}" is not allowed; only "no-new-privileges" is reviewed`;
      }
    }
  }
  const volumeDriver = hostConfig["VolumeDriver"];
  if (volumeDriver !== undefined && volumeDriver !== null && volumeDriver !== "" && volumeDriver !== "local") {
    return 'VolumeDriver must be "local"';
  }
  for (const field of ["PidMode", "IpcMode", "UTSMode", "UsernsMode", "CgroupnsMode", "NetworkMode"] as const) {
    const problem = namespaceModeProblem(field, hostConfig[field], ownership);
    if (problem !== null) return problem;
  }
  const bindsProblem = validateBinds(hostConfig, ownership, anonymousVolumes);
  if (bindsProblem !== null) return bindsProblem;
  const mountsProblem = validateMounts(hostConfig, ownership, anonymousVolumes);
  if (mountsProblem !== null) return mountsProblem;
  const volumesFromProblem = validateContainerRefs(hostConfig["VolumesFrom"], "VolumesFrom", ownership);
  if (volumesFromProblem !== null) return volumesFromProblem;
  const linksProblem = validateContainerRefs(hostConfig["Links"], "Links", ownership);
  if (linksProblem !== null) return linksProblem;
  return null;
}

function namespaceModeProblem(
  field: string,
  value: unknown,
  ownership: PolicyOwnershipView,
): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    return `${field} must be a string`;
  }
  if (value === "host") {
    return `${field} host mode is not allowed`;
  }
  if (value.startsWith("container:")) {
    const ref = value.slice("container:".length);
    return ownership.ownsContainerRef(ref)
      ? null
      : `${field} references container "${ref}" which is not owned by this agent`;
  }
  if (field === "NetworkMode") {
    if ((CONNECTABLE_PREDEFINED_NETWORK_NAMES as readonly string[]).includes(value)) {
      return null;
    }
    if (!value.includes(":") && !value.includes("/") && ownership.ownsNetworkRef(value)) {
      return null;
    }
    return `${field} value "${value}" is not an owned network or a reviewed predefined network`;
  }
  if (field === "IpcMode" && value === "shareable") {
    return null;
  }
  if (value === "private") {
    return null;
  }
  return `${field} value "${value}" is not reviewed`;
}

function validateBinds(
  hostConfig: Record<string, unknown>,
  ownership: PolicyOwnershipView,
  anonymousVolumes: string[],
): string | null {
  const binds = hostConfig["Binds"];
  if (binds === undefined || binds === null) {
    return null;
  }
  if (!Array.isArray(binds)) {
    return "Binds must be an array";
  }
  const rewritten: string[] = [];
  for (const entry of binds) {
    if (typeof entry !== "string" || entry === "") {
      return "Binds entries must be non-empty strings";
    }
    const parts = entry.split(":");
    if (parts.length === 1) {
      const target = parts[0];
      if (target === undefined || !target.startsWith("/")) {
        return `anonymous volume target "${entry}" must be an absolute container path`;
      }
      const name = ownership.anonymousVolumeName();
      anonymousVolumes.push(name);
      rewritten.push(`${name}:${target}`);
      continue;
    }
    const source = parts[0] ?? "";
    if (
      source === "" ||
      source.startsWith("/") ||
      source.startsWith("~") ||
      source.startsWith(".") ||
      source.includes("/") ||
      source.includes("\\")
    ) {
      return `host bind mount "${entry}" is not allowed; only owned named volumes may be mounted`;
    }
    if (!ownership.ownsVolumeName(source)) {
      return `volume "${source}" is not owned by this agent`;
    }
    rewritten.push(entry);
  }
  hostConfig["Binds"] = rewritten;
  return null;
}

function validateMounts(
  hostConfig: Record<string, unknown>,
  ownership: PolicyOwnershipView,
  anonymousVolumes: string[],
): string | null {
  const mounts = hostConfig["Mounts"];
  if (mounts === undefined || mounts === null) {
    return null;
  }
  if (!Array.isArray(mounts)) {
    return "Mounts must be an array";
  }
  for (const mount of mounts) {
    if (!isRecord(mount)) {
      return "Mounts entries must be objects";
    }
    const keyProblem = reviewedKeysProblem(mount, MOUNT_FIELDS, "Mount entry");
    if (keyProblem !== null) return keyProblem;
    const type = mount["Type"];
    const target = mount["Target"];
    if (typeof target !== "string" || target === "") {
      return "mount Target is required";
    }
    if (type === "volume") {
      if (mount["BindOptions"] != null) {
        return "bind mount options are not allowed on a volume mount";
      }
      if (mount["TmpfsOptions"] != null || mount["ImageOptions"] != null) {
        return "only volume options are reviewed on a volume mount";
      }
      const volumeOptions = mount["VolumeOptions"];
      if (volumeOptions !== undefined && volumeOptions !== null) {
        if (!isRecord(volumeOptions)) return "VolumeOptions must be an object";
        const optionsProblem = reviewedKeysProblem(
          volumeOptions,
          ["Labels", "NoCopy", "DriverConfig"],
          "VolumeOptions",
        );
        if (optionsProblem !== null) return optionsProblem;
        if (volumeOptions["DriverConfig"] != null) {
          return "volume driver configuration is not allowed on a mount";
        }
      }
      const source = mount["Source"];
      if (source === undefined || source === null || source === "") {
        const name = ownership.anonymousVolumeName();
        anonymousVolumes.push(name);
        mount["Source"] = name;
      } else if (typeof source !== "string" || !ownership.ownsVolumeName(source)) {
        return `volume "${String(source)}" is not owned by this agent`;
      }
    } else if (type === "tmpfs") {
      if (mount["BindOptions"] != null || mount["VolumeOptions"] != null || mount["ImageOptions"] != null) {
        return "only tmpfs options are reviewed on a tmpfs mount";
      }
      const source = mount["Source"];
      if (source !== undefined && source !== null && source !== "") {
        return "tmpfs mounts must not have a Source";
      }
      const tmpfsOptions = mount["TmpfsOptions"];
      if (tmpfsOptions !== undefined && tmpfsOptions !== null) {
        if (!isRecord(tmpfsOptions)) return "TmpfsOptions must be an object";
        const optionsProblem = reviewedKeysProblem(tmpfsOptions, ["Size", "Mode"], "TmpfsOptions");
        if (optionsProblem !== null) return optionsProblem;
      }
    } else {
      return `mount type "${String(type)}" is not allowed; only volume and tmpfs mounts are reviewed`;
    }
  }
  return null;
}

function rewriteTopLevelVolumes(
  body: Record<string, unknown>,
  hostConfig: Record<string, unknown>,
  ownership: PolicyOwnershipView,
  anonymousVolumes: string[],
): string | null {
  const volumes = body["Volumes"];
  if (volumes === undefined || volumes === null) {
    return null;
  }
  if (!isRecord(volumes)) {
    return "Volumes must be an object";
  }
  const targets = Object.keys(volumes);
  if (targets.length === 0) {
    return null;
  }
  const binds = Array.isArray(hostConfig["Binds"]) ? [...hostConfig["Binds"]] : [];
  for (const target of targets) {
    if (!isRecord(volumes[target])) {
      return `Volumes entry "${target}" must be an object`;
    }
    if (!target.startsWith("/")) {
      return `anonymous volume target "${target}" must be an absolute container path`;
    }
    const name = ownership.anonymousVolumeName();
    anonymousVolumes.push(name);
    binds.push(`${name}:${target}`);
  }
  hostConfig["Binds"] = binds;
  delete body["Volumes"];
  return null;
}

function validateContainerRefs(
  value: unknown,
  field: string,
  ownership: PolicyOwnershipView,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!Array.isArray(value)) {
    return `${field} must be an array`;
  }
  for (const entry of value) {
    if (typeof entry !== "string" || entry === "") {
      return `${field} entries must be non-empty strings`;
    }
    const ref = entry.split(":")[0] ?? "";
    if (!ownership.ownsContainerRef(ref)) {
      return `${field} references container "${ref}" which is not owned by this agent`;
    }
  }
  return null;
}

function validateNetworkingConfig(
  value: unknown,
  ownership: PolicyOwnershipView,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isRecord(value)) {
    return "NetworkingConfig must be an object";
  }
  const keyProblem = reviewedKeysProblem(value, ["EndpointsConfig"], "NetworkingConfig");
  if (keyProblem !== null) return keyProblem;
  const endpoints = value["EndpointsConfig"];
  if (endpoints === undefined || endpoints === null) {
    return null;
  }
  if (!isRecord(endpoints)) {
    return "EndpointsConfig must be an object";
  }
  for (const [networkRef, endpoint] of Object.entries(endpoints)) {
    if (networkRef === "host") {
      return "joining the host network through NetworkingConfig is not allowed";
    }
    const connectable = (CONNECTABLE_PREDEFINED_NETWORK_NAMES as readonly string[]).includes(networkRef);
    if (!connectable && !ownership.ownsNetworkRef(networkRef)) {
      return `network "${networkRef}" is not owned by this agent`;
    }
    if (!isRecord(endpoint)) {
      return `EndpointsConfig entry "${networkRef}" must be an object`;
    }
    const endpointProblem = reviewedKeysProblem(
      endpoint,
      ["Aliases", "Links", "DriverOpts", "IPAMConfig", "GwPriority"],
      "endpoint config",
    );
    if (endpointProblem !== null) return endpointProblem;
    const linksProblem = validateContainerRefs(endpoint["Links"], "Links", ownership);
    if (linksProblem !== null) return linksProblem;
    const ipam = endpoint["IPAMConfig"];
    if (ipam !== undefined && ipam !== null) {
      if (!isRecord(ipam)) return `endpoint "${networkRef}" IPAMConfig must be an object`;
      const ipamProblem = reviewedKeysProblem(ipam, ["IPv4Address", "IPv6Address"], "IPAMConfig");
      if (ipamProblem !== null) return ipamProblem;
    }
  }
  return null;
}

function mutableObjectField(
  body: Record<string, unknown>,
  field: string,
): Record<string, unknown> | null {
  const value = body[field];
  if (value === undefined || value === null) {
    const created: Record<string, unknown> = {};
    body[field] = created;
    return created;
  }
  return isRecord(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnsetValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") {
    return true;
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  if (isRecord(value)) {
    return Object.keys(value).length === 0;
  }
  return false;
}

function decodePathRef(segment: string | undefined): string | null {
  if (segment === undefined || segment === "") {
    return null;
  }
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")
      ? null
      : decoded;
  } catch {
    return null;
  }
}
```

Notes on the code above:
- `validateBinds` runs before `rewriteTopLevelVolumes`, so rewritten Binds entries append after
  validated ones; `HostConfig.Binds` in the forwarded body is the rewritten array.
- `mutableObjectField` creates `HostConfig` when absent so the forwarded body always carries the
  (possibly empty) object the validators populated; this is daemon-equivalent to omitting it.
- Mode values `service:*` (swarm) fall through to the not-reviewed denial, as intended.

- [ ] **Step 5: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: PASS (task 02 + task 03 cases).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/runtime-security/container-access/policy.ts test/runtime-security/container-access/policy.test.ts
git commit -m "feat: enforce Docker container creation rules"
```
