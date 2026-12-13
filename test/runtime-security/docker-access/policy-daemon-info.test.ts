import assert from "node:assert/strict";
import test from "node:test";
import type { DockerPolicyDecision } from "../../../src/runtime-security/docker-access/docker-policy-decision.ts";
import {
  assertAllowed,
  assertStatus,
  decide,
} from "./policy-test-support.ts";

function request(method: string, path: string, options: { query?: string } = {}): DockerPolicyDecision {
  return decide({ method, path, query: new URLSearchParams(options.query ?? "") });
}

function forwardedFilters(judged: DockerPolicyDecision): unknown {
  return JSON.parse(assertAllowed(judged).forwardQuery.get("filters") ?? "null");
}

test("the daemon connection check is allowed with HEAD and GET", () => {
  assertAllowed(decide({ method: "HEAD", path: "/_ping" }));
  assertAllowed(decide({ method: "GET", path: "/_ping" }));
});

test("daemon version and info reads are allowed", () => {
  assertAllowed(decide({ path: "/version" }));
  assertAllowed(decide({ path: "/info" }));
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
  assertStatus(request("GET", "/events", { query: "filters=not-json" }), "malformed");
});
