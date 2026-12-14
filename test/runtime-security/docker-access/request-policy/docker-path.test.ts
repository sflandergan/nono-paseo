import assert from "node:assert/strict";
import test from "node:test";
import {
  matchPathTemplate,
  splitDockerPath,
  type DockerPathMatch,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-path.ts";
import { AGENT_EXEC_ID, testApiVersion } from "./request-policy-test-support.ts";

/** Path splitting and path template matching for the Docker request policy. */

function assertMatch(result: DockerPathMatch): Extract<DockerPathMatch, { outcome: "match" }> {
  assert.equal(result.outcome, "match", JSON.stringify(result));
  return result;
}

test("a versioned path splits into its API version and decoded segments", () => {
  assert.deepEqual(splitDockerPath("/v1.56/containers/agent-db/json"), {
    version: testApiVersion("1.56"),
    segments: ["containers", "agent-db", "json"],
  });
});

test("an unversioned path has no API version", () => {
  assert.deepEqual(splitDockerPath("/containers/agent-db/json"), {
    version: null,
    segments: ["containers", "agent-db", "json"],
  });
});

test("empty path segments are skipped", () => {
  assert.deepEqual(splitDockerPath("//_ping//"), { version: null, segments: ["_ping"] });
});

test("a percent-encoded segment is decoded exactly once", () => {
  assert.deepEqual(splitDockerPath("/images/team%252Fapp/tag"), {
    version: null,
    segments: ["images", "team%2Fapp", "tag"],
  });
});

test("a segment that decodes to a hidden separator, NUL, or dot is refused", () => {
  const cases = ["%2F", "%5C", "%00", "%2E", "%2E%2E"];
  for (const encoded of cases) {
    assert.deepEqual(splitDockerPath(`/containers/${encoded}/json`), {
      denial: `path segment "${encoded}" is not allowed`,
    });
  }
});

test("a segment that cannot be percent-decoded is refused", () => {
  assert.deepEqual(splitDockerPath("/containers/%ZZ/json"), {
    denial: 'path segment "%ZZ" is not allowed',
  });
});

test("a dot segment written literally is refused", () => {
  assert.deepEqual(splitDockerPath("/containers/../json"), {
    denial: 'path segment ".." is not allowed',
  });
});

test("a template matches literal segments and an object placeholder", () => {
  const result = assertMatch(
    matchPathTemplate("/containers/{container}/json", ["containers", "agent-db", "json"]),
  );
  assert.equal(result.objectIndex, 1);
  assert.deepEqual(result.objectInPath, { kind: "container", reference: "agent-db" });
});

test("a template does not match a different literal or segment count", () => {
  assert.equal(
    matchPathTemplate("/containers/{container}/json", ["containers", "agent-db"]).outcome,
    "none",
  );
  assert.equal(
    matchPathTemplate("/containers/{container}/json", ["networks", "agent-db", "json"]).outcome,
    "none",
  );
});

test("a network placeholder becomes a network reference", () => {
  const result = assertMatch(matchPathTemplate("/networks/{network}", ["networks", "agent-net"]));
  assert.deepEqual(result.objectInPath, { kind: "network", reference: "agent-net" });
});

test("a volume placeholder becomes a volume name string", () => {
  const result = assertMatch(matchPathTemplate("/volumes/{volume}", ["volumes", "agent-data"]));
  assert.deepEqual(result.objectInPath, { kind: "volume", name: "agent-data" });
});

test("an exec placeholder becomes a parsed exec ID", () => {
  const result = assertMatch(
    matchPathTemplate("/exec/{exec}/json", ["exec", AGENT_EXEC_ID, "json"]),
  );
  assert.deepEqual(result.objectInPath, { kind: "exec", execId: AGENT_EXEC_ID });
});

test("a malformed container reference denies the match", () => {
  assert.deepEqual(
    matchPathTemplate("/containers/{container}/json", ["containers", "a/b", "json"]),
    {
      outcome: "denial",
      denial: 'container reference "a/b" is malformed',
    },
  );
});

test("a malformed network reference denies the match", () => {
  assert.deepEqual(matchPathTemplate("/networks/{network}", ["networks", "a\\b"]), {
    outcome: "denial",
    denial: 'network reference "a\\b" is malformed',
  });
});

test("a malformed exec ID denies the match", () => {
  assert.deepEqual(matchPathTemplate("/exec/{exec}/json", ["exec", "not-an-exec", "json"]), {
    outcome: "denial",
    denial: 'exec ID "not-an-exec" is malformed',
  });
});

test("an image placeholder spans one or more path segments and names no object", () => {
  const result = assertMatch(
    matchPathTemplate("/images/{image...}/json", ["images", "team", "app", "json"]),
  );
  assert.equal(result.objectIndex, null);
  assert.equal(result.objectInPath, null);
  assert.equal(
    matchPathTemplate("/images/{image...}/json", ["images", "app", "json"]).outcome,
    "match",
  );
});

test("an image placeholder does not match an empty image path", () => {
  assert.equal(matchPathTemplate("/images/{image...}/json", ["images", "json"]).outcome, "none");
  assert.equal(matchPathTemplate("/images/{image...}", ["images"]).outcome, "none");
});
