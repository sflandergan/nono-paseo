import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../src/runtime-security/agent-id.ts";

test("a non-empty agent ID becomes the agent's identity", () => {
  assert.equal(agentIdFrom("agent-1"), "agent-1");
});

test("an empty agent ID is refused", () => {
  assert.throws(() => agentIdFrom(""), /agent ID.*empty/i);
});
