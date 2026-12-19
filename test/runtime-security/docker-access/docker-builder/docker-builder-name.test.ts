import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";

test("the Docker builder of agent-1 is named after the agent's path key", () => {
  const agentId = agentIdFrom("agent-1");
  assert.equal(dockerBuilderNameFor(agentId), `nono-paseo-${agentPathKeyFor(agentId)}-builder`);
  assert.match(dockerBuilderNameFor(agentId), /^nono-paseo-[0-9a-f]{16}-builder$/);
});
