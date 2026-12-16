import assert from "node:assert/strict";
import test from "node:test";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import { dockerRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policies.ts";
import {
  AGENT_EXEC_ID,
  assertDenies,
  requestPolicyFor,
  resolvedObjects,
} from "./request-policy-test-support.ts";

/**
 * The Docker route policy registry: it constructs without an ambiguous match, its route names are
 * unique, only attach and exec start accept upgrades, and every route rejects an unknown query
 * parameter.
 */

const { decide } = requestPolicyFor(dockerRoutePolicies);

test("[registry] the route policies construct without two policies matching one request", () => {
  assert.doesNotThrow(() => createDockerRequestPolicy(dockerRoutePolicies));
});

test("[registry] every route name is unique", () => {
  const names = dockerRoutePolicies.map((policy) => policy.route.name);
  const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  assert.deepEqual(duplicates, []);
});

test("[registry] only container-attach and exec-start accept an upgrade", () => {
  const upgradePolicies = dockerRoutePolicies.filter((policy) => policy.upgrade === true);
  assert.deepEqual(
    upgradePolicies.map((policy) => policy.route.name),
    ["container-attach", "exec-start"],
  );
});

test("[registry] upgrade routes neither filter nor record their reply", () => {
  const upgradePolicies = dockerRoutePolicies.filter((policy) => policy.upgrade === true);
  for (const policy of upgradePolicies) {
    assert.equal(policy.daemonResponse?.body, undefined);
    assert.equal(policy.daemonResponse?.changes, undefined);
  }
});

test("[registry] every route rejects a query parameter it does not list", () => {
  for (const policy of dockerRoutePolicies) {
    assertDenies(
      decide(
        {
          method: policy.route.methods[0],
          path: concretePathFor(policy.route.path),
          query: "nono-paseo-unknown=1",
        },
        resolvedObjects(),
      ),
      {
        status: "forbidden",
        reason: 'unknown parameter "nono-paseo-unknown" is not allowed',
      },
      policy.route.name,
    );
  }
});

/** Replaces every route path placeholder with a concrete agent object name. */
function concretePathFor(path: string): string {
  return path
    .replaceAll("{container}", "agent-db")
    .replaceAll("{network}", "agent-net")
    .replaceAll("{volume}", "agent-data")
    .replaceAll("{exec}", String(AGENT_EXEC_ID))
    .replaceAll("{image...}", "alpine");
}
