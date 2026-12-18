import assert from "node:assert/strict";
import test from "node:test";
import type { AgentDockerObjectsSnapshot } from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import type { DockerFieldPolicies } from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy.ts";
import {
  MAX_STRICT_JSON_BODY_BYTES,
  createDockerRequestPolicy,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import {
  allow,
  deny,
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import {
  objectKeyedBy,
  text,
  unrestricted,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-field-policy-expressions.ts";
import type {
  DockerRequest,
  DockerRoutePolicy,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_NETWORK_ID,
  type DecideOptions,
  UNKNOWN_EXEC_ID,
  assertAllowsForwarding,
  assertDenies,
  fakePolicy,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The three-stage Docker request pipeline, proved with fake route policies. */

interface PipelineResult {
  readonly decision: DockerPolicyDecision;
  readonly request: DockerRequest | null;
  readonly bodyBefore: Record<string, unknown> | null;
}

function runPipeline(
  policies: readonly DockerRoutePolicy[],
  request: DecideOptions,
  agent: AgentDockerObjectsSnapshot = snapshot(),
  resolved: ResolvedDockerObjects = resolvedObjects(),
): PipelineResult {
  const policy = createDockerRequestPolicy(policies);
  const matched = policy.matchDockerRoute(request.method ?? "GET", request.path);
  if (isDeny(matched)) return { decision: matched, request: null, bodyBefore: null };
  const dockerRequest = policy.readDockerRequest(matched, {
    query: new URLSearchParams(request.query ?? ""),
    bodyText: request.bodyText ?? null,
  });
  if (isDeny(dockerRequest)) return { decision: dockerRequest, request: null, bodyBefore: null };
  const bodyBefore = dockerRequest.body === null ? null : structuredClone(dockerRequest.body);
  return {
    decision: policy.judgeDockerRequest(
      dockerRequest,
      agent,
      resolved,
      request.daemonApiVersion ?? testApiVersion("1.56"),
    ),
    request: dockerRequest,
    bodyBefore,
  };
}

function decide(
  request: DecideOptions,
  policies: readonly DockerRoutePolicy[],
  agent: AgentDockerObjectsSnapshot = snapshot(),
  resolved: ResolvedDockerObjects = resolvedObjects(),
): DockerPolicyDecision {
  return runPipeline(policies, request, agent, resolved).decision;
}

test("[pipeline] an unmatched path is denied for sandboxed agents", () => {
  assertDenies(decide({ method: "POST", path: "/swarm/init" }, [fakePolicy()]), {
    status: "forbidden",
    reason: "POST /swarm/init is not allowed for sandboxed agents",
  });
});

test("[pipeline] a path matched at another method is denied for sandboxed agents", () => {
  assertDenies(decide({ method: "DELETE", path: "/_ping" }, [fakePolicy()]), {
    status: "forbidden",
    reason: "DELETE /_ping is not allowed for sandboxed agents",
  });
});

test("a buildx request for a session with the daemon's own BuildKit is refused with a message that names the nono-paseo builder", () => {
  assertDenies(decide({ method: "POST", path: "/v1.56/session" }, [fakePolicy()]), {
    status: "forbidden",
    reason:
      'POST /session is not allowed for sandboxed agents; BuildKit builds run in the agent\'s own Docker builder, so build with the "nono-paseo" builder (docker buildx build --builder nono-paseo)',
  });
});

test("a buildx gRPC request to the daemon's own BuildKit is refused with a message that names the nono-paseo builder", () => {
  assertDenies(decide({ method: "POST", path: "/grpc" }, [fakePolicy()]), {
    status: "forbidden",
    reason:
      'POST /grpc is not allowed for sandboxed agents; BuildKit builds run in the agent\'s own Docker builder, so build with the "nono-paseo" builder (docker buildx build --builder nono-paseo)',
  });
});

test("[pipeline] a request at a newer API version than the Reviewed Docker API version is denied", () => {
  assertDenies(decide({ path: "/v1.57/_ping" }, [fakePolicy()]), {
    status: "forbidden",
    reason: "Docker API version 1.57 is newer than the reviewed version 1.56",
  });
});

test("[pipeline] an unversioned request is forwarded at the Reviewed Docker API version", () => {
  assertAllowsForwarding(decide({ path: "/_ping" }, [fakePolicy()]), { path: "/v1.56/_ping" });
});

test("[pipeline] an unversioned request is forwarded at an older daemon's version", () => {
  assertAllowsForwarding(
    decide({ path: "/_ping", daemonApiVersion: testApiVersion("1.47") }, [fakePolicy()]),
    { path: "/v1.47/_ping" },
  );
});

test("[pipeline] a request at or below the Reviewed Docker API version keeps its version", () => {
  assertAllowsForwarding(decide({ path: "/v1.44/_ping" }, [fakePolicy()]), {
    path: "/v1.44/_ping",
  });
});

test("[pipeline] a segment that decodes to a hidden separator, NUL, or dot is denied", () => {
  const policies = [fakePolicy({ path: "/containers/{container}/json" })];
  for (const encoded of ["%2F", "%5C", "%00", "%2E", "%2E%2E"]) {
    assertDenies(decide({ path: `/containers/${encoded}/json` }, policies), {
      status: "forbidden",
      reason: `path segment "${encoded}" is not allowed`,
    });
  }
});

test("[pipeline] an unlisted query parameter is rejected with forbidden status", () => {
  const policies = [fakePolicy({ queryParameters: { listed: unrestricted } })];
  assertDenies(decide({ path: "/_ping", query: "other=1" }, policies), {
    status: "forbidden",
    reason: 'unknown parameter "other" is not allowed',
  });
});

test("[pipeline] a repeated listed parameter forwards every value in order", () => {
  const policies = [
    fakePolicy({
      queryParameters: {
        tag: { review: () => null, forward: (value) => `${String(value)}!` },
      },
    }),
  ];
  assertAllowsForwarding(decide({ path: "/_ping", query: "tag=a&tag=b" }, policies), {
    path: "/v1.56/_ping",
    query: "tag=a%21&tag=b%21",
  });
});

test("[pipeline] a strict-JSON request body over 1 MiB is malformed", () => {
  const policies = [jsonPolicy()];
  const bodyText = `{"Field":"${"x".repeat(MAX_STRICT_JSON_BODY_BYTES)}"}`;
  assertDenies(decide({ method: "POST", path: "/fake", bodyText }, policies), {
    status: "malformed",
    reason: "request body exceeds the 1 MiB strict-JSON body limit",
  });
});

test("[pipeline] a request body that is not JSON is malformed", () => {
  assertDenies(decide({ method: "POST", path: "/fake", bodyText: '{"Field":' }, [jsonPolicy()]), {
    status: "malformed",
    reason: "malformed JSON request body",
  });
});

test("[pipeline] a request body that is not a JSON object is malformed", () => {
  assertDenies(decide({ method: "POST", path: "/fake", bodyText: "[]" }, [jsonPolicy()]), {
    status: "malformed",
    reason: "request body must be a JSON object",
  });
});

test("[pipeline] a request body with a repeated key is malformed", () => {
  assertDenies(
    decide({ method: "POST", path: "/fake", bodyText: '{"Field":"a","Field":"b"}' }, [
      jsonPolicy(),
    ]),
    {
      status: "malformed",
      reason: "malformed JSON request body",
    },
  );
});

test("[pipeline] a reference the daemon does not know is denied not found before the route decides", () => {
  let decideCalls = 0;
  const decideSpy = (): DockerPolicyDecision => {
    decideCalls += 1;
    return deny("the route decision was called", "forbidden");
  };
  const cases: ReadonlyArray<{
    readonly policy: DockerRoutePolicy;
    readonly path: string;
    readonly reason: string;
  }> = [
    {
      policy: fakePolicy({ path: "/containers/{container}/json", decide: decideSpy }),
      path: "/containers/missing/json",
      reason: "no such container: missing",
    },
    {
      policy: fakePolicy({ path: "/networks/{network}", decide: decideSpy }),
      path: "/networks/missing-net",
      reason: "no such network: missing-net",
    },
    {
      policy: fakePolicy({ path: "/exec/{exec}/json", decide: decideSpy }),
      path: `/exec/${UNKNOWN_EXEC_ID}/json`,
      reason: `no such exec instance: ${UNKNOWN_EXEC_ID}`,
    },
  ];
  for (const entry of cases) {
    assertDenies(decide({ path: entry.path }, [entry.policy]), {
      status: "not-found",
      reason: entry.reason,
    });
  }
  assert.equal(decideCalls, 0);
});

test("[pipeline] an unlisted body field is rejected with forbidden status", () => {
  const policies = [jsonPolicy({ Name: text })];
  assertDenies(decide({ method: "POST", path: "/fake", bodyText: '{"Other":1}' }, policies), {
    status: "forbidden",
    reason: 'unknown field "Other" in fake-route is not allowed',
  });
});

test("[pipeline] a body field differing only by case names the Docker API spelling", () => {
  const policies = [jsonPolicy({ Name: text })];
  assertDenies(decide({ method: "POST", path: "/fake", bodyText: '{"name":"value"}' }, policies), {
    status: "forbidden",
    reason: 'fake-route field "name" has the wrong case; the Docker API field is "Name"',
  });
});

test("[pipeline] a field policy's review denial is returned as is", () => {
  const policies = [
    jsonPolicy({
      Value: {
        review: () => deny("value refused", "malformed"),
      },
    }),
  ];
  assertDenies(
    decide({ method: "POST", path: "/fake", bodyText: '{"Value":"anything"}' }, policies),
    {
      status: "malformed",
      reason: "value refused",
    },
  );
});

test("[pipeline] a field policy's forward replaces the value in a new body and leaves the parsed request unchanged", () => {
  const policies = [
    jsonPolicy({
      Value: {
        review: () => null,
        forward: (value) => (value === "client" ? "forwarded" : value),
      },
    }),
  ];
  const result = runPipeline(policies, {
    method: "POST",
    path: "/fake",
    bodyText: '{"Value":"client"}',
  });
  assertAllowsForwarding(result.decision, {
    path: "/v1.56/fake",
    body: { Value: "forwarded" },
  });
  assert.deepEqual(result.request?.body, result.bodyBefore);
});

test("[pipeline] isDeny is true for a denial and false for an allow and a Docker request", () => {
  assert.equal(isDeny(decide({ method: "POST", path: "/swarm/init" }, [fakePolicy()])), true);
  assert.equal(isDeny(decide({ path: "/_ping" }, [fakePolicy()])), false);
  const result = runPipeline([fakePolicy()], { path: "/_ping" });
  assert.ok(result.request !== null);
  assert.equal(isDeny(result.request), false);
});

test("[pipeline] an object named in the path is forwarded by its full ID and a volume keeps its name", () => {
  assertAllowsForwarding(
    decide({ path: "/containers/agent-db/json" }, [
      fakePolicy({ path: "/containers/{container}/json" }),
    ]),
    { path: `/v1.56/containers/${AGENT_CONTAINER_ID}/json` },
  );
  assertAllowsForwarding(
    decide({ path: "/v1.44/networks/agent-net" }, [fakePolicy({ path: "/networks/{network}" })]),
    { path: `/v1.44/networks/${AGENT_NETWORK_ID}` },
  );
  assertAllowsForwarding(
    decide({ path: "/volumes/agent-data" }, [fakePolicy({ path: "/volumes/{volume}" })]),
    { path: "/v1.56/volumes/agent-data" },
  );
});

test("[pipeline] a client-keyed map with a __proto__ key stays data", () => {
  const policies = [jsonPolicy({ Map: objectKeyedBy(unrestricted, unrestricted) })];
  const bodyText = '{"Map":{"__proto__":{"polluted":true}}}';
  assertAllowsForwarding(decide({ method: "POST", path: "/fake", bodyText }, policies), {
    path: "/v1.56/fake",
    body: JSON.parse(bodyText) as unknown,
  });
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
});

test("[pipeline] a route without decide allows the request and applies its field forwards", () => {
  const policies = [jsonPolicy({ Value: { review: () => null, forward: () => "changed" } })];
  assertAllowsForwarding(
    decide({ method: "POST", path: "/fake", bodyText: '{"Value":"client"}' }, policies),
    { path: "/v1.56/fake", body: { Value: "changed" } },
  );
});

test("[pipeline] a route with decide receives the forwarded request, the agent snapshot, and the resolved objects", () => {
  const received: {
    value: {
      readonly path: string;
      readonly body: Record<string, unknown> | null;
      readonly agent: AgentDockerObjectsSnapshot;
      readonly resolved: ResolvedDockerObjects;
    } | null;
  } = { value: null };
  const agent = snapshot();
  const resolved = resolvedObjects();
  const policies = [
    jsonPolicy(
      { Value: { review: () => null, forward: () => "forwarded" } },
      (request, receivedAgent, receivedResolved) => {
        received.value = {
          path: request.forward.path,
          body: request.body,
          agent: receivedAgent,
          resolved: receivedResolved,
        };
        return allow(request.forward);
      },
    ),
  ];
  assertAllowsForwarding(
    decide(
      { method: "POST", path: "/fake", bodyText: '{"Value":"client"}' },
      policies,
      agent,
      resolved,
    ),
    { path: "/v1.56/fake", body: { Value: "forwarded" } },
  );
  assert.equal(received.value?.path, "/v1.56/fake");
  assert.deepEqual({ ...received.value?.body }, { Value: "forwarded" });
  assert.equal(received.value?.agent, agent);
  assert.equal(received.value?.resolved, resolved);
});

test("[pipeline] creating the policy throws for two policies that can match one request", () => {
  assert.throws(
    () =>
      createDockerRequestPolicy([
        fakePolicy({ name: "first", methods: ["GET"], path: "/containers/{container}/json" }),
        fakePolicy({ name: "second", methods: ["GET"], path: "/containers/{container}/json" }),
      ]),
    /can match the same request/,
  );
  assert.throws(
    () =>
      createDockerRequestPolicy([
        fakePolicy({ name: "image", methods: ["GET"], path: "/images/{image...}" }),
        fakePolicy({ name: "image-json", methods: ["GET"], path: "/images/json" }),
      ]),
    /can match the same request/,
  );
});

test("[pipeline] creating the policy accepts policies that cannot match one request", () => {
  assert.doesNotThrow(() =>
    createDockerRequestPolicy([
      fakePolicy({ name: "inspect", methods: ["GET"], path: "/containers/{container}/json" }),
      fakePolicy({ name: "start", methods: ["POST"], path: "/containers/{container}/start" }),
      fakePolicy({ name: "networks", methods: ["GET"], path: "/networks/{network}" }),
      fakePolicy({ name: "images", methods: ["GET"], path: "/images/{image...}/json" }),
    ]),
  );
});

function jsonPolicy(
  fields: DockerFieldPolicies = { Field: unrestricted },
  decide?: DockerRoutePolicy["decide"],
): DockerRoutePolicy {
  return fakePolicy({
    name: "fake-route",
    methods: ["POST"],
    path: "/fake",
    requestBody: { kind: "json", fields },
    ...(decide === undefined ? {} : { decide }),
  });
}
