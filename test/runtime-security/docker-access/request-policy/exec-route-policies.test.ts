import assert from "node:assert/strict";
import test from "node:test";
import {
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import { execRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/exec-route-policies.ts";
import {
  AGENT_CONTAINER_ID,
  AGENT_EXEC_ID,
  OTHER_CONTAINER_ID,
  OTHER_EXEC_ID,
  UNKNOWN_EXEC_ID,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The exec route policies, proved through the Docker request policy pipeline. */

const policy = createDockerRequestPolicy(execRoutePolicies);

interface RequestOptions {
  readonly method?: string;
  readonly path: string;
  readonly query?: string;
  readonly bodyText?: string | null;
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

function forwardedQuery(query: string): string {
  return new URLSearchParams(query).toString();
}

interface ExecOperationRoute {
  readonly name: string;
  readonly methods: readonly string[];
  readonly pathSuffix: string;
  /** Every reviewed query parameter with a sample value. */
  readonly query: string;
  readonly bodyText?: string;
}

const EXEC_OPERATION_ROUTES: readonly ExecOperationRoute[] = [
  {
    name: "exec-start",
    methods: ["POST"],
    pathSuffix: "/start",
    query: "",
    bodyText: '{"Detach":false,"Tty":false}',
  },
  { name: "exec-resize", methods: ["POST"], pathSuffix: "/resize", query: "h=24&w=80" },
  { name: "exec-inspect", methods: ["GET"], pathSuffix: "/json", query: "" },
];

for (const route of EXEC_OPERATION_ROUTES) {
  test(`[${route.name}] an exec instance in the agent's container is allowed`, () => {
    assertAllowsForwarding(
      decide({
        method: route.methods[0],
        path: `/exec/${AGENT_EXEC_ID}${route.pathSuffix}`,
        query: route.query,
        bodyText: route.bodyText,
      }),
      {
        path: `/v1.56/exec/${AGENT_EXEC_ID}${route.pathSuffix}`,
        query: forwardedQuery(route.query),
        ...(route.bodyText === undefined ? {} : { body: JSON.parse(route.bodyText) as unknown }),
      },
    );
  });

  test(`[${route.name}] an exec instance in another container is denied forbidden`, () => {
    assertDenies(
      decide({
        method: route.methods[0],
        path: `/exec/${OTHER_EXEC_ID}${route.pathSuffix}`,
        query: route.query,
        bodyText: route.bodyText,
      }),
      {
        status: "forbidden",
        reason: `exec instance ${OTHER_EXEC_ID} runs in a container that does not belong to this agent`,
      },
    );
  });

  test(`[${route.name}] ownership follows the exec instance's container`, () => {
    const inOtherContainer = resolvedObjects({
      execInstances: {
        [AGENT_EXEC_ID]: { id: AGENT_EXEC_ID, containerId: OTHER_CONTAINER_ID },
      },
    });
    assertDenies(
      decide(
        {
          method: route.methods[0],
          path: `/exec/${AGENT_EXEC_ID}${route.pathSuffix}`,
          query: route.query,
          bodyText: route.bodyText,
        },
        inOtherContainer,
      ),
      {
        status: "forbidden",
        reason: `exec instance ${AGENT_EXEC_ID} runs in a container that does not belong to this agent`,
      },
    );
  });

  test(`[${route.name}] an exec instance the daemon does not know is denied not-found`, () => {
    assertDenies(
      decide({
        method: route.methods[0],
        path: `/exec/${UNKNOWN_EXEC_ID}${route.pathSuffix}`,
        query: route.query,
        bodyText: route.bodyText,
      }),
      { status: "not-found", reason: `no such exec instance: ${UNKNOWN_EXEC_ID}` },
    );
  });

  test(`[${route.name}] a malformed exec ID is denied malformed before the daemon is asked`, () => {
    let asked = false;
    const resolved: ResolvedDockerObjects = {
      ...resolvedObjects(),
      execInstance: () => {
        asked = true;
        return null;
      },
    };
    assertDenies(
      decide(
        {
          method: route.methods[0],
          path: `/exec/not-a-hex-id${route.pathSuffix}`,
          query: route.query,
          bodyText: route.bodyText,
        },
        resolved,
      ),
      { status: "malformed", reason: 'exec ID "not-a-hex-id" is malformed' },
    );
    assert.equal(asked, false);
  });
}

test("[exec-create] an exec in the agent's container is allowed", () => {
  const bodyText =
    '{"User":"","Privileged":false,"Tty":false,"AttachStdin":false,"AttachStderr":true,"AttachStdout":true,"DetachKeys":"","Env":null,"WorkingDir":"","Cmd":["true"]}';
  assertAllowsForwarding(decide({ method: "POST", path: "/containers/agent-db/exec", bodyText }), {
    path: `/v1.56/containers/${AGENT_CONTAINER_ID}/exec`,
    body: JSON.parse(bodyText) as unknown,
  });
});

test("[exec-create] Privileged true is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/agent-db/exec",
      bodyText: '{"Cmd":["true"],"Privileged":true}',
    }),
    { status: "forbidden", reason: "Privileged must be empty for sandboxed agents" },
  );
});

test("[exec-create] another container is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/other-db/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "forbidden", reason: 'container "other-db" does not belong to this agent' },
  );
});

test("[exec-create] a name the daemon now resolves to another container is denied", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/reused-name/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "forbidden", reason: 'container "reused-name" does not belong to this agent' },
  );
});

test("[exec-create] an unknown container is denied not-found", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/missing-db/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "not-found", reason: "no such container: missing-db" },
  );
});
