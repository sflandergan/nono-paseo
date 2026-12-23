import assert from "node:assert/strict";
import test from "node:test";
import {
  isConflict,
  isCreated,
  isNotFound,
  isOk,
} from "../../../src/runtime-security/docker-access/docker-daemon-answer.ts";
import type { DockerDaemonAnswer } from "../../../src/runtime-security/docker-access/docker-daemon-client.ts";

/** Named outcomes of Docker daemon answers. */

const CHECKS = [
  [isOk, 200],
  [isCreated, 201],
  [isNotFound, 404],
  [isConflict, 409],
] as const;

function answered(status: number): DockerDaemonAnswer {
  return { reachable: true, status, headers: {}, json: null };
}

test("each named outcome recognises only its own HTTP status", () => {
  for (const [check, expected] of CHECKS) {
    for (const [, status] of CHECKS) {
      assert.equal(check(answered(status)), status === expected, `${check.name} ${status}`);
    }
  }
});

test("a daemon that did not answer has none of the named outcomes", () => {
  for (const [check] of CHECKS) {
    assert.equal(check({ reachable: false, reason: "refused" }), false, check.name);
  }
});
