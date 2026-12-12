import assert from "node:assert/strict";
import test from "node:test";
import {
  filterContainerList,
  filterNetworkInspect,
  filterNetworkList,
  filterVolumeList,
} from "../../../src/runtime-security/container-access/listing-filters.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  HOST_NETWORK_ID,
  OTHER_CONTAINER_ID,
  OTHER_NETWORK_ID,
  agentResources,
} from "./policy-test-support.ts";

test("a container listing keeps the agent's rows whole and shows other containers only by name, image, and state", () => {
  const agentRow = { Id: AGENT_CONTAINER_ID, Names: ["/agent-db"], Mounts: [{ Source: "agent-data" }], Labels: {} };
  const otherRow = {
    Id: OTHER_CONTAINER_ID,
    Names: ["/other-db"],
    Image: "postgres",
    State: "running",
    Status: "Up 1 minute",
    Ports: [],
    Mounts: [{ Source: "/home/user/secrets" }],
    Labels: { secret: "value" },
    Command: "postgres --password=x",
  };
  assert.deepEqual(filterContainerList([agentRow, otherRow], agentResources()), [
    agentRow,
    { Id: OTHER_CONTAINER_ID, Names: ["/other-db"], Image: "postgres", State: "running", Status: "Up 1 minute", Ports: [] },
  ]);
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

test("a volume listing keeps only the agent's volumes", () => {
  const body = { Volumes: [{ Name: "agent-data" }, { Name: "other-data" }], Warnings: [] };
  assert.deepEqual(filterVolumeList(body, agentResources()), { Volumes: [{ Name: "agent-data" }], Warnings: [] });
});

test("inspecting a shared network shows only the agent's containers on it", () => {
  const body = { Id: BRIDGE_NETWORK_ID, Name: "bridge", Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" }, [OTHER_CONTAINER_ID]: { Name: "other-db" } } };
  assert.deepEqual(filterNetworkInspect(body, agentResources()), {
    Id: BRIDGE_NETWORK_ID,
    Name: "bridge",
    Containers: { [AGENT_CONTAINER_ID]: { Name: "agent-db" } },
  });
});

test("a daemon error body is passed through every listing filter unchanged", () => {
  const error = { message: "daemon error" };
  assert.deepEqual(filterContainerList(error, agentResources()), error);
  assert.deepEqual(filterNetworkList(error, agentResources()), error);
  assert.deepEqual(filterVolumeList(error, agentResources()), error);
  assert.deepEqual(filterNetworkInspect(error, agentResources()), error);
});
