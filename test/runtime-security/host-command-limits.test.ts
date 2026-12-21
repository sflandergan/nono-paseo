import assert from "node:assert/strict";
import test from "node:test";
import { hostCommandTimeoutMs } from "../../src/runtime-security/host-command-limits.ts";

test("a host command timeout is the limit while the deadline is further away", () => {
  assert.equal(hostCommandTimeoutMs(15_000, 1_000_000, 1_000), 15_000);
});

test("a host command timeout is cut to the time left before the deadline", () => {
  assert.equal(hostCommandTimeoutMs(15_000, 5_000, 1_000), 4_000);
});

test("a host command timeout past the deadline is 1 ms", () => {
  assert.equal(hostCommandTimeoutMs(15_000, 500, 1_000), 1);
  assert.equal(hostCommandTimeoutMs(15_000, 1_000, 1_000), 1);
});
