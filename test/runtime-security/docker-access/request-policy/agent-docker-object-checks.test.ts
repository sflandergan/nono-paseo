import assert from "node:assert/strict";
import test from "node:test";
import {
  containerReference,
  networkReference,
} from "../../../../src/runtime-security/docker-access/docker-object-reference.ts";
import {
  denyUnlessAgentContainer,
  denyUnlessAgentNetwork,
  denyUnlessAgentOrSharedNetwork,
  denyUnlessAgentVolume,
  denyUnlessExecInAgentContainer,
} from "../../../../src/runtime-security/docker-access/request-policy/agent-docker-object-checks.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_EXEC_ID,
  OTHER_EXEC_ID,
  UNKNOWN_EXEC_ID,
  resolvedObjects,
  snapshot,
} from "./request-policy-test-support.ts";

/** The object-ownership checks a route policy's `decide` runs against the agent's objects. */

function container(name: string) {
  const reference = containerReference(name);
  assert.ok(reference !== null);
  return reference;
}

function network(name: string) {
  const reference = networkReference(name);
  assert.ok(reference !== null);
  return reference;
}

test("a container belonging to the agent is allowed", () => {
  assert.equal(
    denyUnlessAgentContainer(container("agent-db"), snapshot(), resolvedObjects()),
    null,
  );
  assert.equal(
    denyUnlessAgentContainer(container(String(AGENT_CONTAINER_ID)), snapshot(), resolvedObjects()),
    null,
  );
});

test("a container belonging to another agent is denied", () => {
  const denial = denyUnlessAgentContainer(container("other-db"), snapshot(), resolvedObjects());
  assert.deepEqual(denial, {
    decision: "deny",
    status: "forbidden",
    reason: 'container "other-db" does not belong to this agent',
  });
});

test("a container the daemon does not know is denied as not the agent's", () => {
  const denial = denyUnlessAgentContainer(container("missing"), snapshot(), resolvedObjects());
  assert.deepEqual(denial, {
    decision: "deny",
    status: "forbidden",
    reason: 'container "missing" does not belong to this agent',
  });
});

test("a network belonging to the agent is allowed", () => {
  assert.equal(denyUnlessAgentNetwork(network("agent-net"), snapshot(), resolvedObjects()), null);
});

test("a network belonging to another agent is denied", () => {
  const denial = denyUnlessAgentNetwork(network("other-net"), snapshot(), resolvedObjects());
  assert.deepEqual(denial, {
    decision: "deny",
    status: "forbidden",
    reason: 'network "other-net" does not belong to this agent',
  });
});

test("the agent's network, bridge, and none are allowed by the shared-network check", () => {
  assert.equal(
    denyUnlessAgentOrSharedNetwork(network("bridge"), snapshot(), resolvedObjects()),
    null,
  );
  assert.equal(
    denyUnlessAgentOrSharedNetwork(network("none"), snapshot(), resolvedObjects()),
    null,
  );
  assert.equal(
    denyUnlessAgentOrSharedNetwork(network("agent-net"), snapshot(), resolvedObjects()),
    null,
  );
});

test("the host network and another agent's network are rejected with forbidden status by the shared-network check", () => {
  assert.deepEqual(denyUnlessAgentOrSharedNetwork(network("host"), snapshot(), resolvedObjects()), {
    decision: "deny",
    status: "forbidden",
    reason: 'network "host" does not belong to this agent',
  });
  assert.deepEqual(
    denyUnlessAgentOrSharedNetwork(network("other-net"), snapshot(), resolvedObjects()),
    {
      decision: "deny",
      status: "forbidden",
      reason: 'network "other-net" does not belong to this agent',
    },
  );
});

test("the shared networks are not accepted by the strict network check", () => {
  assert.deepEqual(denyUnlessAgentNetwork(network("bridge"), snapshot(), resolvedObjects()), {
    decision: "deny",
    status: "forbidden",
    reason: 'network "bridge" does not belong to this agent',
  });
});

test("a volume belonging to the agent is allowed and any other volume is denied", () => {
  assert.equal(denyUnlessAgentVolume("agent-data", snapshot()), null);
  assert.deepEqual(denyUnlessAgentVolume("other-data", snapshot()), {
    decision: "deny",
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
  assert.deepEqual(denyUnlessAgentVolume("not a volume name", snapshot()), {
    decision: "deny",
    status: "forbidden",
    reason: 'volume "not a volume name" does not belong to this agent',
  });
});

test("an exec instance running in the agent's container is allowed", () => {
  assert.equal(denyUnlessExecInAgentContainer(AGENT_EXEC_ID, snapshot(), resolvedObjects()), null);
});

test("an exec instance running in another agent's container is denied", () => {
  const denial = denyUnlessExecInAgentContainer(OTHER_EXEC_ID, snapshot(), resolvedObjects());
  assert.deepEqual(denial, {
    decision: "deny",
    status: "forbidden",
    reason: `exec instance ${OTHER_EXEC_ID} runs in a container that does not belong to this agent`,
  });
});

test("an exec instance the daemon does not know is rejected with not-found status", () => {
  const denial = denyUnlessExecInAgentContainer(UNKNOWN_EXEC_ID, snapshot(), resolvedObjects());
  assert.deepEqual(denial, {
    decision: "deny",
    status: "not-found",
    reason: `no such exec instance: ${UNKNOWN_EXEC_ID}`,
  });
});
