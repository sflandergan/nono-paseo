import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_NETWORK_ID,
  assertAllowed,
  assertStatus,
  assertRefused,
  decide,
} from "./policy-test-support.ts";

const JSON_POST = { method: "POST", path: "/auth" } as const;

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
  assertStatus(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=missing-net") }),
    "not-found",
  );
});

test("a build naming a malformed network is reported as not found", () => {
  const denied = assertStatus(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=a/b") }),
    "not-found",
  );
  assert.equal(denied.reason, "no such network: a/b");
});
