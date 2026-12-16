import assert from "node:assert/strict";
import test from "node:test";
import {
  listOf,
  mustBeEmpty,
  nestedFields,
  objectKeyedBy,
  oneOf,
  text,
  unrestricted,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts";
import type { DockerFieldPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import { resolvedObjects, snapshot } from "./request-policy-test-support.ts";

/** The Docker field policy expressions. */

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

test("nestedFields rejects unknown fields and fields that differ only by case, naming the Docker API spelling", () => {
  const policy = nestedFields({ Name: text });
  assert.equal(review(policy, { Name: "value" }), null);
  assert.equal(
    review(policy, { name: "value" }),
    'Field field "name" has the wrong case; the Docker API field is "Name"',
  );
  assert.equal(review(policy, { Other: 1 }), 'unknown field "Other" in Field is not allowed');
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
