import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import { dockerRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policies.ts";

/**
 * The Docker route policy registry: it constructs without an ambiguous match, its route names are
 * unique, and every route name prefixes at least two test titles in this directory.
 */

const TEST_DIRECTORY = fileURLToPath(new URL(".", import.meta.url));
const STATIC_TITLE_PREFIX = /test\(\s*["'`]\[([a-z0-9-]+)\]/g;
const TABLE_DRIVEN_TITLE = /test\(\s*`\[\$\{route\.name\}\]/g;
const TABLE_ROUTE_NAME = /\bname: "([a-z0-9-]+)"/g;

test("[registry] the route policies construct without two policies matching one request", () => {
  assert.doesNotThrow(() => createDockerRequestPolicy(dockerRoutePolicies));
});

test("[registry] every route name is unique", () => {
  const names = dockerRoutePolicies.map((policy) => policy.route.name);
  const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
  assert.deepEqual(duplicates, []);
});

test("[registry] only container-attach and exec-start accept an upgrade, and neither reshapes its reply", () => {
  const upgradePolicies = dockerRoutePolicies.filter((policy) => policy.upgrade === true);
  assert.deepEqual(
    upgradePolicies.map((policy) => policy.route.name),
    ["container-attach", "exec-start"],
  );
  for (const policy of upgradePolicies) {
    assert.equal(policy.daemonResponse?.body, undefined);
    assert.equal(policy.daemonResponse?.changes, undefined);
  }
});

test("[registry] every route name prefixes at least two test titles", () => {
  const counts = testTitlePrefixCounts();
  const undertested = dockerRoutePolicies
    .map((policy) => policy.route.name)
    .filter((name) => (counts.get(name) ?? 0) < 2);
  assert.deepEqual(undertested, []);
});

/**
 * Counts `[name]` title prefixes in the request-policy tests. A title built from a route table
 * (`[${route.name}]`) counts for every name that table lists, so a table-driven route needs no
 * repeated literal title.
 */
function testTitlePrefixCounts(): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const file of readdirSync(TEST_DIRECTORY)) {
    if (!file.endsWith(".test.ts")) continue;
    const source = readFileSync(join(TEST_DIRECTORY, file), "utf8");
    for (const match of source.matchAll(STATIC_TITLE_PREFIX)) increment(counts, match[1] ?? "");
    const tableDrivenTitles = [...source.matchAll(TABLE_DRIVEN_TITLE)].length;
    if (tableDrivenTitles === 0) continue;
    for (const match of source.matchAll(TABLE_ROUTE_NAME)) {
      increment(counts, match[1] ?? "", tableDrivenTitles);
    }
  }
  return counts;
}

function increment(counts: Map<string, number>, name: string, amount = 1): void {
  if (name !== "") counts.set(name, (counts.get(name) ?? 0) + amount);
}
