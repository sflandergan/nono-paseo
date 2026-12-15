import assert from "node:assert/strict";
import test from "node:test";
import {
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRequest,
  DockerRoutePolicy,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import { containerOperationRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/container-operation-route-policies.ts";
import {
  AGENT_CONTAINER_ID,
  OTHER_CONTAINER_ID,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The container operation and container list route policies, proved through the request policy pipeline. */

const policy = createDockerRequestPolicy(containerOperationRoutePolicies);

interface RequestOptions {
  readonly method?: string;
  readonly path: string;
  readonly query?: string;
  readonly bodyText?: string | null;
}

function parse(request: RequestOptions): DockerRequest {
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) assert.fail(JSON.stringify(matched));
  const dockerRequest = policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
    daemonApiVersion: testApiVersion("1.56"),
  });
  if (isDeny(dockerRequest)) assert.fail(JSON.stringify(dockerRequest));
  return dockerRequest;
}

function decide(
  request: RequestOptions,
  resolved: ResolvedDockerObjects = resolvedObjects(),
): DockerPolicyDecision {
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) return matched;
  const dockerRequest = policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
    daemonApiVersion: testApiVersion("1.56"),
  });
  return isDeny(dockerRequest)
    ? dockerRequest
    : policy.judgeDockerRequest(dockerRequest, snapshot(), resolved);
}

function routePolicy(name: string): DockerRoutePolicy {
  const found = containerOperationRoutePolicies.find((entry) => entry.route.name === name);
  assert.ok(found !== undefined, `missing route policy ${name}`);
  return found;
}

function responseContext(
  request: DockerRequest,
  resolved: ResolvedDockerObjects = resolvedObjects(),
): DaemonResponseContext {
  return {
    request,
    dockerObjects: resolved,
    daemonApiVersion: testApiVersion("1.56"),
    reservedVolumeNames: [],
  };
}

function body(name: string, daemonBody: unknown, request: DockerRequest): unknown {
  const handler = routePolicy(name).daemonResponse?.body;
  assert.ok(handler !== undefined);
  return handler(daemonBody, snapshot(), responseContext(request));
}

function changes(
  name: string,
  daemonBody: unknown,
  request: DockerRequest,
): readonly AgentDockerObjectChange[] {
  const handler = routePolicy(name).daemonResponse?.changes;
  assert.ok(handler !== undefined);
  return handler(daemonBody, responseContext(request));
}

function forwardedQuery(query: string): string {
  return new URLSearchParams(query).toString();
}

interface ContainerOperationRoute {
  readonly name: string;
  readonly methods: readonly string[];
  /** Appended to `/containers/{container}`; `""` for the bare container route. */
  readonly pathSuffix: string;
  /** Every reviewed query parameter with a sample value. */
  readonly query: string;
  readonly bodyText?: string;
}

const CONTAINER_OPERATION_ROUTES: readonly ContainerOperationRoute[] = [
  { name: "container-inspect", methods: ["GET"], pathSuffix: "/json", query: "size=1" },
  {
    name: "container-logs",
    methods: ["GET"],
    pathSuffix: "/logs",
    query: "follow=1&stdout=1&stderr=1&since=1&until=2&timestamps=1&tail=10",
  },
  { name: "container-top", methods: ["GET"], pathSuffix: "/top", query: "ps_args=aux" },
  { name: "container-stats", methods: ["GET"], pathSuffix: "/stats", query: "stream=1&one-shot=1" },
  { name: "container-changes", methods: ["GET"], pathSuffix: "/changes", query: "" },
  {
    name: "container-archive-read",
    methods: ["GET", "HEAD"],
    pathSuffix: "/archive",
    query: "path=/data",
  },
  {
    name: "container-archive-upload",
    methods: ["PUT"],
    pathSuffix: "/archive",
    query: "path=/data&noOverwriteDirCheck=1&copyUIDGID=1",
  },
  {
    name: "container-start",
    methods: ["POST"],
    pathSuffix: "/start",
    query: "detachKeys=ctrl-p,ctrl-q",
  },
  { name: "container-stop", methods: ["POST"], pathSuffix: "/stop", query: "signal=SIGTERM&t=10" },
  {
    name: "container-restart",
    methods: ["POST"],
    pathSuffix: "/restart",
    query: "signal=SIGTERM&t=10",
  },
  { name: "container-kill", methods: ["POST"], pathSuffix: "/kill", query: "signal=KILL" },
  { name: "container-pause", methods: ["POST"], pathSuffix: "/pause", query: "" },
  { name: "container-unpause", methods: ["POST"], pathSuffix: "/unpause", query: "" },
  {
    name: "container-wait",
    methods: ["POST"],
    pathSuffix: "/wait",
    query: "condition=not-running",
  },
  {
    name: "container-attach",
    methods: ["POST"],
    pathSuffix: "/attach",
    query: "detachKeys=ctrl-p,ctrl-q&logs=1&stream=1&stdin=1&stdout=1&stderr=1",
  },
  { name: "container-resize", methods: ["POST"], pathSuffix: "/resize", query: "h=24&w=80" },
  { name: "container-rename", methods: ["POST"], pathSuffix: "/rename", query: "name=agent-db-2" },
  { name: "container-remove", methods: ["DELETE"], pathSuffix: "", query: "v=1&force=1&link=1" },
  {
    name: "container-update",
    methods: ["POST"],
    pathSuffix: "/update",
    query: "",
    bodyText: '{"Memory":268435456}',
  },
];

for (const route of CONTAINER_OPERATION_ROUTES) {
  test(`[${route.name}] the agent's container by name, short ID, and full ID is forwarded by full ID`, () => {
    for (const reference of ["agent-db", "cccccccccccc", AGENT_CONTAINER_ID]) {
      for (const method of route.methods) {
        assertAllowsForwarding(
          decide({
            method,
            path: `/containers/${reference}${route.pathSuffix}`,
            query: route.query,
            bodyText: route.bodyText,
          }),
          {
            path: `/v1.56/containers/${AGENT_CONTAINER_ID}${route.pathSuffix}`,
            query: forwardedQuery(route.query),
            ...(route.bodyText === undefined
              ? {}
              : { body: JSON.parse(route.bodyText) as unknown }),
          },
        );
      }
    }
  });

  test(`[${route.name}] another container is denied forbidden`, () => {
    for (const reference of ["other-db", "dddddddddddd", OTHER_CONTAINER_ID]) {
      assertDenies(
        decide({
          method: route.methods[0],
          path: `/containers/${reference}${route.pathSuffix}`,
          query: route.query,
          bodyText: route.bodyText,
        }),
        { status: "forbidden", reason: `container "${reference}" does not belong to this agent` },
      );
    }
  });

  test(`[${route.name}] a name the daemon now resolves to another container is denied`, () => {
    assertDenies(
      decide({
        method: route.methods[0],
        path: `/containers/reused-name${route.pathSuffix}`,
        query: route.query,
        bodyText: route.bodyText,
      }),
      { status: "forbidden", reason: 'container "reused-name" does not belong to this agent' },
    );
  });

  test(`[${route.name}] an unknown container is denied not-found`, () => {
    assertDenies(
      decide({
        method: route.methods[0],
        path: `/containers/missing-db${route.pathSuffix}`,
        query: route.query,
        bodyText: route.bodyText,
      }),
      { status: "not-found", reason: "no such container: missing-db" },
    );
  });

  test(`[${route.name}] an unlisted query parameter is denied forbidden`, () => {
    const query = route.query === "" ? "x=1" : `${route.query}&x=1`;
    assertDenies(
      decide({
        method: route.methods[0],
        path: `/containers/agent-db${route.pathSuffix}`,
        query,
        bodyText: route.bodyText,
      }),
      { status: "forbidden", reason: 'unreviewed parameter "x" is not allowed' },
    );
  });
}

test("[container-archive-upload] the request body is a stream", () => {
  assert.equal(routePolicy("container-archive-upload").requestBody.kind, "stream");
  const request = parse({
    method: "PUT",
    path: "/containers/agent-db/archive",
    query: "path=/data",
    bodyText: "raw tar bytes",
  });
  assert.equal(request.body, null);
});

test("[container-remove] a removed change names the resolved ID", () => {
  const request = parse({ method: "DELETE", path: "/containers/agent-db" });
  assert.deepEqual(changes("container-remove", {}, request), [
    { change: "removed", object: { kind: "container", id: AGENT_CONTAINER_ID } },
  ]);
});

const FULL_UPDATE_BODY = {
  CpuShares: 512,
  Memory: 268435456,
  NanoCpus: 1_000_000_000,
  CgroupParent: "",
  BlkioWeight: 300,
  BlkioWeightDevice: [{ Path: "/dev/sda", Weight: 100 }],
  BlkioDeviceReadBps: [{ Path: "/dev/sda", Rate: 1024 }],
  BlkioDeviceWriteBps: [{ Path: "/dev/sda", Rate: 1024 }],
  BlkioDeviceReadIOps: [{ Path: "/dev/sda", Rate: 100 }],
  BlkioDeviceWriteIOps: [{ Path: "/dev/sda", Rate: 100 }],
  CpuPeriod: 100000,
  CpuQuota: 50000,
  CpuRealtimePeriod: 1_000_000,
  CpuRealtimeRuntime: 500000,
  CpusetCpus: "0,1",
  CpusetMems: "0",
  Devices: [],
  DeviceCgroupRules: [],
  DeviceRequests: [],
  MemoryReservation: 134217728,
  MemorySwap: 536870912,
  MemorySwappiness: 60,
  OomKillDisable: false,
  PidsLimit: 100,
  Ulimits: [{ Name: "nofile", Soft: 1024, Hard: 2048 }],
  CpuCount: 2,
  CpuPercent: 50,
  IOMaximumIOps: 100,
  IOMaximumBandwidth: 1000,
  RestartPolicy: { Name: "on-failure", MaximumRetryCount: 2 },
};

test("[container-update] every reviewed resource limit and the restart policy are forwarded", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/containers/agent-db/update",
      bodyText: JSON.stringify(FULL_UPDATE_BODY),
    }),
    { path: `/v1.56/containers/${AGENT_CONTAINER_ID}/update`, body: FULL_UPDATE_BODY },
  );
});

test("[container-update] host cgroup and device fields must stay empty", () => {
  const denied: ReadonlyArray<readonly [string, unknown]> = [
    ["CgroupParent", "/host.slice"],
    ["Devices", [{ PathOnHost: "/dev/sda" }]],
    ["DeviceCgroupRules", ["c 1:* mr"]],
    ["DeviceRequests", [{ Driver: "nvidia" }]],
  ];
  for (const [field, value] of denied) {
    assertDenies(
      decide({
        method: "POST",
        path: "/containers/agent-db/update",
        bodyText: JSON.stringify({ [field]: value }),
      }),
      { status: "forbidden", reason: `${field} must be empty for sandboxed agents` },
    );
  }
});

test("[container-update] an unreviewed field is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/agent-db/update",
      bodyText: '{"Cgroup":"private"}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "Cgroup" in container-update is not allowed',
    },
  );
});

test("[container-update] a missing body is denied malformed", () => {
  assertDenies(decide({ method: "POST", path: "/containers/agent-db/update" }), {
    status: "malformed",
    reason: "a container update needs a JSON body",
  });
});

const AGENT_ROW = {
  Id: AGENT_CONTAINER_ID,
  Names: ["/agent-db"],
  Image: "alpine:3.20",
  State: "running",
  Status: "Up 1 minute",
  Ports: [],
  Mounts: [{ Source: "agent-data" }],
  Labels: { owner: "agent-1" },
};

const OTHER_ROW = {
  Id: OTHER_CONTAINER_ID,
  Names: ["/other-db"],
  Image: "postgres",
  State: "running",
  Status: "Up 2 minutes",
  Ports: [],
  Mounts: [{ Source: "/home/user/secrets" }],
  Labels: { secret: "value" },
  Command: "postgres --password=x",
};

test("[container-list] the agent's rows are whole and other rows keep only the visible fields", () => {
  const request = parse({
    path: "/containers/json",
    query: "all=1&limit=10&size=1&filters=%7B%7D",
  });
  const daemonBody = structuredClone([AGENT_ROW, OTHER_ROW]);
  const filtered = body("container-list", daemonBody, request) as readonly unknown[];
  assert.deepEqual(filtered[0], AGENT_ROW);
  assert.deepEqual(Object.keys(filtered[0] as object), Object.keys(AGENT_ROW));
  assert.deepEqual(filtered[1], {
    Id: OTHER_CONTAINER_ID,
    Names: ["/other-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 2 minutes",
    Ports: [],
  });
  assert.deepEqual(Object.keys(filtered[1] as object), [
    "Id",
    "Names",
    "Image",
    "State",
    "Status",
    "Ports",
  ]);
  assert.deepEqual(daemonBody, [AGENT_ROW, OTHER_ROW]);
});

test("[container-list] an other row keeps only the visible fields it has", () => {
  const request = parse({ path: "/containers/json" });
  const filtered = body(
    "container-list",
    [{ Id: OTHER_CONTAINER_ID, Names: ["/other-db"], Command: "secret" }],
    request,
  ) as readonly unknown[];
  assert.deepEqual(filtered[0], { Id: OTHER_CONTAINER_ID, Names: ["/other-db"] });
  assert.deepEqual(Object.keys(filtered[0] as object), ["Id", "Names"]);
});

test("[container-list] a non-object row becomes an empty object", () => {
  const request = parse({ path: "/containers/json" });
  const filtered = body(
    "container-list",
    [AGENT_ROW, "not a row", null],
    request,
  ) as readonly unknown[];
  assert.deepEqual(filtered[1], {});
  assert.deepEqual(filtered[2], {});
});

test("[container-list] a non-array body is unchanged", () => {
  const request = parse({ path: "/containers/json" });
  for (const daemonBody of [{ message: "daemon error" }, "pong", null]) {
    assert.deepEqual(body("container-list", daemonBody, request), daemonBody);
  }
});

test("[container-list] the listing parameters are forwarded", () => {
  const query = "all=1&limit=10&size=1&filters=%7B%7D";
  assertAllowsForwarding(decide({ path: "/containers/json", query }), {
    path: "/v1.56/containers/json",
    query: forwardedQuery(query),
  });
});

test("[container-list] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ path: "/containers/json", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});
