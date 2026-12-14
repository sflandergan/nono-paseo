import assert from "node:assert/strict";
import test from "node:test";
import {
  containerReference,
  networkReference,
} from "../../../../src/runtime-security/docker-access/docker-object-reference.ts";
import type { DockerFieldPolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import {
  collectFieldReferences,
  forwardFields,
  listOf,
  mustBeEmpty,
  nestedFields,
  objectKeyedBy,
  oneOf,
  reviewFields,
  text,
  unrestricted,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policies.ts";
import type { DockerFieldPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import { noDockerObjectReferences } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-references.ts";
import { AGENT_EXEC_ID, resolvedObjects, snapshot } from "./request-policy-test-support.ts";

/** The Docker field policy combinators and the walks over request fields. */

function review(policy: DockerFieldPolicy, value: unknown, field = "Field"): string | null {
  const denial = policy.review(value, field, snapshot(), resolvedObjects());
  return denial === null ? null : denial.reason;
}

function forwarded(policy: DockerFieldPolicy, value: unknown): unknown {
  assert.notEqual(policy.forward, undefined);
  return policy.forward?.(value, resolvedObjects());
}

test("unrestricted accepts any value", () => {
  assert.equal(review(unrestricted, { anything: [1, true] }), null);
  assert.equal(review(unrestricted, undefined), null);
});

test("mustBeEmpty accepts absent and the Docker client's empty defaults", () => {
  for (const value of [undefined, null, false, "", [], {}]) {
    assert.equal(review(mustBeEmpty, value), null);
  }
});

test("mustBeEmpty denies a value that is not empty", () => {
  assert.equal(review(mustBeEmpty, "value"), "Field must be empty for sandboxed agents");
  assert.equal(review(mustBeEmpty, 0), "Field must be empty for sandboxed agents");
  assert.equal(review(mustBeEmpty, [1]), "Field must be empty for sandboxed agents");
});

test("text accepts an absent value or a string and denies another type", () => {
  assert.equal(review(text, undefined), null);
  assert.equal(review(text, "value"), null);
  assert.equal(review(text, 1), "Field must be a string");
  assert.equal(review(text, false), "Field must be a string");
});

test("oneOf accepts only the listed strings", () => {
  const policy = oneOf(["a", "b"]);
  assert.equal(review(policy, undefined), null);
  assert.equal(review(policy, "b"), null);
  assert.equal(review(policy, "c"), 'Field must be one of "a", "b"');
  assert.equal(review(policy, 1), 'Field must be one of "a", "b"');
});

test("nestedFields accepts an absent value or an object", () => {
  const policy = nestedFields({ Name: text });
  assert.equal(review(policy, undefined), null);
  assert.equal(review(policy, {}), null);
  assert.equal(review(policy, "value"), "Field must be an object");
});

test("nestedFields reviews its own fields and denies an unreviewed one by its reviewed spelling", () => {
  const policy = nestedFields({ Name: text });
  assert.equal(review(policy, { Name: "value" }), null);
  assert.equal(
    review(policy, { name: "value" }),
    'Field field "name" has the wrong case; the Docker API field is "Name"',
  );
  assert.equal(review(policy, { Other: 1 }), 'unreviewed field "Other" in Field is not allowed');
});

test("nestedFields forwards a new object and leaves its input unchanged", () => {
  const policy = nestedFields({
    Value: { review: () => null, forward: (value) => `${String(value)}!` },
  });
  const input = { Value: "x" };
  const output = forwarded(policy, input) as Record<string, unknown>;
  assert.notEqual(output, input);
  assert.deepEqual({ ...output }, { Value: "x!" });
  assert.deepEqual(input, { Value: "x" });
});

test("listOf accepts an absent value or a list", () => {
  const policy = listOf(text);
  assert.equal(review(policy, undefined), null);
  assert.equal(review(policy, []), null);
  assert.equal(review(policy, ["a"]), null);
  assert.equal(review(policy, "value"), "Field must be a list");
});

test("listOf reviews every entry and denies the first failing one", () => {
  const policy = listOf(oneOf(["a"]));
  assert.equal(review(policy, ["a", "b"]), 'Field must be one of "a"');
});

test("listOf forwards every entry into a new list", () => {
  const policy = listOf({ review: () => null, forward: (value) => `${String(value)}!` });
  const input = ["a", "b"];
  const output = policy.forward?.(input, resolvedObjects()) as unknown[];
  assert.notEqual(output, input);
  assert.deepEqual(output, ["a!", "b!"]);
  assert.deepEqual(input, ["a", "b"]);
});

test("objectKeyedBy reviews every key and value", () => {
  const policy = objectKeyedBy(oneOf(["key"]), text);
  assert.equal(review(policy, undefined), null);
  assert.equal(review(policy, { key: "value" }), null);
  assert.equal(review(policy, { other: "value" }), 'Field must be one of "key"');
  assert.equal(review(policy, { key: 1 }), "key must be a string");
  assert.equal(review(policy, "value"), "Field must be an object");
});

test("objectKeyedBy forwards keys and values into a map created without a prototype", () => {
  const policy = objectKeyedBy(
    { review: () => null, forward: (value) => `${String(value)}-key` },
    { review: () => null, forward: (value) => `${String(value)}-value` },
  );
  const input = { a: "x" };
  const output = policy.forward?.(input, resolvedObjects()) as Record<string, unknown>;
  assert.notEqual(output, input);
  assert.equal(Object.getPrototypeOf(output), null);
  assert.deepEqual({ ...output }, { "a-key": "x-value" });
  assert.deepEqual(input, { a: "x" });
});

test("collectFieldReferences gathers references from plain, nested, list, and keyed fields", () => {
  const container = containerReference("agent-db");
  const network = networkReference("agent-net");
  assert.ok(container !== null);
  assert.ok(network !== null);
  const fields: DockerFieldPolicies = {
    Container: {
      review: () => null,
      references: () => ({ ...noDockerObjectReferences, containers: [container] }),
    },
    Nested: nestedFields({
      Network: {
        review: () => null,
        references: () => ({ ...noDockerObjectReferences, networks: [network] }),
      },
    }),
    List: listOf({
      review: () => null,
      references: () => ({ ...noDockerObjectReferences, execInstances: [AGENT_EXEC_ID] }),
    }),
    Keyed: objectKeyedBy(unrestricted, {
      review: () => null,
      references: () => ({ ...noDockerObjectReferences, containers: [container] }),
    }),
  };
  const references = collectFieldReferences(fields, {
    Container: "agent-db",
    Nested: { Network: "agent-net" },
    List: ["a", "b"],
    Keyed: { one: "a", two: "b" },
  });
  assert.deepEqual(references.containers, [container, container, container]);
  assert.deepEqual(references.networks, [network]);
  assert.deepEqual(references.execInstances, [AGENT_EXEC_ID, AGENT_EXEC_ID]);
  assert.deepEqual(references.volumeNames, []);
});

test("collectFieldReferences tolerates a field value with the wrong shape", () => {
  const fields: DockerFieldPolicies = { Nested: nestedFields({ Name: text }) };
  assert.deepEqual(
    collectFieldReferences(fields, { Nested: "not-an-object" }),
    noDockerObjectReferences,
  );
});

test("reviewFields denies an unreviewed body field with its label", () => {
  assert.equal(
    reviewFields({ Name: text }, { Other: 1 }, "network create", snapshot(), resolvedObjects())
      ?.reason,
    'unreviewed field "Other" in network create is not allowed',
  );
});

test("reviewFields names the reviewed spelling of a field that differs only by case", () => {
  assert.equal(
    reviewFields({ Name: text }, { name: "value" }, "network create", snapshot(), resolvedObjects())
      ?.reason,
    'network create field "name" has the wrong case; the Docker API field is "Name"',
  );
});

test("reviewFields denies an unreviewed query parameter", () => {
  assert.equal(
    reviewFields(
      { listed: unrestricted },
      new URLSearchParams("other=1"),
      "query",
      snapshot(),
      resolvedObjects(),
    )?.reason,
    'unreviewed parameter "other" is not allowed',
  );
});

test("reviewFields reviews every value of a repeated query parameter", () => {
  const denial = reviewFields(
    { tag: oneOf(["a"]) },
    new URLSearchParams("tag=a&tag=b"),
    "query",
    snapshot(),
    resolvedObjects(),
  );
  assert.equal(denial?.reason, 'tag must be one of "a"');
});

test("reviewFields passes each query value to its field policy as a string", () => {
  const values: unknown[] = [];
  const fields: DockerFieldPolicies = {
    tag: {
      review: (value) => {
        values.push(value);
        return null;
      },
    },
  };
  reviewFields(fields, new URLSearchParams("tag=a&tag=b"), "query", snapshot(), resolvedObjects());
  assert.deepEqual(values, ["a", "b"]);
});

test("forwardFields returns new body values and leaves its input unchanged", () => {
  const fields: DockerFieldPolicies = {
    Value: { review: () => null, forward: (value) => `${String(value)}!` },
    Kept: { review: () => null },
  };
  const input = { Value: "x", Kept: "same" };
  const output = forwardFields(fields, input, resolvedObjects());
  assert.notEqual(output, input);
  assert.deepEqual({ ...output }, { Value: "x!", Kept: "same" });
  assert.deepEqual(input, { Value: "x", Kept: "same" });
});

test("forwardFields keeps client keys such as __proto__ as plain data", () => {
  const fields: DockerFieldPolicies = {
    Map: objectKeyedBy(unrestricted, unrestricted),
  };
  const input = JSON.parse('{"Map":{"__proto__":{"polluted":true}}}') as Record<string, unknown>;
  const output = forwardFields(fields, input, resolvedObjects());
  const map = output["Map"] as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(output), null);
  assert.equal(Object.getPrototypeOf(map), null);
  assert.equal(Object.hasOwn(map, "__proto__"), true);
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
});

test("forwardFields forwards every repeated query parameter separately in order", () => {
  const fields: DockerFieldPolicies = {
    names: { review: () => null, forward: (value) => `${String(value)}!` },
  };
  const output = forwardFields(fields, new URLSearchParams("names=a&names=b"), resolvedObjects());
  assert.equal(output.toString(), "names=a%21&names=b%21");
});
