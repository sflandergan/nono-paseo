import assert from "node:assert/strict";
import test from "node:test";
import {
  matchDockerRoutePath,
  type DockerRoutePathMatch,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-path.ts";
import { AGENT_EXEC_ID } from "./request-policy-test-support.ts";

/** Matching Docker route paths to decoded request segments and detecting overlapping route paths. */

function assertMatch(
  result: DockerRoutePathMatch,
): Extract<DockerRoutePathMatch, { kind: "matched" }> {
  assert.equal(result.kind, "matched", JSON.stringify(result));
  return result;
}

test("a route path matches literal segments and an object placeholder", () => {
  const result = assertMatch(
    matchDockerRoutePath("/containers/{container}/json", ["containers", "agent-db", "json"]),
  );
  assert.equal(result.targetIndex, 1);
  assert.deepEqual(result.target, { kind: "container", reference: "agent-db" });
});

test("a route path does not match a different literal or segment count", () => {
  assert.equal(
    matchDockerRoutePath("/containers/{container}/json", ["containers", "agent-db"]).kind,
    "unmatched",
  );
  assert.equal(
    matchDockerRoutePath("/containers/{container}/json", ["networks", "agent-db", "json"]).kind,
    "unmatched",
  );
});

test("a network placeholder becomes a network reference", () => {
  const result = assertMatch(
    matchDockerRoutePath("/networks/{network}", ["networks", "agent-net"]),
  );
  assert.deepEqual(result.target, { kind: "network", reference: "agent-net" });
});

test("a volume placeholder becomes a volume name string", () => {
  const result = assertMatch(matchDockerRoutePath("/volumes/{volume}", ["volumes", "agent-data"]));
  assert.deepEqual(result.target, { kind: "volume", name: "agent-data" });
});

test("an exec placeholder becomes a parsed exec ID", () => {
  const result = assertMatch(
    matchDockerRoutePath("/exec/{exec}/json", ["exec", AGENT_EXEC_ID, "json"]),
  );
  assert.deepEqual(result.target, { kind: "exec", execId: AGENT_EXEC_ID });
});

test("a malformed container reference denies the match", () => {
  assert.deepEqual(
    matchDockerRoutePath("/containers/{container}/json", ["containers", "a/b", "json"]),
    {
      kind: "malformed",
      reason: 'container reference "a/b" is malformed',
    },
  );
});

test("a malformed network reference denies the match", () => {
  assert.deepEqual(matchDockerRoutePath("/networks/{network}", ["networks", "a\\b"]), {
    kind: "malformed",
    reason: 'network reference "a\\b" is malformed',
  });
});

test("a malformed exec ID denies the match", () => {
  assert.deepEqual(matchDockerRoutePath("/exec/{exec}/json", ["exec", "not-an-exec", "json"]), {
    kind: "malformed",
    reason: 'exec ID "not-an-exec" is malformed',
  });
});

test("an image placeholder spans one or more path segments and names no object", () => {
  const result = assertMatch(
    matchDockerRoutePath("/images/{image...}/json", ["images", "team", "app", "json"]),
  );
  assert.equal(result.targetIndex, null);
  assert.equal(result.target, null);
  assert.equal(
    matchDockerRoutePath("/images/{image...}/json", ["images", "app", "json"]).kind,
    "matched",
  );
});

test("an image placeholder does not match an empty image path", () => {
  assert.equal(
    matchDockerRoutePath("/images/{image...}/json", ["images", "json"]).kind,
    "unmatched",
  );
  assert.equal(matchDockerRoutePath("/images/{image...}", ["images"]).kind, "unmatched");
});
