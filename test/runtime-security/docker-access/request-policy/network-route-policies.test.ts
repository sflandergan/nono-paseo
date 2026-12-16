import assert from "node:assert/strict";
import test from "node:test";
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
  forwardedQuery,
  requestPolicyFor,
} from "./request-policy-test-support.ts";

/** The network route policies, proved through the Docker request policy pipeline. */

const { decide, read, replyBody, replyChanges } = requestPolicyFor(networkRoutePolicies);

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

test("[network-create] an unsupported driver is rejected with forbidden status", () => {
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

test("[network-create] copied configuration, ingress, non-MTU options, a reserved label, and an unknown field are rejected with forbidden status", () => {
  const denials: ReadonlyArray<{
    readonly label: string;
    readonly bodyText: string;
    readonly reason: string;
  }> = [
    {
      label: "copied configuration",
      bodyText: '{"Name":"x","ConfigFrom":{"Network":"bridge"}}',
      reason: "ConfigFrom must be empty for sandboxed agents",
    },
    {
      label: "ingress network",
      bodyText: '{"Name":"x","Ingress":true}',
      reason: "Ingress must be empty for sandboxed agents",
    },
    {
      label: "non-MTU interface option",
      bodyText: '{"Name":"x","Options":{"com.docker.network.bridge.name":"docker0"}}',
      reason: 'unknown field "com.docker.network.bridge.name" in Options is not allowed',
    },
    {
      label: "reserved label",
      bodyText: '{"Name":"x","Labels":{"nono-paseo.agent":"spoofed"}}',
      reason: 'label "nono-paseo.agent" is reserved for nono-paseo',
    },
    {
      label: "unknown field",
      bodyText: '{"Name":"x","EnableIPMasquerade":true}',
      reason: 'unknown field "EnableIPMasquerade" in network-create is not allowed',
    },
  ];
  for (const { label, bodyText, reason } of denials) {
    assertDenies(
      decide({ method: "POST", path: "/networks/create", bodyText }),
      { status: "forbidden", reason },
      label,
    );
  }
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

test("[network-create] the reply Id becomes a created change", () => {
  const request = read({
    method: "POST",
    path: "/networks/create",
    bodyText: '{"Name":"new-net"}',
  });
  assert.deepEqual(replyChanges("network-create", { Id: String(AGENT_NETWORK_ID) }, request), [
    { change: "created", object: { kind: "network", id: AGENT_NETWORK_ID } },
  ]);
});

test("[network-create] a reply without a usable Id changes nothing", () => {
  const request = read({
    method: "POST",
    path: "/networks/create",
    bodyText: '{"Name":"new-net"}',
  });
  for (const daemonBody of [{}, { Id: "not an id" }, { Id: 42 }, "created", null]) {
    assert.deepEqual(replyChanges("network-create", daemonBody, request), []);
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

test("[network-inspect, network-remove] a network that is not the agent's is rejected with forbidden status", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["inspect", "GET", "host"],
    ["inspect", "GET", "other-net"],
    ["remove", "DELETE", "bridge"],
  ];
  for (const [action, method, network] of cases) {
    assertDenies(
      decide({ method, path: `/networks/${network}` }),
      { status: "forbidden", reason: `network "${network}" does not belong to this agent` },
      `${action} ${network}`,
    );
  }
});

test("[network-inspect, network-remove] an unknown network is rejected with not-found status", () => {
  for (const [label, method] of [
    ["inspect", "GET"],
    ["remove", "DELETE"],
  ] as const) {
    assertDenies(
      decide({ method, path: "/networks/missing-net" }),
      { status: "not-found", reason: "no such network: missing-net" },
      label,
    );
  }
});

test("[network-inspect] the reply Containers are reduced to the agent's containers", () => {
  const request = read({ path: "/networks/bridge" });
  const daemonBody = {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: {
      [AGENT_CONTAINER_ID]: { Name: "agent-db" },
      [OTHER_CONTAINER_ID]: { Name: "other-db" },
    },
  };
  assert.deepEqual(replyBody("network-inspect", daemonBody, request), {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  });
});

test("[network-inspect] a reply without a Containers object is unchanged", () => {
  const request = read({ path: "/networks/bridge" });
  for (const daemonBody of [{ Id: BRIDGE_NETWORK_ID, Containers: null }, "pong", null]) {
    assert.deepEqual(replyBody("network-inspect", daemonBody, request), daemonBody);
  }
});

test("[network-inspect] verbose and scope are forwarded", () => {
  const query = "verbose=1&scope=local";
  assertAllowsForwarding(decide({ path: "/networks/agent-net", query }), {
    path: `/v1.56/networks/${AGENT_NETWORK_ID}`,
    query: forwardedQuery(query),
  });
});

test("[network-list] keeps the agent's networks and the predefined networks with only the agent's containers", () => {
  const request = read({ path: "/networks" });
  const daemonBody = structuredClone(NETWORK_LIST_ROWS);
  assert.deepEqual(replyBody("network-list", daemonBody, request), LISTED_NETWORK_ROWS);
  assert.deepEqual(daemonBody, NETWORK_LIST_ROWS);
});

test("[network-list] leaves a body that is not a list unchanged", () => {
  const request = read({ path: "/networks" });
  for (const daemonBody of [{ Networks: [] }, "pong", null]) {
    assert.deepEqual(replyBody("network-list", daemonBody, request), daemonBody);
  }
});

test("[network-list] filters are forwarded", () => {
  const query = "filters={}";
  assertAllowsForwarding(decide({ path: "/networks", query }), {
    path: "/v1.56/networks",
    query: forwardedQuery(query),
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

test("[network-connect, network-disconnect] another agent's container is rejected with forbidden status", () => {
  for (const action of ["connect", "disconnect"]) {
    assertDenies(
      decide({
        method: "POST",
        path: `/networks/agent-net/${action}`,
        bodyText: '{"Container":"other-db"}',
      }),
      {
        status: "forbidden",
        reason: 'Container names container "other-db", which does not belong to this agent',
      },
      action,
    );
  }
});

test("[network-connect] a name that resolves to another agent's container is rejected with forbidden status", () => {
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

test("[network-connect] a malformed container reference is rejected with not-found status", () => {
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

test("[network-connect, network-disconnect] a network that is not the agent's or shared is rejected with forbidden status", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["connect", "other-net"],
    ["connect", "host"],
    ["disconnect", "other-net"],
  ];
  for (const [action, network] of cases) {
    assertDenies(
      decide({
        method: "POST",
        path: `/networks/${network}/${action}`,
        bodyText: '{"Container":"agent-db"}',
      }),
      { status: "forbidden", reason: `network "${network}" does not belong to this agent` },
      `${action} ${network}`,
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

test("[network-connect] a link to another agent's container is rejected with forbidden status", () => {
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

test("[network-connect] a malformed link reference is rejected with not-found status", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/connect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{"Links":["a/b"]}}',
    }),
    { status: "not-found", reason: "no such container: a/b" },
  );
});

test("[network-connect] a network ID in the endpoint configuration is rejected with forbidden status", () => {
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

test("[network-disconnect] an unknown field is rejected with forbidden status", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/networks/agent-net/disconnect",
      bodyText: '{"Container":"agent-db","EndpointConfig":{}}',
    }),
    {
      status: "forbidden",
      reason: 'unknown field "EndpointConfig" in network-disconnect is not allowed',
    },
  );
});

test("[network-remove] the agent's network is allowed", () => {
  assertAllowsForwarding(decide({ method: "DELETE", path: "/networks/agent-net" }), {
    path: `/v1.56/networks/${AGENT_NETWORK_ID}`,
  });
});

test("[network-remove] the removal is a removed change", () => {
  const request = read({ method: "DELETE", path: "/networks/agent-net" });
  assert.deepEqual(replyChanges("network-remove", {}, request), [
    { change: "removed", object: { kind: "network", id: AGENT_NETWORK_ID } },
  ]);
});
