import assert from "node:assert/strict";
import test from "node:test";
import { MAX_STRICT_JSON_BODY_BYTES } from "../../../src/runtime-security/docker-access/docker-request-policy.ts";
import {
  assertAllowed,
  assertStatus,
  assertRefused,
  decide,
  testApiVersion,
} from "./policy-test-support.ts";

const JSON_POST = { method: "POST", path: "/auth" } as const;

test("a request without an API version is forwarded at the reviewed version", () => {
  assert.equal(assertAllowed(decide({ path: "/_ping" })).forwardPath, "/v1.56/_ping");
});

test("a request without an API version is forwarded at an older daemon's version", () => {
  const decision = assertAllowed(decide({ path: "/info", daemonApiVersion: testApiVersion("1.47") }));
  assert.equal(decision.forwardPath, "/v1.47/info");
});

test("a request at an older API version keeps its version", () => {
  assert.equal(assertAllowed(decide({ path: "/v1.44/info" })).forwardPath, "/v1.44/info");
});

test("a request at a newer API version than reviewed is refused", () => {
  assertRefused(decide({ path: "/v1.57/info" }), /newer than the reviewed version 1\.56/);
});

test("a strict-JSON request body with a repeated field is malformed", () => {
  assertStatus(decide({ ...JSON_POST, body: '{"username":"a","username":"b"}' }), "malformed");
});

test("a strict-JSON request body over 1 MiB is malformed", () => {
  const body = `{"username":"${"x".repeat(MAX_STRICT_JSON_BODY_BYTES)}"}`;
  assertStatus(decide({ ...JSON_POST, body }), "malformed");
});

test("a strict-JSON request body that is not JSON is malformed", () => {
  assertStatus(decide({ ...JSON_POST, body: '{"username":' }), "malformed");
});

test("a request that needs a JSON body but has none is malformed", () => {
  assertStatus(decide({ ...JSON_POST, body: null }), "malformed");
});

test("a path segment hiding a slash is refused", () => {
  assertRefused(decide({ method: "POST", path: "/images/x%2F..%2Fcontainers/tag" }), /path segment/);
});

test("a dot-dot path segment is refused", () => {
  assertRefused(decide({ path: "/containers/%2E%2E/json" }), /path segment/);
});

test("swarm and disk usage routes are refused", () => {
  assertRefused(decide({ method: "POST", path: "/swarm/init" }), /not allowed/);
  assertRefused(decide({ path: "/system/df" }), /not allowed/);
});

test("listing containers, networks, and volumes is allowed", () => {
  assertAllowed(decide({ method: "GET", path: "/containers/json", query: new URLSearchParams("all=1") }));
  assertAllowed(decide({ method: "GET", path: "/networks" }));
  assertAllowed(decide({ method: "GET", path: "/volumes" }));
});
