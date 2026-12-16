import assert from "node:assert/strict";
import test from "node:test";
import { parseDockerApiPath } from "../../../../src/runtime-security/docker-access/request-policy/docker-api-path.ts";
import { testApiVersion } from "./request-policy-test-support.ts";

/** Parsing Docker request paths into their optional API version and decoded segments. */

test("a versioned path splits into its API version and decoded segments", () => {
  assert.deepEqual(parseDockerApiPath("/v1.56/containers/agent-db/json"), {
    version: testApiVersion("1.56"),
    segments: ["containers", "agent-db", "json"],
  });
});

test("an unversioned path has no API version", () => {
  assert.deepEqual(parseDockerApiPath("/containers/agent-db/json"), {
    version: null,
    segments: ["containers", "agent-db", "json"],
  });
});

test("empty path segments are skipped", () => {
  assert.deepEqual(parseDockerApiPath("//_ping//"), { version: null, segments: ["_ping"] });
});

test("a percent-encoded segment is decoded exactly once", () => {
  assert.deepEqual(parseDockerApiPath("/images/team%252Fapp/tag"), {
    version: null,
    segments: ["images", "team%2Fapp", "tag"],
  });
});

test("a segment that decodes to a hidden separator, NUL, or dot is refused", () => {
  const cases = ["%2F", "%5C", "%00", "%2E", "%2E%2E"];
  for (const encoded of cases) {
    assert.deepEqual(parseDockerApiPath(`/containers/${encoded}/json`), {
      reason: `path segment "${encoded}" is not allowed`,
    });
  }
});

test("a segment that cannot be percent-decoded is refused", () => {
  assert.deepEqual(parseDockerApiPath("/containers/%ZZ/json"), {
    reason: 'path segment "%ZZ" is not allowed',
  });
});

test("a dot segment written literally is refused", () => {
  assert.deepEqual(parseDockerApiPath("/containers/../json"), {
    reason: 'path segment ".." is not allowed',
  });
});
