import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  clientLabels,
  OWNER_LABEL,
  withOwnerLabel,
} from "../../../../src/runtime-security/docker-access/request-policy/owner-label.ts";
import { resolvedObjects, snapshot } from "./request-policy-test-support.ts";

/** The owner label, its client-label field policy, and the new-body owner-label rewrite. */

function reviewLabels(value: unknown): string | null {
  const denial = clientLabels.review(value, "Labels", snapshot(), resolvedObjects());
  return denial === null ? null : denial.reason;
}

test("client labels accept an absent value or a map of strings", () => {
  assert.equal(reviewLabels(undefined), null);
  assert.equal(reviewLabels(null), null);
  assert.equal(reviewLabels({ keep: "value" }), null);
  assert.equal(reviewLabels({}), null);
});

test("client labels deny a value that is not an object", () => {
  assert.equal(reviewLabels("labels"), "Labels must be an object");
  assert.equal(reviewLabels(["labels"]), "Labels must be an object");
});

test("client labels deny a label in the nono-paseo namespace", () => {
  assert.equal(
    reviewLabels({ "nono-paseo.agent": "spoof" }),
    'label "nono-paseo.agent" is reserved for nono-paseo',
  );
  assert.equal(
    reviewLabels({ "nono-paseo.other": "spoof" }),
    'label "nono-paseo.other" is reserved for nono-paseo',
  );
});

test("client labels deny a label value that is not a string", () => {
  assert.equal(reviewLabels({ keep: 1 }), "label values must be strings");
});

test("withOwnerLabel returns a new body with the owning agent's label", () => {
  const body = { Name: "agent-net", Labels: { keep: "value" } };
  const labelled = withOwnerLabel(body, agentIdFrom("agent-1"));
  assert.notEqual(labelled, body);
  assert.notEqual(labelled["Labels"], body["Labels"]);
  assert.deepEqual(labelled, {
    Name: "agent-net",
    Labels: { keep: "value", [OWNER_LABEL]: "agent-1" },
  });
  assert.deepEqual(body, { Name: "agent-net", Labels: { keep: "value" } });
});

test("withOwnerLabel replaces a client-supplied owner label in place", () => {
  const body = { Labels: { keep: "value", [OWNER_LABEL]: "spoof" } };
  const labelled = withOwnerLabel(body, agentIdFrom("agent-1"));
  assert.deepEqual(labelled["Labels"], { keep: "value", [OWNER_LABEL]: "agent-1" });
  assert.deepEqual(Object.keys(labelled["Labels"] as Record<string, unknown>), [
    "keep",
    OWNER_LABEL,
  ]);
  assert.deepEqual(body["Labels"], { keep: "value", [OWNER_LABEL]: "spoof" });
});

test("withOwnerLabel adds the owner label when the client sent none or a non-object", () => {
  assert.deepEqual(withOwnerLabel({ Name: "x" }, agentIdFrom("agent-1")), {
    Name: "x",
    Labels: { [OWNER_LABEL]: "agent-1" },
  });
  assert.deepEqual(withOwnerLabel({ Name: "x", Labels: null }, agentIdFrom("agent-1")), {
    Name: "x",
    Labels: { [OWNER_LABEL]: "agent-1" },
  });
  assert.deepEqual(withOwnerLabel({ Name: "x", Labels: [] }, agentIdFrom("agent-1")), {
    Name: "x",
    Labels: { [OWNER_LABEL]: "agent-1" },
  });
});
