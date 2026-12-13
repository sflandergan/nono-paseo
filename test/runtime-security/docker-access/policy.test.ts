import assert from "node:assert/strict";
import test from "node:test";
import { MAX_STRICT_JSON_BODY_BYTES } from "../../../src/runtime-security/docker-access/policy.ts";
import {
  AGENT_NETWORK_ID,
  assertAllowed,
  assertOutcome,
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

test("the daemon connection check is allowed with HEAD and GET", () => {
  assertAllowed(decide({ method: "HEAD", path: "/_ping" }));
  assertAllowed(decide({ method: "GET", path: "/_ping" }));
});

test("daemon version and info reads are allowed", () => {
  assertAllowed(decide({ path: "/version" }));
  assertAllowed(decide({ path: "/info" }));
});

test("a registry login with reviewed fields is forwarded as rewritten JSON", () => {
  const decision = assertAllowed(
    decide({ ...JSON_POST, body: '{ "username" : "robot", "password" : "secret" }' }),
  );
  assert.equal(decision.forwardBody, '{"username":"robot","password":"secret"}');
});

test("a registry login with a case-variant field name is refused", () => {
  assertRefused(decide({ ...JSON_POST, body: '{"Username":"a"}' }), /wrong case.*"username"/);
});

test("a registry login with an unreviewed field is refused", () => {
  assertRefused(
    decide({ ...JSON_POST, body: '{"username":"a","tokenfile":"/etc/passwd"}' }),
    /unreviewed field "tokenfile"/,
  );
});

test("a strict-JSON request body with a repeated field is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: '{"username":"a","username":"b"}' }), "bad-request");
});

test("a strict-JSON request body over 1 MiB is malformed", () => {
  const body = `{"username":"${"x".repeat(MAX_STRICT_JSON_BODY_BYTES)}"}`;
  assertOutcome(decide({ ...JSON_POST, body }), "bad-request");
});

test("a strict-JSON request body that is not JSON is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: '{"username":' }), "bad-request");
});

test("a request that needs a JSON body but has none is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: null }), "bad-request");
});

test("pulling an image by name and tag is allowed", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("fromImage=alpine&tag=3.20") }),
  );
  assert.equal(decision.route, "image-pull");
  assert.equal(decision.forwardBody, null);
});

test("pulling an image with an unreviewed parameter is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("fromImage=alpine&fromSrc=-") }),
    /parameter "fromSrc"/,
  );
});

test("pulling without an image name is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("tag=latest") }),
    /fromImage/,
  );
});

test("image listing inspection history tagging removal loading and saving are allowed", () => {
  for (const request of [
    { method: "GET", path: "/images/json" },
    { method: "GET", path: "/images/alpine:3.20/json" },
    { method: "GET", path: "/images/ghcr.io/acme/tool:1/json" },
    { method: "GET", path: "/images/alpine:3.20/history" },
    { method: "POST", path: "/images/alpine:3.20/tag", query: new URLSearchParams("repo=mine&tag=stable") },
    { method: "DELETE", path: "/images/library/alpine" },
    { method: "POST", path: "/images/load", query: new URLSearchParams("quiet=1") },
    { method: "GET", path: "/images/get", query: new URLSearchParams("names=alpine") },
    { method: "GET", path: "/distribution/library/alpine/json" },
  ]) {
    assertAllowed(decide(request));
  }
});

test("pushing an image is refused", () => {
  assertRefused(decide({ method: "POST", path: "/images/alpine/push" }), /not allowed/);
});

test("a build with a client-sent context is allowed", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("dockerfile=Dockerfile&t=app&pull=1") }),
  );
  assert.equal(decision.route, "build");
});

test("a build that fetches a remote context is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("remote=https://example.invalid/c.tar") }),
    /remote context/,
  );
});

test("a build on the host network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=host") }),
    /networkmode=host/,
  );
});

test("a build sharing another container's network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=container:other-db") }),
    /networkmode=container:other-db/,
  );
});

test("a build on the agent's network is forwarded with the network's full ID", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=agent-net") }),
  );
  assert.equal(decision.forwardQuery.get("networkmode"), AGENT_NETWORK_ID);
});

test("a build on another agent's network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=other-net") }),
    /does not belong to this agent/,
  );
});

test("a build on an unknown network is reported as not found", () => {
  assertOutcome(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=missing-net") }),
    "not-found",
  );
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
