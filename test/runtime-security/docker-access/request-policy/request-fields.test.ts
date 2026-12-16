import assert from "node:assert/strict";
import test from "node:test";
import {
  containerReference,
  networkReference,
} from "../../../../src/runtime-security/docker-access/docker-object-reference.ts";
import {
  listOf,
  nestedFields,
  objectKeyedBy,
  oneOf,
  text,
  unrestricted,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts";
import type { DockerFieldPolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import { noDockerObjectReferences } from "../../../../src/runtime-security/docker-access/request-policy/docker-object-references.ts";
import {
  collectFieldReferences,
  forwardFields,
  reviewFields,
} from "../../../../src/runtime-security/docker-access/request-policy/request-fields.ts";
import { AGENT_EXEC_ID, resolvedObjects, snapshot } from "./request-policy-test-support.ts";

/** Applying a route's Docker field policies to request fields. */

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
