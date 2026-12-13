import assert from "node:assert/strict";
import test from "node:test";
import type { DockerDecision, ResolvedReferences } from "../../../src/runtime-security/docker-access/decisions.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_EXEC_ID,
  AGENT_NETWORK_ID,
  BRIDGE_NETWORK_ID,
  OTHER_CONTAINER_ID,
  OTHER_EXEC_ID,
  agentResources,
  assertAllowed,
  assertOutcome,
  assertRefused,
  decide,
  forwardedField,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
}

function forwardedFilters(decision: DockerDecision): unknown {
  return JSON.parse(assertAllowed(decision).forwardQuery.get("filters") ?? "null");
}

test("inspecting the agent's container by name, short ID, or full ID is forwarded by full ID", () => {
  for (const reference of ["agent-db", "cccccccccccc", AGENT_CONTAINER_ID]) {
    const decision = assertAllowed(request("GET", `/containers/${reference}/json`));
    assert.equal(decision.forwardPath, `/v1.56/containers/${AGENT_CONTAINER_ID}/json`);
  }
});

test("inspecting another container by name, short ID, or full ID is refused", () => {
  for (const reference of ["other-db", "dddddddddddd", OTHER_CONTAINER_ID]) {
    assertRefused(request("GET", `/containers/${reference}/json`), /does not belong to this agent/);
  }
});

test("reading logs, files, and statistics of the agent's container and controlling it are allowed", () => {
  const allowed: Array<[string, string, string]> = [
    ["GET", "logs", "stdout=1&tail=10"],
    ["GET", "archive", "path=/data/file.txt"],
    ["HEAD", "archive", "path=/data"],
    ["GET", "stats", "stream=0"],
    ["GET", "top", ""],
    ["GET", "changes", ""],
    ["POST", "start", ""],
    ["POST", "stop", "t=1"],
    ["POST", "kill", "signal=KILL"],
    ["POST", "restart", ""],
    ["POST", "pause", ""],
    ["POST", "unpause", ""],
    ["POST", "wait", "condition=not-running"],
    ["POST", "attach", "stream=1&stdout=1"],
    ["POST", "resize", "h=24&w=80"],
    ["POST", "rename", "name=agent-db-2"],
  ];
  for (const [method, action, query] of allowed) {
    assertAllowed(request(method, `/containers/agent-db/${action}`, { query }));
  }
});

test("reading logs or files of another container is refused", () => {
  assertRefused(request("GET", "/containers/other-db/logs", { query: "stdout=1" }), /does not belong/);
  assertRefused(request("GET", "/containers/other-db/archive", { query: "path=/etc" }), /does not belong/);
});

test("copying files into the agent's container is allowed and into another container is refused", () => {
  assertAllowed(request("PUT", "/containers/agent-db/archive", { query: "path=/data" }));
  assertRefused(request("PUT", "/containers/other-db/archive", { query: "path=/data" }), /does not belong/);
});

test("removing the agent's container is allowed and removing another container is refused", () => {
  assertAllowed(request("DELETE", "/containers/agent-db", { query: "force=1&v=1" }));
  assertRefused(request("DELETE", "/containers/other-db", { query: "force=1" }), /does not belong/);
});

test("changing the resource limits and restart policy of the agent's container is allowed", () => {
  const body = '{"Memory":268435456,"CpuShares":512,"RestartPolicy":{"Name":"on-failure","MaximumRetryCount":2}}';
  assertAllowed(request("POST", "/containers/agent-db/update", { body }));
});

test("moving the agent's container to another cgroup or giving it devices is refused", () => {
  assertRefused(request("POST", "/containers/agent-db/update", { body: '{"CgroupParent":"/host.slice"}' }), /CgroupParent/);
  assertRefused(
    request("POST", "/containers/agent-db/update", { body: '{"Devices":[{"PathOnHost":"/dev/sda"}]}' }),
    /Devices/,
  );
});

test("changing another container's resource limits is refused", () => {
  assertRefused(request("POST", "/containers/other-db/update", { body: '{"Memory":1}' }), /does not belong/);
});

test("starting, inspecting, and resizing an exec instance in the agent's container is allowed", () => {
  assertAllowed(request("POST", `/exec/${AGENT_EXEC_ID}/start`, { body: '{"Detach":false,"Tty":false}' }));
  assertAllowed(request("GET", `/exec/${AGENT_EXEC_ID}/json`));
  assertAllowed(request("POST", `/exec/${AGENT_EXEC_ID}/resize`, { query: "h=24&w=80" }));
});

test("an exec instance in another container is refused", () => {
  const reason = new RegExp(`exec instance ${OTHER_EXEC_ID} runs in a container that does not belong to this agent`);
  assertRefused(request("POST", `/exec/${OTHER_EXEC_ID}/start`, { body: '{"Detach":false}' }), reason);
  assertRefused(request("GET", `/exec/${OTHER_EXEC_ID}/json`), reason);
});

test("an exec instance the daemon does not know is reported as not found", () => {
  const unknownExec = "9".repeat(64);
  const decision = request("POST", `/exec/${unknownExec}/start`, { body: '{"Detach":false}' });
  assertOutcome(decision, "not-found");
  assert.equal(decision.outcome === "not-found" ? decision.reason : "", `no such exec instance: ${unknownExec}`);
  assertOutcome(request("GET", `/exec/${unknownExec}/json`), "not-found");
});

test("a malformed exec ID is refused without asking the daemon", () => {
  let asked = false;
  const lookups: ResolvedReferences = {
    containerId: () => {
      asked = true;
      return null;
    },
    network: () => {
      asked = true;
      return null;
    },
    containerOfExec: () => {
      asked = true;
      return null;
    },
  };
  assertOutcome(decide({ method: "GET", path: "/exec/not-a-hex-id/json" }, agentResources(), lookups), "bad-request");
  assert.equal(asked, false);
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
  assertOutcome(request("GET", "/networks/missing-net"), "not-found");
});

test("removing the agent's network is allowed and removing the bridge network is refused", () => {
  assertAllowed(request("DELETE", "/networks/agent-net"));
  assertRefused(request("DELETE", "/networks/bridge"), /does not belong/);
});

test("connecting the agent's container to the agent's network is forwarded by full IDs", () => {
  const decision = request("POST", "/networks/agent-net/connect", { body: '{"Container":"agent-db","EndpointConfig":{"Aliases":["db"]}}' });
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

test("inspecting and removing the agent's volume is allowed and another volume is refused", () => {
  assertAllowed(request("GET", "/volumes/agent-data"));
  assertAllowed(request("DELETE", "/volumes/agent-data", { query: "force=1" }));
  assertRefused(request("GET", "/volumes/other-data"), /volume "other-data" does not belong/);
  assertRefused(request("DELETE", "/volumes/other-data"), /volume "other-data" does not belong/);
});

test("listing containers, networks, and volumes is allowed", () => {
  assertAllowed(request("GET", "/containers/json", { query: "all=1" }));
  assertAllowed(request("GET", "/networks"));
  assertAllowed(request("GET", "/volumes"));
});

test("an event stream is limited to events about the agent's resources", () => {
  assert.deepEqual(forwardedFilters(request("GET", "/events")), { label: { "nono-paseo.agent=agent-1": true } });
});

test("an event stream keeps the client's filters and adds the agent's label", () => {
  const filters = JSON.stringify({ type: ["container"], label: ["role=db"] });
  assert.deepEqual(forwardedFilters(request("GET", "/events", { query: `filters=${encodeURIComponent(filters)}` })), {
    type: ["container"],
    label: { "role=db": true, "nono-paseo.agent=agent-1": true },
  });
});

test("an event stream with malformed filters is rejected as malformed", () => {
  assertOutcome(request("GET", "/events", { query: "filters=not-json" }), "bad-request");
});
