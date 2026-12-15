import assert from "node:assert/strict";
import test from "node:test";
import {
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import type {
  AgentDockerObjectChange,
  DaemonResponseContext,
  DockerRequest,
  DockerRoutePolicy,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import { volumeRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/volume-route-policies.ts";
import { parseVolumeName } from "../../../../src/runtime-security/docker-access/volume-name.ts";
import {
  AGENT_VOLUME_NAME,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The volume route policies, proved through the Docker request policy pipeline. */

const policy = createDockerRequestPolicy(volumeRoutePolicies);

interface RequestOptions {
  readonly method?: string;
  readonly path: string;
  readonly query?: string;
  readonly bodyText?: string | null;
}

function parse(request: RequestOptions): DockerRequest {
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) assert.fail(JSON.stringify(matched));
  const dockerRequest = policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
    daemonApiVersion: testApiVersion("1.56"),
  });
  if (isDeny(dockerRequest)) assert.fail(JSON.stringify(dockerRequest));
  return dockerRequest;
}

function decide(
  request: RequestOptions,
  resolved: ResolvedDockerObjects = resolvedObjects(),
): DockerPolicyDecision {
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) return matched;
  const dockerRequest = policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
    daemonApiVersion: testApiVersion("1.56"),
  });
  return isDeny(dockerRequest)
    ? dockerRequest
    : policy.judgeDockerRequest(dockerRequest, snapshot(), resolved);
}

function routePolicy(name: string): DockerRoutePolicy {
  const found = volumeRoutePolicies.find((entry) => entry.route.name === name);
  assert.ok(found !== undefined, `missing route policy ${name}`);
  return found;
}

function responseContext(
  request: DockerRequest,
  resolved: ResolvedDockerObjects = resolvedObjects(),
): DaemonResponseContext {
  return {
    request,
    dockerObjects: resolved,
    daemonApiVersion: testApiVersion("1.56"),
    reservedVolumeNames: [],
  };
}

function body(name: string, daemonBody: unknown, request: DockerRequest): unknown {
  const handler = routePolicy(name).daemonResponse?.body;
  assert.ok(handler !== undefined);
  return handler(daemonBody, snapshot(), responseContext(request));
}

function changes(
  name: string,
  daemonBody: unknown,
  request: DockerRequest,
): readonly AgentDockerObjectChange[] {
  const handler = routePolicy(name).daemonResponse?.changes;
  assert.ok(handler !== undefined);
  return handler(daemonBody, responseContext(request));
}

function forwardedQuery(query: string): string {
  return new URLSearchParams(query).toString();
}

test("[volume-create] a name the daemon already knows that another agent owns is refused", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"Name":"other-data","Driver":"local"}',
    }),
    { status: "forbidden", reason: 'volume "other-data" already exists' },
  );
});

test("[volume-create] a name the daemon knows that no agent recorded is refused", () => {
  const hostVolume = parseVolumeName("host-data");
  assert.ok(hostVolume !== null);
  assertDenies(
    decide(
      {
        method: "POST",
        path: "/volumes/create",
        bodyText: '{"Name":"host-data","Driver":"local"}',
      },
      resolvedObjects({ existingVolumes: [AGENT_VOLUME_NAME, hostVolume] }),
    ),
    { status: "forbidden", reason: 'volume "host-data" already exists' },
  );
});

test("[volume-create] the agent's own existing volume is allowed", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"Name":"agent-data","Driver":"local"}',
    }),
    {
      path: "/v1.56/volumes/create",
      body: {
        Name: "agent-data",
        Driver: "local",
        Labels: { "nono-paseo.agent": "agent-1" },
      },
    },
  );
});

test("[volume-create] a name with the reserved generated prefix is refused", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"Name":"nono-paseo-0123456789abcdef-anon-1"}',
    }),
    {
      status: "forbidden",
      reason:
        'volume name "nono-paseo-0123456789abcdef-anon-1" uses the reserved prefix "nono-paseo-"',
    },
  );
});

test("[volume-create] an ordinary unused name is still allowed", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"Name":"new-data","Driver":"local"}',
    }),
    {
      path: "/v1.56/volumes/create",
      query: "",
      body: {
        Name: "new-data",
        Driver: "local",
        Labels: { "nono-paseo.agent": "agent-1" },
      },
    },
  );
});

test("[volume-create] an absent Name is allowed", () => {
  assertAllowsForwarding(
    decide({ method: "POST", path: "/volumes/create", bodyText: '{"Driver":"local"}' }),
    {
      path: "/v1.56/volumes/create",
      body: { Driver: "local", Labels: { "nono-paseo.agent": "agent-1" } },
    },
  );
});

test("[volume-create] a non-string Name is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/volumes/create", bodyText: '{"Name":42}' }), {
    status: "forbidden",
    reason: "Name must be a string",
  });
});

test("[volume-create] an invalid Name is denied malformed", () => {
  assertDenies(decide({ method: "POST", path: "/volumes/create", bodyText: '{"Name":"a/b"}' }), {
    status: "malformed",
    reason: 'volume name "a/b" is not valid',
  });
});

test("[volume-create] an unsupported driver is denied forbidden", () => {
  assertDenies(
    decide({ method: "POST", path: "/volumes/create", bodyText: '{"Driver":"overlay"}' }),
    { status: "forbidden", reason: 'Driver must be one of "", "local"' },
  );
});

test("[volume-create] driver options are denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"DriverOpts":{"device":"/etc"}}',
    }),
    { status: "forbidden", reason: "DriverOpts must be empty for sandboxed agents" },
  );
});

test("[volume-create] a reserved label is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"Labels":{"nono-paseo.agent":"spoofed"}}',
    }),
    { status: "forbidden", reason: 'label "nono-paseo.agent" is reserved for nono-paseo' },
  );
});

test("[volume-create] a cluster volume spec is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/volumes/create",
      bodyText: '{"ClusterVolumeSpec":{"AccessibilityRequirements":{}}}',
    }),
    { status: "forbidden", reason: "ClusterVolumeSpec must be empty for sandboxed agents" },
  );
});

test("[volume-create] an unreviewed field is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/volumes/create", bodyText: '{"Mode":"rw"}' }), {
    status: "forbidden",
    reason: 'unreviewed field "Mode" in volume-create is not allowed',
  });
});

test("[volume-create] a query parameter is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/volumes/create", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[volume-create] the reply Name becomes a created change", () => {
  const request = parse({
    method: "POST",
    path: "/volumes/create",
    bodyText: '{"Name":"new-data"}',
  });
  assert.deepEqual(changes("volume-create", { Name: "agent-data" }, request), [
    { change: "created", object: { kind: "volume", name: AGENT_VOLUME_NAME } },
  ]);
});

test("[volume-create] a reply without a usable Name changes nothing", () => {
  const request = parse({
    method: "POST",
    path: "/volumes/create",
    bodyText: '{"Name":"new-data"}',
  });
  for (const daemonBody of [{}, { Name: "not a name" }, { Name: 42 }, "created", null]) {
    assert.deepEqual(changes("volume-create", daemonBody, request), []);
  }
});

test("[volume-list] keeps only the agent's volumes", () => {
  const request = parse({ path: "/volumes" });
  const rows = [
    { Name: "agent-data", Driver: "local" },
    { Name: "other-data", Driver: "local" },
  ];
  assert.deepEqual(body("volume-list", { Volumes: rows, Warnings: [] }, request), {
    Volumes: [{ Name: "agent-data", Driver: "local" }],
    Warnings: [],
  });
});

test("[volume-list] leaves a non-matching body shape unchanged", () => {
  const request = parse({ path: "/volumes" });
  for (const daemonBody of ["pong", { Volumes: "not a list" }, null]) {
    assert.deepEqual(body("volume-list", daemonBody, request), daemonBody);
  }
});

test("[volume-list] filters are forwarded", () => {
  const query = "filters={}";
  assertAllowsForwarding(decide({ path: "/volumes", query }), {
    path: "/v1.56/volumes",
    query: forwardedQuery(query),
  });
});

test("[volume-list] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ path: "/volumes", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[volume-inspect] the agent's volume is allowed", () => {
  assertAllowsForwarding(decide({ path: "/volumes/agent-data" }), {
    path: "/v1.56/volumes/agent-data",
  });
});

test("[volume-inspect] another agent's volume is denied forbidden", () => {
  assertDenies(decide({ path: "/volumes/other-data" }), {
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
});

test("[volume-inspect] a volume the daemon has never recorded is denied forbidden", () => {
  assertDenies(decide({ path: "/volumes/missing-data" }), {
    status: "forbidden",
    reason: 'volume "missing-data" does not belong to this agent',
  });
});

test("[volume-inspect] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ path: "/volumes/agent-data", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[volume-remove] the agent's volume is removed with force forwarded", () => {
  const query = "force=1";
  assertAllowsForwarding(decide({ method: "DELETE", path: "/volumes/agent-data", query }), {
    path: "/v1.56/volumes/agent-data",
    query: forwardedQuery(query),
  });
});

test("[volume-remove] another agent's volume is denied forbidden", () => {
  assertDenies(decide({ method: "DELETE", path: "/volumes/other-data" }), {
    status: "forbidden",
    reason: 'volume "other-data" does not belong to this agent',
  });
});

test("[volume-remove] the removal is a removed change", () => {
  const request = parse({ method: "DELETE", path: "/volumes/agent-data" });
  assert.deepEqual(changes("volume-remove", {}, request), [
    { change: "removed", object: { kind: "volume", name: AGENT_VOLUME_NAME } },
  ]);
});

test("[volume-remove] a path that is not a volume name changes nothing", () => {
  const request = parse({ method: "DELETE", path: "/volumes/not%20a%20name" });
  assert.deepEqual(changes("volume-remove", {}, request), []);
});

test("[volume-remove] an unreviewed parameter is denied forbidden", () => {
  assertDenies(decide({ method: "DELETE", path: "/volumes/agent-data", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});
