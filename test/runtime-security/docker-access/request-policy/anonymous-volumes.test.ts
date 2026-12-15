import assert from "node:assert/strict";
import test from "node:test";
import type {
  Allow,
  BodyNeedingVolumeNames,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import type {
  DockerRouteMatch,
  ReviewedDockerRequest,
} from "../../../../src/runtime-security/docker-access/request-policy/docker-route-policy.ts";
import { allowWithAnonymousVolumes } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/container-create/anonymous-volumes.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";
import { fakePolicy } from "./request-policy-test-support.ts";

/** Counting and assigning the generated anonymous volumes of a reviewed container create body. */

const MATCHED: DockerRouteMatch = {
  policy: fakePolicy({
    name: "container-create",
    methods: ["POST"],
    path: "/containers/create",
  }),
  version: null,
  segments: ["containers", "create"],
  targetIndex: null,
  target: null,
};

const FORWARD = {
  path: "/v1.56/containers/create",
  query: new URLSearchParams("name=work"),
  body: '{"stale":true}',
} as const;

function reviewedRequest(body: Record<string, unknown>): ReviewedDockerRequest {
  return {
    routeMatch: MATCHED,
    body,
    query: new URLSearchParams("name=work"),
    forward: { ...FORWARD, query: new URLSearchParams(FORWARD.query) },
  };
}

function volumeName(name: string): VolumeName {
  const parsed = parseVolumeName(name);
  assert.ok(parsed !== null, `test volume name ${name} is invalid`);
  return parsed;
}

function names(...entries: readonly string[]): readonly VolumeName[] {
  return entries.map(volumeName);
}

function reserveNames(...entries: readonly string[]): () => VolumeName {
  const reserved = names(...entries);
  let next = 0;
  return () => {
    const name = reserved[next];
    next += 1;
    assert.ok(name !== undefined, "reserved more names than anonymous volumes");
    return name;
  };
}

function completedBody(decision: Allow): BodyNeedingVolumeNames {
  const body = decision.request.body;
  assert.ok(typeof body === "object" && body !== null, "the body awaits volume names");
  return body;
}

function forwardedText(decision: Allow): string {
  const body = decision.request.body;
  assert.ok(typeof body === "string", "the body is forwarded as text");
  return body;
}

function anonymousBody(): Record<string, unknown> {
  return {
    Image: "alpine:3.20",
    Volumes: { "/volume": {} },
    HostConfig: {
      Binds: ["/bind", "agent-data:/data"],
      Mounts: [
        { Type: "volume", Target: "/mount" },
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
        { Type: "volume", Source: "", Target: "/empty" },
      ],
    },
  };
}

test("[container-create] a body without anonymous volumes is forwarded as its text", () => {
  const body = {
    Image: "alpine:3.20",
    Volumes: {},
    HostConfig: {
      Binds: ["agent-data:/data"],
      Mounts: [
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
      ],
    },
  };
  const before = structuredClone(body);
  const decision = allowWithAnonymousVolumes(reviewedRequest(body), body);
  assert.equal(decision.request.path, "/v1.56/containers/create");
  assert.equal(decision.request.query.toString(), "name=work");
  assert.deepEqual(JSON.parse(forwardedText(decision)), body);
  assert.deepEqual(body, before);
});

test("[container-create] anonymous Binds, Volumes, and Mounts are named in order", () => {
  const body = anonymousBody();
  const decision = allowWithAnonymousVolumes(reviewedRequest(body), body);
  const needingNames = completedBody(decision);
  const reserved = names("anon-1", "anon-2", "anon-3", "anon-4");
  let next = 0;
  const completed = JSON.parse(
    needingNames.complete(() => {
      const name = reserved[next];
      next += 1;
      assert.ok(name !== undefined, "reserved more names than anonymous volumes");
      return name;
    }),
  );
  assert.equal(next, reserved.length);
  assert.deepEqual(completed, {
    Image: "alpine:3.20",
    HostConfig: {
      Binds: ["anon-1:/bind", "agent-data:/data", "anon-2:/volume"],
      Mounts: [
        { Type: "volume", Target: "/mount", Source: "anon-3" },
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
        { Type: "volume", Source: "anon-4", Target: "/empty" },
      ],
    },
  });
});

test("[container-create] complete is pure: it never changes its input and two calls are independent", () => {
  const body = anonymousBody();
  const before = structuredClone(body);
  const needingNames = completedBody(allowWithAnonymousVolumes(reviewedRequest(body), body));
  const first = needingNames.complete(reserveNames("first-1", "first-2", "first-3", "first-4"));
  const second = needingNames.complete(
    reserveNames("second-1", "second-2", "second-3", "second-4"),
  );
  assert.notEqual(first, second);
  assert.deepEqual(body, before);
  assert.deepEqual(JSON.parse(first), {
    Image: "alpine:3.20",
    HostConfig: {
      Binds: ["first-1:/bind", "agent-data:/data", "first-2:/volume"],
      Mounts: [
        { Type: "volume", Target: "/mount", Source: "first-3" },
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
        { Type: "volume", Source: "first-4", Target: "/empty" },
      ],
    },
  });
  assert.deepEqual(JSON.parse(second), {
    Image: "alpine:3.20",
    HostConfig: {
      Binds: ["second-1:/bind", "agent-data:/data", "second-2:/volume"],
      Mounts: [
        { Type: "volume", Target: "/mount", Source: "second-3" },
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
        { Type: "volume", Source: "second-4", Target: "/empty" },
      ],
    },
  });
  assert.deepEqual(body, before);
});

test("[container-create] each anonymous volume reserves one name, in Binds, Volumes, Mounts order", () => {
  const body = anonymousBody();
  const needingNames = completedBody(allowWithAnonymousVolumes(reviewedRequest(body), body));
  let reserved = 0;
  const completed = JSON.parse(
    needingNames.complete(() => {
      reserved += 1;
      return volumeName(`anon-${reserved}`);
    }),
  );
  assert.equal(reserved, 4);
  assert.deepEqual(completed, {
    Image: "alpine:3.20",
    HostConfig: {
      Binds: ["anon-1:/bind", "agent-data:/data", "anon-2:/volume"],
      Mounts: [
        { Type: "volume", Target: "/mount", Source: "anon-3" },
        { Type: "tmpfs", Target: "/scratch" },
        { Type: "volume", Source: "agent-data", Target: "/named" },
        { Type: "volume", Source: "anon-4", Target: "/empty" },
      ],
    },
  });
});
