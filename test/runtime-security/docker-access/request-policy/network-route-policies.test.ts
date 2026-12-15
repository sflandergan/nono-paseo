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
import { networkRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/network-route-policies.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  HOST_NETWORK_ID,
  NONE_NETWORK_ID,
  OTHER_CONTAINER_ID,
  OTHER_NETWORK_ID,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The network route policies, proved through the Docker request policy pipeline. */

const policy = createDockerRequestPolicy(networkRoutePolicies);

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
  const found = networkRoutePolicies.find((entry) => entry.route.name === name);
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

const CLI_NETWORK_CREATE_BODY = JSON.stringify({
  Name: "agent-net-2",
  Driver: "bridge",
  Scope: "",
  IPAM: { Driver: "default", Options: {}, Config: [] },
  Internal: false,
  Attachable: false,
  Ingress: false,
  ConfigOnly: false,
  ConfigFrom: null,
  Options: {},
  Labels: {},
});

const NETWORK_LIST_ROWS = [
  {
    Id: AGENT_NETWORK_ID,
    Name: "agent-net",
    Containers: {
      [AGENT_CONTAINER_ID]: { Name: "agent-db" },
      [OTHER_CONTAINER_ID]: { Name: "other-db" },
    },
  },
  {
    Id: OTHER_NETWORK_ID,
    Name: "other-net",
    Containers: { [OTHER_CONTAINER_ID]: { Name: "other-db" } },
  },
  {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: {
      [AGENT_CONTAINER_ID]: { Name: "agent-db" },
      [OTHER_CONTAINER_ID]: { Name: "other-db" },
    },
  },
  {
    Id: HOST_NETWORK_ID,
    Name: "host",
    Containers: { [OTHER_CONTAINER_ID]: { Name: "other-db" } },
  },
  { Id: NONE_NETWORK_ID, Name: "none" },
];

const LISTED_NETWORK_ROWS = [
  {
    Id: AGENT_NETWORK_ID,
    Name: "agent-net",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  },
  {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  },
  { Id: HOST_NETWORK_ID, Name: "host", Containers: {} },
  { Id: NONE_NETWORK_ID, Name: "none" },
];

test("[network-create] the Docker CLI body is allowed with the owner label", () => {
  assertAllowsForwarding(
    decide({ method: "POST", path: "/networks/create", bodyText: CLI_NETWORK_CREATE_BODY }),
    {
      path: "/v1.56/networks/create",
      body: {
        Name: "agent-net-2",
        Driver: "bridge",
        Scope: "",
        IPAM: { Driver: "default", Options: {}, Config: [] },
        Internal: false,
        Attachable: false,
        Ingress: false,
        ConfigOnly: false,
        ConfigFrom: null,
        Options: {},
        Labels: { "nono-paseo.agent": "agent-1" },
      },
    },
  );
});

test("[network-create] a new network is allowed with the owner label and no extra fields", () => {
  assertAllowsForwarding(
    decide({ method: "POST", path: "/networks/create", bodyText: '{"Name":"new-net"}' }),
    {
      path: "/v1.56/networks/create",
      body: { Name: "new-net", Labels: { "nono-paseo.agent": "agent-1" } },
    },
  );
});

test("[network-create] an unsupported driver is denied forbidden", () => {
  for (const driver of ["overlay", "macvlan"]) {
    assertDenies(
      decide({
        method: "POST",
        path: "/networks/create",
        bodyText: JSON.stringify({ Name: "x", Driver: driver }),
      }),
      { status: "forbidden", reason: 'Driver must be one of "", "bridge"' },
    );
  }
});

test("[network-create] copied configuration is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/create",
      bodyText: '{"Name":"x","ConfigFrom":{"Network":"bridge"}}',
    }),
    { status: "forbidden", reason: "ConfigFrom must be empty for sandboxed agents" },
  );
});

test("[network-create] an ingress network is denied forbidden", () => {
  assertDenies(
    decide({ method: "POST", path: "/networks/create", bodyText: '{"Name":"x","Ingress":true}' }),
    { status: "forbidden", reason: "Ingress must be empty for sandboxed agents" },
  );
});

test("[network-create] interface options other than the MTU are denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/create",
      bodyText: '{"Name":"x","Options":{"com.docker.network.bridge.name":"docker0"}}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "com.docker.network.bridge.name" in Options is not allowed',
    },
  );
});

test("[network-create] the MTU option is forwarded", () => {
  const bodyText = '{"Name":"x","Options":{"com.docker.network.driver.mtu":"1500"}}';
  assertAllowsForwarding(decide({ method: "POST", path: "/networks/create", bodyText }), {
    path: "/v1.56/networks/create",
    body: {
      Name: "x",
      Options: { "com.docker.network.driver.mtu": "1500" },
      Labels: { "nono-paseo.agent": "agent-1" },
    },
  });
});

test("[network-create] a reserved label is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/create",
      bodyText: '{"Name":"x","Labels":{"nono-paseo.agent":"spoofed"}}',
    }),
    { status: "forbidden", reason: 'label "nono-paseo.agent" is reserved for nono-paseo' },
  );
});

test("[network-create] an unreviewed field is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/create",
      bodyText: '{"Name":"x","EnableIPMasquerade":true}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "EnableIPMasquerade" in network-create is not allowed',
    },
  );
});

test("[network-create] a query parameter is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/networks/create", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[network-create] the reply Id becomes a created change", () => {
  const request = parse({
    method: "POST",
    path: "/networks/create",
    bodyText: '{"Name":"new-net"}',
  });
  assert.deepEqual(changes("network-create", { Id: String(AGENT_NETWORK_ID) }, request), [
    { change: "created", object: { kind: "network", id: AGENT_NETWORK_ID } },
  ]);
});

test("[network-create] a reply without a usable Id changes nothing", () => {
  const request = parse({
    method: "POST",
    path: "/networks/create",
    bodyText: '{"Name":"new-net"}',
  });
  for (const daemonBody of [{}, { Id: "not an id" }, { Id: 42 }, "created", null]) {
    assert.deepEqual(changes("network-create", daemonBody, request), []);
  }
});

test("[network-inspect] the agent's network, bridge, and none are allowed by full ID", () => {
  for (const [name, id] of [
    ["agent-net", AGENT_NETWORK_ID],
    ["bridge", BRIDGE_NETWORK_ID],
    ["none", NONE_NETWORK_ID],
  ] as const) {
    assertAllowsForwarding(decide({ path: `/networks/${name}` }), {
      path: `/v1.56/networks/${id}`,
    });
  }
});

test("[network-inspect] the host network is denied forbidden", () => {
  assertDenies(decide({ path: "/networks/host" }), {
    status: "forbidden",
    reason: 'network "host" does not belong to this agent',
  });
});

test("[network-inspect] another agent's network is denied forbidden", () => {
  assertDenies(decide({ path: "/networks/other-net" }), {
    status: "forbidden",
    reason: 'network "other-net" does not belong to this agent',
  });
});

test("[network-inspect] a network the daemon does not know is denied not-found", () => {
  assertDenies(decide({ path: "/networks/missing-net" }), {
    status: "not-found",
    reason: "no such network: missing-net",
  });
});

test("[network-inspect] the reply Containers are reduced to the agent's containers", () => {
  const request = parse({ path: "/networks/bridge" });
  const daemonBody = {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: {
      [AGENT_CONTAINER_ID]: { Name: "agent-db" },
      [OTHER_CONTAINER_ID]: { Name: "other-db" },
    },
  };
  assert.deepEqual(body("network-inspect", daemonBody, request), {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  });
});

test("[network-inspect] a reply without a Containers object is unchanged", () => {
  const request = parse({ path: "/networks/bridge" });
  for (const daemonBody of [{ Id: BRIDGE_NETWORK_ID, Containers: null }, "pong", null]) {
    assert.deepEqual(body("network-inspect", daemonBody, request), daemonBody);
  }
});

test("[network-inspect] verbose and scope are forwarded", () => {
  const query = "verbose=1&scope=local";
  assertAllowsForwarding(decide({ path: "/networks/agent-net", query }), {
    path: `/v1.56/networks/${AGENT_NETWORK_ID}`,
    query: forwardedQuery(query),
  });
});

test("[network-inspect] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ path: "/networks/agent-net", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[network-list] keeps the agent's networks and the predefined networks with only the agent's containers", () => {
  const request = parse({ path: "/networks" });
  const daemonBody = structuredClone(NETWORK_LIST_ROWS);
  assert.deepEqual(body("network-list", daemonBody, request), LISTED_NETWORK_ROWS);
  assert.deepEqual(daemonBody, NETWORK_LIST_ROWS);
});

test("[network-list] leaves a body that is not a list unchanged", () => {
  const request = parse({ path: "/networks" });
  for (const daemonBody of [{ Networks: [] }, "pong", null]) {
    assert.deepEqual(body("network-list", daemonBody, request), daemonBody);
  }
});

test("[network-list] filters are forwarded", () => {
  const query = "filters={}";
  assertAllowsForwarding(decide({ path: "/networks", query }), {
    path: "/v1.56/networks",
    query: forwardedQuery(query),
  });
});

test("[network-list] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ path: "/networks", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[network-connect] the agent's container by name, short ID, and full ID is forwarded by full ID", () => {
  for (const container of ["agent-db", "cccccccccccc", String(AGENT_CONTAINER_ID)]) {
    assertAllowsForwarding(
      decide({
        method: "POST",
        path: "/networks/agent-net/connect",
        bodyText: JSON.stringify({ Container: container }),
      }),
      {
        path: `/v1.56/networks/${AGENT_NETWORK_ID}/connect`,
        body: { Container: String(AGENT_CONTAINER_ID) },
      },
    );
  }
});

test("[network-connect] another agent's container is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"other-db"}',
    }),
    {
      status: "forbidden",
      reason: 'Container names container "other-db", which does not belong to this agent',
    },
  );
});

test("[network-connect] a name that now resolves to another agent's container is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"reused-name"}',
    }),
    {
      status: "forbidden",
      reason: 'Container names container "reused-name", which does not belong to this agent',
    },
  );
});

test("[network-connect] a malformed container reference is denied not-found", () => {
  for (const container of ["a/b", ""]) {
    assertDenies(
      decide({
        method: "POST",
        path: "/networks/agent-net/connect",
        bodyText: JSON.stringify({ Container: container }),
      }),
      { status: "not-found", reason: `no such container: ${container}` },
    );
  }
});

test("[network-connect] a network that is not the agent's or shared is denied forbidden", () => {
  for (const network of ["other-net", "host"]) {
    assertDenies(
      decide({
        method: "POST",
        path: `/networks/${network}/connect`,
        bodyText: '{"Container":"agent-db"}',
      }),
      { status: "forbidden", reason: `network "${network}" does not belong to this agent` },
    );
  }
});

test("[network-connect] links are rewritten with the full ID and the alias rule", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText:
        '{"Container":"agent-db","EndpointConfig":{"Links":["agent-db:db","agent-db","agent-db:alias"]}}',
    }),
    {
      path: `/v1.56/networks/${AGENT_NETWORK_ID}/connect`,
      body: {
        Container: String(AGENT_CONTAINER_ID),
        EndpointConfig: {
          Links: [
            `${AGENT_CONTAINER_ID}:db`,
            `${AGENT_CONTAINER_ID}:agent-db`,
            `${AGENT_CONTAINER_ID}:alias`,
          ],
        },
      },
    },
  );
});

test("[network-connect] a link to another agent's container is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{"Links":["other-db:db"]}}',
    }),
    {
      status: "forbidden",
      reason: 'Links names container "other-db", which does not belong to this agent',
    },
  );
});

test("[network-connect] a malformed link reference is denied not-found", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{"Links":["a/b"]}}',
    }),
    { status: "not-found", reason: "no such container: a/b" },
  );
});

test("[network-connect] a network ID in the endpoint configuration is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{"NetworkID":"abc"}}',
    }),
    { status: "forbidden", reason: "NetworkID must be empty for sandboxed agents" },
  );
});

test("[network-connect] endpoint aliases and IPAM settings are forwarded", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText:
        '{"Container":"agent-db","EndpointConfig":{"Aliases":["db"],"IPAMConfig":{"IPv4Address":"10.0.0.2"}}}',
    }),
    {
      path: `/v1.56/networks/${AGENT_NETWORK_ID}/connect`,
      body: {
        Container: String(AGENT_CONTAINER_ID),
        EndpointConfig: { Aliases: ["db"], IPAMConfig: { IPv4Address: "10.0.0.2" } },
      },
    },
  );
});

test("[network-connect] joining a shared network is allowed", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/networks/bridge/connect",
      bodyText: '{"Container":"agent-db"}',
    }),
    {
      path: `/v1.56/networks/${BRIDGE_NETWORK_ID}/connect`,
      body: { Container: String(AGENT_CONTAINER_ID) },
    },
  );
});

test("[network-connect] a query parameter is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/networks/agent-net/connect", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[network-disconnect] the agent's container is disconnected from a shared network with Force forwarded", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/networks/bridge/disconnect",
      bodyText: '{"Container":"agent-db","Force":false}',
    }),
    {
      path: `/v1.56/networks/${BRIDGE_NETWORK_ID}/disconnect`,
      body: { Container: String(AGENT_CONTAINER_ID), Force: false },
    },
  );
});

test("[network-disconnect] another agent's container is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/disconnect",
      bodyText: '{"Container":"other-db"}',
    }),
    {
      status: "forbidden",
      reason: 'Container names container "other-db", which does not belong to this agent',
    },
  );
});

test("[network-disconnect] a network that is not the agent's or shared is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/other-net/disconnect",
      bodyText: '{"Container":"agent-db"}',
    }),
    { status: "forbidden", reason: 'network "other-net" does not belong to this agent' },
  );
});

test("[network-disconnect] an unreviewed field is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/disconnect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{}}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "EndpointConfig" in network-disconnect is not allowed',
    },
  );
});

test("[network-disconnect] a query parameter is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/networks/agent-net/disconnect", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[network-remove] the agent's network is allowed", () => {
  assertAllowsForwarding(decide({ method: "DELETE", path: "/networks/agent-net" }), {
    path: `/v1.56/networks/${AGENT_NETWORK_ID}`,
  });
});

test("[network-remove] the bridge network is denied forbidden", () => {
  assertDenies(decide({ method: "DELETE", path: "/networks/bridge" }), {
    status: "forbidden",
    reason: 'network "bridge" does not belong to this agent',
  });
});

test("[network-remove] a network the daemon does not know is denied not-found", () => {
  assertDenies(decide({ method: "DELETE", path: "/networks/missing-net" }), {
    status: "not-found",
    reason: "no such network: missing-net",
  });
});

test("[network-remove] the removal is a removed change", () => {
  const request = parse({ method: "DELETE", path: "/networks/agent-net" });
  assert.deepEqual(changes("network-remove", {}, request), [
    { change: "removed", object: { kind: "network", id: AGENT_NETWORK_ID } },
  ]);
});

test("[network-remove] a query parameter is denied forbidden", () => {
  assertDenies(decide({ method: "DELETE", path: "/networks/agent-net", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});
