import assert from "node:assert/strict";
import test from "node:test";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import { filterVolumeList } from "../../../src/runtime-security/docker-access/policy/volumes.ts";
import {
  agentResources,
  assertAllowed,
  assertRefused,
  decide,
  forwardedField,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string; body?: string } = {}): DockerPolicyDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? ""), body: options.body ?? null });
}

test("a local volume labelled with the owning agent can be created", () => {
  const decision = request("POST", "/volumes/create", { body: '{"Name":"agent-cache","Driver":"local"}' });
  assert.equal(forwardedField(decision, "Labels", "nono-paseo.agent"), "agent-1");
});

test("a volume backed by a host device or bind options is refused", () => {
  assertRefused(request("POST", "/volumes/create", { body: '{"Name":"v","DriverOpts":{"device":"/etc"}}' }), /DriverOpts must be empty/);
  assertRefused(request("POST", "/volumes/create", { body: '{"Name":"v","DriverOpts":{"o":"bind"}}' }), /DriverOpts must be empty/);
});

test("a volume with another driver is refused", () => {
  assertRefused(request("POST", "/volumes/create", { body: '{"Name":"v","Driver":"nfs"}' }), /Driver/);
});

test("inspecting and removing the agent's volume is allowed and another volume is refused", () => {
  assertAllowed(request("GET", "/volumes/agent-data"));
  assertAllowed(request("DELETE", "/volumes/agent-data", { query: "force=1" }));
  assertRefused(request("GET", "/volumes/other-data"), /volume "other-data" does not belong/);
  assertRefused(request("DELETE", "/volumes/other-data"), /volume "other-data" does not belong/);
});

test("a volume listing keeps only the agent's volumes", () => {
  const body = { Volumes: [{ Name: "agent-data" }, { Name: "other-data" }], Warnings: [] };
  assert.deepEqual(filterVolumeList(body, agentResources()), { Volumes: [{ Name: "agent-data" }], Warnings: [] });
});
