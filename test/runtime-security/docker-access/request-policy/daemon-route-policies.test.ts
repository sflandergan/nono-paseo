import assert from "node:assert/strict";
import test from "node:test";
import { daemonRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/daemon-route-policies.ts";
import {
  assertAllowsForwarding,
  assertDenies,
  requestPolicyFor,
  resolvedObjects,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The daemon route policies, proved through the Docker request policy pipeline. */

const { decide, read, replyBody, routePolicy } = requestPolicyFor(daemonRoutePolicies);

function eventQuery(requestQuery: string, filters: unknown): string {
  const query = new URLSearchParams(requestQuery);
  query.set("filters", JSON.stringify(filters));
  return query.toString();
}

test("[ping] GET and HEAD are allowed at the reviewed version", () => {
  for (const method of ["GET", "HEAD"]) {
    assertAllowsForwarding(decide({ method, path: "/_ping" }), { path: "/v1.56/_ping" });
  }
});

test("[ping] the reply caps a newer daemon's API version and advertises the legacy builder", () => {
  const headers = routePolicy("ping").daemonResponse?.headers;
  assert.ok(headers !== undefined);
  const daemonApiVersion = testApiVersion("1.57");
  const forwarded = headers(
    { "content-type": "text/plain", "api-version": "1.57", "builder-version": "2" },
    {
      request: read({ path: "/_ping", daemonApiVersion }),
      dockerObjects: resolvedObjects(),
      daemonApiVersion,
      reservedVolumeNames: [],
    },
  );
  assert.equal(forwarded["api-version"], "1.56");
  assert.equal(forwarded["builder-version"], "1");
  assert.equal(forwarded["content-type"], "text/plain");
});

test("[ping] the reply advertises an older daemon's API version", () => {
  const headers = routePolicy("ping").daemonResponse?.headers;
  assert.ok(headers !== undefined);
  const daemonApiVersion = testApiVersion("1.47");
  const forwarded = headers(
    {},
    {
      request: read({ path: "/_ping", daemonApiVersion }),
      dockerObjects: resolvedObjects(),
      daemonApiVersion,
      reservedVolumeNames: [],
    },
  );
  assert.equal(forwarded["api-version"], "1.47");
});

test("[ping] a query parameter is denied", () => {
  assertDenies(decide({ path: "/_ping", query: "x=1" }), {
    status: "forbidden",
    reason: 'unknown parameter "x" is not allowed',
  });
});

test("[version] a daemon read is allowed at the reviewed version", () => {
  assertAllowsForwarding(decide({ path: "/version" }), { path: "/v1.56/version" });
});

test("[version] a newer daemon's version reply is capped without changing the daemon's reply", () => {
  const daemonApiVersion = testApiVersion("1.57");
  const daemonBody = { ApiVersion: "1.57", Version: "29.0" };
  const capped = replyBody(
    "version",
    daemonBody,
    read({ path: "/version", daemonApiVersion }),
    daemonApiVersion,
  );
  assert.deepEqual(capped, { ApiVersion: "1.56", Version: "29.0" });
  assert.deepEqual(daemonBody, { ApiVersion: "1.57", Version: "29.0" });
});

test("[version] an older daemon's version reply keeps its version", () => {
  const daemonApiVersion = testApiVersion("1.47");
  const capped = replyBody(
    "version",
    { ApiVersion: "1.47" },
    read({ path: "/version", daemonApiVersion }),
    daemonApiVersion,
  );
  assert.deepEqual(capped, { ApiVersion: "1.47" });
});

test("[version] a version reply that is not an object is unchanged", () => {
  const daemonApiVersion = testApiVersion("1.57");
  const unchanged = replyBody(
    "version",
    "pong",
    read({ path: "/version", daemonApiVersion }),
    daemonApiVersion,
  );
  assert.equal(unchanged, "pong");
});

test("[version] a query parameter is denied", () => {
  assertDenies(decide({ path: "/version", query: "x=1" }), {
    status: "forbidden",
    reason: 'unknown parameter "x" is not allowed',
  });
});

test("[info] a daemon read is allowed at the reviewed version", () => {
  assertAllowsForwarding(decide({ path: "/info" }), { path: "/v1.56/info" });
});

test("[info] a query parameter is denied", () => {
  assertDenies(decide({ path: "/info", query: "x=1" }), {
    status: "forbidden",
    reason: 'unknown parameter "x" is not allowed',
  });
});

test("[events] no filters forwards only the owner label filter", () => {
  assertAllowsForwarding(decide({ path: "/events" }), {
    path: "/v1.56/events",
    query: eventQuery("", { label: { "nono-paseo.agent=agent-1": true } }),
  });
});

test("[events] an empty filters value forwards only the owner label filter", () => {
  assertAllowsForwarding(decide({ path: "/events", query: "filters=" }), {
    path: "/v1.56/events",
    query: eventQuery("filters=", { label: { "nono-paseo.agent=agent-1": true } }),
  });
});

test("[events] a list label filter merges with the owner label", () => {
  const clientFilters = { type: ["container"], label: ["role=db"] };
  assertAllowsForwarding(decide({ path: "/events", query: eventQuery("", clientFilters) }), {
    path: "/v1.56/events",
    query: eventQuery("", {
      type: ["container"],
      label: { "role=db": true, "nono-paseo.agent=agent-1": true },
    }),
  });
});

test("[events] a map label filter merges with the owner label", () => {
  const clientFilters = { label: { "role=db": true } };
  assertAllowsForwarding(decide({ path: "/events", query: eventQuery("", clientFilters) }), {
    path: "/v1.56/events",
    query: eventQuery("", { label: { "role=db": true, "nono-paseo.agent=agent-1": true } }),
  });
});

test("[events] since and until are forwarded with the owner label filter", () => {
  const requestQuery = "since=10&until=20";
  assertAllowsForwarding(decide({ path: "/events", query: requestQuery }), {
    path: "/v1.56/events",
    query: eventQuery(requestQuery, { label: { "nono-paseo.agent=agent-1": true } }),
  });
});

test("[events] filters that are not a JSON object are denied malformed", () => {
  assertDenies(decide({ path: "/events", query: eventQuery("", []) }), {
    status: "malformed",
    reason: "events filters must be a JSON object",
  });
});

test("[events] an invalid label value is denied malformed", () => {
  for (const label of ["role=db", ["role=db", 1]]) {
    assertDenies(decide({ path: "/events", query: eventQuery("", { label }) }), {
      status: "malformed",
      reason: "events label filter must be a list or a map of labels",
    });
  }
});

test("[events] non-JSON filters are denied malformed", () => {
  assertDenies(decide({ path: "/events", query: "filters=not-json" }), {
    status: "malformed",
    reason: "events filters must be a JSON object",
  });
});

test("[events] an unknown parameter is denied", () => {
  assertDenies(decide({ path: "/events", query: "x=1" }), {
    status: "forbidden",
    reason: 'unknown parameter "x" is not allowed',
  });
});
