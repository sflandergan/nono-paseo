import assert from "node:assert/strict";
import test from "node:test";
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
  forwardedQuery,
  requestPolicyFor,
  resolvedObjects,
  snapshot,
} from "./request-policy-test-support.ts";

/** The exec route policies, proved through the Docker request policy pipeline. */

const { decide } = requestPolicyFor(execRoutePolicies);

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

const BUILDER_AGENT = snapshot({ dockerBuilder: AGENT_CONTAINER_ID });
const BUILDER_EXEC_USER_REASON =
  "User must be empty when exec'ing into the Docker builder, which runs only as its default user; omit docker exec's --user/-u flag";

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

  test(`[${route.name}] an exec instance in another container is rejected with forbidden status`, () => {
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

  test(`[${route.name}] an exec instance the daemon does not know is rejected with not-found status`, () => {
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

  test(`[${route.name}] a malformed exec ID is rejected with malformed status before the daemon is asked`, () => {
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

test("[exec-create] Privileged true is rejected with forbidden status", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/agent-db/exec",
      bodyText: '{"Cmd":["true"],"Privileged":true}',
    }),
    { status: "forbidden", reason: "Privileged must be empty for sandboxed agents" },
  );
});

test("[exec-create] another container is rejected with forbidden status", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/other-db/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "forbidden", reason: 'container "other-db" does not belong to this agent' },
  );
});

test("[exec-create] a name that resolves to another agent's container is denied", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/reused-name/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "forbidden", reason: 'container "reused-name" does not belong to this agent' },
  );
});

test("[exec-create] an unknown container is rejected with not-found status", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/containers/missing-db/exec",
      bodyText: '{"Cmd":["true"]}',
    }),
    { status: "not-found", reason: "no such container: missing-db" },
  );
});

for (const user of ["0", "root", "0:0", "1000:0"]) {
  test(`[exec-create] User "${user}" into the Docker builder is rejected with forbidden status`, () => {
    assertDenies(
      decide({
        method: "POST",
        path: "/containers/agent-db/exec",
        bodyText: JSON.stringify({ Cmd: ["id"], User: user }),
        agent: BUILDER_AGENT,
      }),
      { status: "forbidden", reason: BUILDER_EXEC_USER_REASON },
    );
  });
}

test("[exec-create] an exec with an empty-string User into the Docker builder is allowed and forwarded", () => {
  const bodyText = JSON.stringify({ Cmd: ["id"], User: "" });
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/containers/agent-db/exec",
      bodyText,
      agent: BUILDER_AGENT,
    }),
    {
      path: `/v1.56/containers/${AGENT_CONTAINER_ID}/exec`,
      body: JSON.parse(bodyText) as unknown,
    },
  );
});

test("[exec-create] an exec without a User into the Docker builder is allowed and forwarded", () => {
  const bodyText = JSON.stringify({ Cmd: ["id"] });
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/containers/agent-db/exec",
      bodyText,
      agent: BUILDER_AGENT,
    }),
    {
      path: `/v1.56/containers/${AGENT_CONTAINER_ID}/exec`,
      body: JSON.parse(bodyText) as unknown,
    },
  );
});

test("[exec-create] an explicit User into another container of the agent is allowed and forwarded", () => {
  const bodyText = JSON.stringify({ Cmd: ["id"], User: "0" });
  const agent = snapshot({
    containers: [AGENT_CONTAINER_ID, OTHER_CONTAINER_ID],
    dockerBuilder: AGENT_CONTAINER_ID,
  });
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/containers/other-db/exec",
      bodyText,
      agent,
    }),
    {
      path: `/v1.56/containers/${OTHER_CONTAINER_ID}/exec`,
      body: JSON.parse(bodyText) as unknown,
    },
  );
});
