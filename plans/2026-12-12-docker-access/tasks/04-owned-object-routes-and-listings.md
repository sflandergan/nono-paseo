# 04 — Restrict routes to owned objects

**Objective:** Owned-object route decisions (containers, execs, networks, volumes), the container-update resource-field rule, the events label filter, and the pure listing-filter functions are implemented and tested.

**Branch:** `feature/14-docker-access`.

**Files:**
- Modify: `src/runtime-security/container-access/policy.ts` (extend `DockerRequestInput`, classifiers, decision switch; add filter helpers)
- Modify: `test/runtime-security/container-access/policy.test.ts` (append cases)

**Interfaces:**
- Consumes: task 03 helpers (`validateContainerRefs`, `reviewedKeysProblem`, `decodePathRef`, connectable/predefined constants).
- Produces (in addition to tasks 02–03):
  - `DockerRequestInput` gains `resolvedNetworkName?: string | null` — the proxy (task 05) sets this after resolving a network ref through upstream inspect; unit tests set it directly.
  - `routeRefForResolution(method: string, path: string): { kind: "container" | "network" | "volume"; ref: string } | null` — the ref the proxy must resolve to a full ID before deciding; `null` for all other routes (exec refs are checked against the record only).
  - `filterContainerList(body: unknown, ownsContainerId: (id: string) => boolean): unknown` — owned rows pass through whole; other rows are redacted to `Id, Names, Image, State, Status, Ports` (only keys present); non-array bodies pass through unchanged.
  - `filterNamedList(body: unknown, keepRow: (row: Record<string, unknown>) => boolean): unknown` — for network/volume listings; non-array bodies pass through.
  - `filterNetworkInspect(body: unknown, ownsContainerRef: (ref: string) => boolean): unknown` — filters the inspect `Containers` map to owned containers.

- [ ] **Step 1: Append the failing owned-object tests**

Append to `test/runtime-security/container-access/policy.test.ts`:

```ts
import {
  filterContainerList,
  filterNamedList,
  filterNetworkInspect,
  routeRefForResolution,
} from "../../../src/runtime-security/container-access/policy.ts";
```

(Add this import at the top of the file with the existing policy import instead of mid-file if the
implementer prefers; `node:test` files require imports at top level — place it in the existing
import block and do not leave a mid-file import.)

```ts
const OWNED_CONTAINER_ID = "c".repeat(64);
const FOREIGN_CONTAINER_ID = "d".repeat(64);

function ownedOwnership(overrides: Partial<PolicyOwnershipView> = {}): PolicyOwnershipView {
  return createOwnership({
    ownsContainerRef: (ref) =>
      ref === OWNED_CONTAINER_ID || ref === "owned-db",
    ownsNetworkRef: (ref) => ref === "owned-network-id" || ref === "agent-net",
    ownsVolumeName: (name) => name === "agent-data",
    execContainerId: (execId) => (execId === "recorded-exec" ? OWNED_CONTAINER_ID : null),
    ...overrides,
  });
}

function decideOwned(
  overrides: Partial<DockerRequestInput>,
  ownership: PolicyOwnershipView = ownedOwnership(),
): PolicyDecision {
  return decide(overrides, ownership);
}

test("inspecting an owned container by id or name is allowed", () => {
  assertAllowed(decideOwned({ path: `/containers/${OWNED_CONTAINER_ID}/json` }));
  assertAllowed(decideOwned({ path: "/containers/owned-db/json" }));
});

test("inspecting a foreign container by full id short id or name is refused", () => {
  assertDenied(decideOwned({ path: `/containers/${FOREIGN_CONTAINER_ID}/json` }), /not owned/);
  assertDenied(decideOwned({ path: "/containers/dddddd/json" }), /not owned/);
  assertDenied(decideOwned({ path: "/containers/someone-db/json" }), /not owned/);
});

test("logs archive reads and lifecycle actions on an owned container are allowed", () => {
  const allowed: Partial<DockerRequestInput>[] = [
    { method: "POST", path: `/containers/${OWNED_CONTAINER_ID}/start` },
    { method: "POST", path: `/containers/${OWNED_CONTAINER_ID}/stop` },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/logs`, query: new URLSearchParams("stdout=1&tail=10") },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/archive`, query: new URLSearchParams("path=/data/file.txt") },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/stats` },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/top` },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/changes` },
    { method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/port`, query: new URLSearchParams("port=8080") },
    { method: "POST", path: `/containers/${OWNED_CONTAINER_ID}/resize`, query: new URLSearchParams("w=80&h=24") },
    { method: "POST", path: `/containers/${OWNED_CONTAINER_ID}/rename`, query: new URLSearchParams("name=renamed") },
    { method: "DELETE", path: `/containers/${OWNED_CONTAINER_ID}` },
  ];
  for (const input of allowed) {
    assertAllowed(decideOwned(input));
  }
});

test("lifecycle actions on a foreign container are refused", () => {
  assertDenied(
    decideOwned({ method: "POST", path: `/containers/${FOREIGN_CONTAINER_ID}/start` }),
    /not owned/,
  );
  assertDenied(
    decideOwned({ method: "GET", path: `/containers/${FOREIGN_CONTAINER_ID}/logs` }),
    /not owned/,
  );
  assertDenied(decideOwned({ method: "DELETE", path: `/containers/${FOREIGN_CONTAINER_ID}` }), /not owned/);
});

test("exporting and committing even an owned container is refused", () => {
  assertDenied(
    decideOwned({ method: "GET", path: `/containers/${OWNED_CONTAINER_ID}/export` }),
    /not allowed/,
  );
  assertDenied(
    decideOwned({ method: "POST", path: `/containers/${OWNED_CONTAINER_ID}/commit` }),
    /not allowed/,
  );
});

test("a container update with resource fields only is allowed", () => {
  assertAllowed(
    decideOwned({
      method: "PUT",
      path: `/containers/${OWNED_CONTAINER_ID}`,
      body: '{"Memory":268435456,"CpuShares":512,"RestartPolicy":{"Name":"on-failure"}}',
      contentType: "application/json",
    }),
  );
});

test("a container update with a privilege field is refused", () => {
  assertDenied(
    decideOwned({
      method: "PUT",
      path: `/containers/${OWNED_CONTAINER_ID}`,
      body: '{"Privileged":true}',
      contentType: "application/json",
    }),
    /unreviewed field "Privileged"/,
  );
});

test("exec start inspect and resize are allowed for recorded exec ids only", () => {
  assertAllowed(
    decideOwned({
      method: "POST",
      path: "/exec/recorded-exec/start",
      body: '{"Detach":false,"Tty":false}',
      contentType: "application/json",
    }),
  );
  assertAllowed(decideOwned({ method: "GET", path: "/exec/recorded-exec/json" }));
  assertAllowed(
    decideOwned({
      method: "POST",
      path: "/exec/recorded-exec/resize",
      query: new URLSearchParams("w=100&h=40"),
    }),
  );
  assertDenied(
    decideOwned({
      method: "POST",
      path: "/exec/foreign-exec/start",
      body: '{"Detach":false}',
      contentType: "application/json",
    }),
    /not owned/,
  );
  assertDenied(decideOwned({ method: "GET", path: "/exec/foreign-exec/json" }), /not owned/);
});

test("exec start with an unreviewed field is refused", () => {
  assertDenied(
    decideOwned({
      method: "POST",
      path: "/exec/recorded-exec/start",
      body: '{"Detach":false,"Privileged":true}',
      contentType: "application/json",
    }),
    /unreviewed field "Privileged"/,
  );
});

test("inspecting a predefined bridge network is allowed", () => {
  assertAllowed(
    decideOwned({
      path: "/networks/bridge-network-id",
      resolvedNetworkName: "bridge",
    }),
  );
});

test("connecting an owned container to an owned network is allowed", () => {
  assertAllowed(
    decideOwned({
      method: "POST",
      path: "/networks/owned-network-id/connect",
      body: '{"Container":"owned-db"}',
      contentType: "application/json",
    }),
  );
});

test("connecting an owned container to the bridge network is allowed", () => {
  assertAllowed(
    decideOwned({
      method: "POST",
      path: "/networks/bridge-network-id/connect",
      body: `{"Container":"${OWNED_CONTAINER_ID}"}`,
      contentType: "application/json",
      resolvedNetworkName: "bridge",
    }),
  );
});

test("connecting to the host network is refused", () => {
  assertDenied(
    decideOwned({
      method: "POST",
      path: "/networks/host-network-id/connect",
      body: `{"Container":"${OWNED_CONTAINER_ID}"}`,
      contentType: "application/json",
      resolvedNetworkName: "host",
    }),
    /host network/,
  );
});

test("connecting a foreign container to an owned network is refused", () => {
  assertDenied(
    decideOwned({
      method: "POST",
      path: "/networks/owned-network-id/connect",
      body: `{"Container":"${FOREIGN_CONTAINER_ID}"}`,
      contentType: "application/json",
    }),
    /not owned/,
  );
});

test("removing a predefined network is refused", () => {
  assertDenied(
    decideOwned({
      method: "DELETE",
      path: "/networks/bridge-network-id",
      resolvedNetworkName: "bridge",
    }),
    /predefined|not owned/,
  );
});

test("inspecting and removing owned volumes is allowed and foreign volumes are refused", () => {
  assertAllowed(decideOwned({ path: "/volumes/agent-data" }));
  assertAllowed(decideOwned({ method: "DELETE", path: "/volumes/agent-data" }));
  assertDenied(decideOwned({ path: "/volumes/someone-data" }), /not owned/);
  assertDenied(decideOwned({ method: "DELETE", path: "/volumes/someone-data" }), /not owned/);
});

test("container network and volume listings are allowed as routes", () => {
  assertAllowed(decideOwned({ path: "/containers/json" }));
  assertAllowed(decideOwned({ path: "/networks" }));
  assertAllowed(decideOwned({ path: "/volumes" }));
});

test("events gain this agent ownership label filter", () => {
  const decision = assertAllowed(decideOwned({ path: "/events" }));
  const filters = JSON.parse(decision.forwardQuery.get("filters") ?? "{}") as Record<string, unknown>;
  assert.deepEqual(filters["label"], ["nono-paseo.agent=agent-1"]);
});

test("events keep client filters and gain the label filter", () => {
  const decision = assertAllowed(
    decideOwned({
      path: "/events",
      query: new URLSearchParams({
        filters: JSON.stringify({ label: ["team=blue"], type: ["container"] }),
      }),
    }),
  );
  const filters = JSON.parse(decision.forwardQuery.get("filters") ?? "{}") as Record<string, unknown>;
  assert.deepEqual(filters["type"], ["container"]);
  assert.deepEqual(filters["label"], ["team=blue", "nono-paseo.agent=agent-1"]);
});

test("events with malformed filters are a malformed body", () => {
  const decision = decideOwned({
    path: "/events",
    query: new URLSearchParams("filters={oops"),
  });
  assert.equal(decision.outcome, "bad-request");
});

test("a container listing keeps owned rows whole and redacts foreign rows", () => {
  const ownedRow = { Id: OWNED_CONTAINER_ID, Names: ["/agent-db"], Mounts: [{Source: "/secret"}] };
  const foreignRow = {
    Id: FOREIGN_CONTAINER_ID,
    Names: ["/someone-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 2 hours",
    Ports: [{ PrivatePort: 5432 }],
    Mounts: [{ Source: "/home/user/secret" }],
    Labels: { token: "leak" },
  };
  const filtered = filterContainerList([ownedRow, foreignRow], (id) => id === OWNED_CONTAINER_ID) as unknown[];
  assert.deepEqual(filtered[0], ownedRow);
  assert.deepEqual(filtered[1], {
    Id: FOREIGN_CONTAINER_ID,
    Names: ["/someone-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 2 hours",
    Ports: [{ PrivatePort: 5432 }],
  });
  assert.deepEqual(filterContainerList({ message: "error" }, () => false), { message: "error" });
});

test("a named listing keeps only rows the predicate accepts", () => {
  const body = [
    { Name: "agent-data", Driver: "local", Mountpoint: "/var/lib/docker/volumes/agent-data" },
    { Name: "someone-data", Driver: "local", Mountpoint: "/var/lib/docker/volumes/someone-data" },
  ];
  const filtered = filterNamedList(body, (row) => row["Name"] === "agent-data") as unknown[];
  assert.equal(filtered.length, 1);
  assert.deepEqual(filterNamedList("oops", () => true), "oops");
});

test("a network inspect keeps only owned containers in its listing", () => {
  const body = {
    Name: "bridge",
    Containers: {
      [OWNED_CONTAINER_ID]: { Name: "agent-db" },
      [FOREIGN_CONTAINER_ID]: { Name: "someone-db" },
    },
  };
  const filtered = filterNetworkInspect(body, (ref) => ref === OWNED_CONTAINER_ID) as {
    Containers: Record<string, unknown>;
  };
  assert.deepEqual(Object.keys(filtered["Containers"]), [OWNED_CONTAINER_ID]);
});

test("route refs needing upstream resolution are identified", () => {
  assert.deepEqual(routeRefForResolution("GET", `/v1.56/containers/${OWNED_CONTAINER_ID}/logs`), {
    kind: "container",
    ref: OWNED_CONTAINER_ID,
  });
  assert.deepEqual(routeRefForResolution("POST", "/networks/agent-net/connect"), {
    kind: "network",
    ref: "agent-net",
  });
  assert.deepEqual(routeRefForResolution("DELETE", "/volumes/agent-data"), {
    kind: "volume",
    ref: "agent-data",
  });
  assert.deepEqual(routeRefForResolution("POST", "/containers/owned-db/exec"), {
    kind: "container",
    ref: "owned-db",
  });
  assert.equal(routeRefForResolution("GET", "/_ping"), null);
  assert.equal(routeRefForResolution("POST", "/exec/recorded-exec/start"), null);
  assert.equal(routeRefForResolution("GET", "/containers/json"), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: FAIL — owned routes hit the default deny, and the new exports are missing.

The update reviewed set in Step 4 deliberately excludes `NanoCPUs` and `DeviceRequests`; bodies
carrying them are denied as unreviewed fields.

- [ ] **Step 3: Extend the input type, classifiers, and ref extraction**

In `DockerRequestInput` in `policy.ts`, add after `contentType`:

```ts
  /**
   * For network routes, the upstream `Name` of the resolved network (set by the proxy after it
   * resolves the path ref). Distinguishes predefined networks, which have no ownership record,
   * from owned networks the agent created.
   */
  readonly resolvedNetworkName?: string | null;
```

In `classifyRoute`, insert before the `distribution` branch:

```ts
  if (first === "containers" && segments.length === 2 && second === "json" && method === "GET") {
    return "container-list";
  }
  if (segments.length === 2 && first === "containers" && method === "PUT") {
    return "owned-container";
  }
  if (first === "containers" && segments.length >= 3) {
    const action = segments.at(-1);
    if (segments.length === 3 && method === "GET" && action === "json") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "logs") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "top") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "stats") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "changes") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "port") return "owned-container";
    if (segments.length === 3 && method === "GET" && action === "archive") return "owned-container";
    if (segments.length === 3 && method === "HEAD" && action === "archive") return "owned-container";
    if (segments.length === 3 && method === "PUT" && action === "archive") return "owned-container";
    if (
      segments.length === 3 &&
      method === "POST" &&
      action !== undefined &&
      ["start", "stop", "kill", "restart", "pause", "unpause", "wait", "attach", "resize", "rename"].includes(action)
    ) {
      return "owned-container";
    }
    return null;
  }
  if (first === "containers" && segments.length === 2 && method === "DELETE") {
    return "owned-container";
  }
  if (first === "exec" && segments.length === 3 && method === "POST" && (third === "start" || third === "resize")) {
    return "owned-exec";
  }
  if (first === "exec" && segments.length === 3 && method === "GET" && third === "json") {
    return "owned-exec";
  }
  if (segments.length === 1 && first === "networks" && method === "GET") return "network-list";
  if (segments.length === 1 && first === "volumes" && method === "GET") return "volume-list";
  if (segments.length === 1 && first === "events" && method === "GET") return "events";
  if (first === "networks" && segments.length === 2 && method === "GET") return "owned-network";
  if (first === "networks" && segments.length === 2 && method === "DELETE") return "owned-network";
  if (
    first === "networks" &&
    segments.length === 3 &&
    method === "POST" &&
    (third === "connect" || third === "disconnect")
  ) {
    return "owned-network";
  }
  if (first === "volumes" && segments.length === 2 && method === "GET") return "owned-volume";
  if (first === "volumes" && segments.length === 2 && method === "DELETE") return "owned-volume";
```

(The existing `containers/create` and `containers/{ref}/exec` classifications from task 03 sit
earlier in the function; keep their precedence so `create`/`exec` refs are not swallowed above.)

Append the ref-extraction export after `dockerBodyHandling`:

```ts
/** The path ref the proxy must resolve through upstream inspect before deciding. */
export interface ResolvedRouteRef {
  readonly kind: "container" | "network" | "volume";
  readonly ref: string;
}

/**
 * Identifies the container/network/volume ref in an owned-object path, when the proxy must
 * resolve it to a full ID upstream first. Returns `null` for every other route (exec refs are
 * checked against the ownership record only). Version prefixes are ignored.
 */
export function routeRefForResolution(method: string, path: string): ResolvedRouteRef | null {
  const segments = rawSegments(path);
  const route = classifyRoute(method, segments);
  if (route === "container-create" || route === "container-list") {
    return null;
  }
  if (route === "owned-container" || route === "exec-create") {
    const ref = decodePathRef(segments[1]);
    return ref === null ? null : { kind: "container", ref };
  }
  if (route === "owned-network") {
    const ref = decodePathRef(segments[1]);
    return ref === null ? null : { kind: "network", ref };
  }
  if (route === "owned-volume") {
    const ref = decodePathRef(segments[1]);
    return ref === null ? null : { kind: "volume", ref };
  }
  return null;
}
```

- [ ] **Step 4: Add owned-object decision branches and filter helpers**

In the `decideDockerRequest` switch, replace the `default:` branch with:

```ts
    case "container-list":
    case "network-list":
    case "volume-list":
      return allow(route, normalized.path, input.query, null);
    case "events":
      return decideEvents(input, normalized.path, ownership);
    case "owned-container":
      return decideOwnedContainer(input, normalized.segments, normalized.path, ownership);
    case "owned-exec":
      return decideOwnedExec(input, normalized.segments, normalized.path, ownership);
    case "owned-network":
      return decideOwnedNetwork(input, normalized.segments, normalized.path, ownership);
    case "owned-volume": {
      const ref = decodePathRef(normalized.segments[1]);
      if (ref === null || !ownership.ownsVolumeName(ref)) {
        return deny(`volume "${normalized.segments[1] ?? ""}" is not owned by this agent`);
      }
      return allow(route, normalized.path, input.query, null);
    }
    default:
      return deny(`route ${input.method} ${normalized.path} is not allowed for sandboxed agents`);
```

The owned helpers all take `(input, segments, path, ownership)` in that order.

Append the helpers and filters:

```ts
const CONTAINER_UPDATE_FIELDS = [
  "Memory", "MemorySwap", "MemoryReservation", "CpuShares", "CpusetCpus", "CpusetMems",
  "CPUPercent", "CPURealtimePeriod", "CPURealtimeRuntime", "BlkioWeight",
  "BlkioWeightDevice", "BlkioDeviceReadBps", "BlkioDeviceWriteBps", "BlkioDeviceReadIOps",
  "BlkioDeviceWriteIOps", "Ulimits", "RestartPolicy", "PidsLimit", "OomKillDisable",
] as const;

const EXEC_START_FIELDS = ["Detach", "Tty", "ConsoleSize"] as const;

const NETWORK_CONNECT_FIELDS = ["Container", "EndpointConfig"] as const;

function decideOwnedContainer(
  input: DockerRequestInput,
  segments: readonly string[],
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const ref = decodePathRef(segments[1]);
  if (ref === null || !ownership.ownsContainerRef(ref)) {
    return deny(`container "${segments[1] ?? ""}" is not owned by this agent`);
  }
  if (input.method === "PUT" && segments.length === 2) {
    const body = checkedJsonObject(input);
    if (!body.ok) return body.decision;
    const keyProblem = reviewedKeysProblem(body.value, CONTAINER_UPDATE_FIELDS, "container update body");
    if (keyProblem !== null) return deny(keyProblem);
    return allow("owned-container", path, input.query, JSON.stringify(body.value));
  }
  return allow("owned-container", path, input.query, null);
}

function decideOwnedExec(
  input: DockerRequestInput,
  segments: readonly string[],
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const execId = decodePathRef(segments[1]);
  if (execId === null || ownership.execContainerId(execId) === null) {
    return deny(`exec "${segments[1] ?? ""}" is not owned by this agent`);
  }
  const action = segments[2];
  if (action === "start" && input.method === "POST") {
    if (input.body === null || input.body === "") {
      return allow("owned-exec", path, input.query, "{}");
    }
    const body = checkedJsonObject(input);
    if (!body.ok) return body.decision;
    const keyProblem = reviewedKeysProblem(body.value, EXEC_START_FIELDS, "exec start body");
    if (keyProblem !== null) return deny(keyProblem);
    return allow("owned-exec", path, input.query, JSON.stringify(body.value));
  }
  if (action === "resize" && input.method === "POST") {
    const parameterProblem = querySubsetProblem(input.query, ["w", "h"]);
    if (parameterProblem !== null) return deny(parameterProblem);
  }
  return allow("owned-exec", path, input.query, null);
}

function decideOwnedNetwork(
  input: DockerRequestInput,
  segments: readonly string[],
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const ref = decodePathRef(segments[1]);
  const resolvedName = input.resolvedNetworkName ?? null;
  const isOwned = ref !== null && ownership.ownsNetworkRef(ref);
  const isPredefined =
    resolvedName !== null &&
    (PREDEFINED_NETWORK_NAMES as readonly string[]).includes(resolvedName);
  const isConnectable =
    resolvedName !== null &&
    (CONNECTABLE_PREDEFINED_NETWORK_NAMES as readonly string[]).includes(resolvedName);
  const action = segments[2];
  if (input.method === "GET") {
    if (isOwned || isPredefined || (ref !== null && (PREDEFINED_NETWORK_NAMES as readonly string[]).includes(ref))) {
      return allow("owned-network", path, input.query, null);
    }
    return deny(`network "${segments[1] ?? ""}" is not owned by this agent`);
  }
  if (input.method === "DELETE") {
    if (isOwned) {
      return allow("owned-network", path, input.query, null);
    }
    return deny(
      isPredefined
        ? "predefined networks cannot be removed by a sandboxed agent"
        : `network "${segments[1] ?? ""}" is not owned by this agent`,
    );
  }
  // connect / disconnect
  if (resolvedName === "host" || ref === "host") {
    return deny("connecting to the host network is not allowed");
  }
  if (!isOwned && !isConnectable && ref === null) {
    return deny(`network "${segments[1] ?? ""}" is not owned by this agent`);
  }
  if (!isOwned && !isConnectable) {
    const refIsConnectable =
      ref !== null && (CONNECTABLE_PREDEFINED_NETWORK_NAMES as readonly string[]).includes(ref);
    if (!refIsConnectable) {
      return deny(`network "${segments[1] ?? ""}" is not owned by this agent`);
    }
  }
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  if (action === "connect") {
    const keyProblem = reviewedKeysProblem(body.value, NETWORK_CONNECT_FIELDS, "network connect body");
    if (keyProblem !== null) return deny(keyProblem);
    const endpoint = body.value["EndpointConfig"];
    if (endpoint !== undefined && endpoint !== null) {
      if (!isRecord(endpoint)) return deny("EndpointConfig must be an object");
      const endpointProblem = validateEndpointConfig(endpoint, ownership);
      if (endpointProblem !== null) return deny(endpointProblem);
    }
  } else {
    const keyProblem = reviewedKeysProblem(body.value, ["Container", "Force"], "network disconnect body");
    if (keyProblem !== null) return deny(keyProblem);
  }
  const containerProblem = validateContainerRefs(
    [body.value["Container"]],
    "Container",
    ownership,
  );
  if (containerProblem !== null) return deny(containerProblem);
  return allow("owned-network", path, input.query, JSON.stringify(body.value));
}

function validateEndpointConfig(
  endpoint: Record<string, unknown>,
  ownership: PolicyOwnershipView,
): string | null {
  const keyProblem = reviewedKeysProblem(
    endpoint,
    ["Aliases", "Links", "DriverOpts", "IPAMConfig", "GwPriority"],
    "endpoint config",
  );
  if (keyProblem !== null) return keyProblem;
  const linksProblem = validateContainerRefs(endpoint["Links"], "Links", ownership);
  if (linksProblem !== null) return linksProblem;
  const ipam = endpoint["IPAMConfig"];
  if (ipam !== undefined && ipam !== null) {
    if (!isRecord(ipam)) return "IPAMConfig must be an object";
    const ipamProblem = reviewedKeysProblem(ipam, ["IPv4Address", "IPv6Address"], "IPAMConfig");
    if (ipamProblem !== null) return ipamProblem;
  }
  return null;
}

function decideEvents(
  input: DockerRequestInput,
  path: string,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  const query = new URLSearchParams(input.query);
  const filtersRaw = query.get("filters");
  let filters: Record<string, unknown> = {};
  if (filtersRaw !== null && filtersRaw !== "") {
    let parsed: unknown;
    try {
      parsed = parseCheckedJson(filtersRaw);
    } catch {
      return badRequest("malformed events filters");
    }
    if (!isRecord(parsed)) {
      return badRequest("malformed events filters");
    }
    filters = parsed;
  }
  const labelFilter = `${OWNER_LABEL}=${ownership.agentId}`;
  const existing = filters["label"];
  if (Array.isArray(existing)) {
    if (!existing.includes(labelFilter)) {
      filters = { ...filters, label: [...existing, labelFilter] };
    }
  } else if (isRecord(existing)) {
    filters = {
      ...filters,
      label: { ...existing, [OWNER_LABEL]: ownership.agentId },
    };
  } else if (existing === undefined) {
    filters = { ...filters, label: [labelFilter] };
  } else {
    return badRequest("malformed events filters");
  }
  query.set("filters", JSON.stringify(filters));
  return allow("events", path, query, null);
}
```

Also refactor task 03's inline endpoint validation: in `validateNetworkingConfig`, replace the
per-endpoint key/links/IPAM block with a call to `validateEndpointConfig(endpoint, ownership)`
(keeping the network-ref ownership checks and messages intact), so connect reuses one reviewed
implementation.

Then append the listing filters:

```ts
/**
 * Filters a container list response body.
 *
 * Rows for owned containers pass through whole; every other row is redacted to the `Id`,
 * `Names`, `Image`, `State`, `Status`, and `Ports` fields it actually carries, so mounts,
 * labels, and host paths of foreign containers never reach the sandbox. Non-array bodies
 * (error shapes) pass through unchanged.
 */
export function filterContainerList(
  body: unknown,
  ownsContainerId: (id: string) => boolean,
): unknown {
  if (!Array.isArray(body)) {
    return body;
  }
  const rows: unknown[] = [];
  for (const row of body) {
    if (!isRecord(row)) {
      continue;
    }
    const id = row["Id"];
    if (typeof id === "string" && ownsContainerId(id)) {
      rows.push(row);
    } else {
      rows.push(redactContainerRow(row));
    }
  }
  return rows;
}

function redactContainerRow(row: Record<string, unknown>): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};
  for (const field of ["Id", "Names", "Image", "State", "Status", "Ports"] as const) {
    if (field in row) {
      redacted[field] = row[field];
    }
  }
  return redacted;
}

/**
 * Filters a network or volume list response body to rows the predicate accepts.
 * Non-array bodies pass through unchanged.
 */
export function filterNamedList(
  body: unknown,
  keepRow: (row: Record<string, unknown>) => boolean,
): unknown {
  if (!Array.isArray(body)) {
    return body;
  }
  return body.filter((row) => isRecord(row) && keepRow(row));
}

/**
 * Filters a network inspect body's `Containers` map to owned containers only.
 * Bodies without a containers object pass through unchanged.
 */
export function filterNetworkInspect(
  body: unknown,
  ownsContainerRef: (ref: string) => boolean,
): unknown {
  if (!isRecord(body) || !isRecord(body["Containers"])) {
    return body;
  }
  const containers: Record<string, unknown> = {};
  for (const [id, endpoint] of Object.entries(body["Containers"])) {
    if (ownsContainerRef(id)) {
      containers[id] = endpoint;
    }
  }
  return { ...body, Containers: containers };
}
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: PASS (all task 02–04 cases).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/runtime-security/container-access/policy.ts test/runtime-security/container-access/policy.test.ts
git commit -m "feat: restrict Docker routes to owned objects"
```
