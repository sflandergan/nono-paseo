import assert from "node:assert/strict";
import test from "node:test";
import {
  isDeny,
  type DockerPolicyDecision,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import type { ResolvedDockerObjects } from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import { imageRoutePolicies } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/image-route-policies.ts";
import {
  AGENT_NETWORK_ID,
  assertAllowsForwarding,
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** The registry, image, and build route policies, proved through the Docker request policy pipeline. */

const policy = createDockerRequestPolicy(imageRoutePolicies);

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

test("[registry-login] reviewed credentials are forwarded as JSON", () => {
  assertAllowsForwarding(
    decide({
      method: "POST",
      path: "/auth",
      bodyText: '{ "username" : "robot", "password" : "secret" }',
    }),
    { path: "/v1.56/auth", body: { username: "robot", password: "secret" } },
  );
});

test("[registry-login] an unreviewed field is denied forbidden", () => {
  assertDenies(
    decide({
      method: "POST",
      path: "/auth",
      bodyText: '{"username":"robot","tokenfile":"/etc/passwd"}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "tokenfile" in registry-login is not allowed',
    },
  );
});

test("[registry-login] malformed JSON is denied malformed", () => {
  assertDenies(decide({ method: "POST", path: "/auth", bodyText: '{"username":' }), {
    status: "malformed",
    reason: "malformed JSON request body",
  });
});

test("[registry-login] an unreviewed field is refused without echoing the password", () => {
  const denied = assertDenies(
    decide({
      method: "POST",
      path: "/auth",
      bodyText: '{"username":"robot","password":"hunter2","tokenfile":"/etc/passwd"}',
    }),
    {
      status: "forbidden",
      reason: 'unreviewed field "tokenfile" in registry-login is not allowed',
    },
  );
  assert.ok(!denied.reason.includes("hunter2"));
});

test("[registry-login] a denial never contains the password value", () => {
  const denied = assertDenies(
    decide({
      method: "POST",
      path: "/auth",
      bodyText: '{"username":"robot","password":5}',
    }),
    {
      status: "forbidden",
      reason: "password must be a string",
    },
  );
  assert.ok(!denied.reason.includes("5"));
});

test("[registry-login] a query parameter is denied", () => {
  assertDenies(decide({ method: "POST", path: "/auth", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-pull] an image, tag, and platform are forwarded", () => {
  const query = "fromImage=alpine&tag=3.20&platform=linux/amd64";
  assertAllowsForwarding(decide({ method: "POST", path: "/images/create", query }), {
    path: "/v1.56/images/create",
    query: forwardedQuery(query),
  });
});

test("[image-pull] a pull without fromImage is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/images/create", query: "tag=latest" }), {
    status: "forbidden",
    reason: "image pull requires a fromImage parameter",
  });
});

test("[image-pull] a pull with an empty fromImage is denied forbidden", () => {
  assertDenies(decide({ method: "POST", path: "/images/create", query: "fromImage=" }), {
    status: "forbidden",
    reason: "image pull requires a fromImage parameter",
  });
});

test("[image-pull] a pull with fromSrc is denied forbidden", () => {
  assertDenies(
    decide({ method: "POST", path: "/images/create", query: "fromImage=alpine&fromSrc=-" }),
    {
      status: "forbidden",
      reason: 'unreviewed parameter "fromSrc" is not allowed',
    },
  );
});

test("[image-list] the listing parameters are forwarded", () => {
  const query = "all=1&filters=dangling&shared-size=1&digests=1";
  assertAllowsForwarding(decide({ path: "/images/json", query }), {
    path: "/v1.56/images/json",
    query: forwardedQuery(query),
  });
});

test("[image-list] an unreviewed parameter is denied", () => {
  assertDenies(decide({ path: "/images/json", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-inspect] a multi-segment image name is inspected", () => {
  assertAllowsForwarding(decide({ path: "/images/ghcr.io/acme/tool:1/json" }), {
    path: "/v1.56/images/ghcr.io/acme/tool%3A1/json",
  });
});

test("[image-inspect] an unreviewed parameter is denied", () => {
  assertDenies(decide({ path: "/images/alpine/json", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-history] platform is forwarded", () => {
  assertAllowsForwarding(
    decide({ path: "/images/alpine:3.20/history", query: "platform=linux/amd64" }),
    {
      path: "/v1.56/images/alpine%3A3.20/history",
      query: forwardedQuery("platform=linux/amd64"),
    },
  );
});

test("[image-history] an unreviewed parameter is denied", () => {
  assertDenies(decide({ path: "/images/alpine/history", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-distribution] an image's distribution is read", () => {
  assertAllowsForwarding(decide({ path: "/distribution/library/alpine/json" }), {
    path: "/v1.56/distribution/library/alpine/json",
  });
});

test("[image-distribution] an unreviewed parameter is denied", () => {
  assertDenies(decide({ path: "/distribution/library/alpine/json", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-tag] repo and tag are forwarded", () => {
  assertAllowsForwarding(
    decide({ method: "POST", path: "/images/alpine:3.20/tag", query: "repo=mine&tag=stable" }),
    {
      path: "/v1.56/images/alpine%3A3.20/tag",
      query: forwardedQuery("repo=mine&tag=stable"),
    },
  );
});

test("[image-tag] an unreviewed parameter is denied", () => {
  assertDenies(decide({ method: "POST", path: "/images/alpine/tag", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-remove] force, noprune, and platforms are forwarded", () => {
  const query = "force=1&noprune=1&platforms=linux/amd64";
  assertAllowsForwarding(decide({ method: "DELETE", path: "/images/library/alpine", query }), {
    path: "/v1.56/images/library/alpine",
    query: forwardedQuery(query),
  });
});

test("[image-remove] an unreviewed parameter is denied", () => {
  assertDenies(decide({ method: "DELETE", path: "/images/library/alpine", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-load] quiet and platform are forwarded", () => {
  const query = "quiet=1&platform=linux/amd64";
  assertAllowsForwarding(decide({ method: "POST", path: "/images/load", query }), {
    path: "/v1.56/images/load",
    query: forwardedQuery(query),
  });
});

test("[image-load] an unreviewed parameter is denied", () => {
  assertDenies(decide({ method: "POST", path: "/images/load", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-save] repeated names are forwarded in order", () => {
  const query = "names=alpine&names=busybox&platform=linux/amd64";
  assertAllowsForwarding(decide({ path: "/images/get", query }), {
    path: "/v1.56/images/get",
    query: forwardedQuery(query),
  });
});

test("[image-save] an unreviewed parameter is denied", () => {
  assertDenies(decide({ path: "/images/get", query: "x=1" }), {
    status: "forbidden",
    reason: 'unreviewed parameter "x" is not allowed',
  });
});

test("[image-build] reviewed parameters are forwarded", () => {
  const query = "dockerfile=Dockerfile&t=app&pull=1";
  assertAllowsForwarding(decide({ method: "POST", path: "/build", query }), {
    path: "/v1.56/build",
    query: forwardedQuery(query),
  });
});

test("[image-build] parameters outside the reviewed list are denied", () => {
  const parameters: Readonly<Record<string, string>> = {
    remote: "https://example.invalid/c.tar",
    version: "2",
    session: "abc",
    outputs: "type=local,dest=/out",
    cgroupparent: "/",
  };
  for (const [name, value] of Object.entries(parameters)) {
    assertDenies(
      decide({ method: "POST", path: "/build", query: forwardedQuery(`${name}=${value}`) }),
      {
        status: "forbidden",
        reason: `unreviewed parameter "${name}" is not allowed`,
      },
    );
  }
});

test("[image-build] the daemon-default and shared network modes are forwarded", () => {
  for (const mode of ["", "default", "bridge", "none"]) {
    assertAllowsForwarding(
      decide({ method: "POST", path: "/build", query: `networkmode=${mode}` }),
      {
        path: "/v1.56/build",
        query: `networkmode=${mode}`,
      },
    );
  }
});

test("[image-build] the host network is denied", () => {
  assertDenies(decide({ method: "POST", path: "/build", query: "networkmode=host" }), {
    status: "forbidden",
    reason: "builds with networkmode=host are not allowed",
  });
});

test("[image-build] a container network mode is denied, including the agent's own container", () => {
  for (const mode of ["container:other-db", "container:agent-db"]) {
    assertDenies(decide({ method: "POST", path: "/build", query: `networkmode=${mode}` }), {
      status: "forbidden",
      reason: `builds with networkmode=${mode} are not allowed`,
    });
  }
});

test("[image-build] the agent's network is forwarded by its full ID", () => {
  assertAllowsForwarding(
    decide({ method: "POST", path: "/build", query: "networkmode=agent-net" }),
    {
      path: "/v1.56/build",
      query: `networkmode=${AGENT_NETWORK_ID}`,
    },
  );
});

test("[image-build] another agent's network is denied", () => {
  assertDenies(decide({ method: "POST", path: "/build", query: "networkmode=other-net" }), {
    status: "forbidden",
    reason: 'network "other-net" does not belong to this agent',
  });
});

test("[image-build] an unknown network is denied not-found", () => {
  assertDenies(decide({ method: "POST", path: "/build", query: "networkmode=missing-net" }), {
    status: "not-found",
    reason: "no such network: missing-net",
  });
});

test("[image-build] a malformed network name is denied not-found", () => {
  assertDenies(decide({ method: "POST", path: "/build", query: "networkmode=a%2Fb" }), {
    status: "not-found",
    reason: "no such network: a/b",
  });
});
