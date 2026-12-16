import assert from "node:assert/strict";
import test from "node:test";
import { agentContainerReference } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-field-policies.ts";
import { noDockerObjectReferences } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-references.ts";
import {
  AGENT_CONTAINER_ID,
  assertDenies,
  resolvedObjects,
  snapshot,
} from "./request-policy-test-support.ts";

/** The field policy shared by Docker routes whose fields name a container. */

const policy = agentContainerReference();
const aliasingPolicy = agentContainerReference({ keepNameAsAlias: true });
const containerOnlyPolicy = agentContainerReference({ suffix: false });

function reviewed(value: unknown, field = "Links") {
  const denial = policy.review(value, field, snapshot(), resolvedObjects());
  assert.ok(denial !== null, "the value was allowed");
  return denial;
}

test("[agent-container-reference] a name, short ID, full ID, or name with an alias is looked up as that container reference", () => {
  for (const [value, expected] of [
    ["agent-db", "agent-db"],
    ["cccccccccccc", "cccccccccccc"],
    [String(AGENT_CONTAINER_ID), String(AGENT_CONTAINER_ID)],
    ["agent-db:db", "agent-db"],
  ] as const) {
    assert.deepEqual(policy.references?.(value), {
      ...noDockerObjectReferences,
      containers: [expected],
    });
  }
});

test("[agent-container-reference] a value that is not a string is not looked up", () => {
  for (const value of [undefined, null, 42, true, {}, []]) {
    assert.deepEqual(policy.references?.(value), noDockerObjectReferences);
  }
});

test("[agent-container-reference] a malformed container reference is not looked up", () => {
  for (const value of ["", "a/b", "a\\b", "a\0b"]) {
    assert.deepEqual(policy.references?.(value), noDockerObjectReferences);
  }
});

test("[agent-container-reference] the agent's container is allowed by a name, a short ID, a full ID, and a name with an alias", () => {
  for (const value of ["agent-db", "cccccccccccc", String(AGENT_CONTAINER_ID), "agent-db:db"]) {
    assert.equal(policy.review(value, "Links", snapshot(), resolvedObjects()), null);
  }
});

test("[agent-container-reference] another agent's container is rejected with forbidden status", () => {
  for (const [value, source] of [
    ["other-db", "other-db"],
    ["other-db:db", "other-db"],
  ] as const) {
    assertDenies(reviewed(value), {
      status: "forbidden",
      reason: `Links names container "${source}", which does not belong to this agent`,
    });
  }
});

test("[agent-container-reference] a container the daemon does not know is rejected with not-found status", () => {
  assertDenies(reviewed("missing"), {
    status: "not-found",
    reason: "no such container: missing",
  });
});

test("[agent-container-reference] a malformed reference is rejected with not-found status", () => {
  for (const value of ["a/b", ""]) {
    assertDenies(reviewed(value), {
      status: "not-found",
      reason: `no such container: ${value}`,
    });
  }
});

test("[agent-container-reference] a value that is not a string is rejected with forbidden status", () => {
  assertDenies(reviewed(42), { status: "forbidden", reason: "Links must be a string" });
});

test("[agent-container-reference] forward replaces the source with the full ID and keeps a suffix", () => {
  const resolved = resolvedObjects();
  assert.equal(policy.forward?.("agent-db:db", resolved), `${AGENT_CONTAINER_ID}:db`);
  assert.equal(policy.forward?.(`${AGENT_CONTAINER_ID}:db`, resolved), `${AGENT_CONTAINER_ID}:db`);
});

test("[agent-container-reference] forward replaces a bare name with the full ID", () => {
  assert.equal(policy.forward?.("agent-db", resolvedObjects()), AGENT_CONTAINER_ID);
});

test("[agent-container-reference] a link without a suffix keeps its name as the alias when asked", () => {
  assert.equal(
    aliasingPolicy.forward?.("agent-db", resolvedObjects()),
    `${AGENT_CONTAINER_ID}:agent-db`,
  );
  assert.equal(
    aliasingPolicy.forward?.("agent-db:db", resolvedObjects()),
    `${AGENT_CONTAINER_ID}:db`,
  );
});

test("[agent-container-reference] a container-only field reviews and forwards the whole value", () => {
  assert.equal(
    containerOnlyPolicy.review("agent-db", "Container", snapshot(), resolvedObjects()),
    null,
  );
  assert.equal(containerOnlyPolicy.forward?.("agent-db", resolvedObjects()), AGENT_CONTAINER_ID);
  assert.deepEqual(containerOnlyPolicy.references?.("agent-db"), {
    ...noDockerObjectReferences,
    containers: ["agent-db"],
  });
});

test("[agent-container-reference] forward leaves an unusable value unchanged", () => {
  const resolved = resolvedObjects();
  assert.equal(policy.forward?.("missing", resolved), "missing");
  assert.equal(policy.forward?.("a/b", resolved), "a/b");
  assert.equal(policy.forward?.(42, resolved), 42);
});
