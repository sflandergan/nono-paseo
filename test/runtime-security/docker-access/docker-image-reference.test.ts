import assert from "node:assert/strict";
import test from "node:test";
import { parseDockerImageReference } from "../../../src/runtime-security/docker-access/docker-image-reference.ts";

test("an image reference is a non-empty string without whitespace or control characters", () => {
  assert.equal(
    parseDockerImageReference("moby/buildkit@sha256:" + "0".repeat(64)),
    "moby/buildkit@sha256:" + "0".repeat(64),
  );
  for (const rejected of ["", "a b", "a\n", 42]) {
    assert.equal(parseDockerImageReference(rejected), null);
  }
});
