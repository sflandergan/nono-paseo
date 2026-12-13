import assert from "node:assert/strict";
import test from "node:test";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../../src/runtime-security/docker-access/docker-object-resolution.ts";
import {
  AGENT_EXEC_ID,
  OTHER_EXEC_ID,
  agentResources,
  assertAllowed,
  assertStatus,
  assertRefused,
  decide,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerPolicyDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
}

test("running a command in the agent's container is allowed", () => {
  assertAllowed(request("POST", "/containers/agent-db/exec", { body: '{"Cmd":["true"],"AttachStdout":true,"WorkingDir":""}' }));
});

test("running a privileged command is refused", () => {
  assertRefused(request("POST", "/containers/agent-db/exec", { body: '{"Cmd":["true"],"Privileged":true}' }), /Privileged/);
});

test("running a command in another container is refused", () => {
  assertRefused(request("POST", "/containers/other-db/exec", { body: '{"Cmd":["true"]}' }), /does not belong/);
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
  const denied = assertStatus(decision, "not-found");
  assert.equal(denied.reason, `no such exec instance: ${unknownExec}`);
  assertStatus(request("GET", `/exec/${unknownExec}/json`), "not-found");
});

test("a malformed exec ID is refused without asking the daemon", () => {
  let asked = false;
  const lookups: ResolvedDockerObjects = {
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
  assertStatus(decide({ method: "GET", path: "/exec/not-a-hex-id/json" }, agentResources(), lookups), "malformed");
  assert.equal(asked, false);
});
