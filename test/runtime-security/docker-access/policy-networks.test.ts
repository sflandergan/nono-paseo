import assert from "node:assert/strict";
import test from "node:test";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import {
  filterNetworkInspect,
  filterNetworkList,
} from "../../../src/runtime-security/docker-access/policy/networks.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  HOST_NETWORK_ID,
  OTHER_CONTAINER_ID,
  OTHER_NETWORK_ID,
  agentResources,
  assertAllowed,
  assertStatus,
  assertRefused,
  decide,
  forwardedField,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerPolicyDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
}

test("a bridge network labelled with the owning agent can be created", () => {
  const decision = request("POST", "/networks/create", {
    body: '{"Name":"agent-net-2","Driver":"bridge","IPAM":{"Driver":"default","Options":{},"Config":[]}}',
  });
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});

test("a network with another driver, copied configuration, or interface options is refused", () => {
  assertRefused(request("POST", "/networks/create", { body: '{"Name":"x","Driver":"macvlan"}' }), /Driver/);
  assertRefused(request("POST", "/networks/create", { body: '{"Name":"x","ConfigFrom":{"Network":"bridge"}}' }), /ConfigFrom/);
  assertRefused(
    request("POST", "/networks/create", { body: '{"Name":"x","Options":{"com.docker.network.bridge.name":"docker0"}}' }),
    /unreviewed field "com\.docker\.network\.bridge\.name"/,
  );
});

test("inspecting the agent's network and the predefined bridge network is allowed by full ID", () => {
  assert.equal(assertAllowed(request("GET", "/networks/agent-net")).forwardPath, `/v1.56/networks/${AGENT_NETWORK_ID}`);
  assert.equal(assertAllowed(request("GET", "/networks/bridge")).forwardPath, `/v1.56/networks/${BRIDGE_NETWORK_ID}`);
});

test("inspecting the host network or another agent's network is refused", () => {
  assertRefused(request("GET", "/networks/host"), /network "host" does not belong/);
  assertRefused(request("GET", "/networks/other-net"), /network "other-net" does not belong/);
});

test("inspecting a network the daemon does not know is reported as not found", () => {
  assertStatus(request("GET", "/networks/missing-net"), "not-found");
});

test("removing the agent's network is allowed and removing the bridge network is refused", () => {
  assertAllowed(request("DELETE", "/networks/agent-net"));
  assertRefused(request("DELETE", "/networks/bridge"), /does not belong/);
});

test("connecting the agent's container to the agent's network is forwarded by full IDs", () => {
  const decision = request("POST", "/networks/agent-net/connect", {
    body: '{"Container":"agent-db","EndpointConfig":{"Aliases":["db"]}}',
  });
  assert.equal(assertAllowed(decision).forwardPath, `/v1.56/networks/${AGENT_NETWORK_ID}/connect`);
  assert.equal(forwardedField(decision, "Container"), AGENT_CONTAINER_ID);
});

test("connecting another container to the agent's network is refused", () => {
  assertRefused(request("POST", "/networks/agent-net/connect", { body: '{"Container":"other-db"}' }), /does not belong/);
});

test("connecting the agent's container to the host network is refused", () => {
  assertRefused(request("POST", "/networks/host/connect", { body: '{"Container":"agent-db"}' }), /does not belong/);
});

test("a connection that links to another container is refused", () => {
  const body = '{"Container":"agent-db","EndpointConfig":{"Links":["other-db:db"]}}';
  assertRefused(request("POST", "/networks/agent-net/connect", { body }), /does not belong/);
});

test("disconnecting the agent's container from the bridge network is allowed", () => {
  assertAllowed(request("POST", "/networks/bridge/disconnect", { body: '{"Container":"agent-db","Force":false}' }));
});

test("a network connect naming a malformed container reference is reported as not found", () => {
  const cases: Array<[string, string]> = [
    ['{"Container":"a/b"}', "a/b"],
    ['{"Container":""}', ""],
    ['{"Container":"agent-db","EndpointConfig":{"Links":["a/b"]}}', "a/b"],
  ];
  for (const [body, reference] of cases) {
    const connectDenial = assertStatus(
      request("POST", "/networks/agent-net/connect", { body }),
      "not-found",
    );
    assert.equal(connectDenial.reason, `no such container: ${reference}`);
  }
});

test("a network listing keeps the agent's networks and the predefined networks", () => {
  const rows = [
    { Id: AGENT_NETWORK_ID, Name: "agent-net" },
    { Id: OTHER_NETWORK_ID, Name: "other-net" },
    { Id: BRIDGE_NETWORK_ID, Name: "bridge" },
    { Id: HOST_NETWORK_ID, Name: "host" },
  ];
  assert.deepEqual(
    (filterNetworkList(rows, agentResources()) as Array<{ Name: string }>).map((row) => row.Name),
    ["agent-net", "bridge", "host"],
  );
});

test(
  "inspecting the default Docker bridge network shows only the agent's containers on it",
  () => {
    const body = { Id: BRIDGE_NETWORK_ID, Name: "bridge", Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" }, [OTHER_CONTAINER_ID]: { Name: "other-db" } } };
    assert.deepEqual(filterNetworkInspect(body, agentResources()), {
      Id: BRIDGE_NETWORK_ID,
      Name: "bridge",
      Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
    });
  },
);
