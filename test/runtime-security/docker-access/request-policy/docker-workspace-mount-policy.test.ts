import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { dockerWorkspaceVolumeName } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import type { DockerPolicyDecision } from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import type {
  HostBindSourceResolution,
  ResolvedDockerObjects,
} from "../../../../src/runtime-security/docker-access/request-policy/resolved-docker-objects.ts";
import { containerCreatePolicy } from "../../../../src/runtime-security/docker-access/request-policy/route-policies/container-create/container-create-policy.ts";
import { parseResolvedPath } from "../../../../src/runtime-security/docker-access/resolved-path.ts";
import { createDockerRequestPolicy } from "../../../../src/runtime-security/docker-access/request-policy/docker-request-policy.ts";
import { isDeny } from "../../../../src/runtime-security/docker-access/request-policy/docker-policy-decision.ts";
import { parseAbsolutePath } from "../../../../src/runtime-security/absolute-path.ts";
import {
  assertDenies,
  resolvedObjects,
  snapshot,
  testApiVersion,
} from "./request-policy-test-support.ts";

/** Host bind mounts in a container create: accepted, refused, and rewritten. */

const policy = createDockerRequestPolicy([containerCreatePolicy]);
const WORKSPACE = parseAbsolutePath("/work/agent")!;
const VOLUME = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));
const ALLOWED_AGENT = snapshot({
  mountPermission: { allowed: true, workspaceDirectory: WORKSPACE },
});

function at(path: string, exists = true): HostBindSourceResolution {
  return { kind: "resolved", path: parseResolvedPath(path)!, exists };
}

const SOURCES: Record<string, HostBindSourceResolution> = {
  "/work/agent": at("/work/agent"),
  "/work/agent/data": at("/work/agent/data"),
  "/work/agent/new": at("/work/agent/new", false),
  "/work/agent/link": at("/etc"),
  "/work/agent-other": at("/work/agent-other"),
  "/work/agent/../other": at("/work/other"),
  "/etc": at("/etc"),
  "/work/agent/loop": { kind: "unresolvable", reason: "it cannot be resolved: ELOOP" },
};

interface CreateOptions {
  readonly agent?: typeof ALLOWED_AGENT;
  readonly resolved?: ResolvedDockerObjects;
  readonly path?: string;
  readonly daemonApiVersion?: string;
}

function create(
  hostConfig: Record<string, unknown>,
  options: CreateOptions = {},
  fields: Record<string, unknown> = {},
): DockerPolicyDecision {
  const matched = policy.matchDockerRoute("POST", options.path ?? "/v1.56/containers/create");
  if (isDeny(matched)) return matched;
  const request = policy.readDockerRequest(matched, {
    query: new URLSearchParams(),
    bodyText: JSON.stringify({ Image: "alpine", HostConfig: hostConfig, ...fields }),
  });
  if (isDeny(request)) return request;
  return policy.judgeDockerRequest(
    request,
    options.agent ?? ALLOWED_AGENT,
    options.resolved ?? resolvedObjects({ hostBindSources: SOURCES }),
    testApiVersion(options.daemonApiVersion ?? "1.56"),
  );
}

function forwardedBody(decision: DockerPolicyDecision): Record<string, unknown> {
  assert.equal(decision.decision, "allow", JSON.stringify(decision));
  return JSON.parse(decision.request.body as string) as Record<string, unknown>;
}

function hostConfigOf(body: Record<string, unknown>): Record<string, unknown> {
  return body["HostConfig"] as Record<string, unknown>;
}

function volumeMount(target: string, readOnly: boolean, subpath?: string) {
  return {
    Type: "volume",
    Source: VOLUME,
    Target: target,
    ReadOnly: readOnly,
    VolumeOptions: { NoCopy: true, ...(subpath === undefined ? {} : { Subpath: subpath }) },
  };
}

test("a directory inside the workspace bound in Binds is mounted as a subpath of the Docker workspace volume without device creation", () => {
  const body = forwardedBody(create({ Binds: ["/work/agent/data:/data"] }));
  assert.deepEqual(body["HostConfig"], {
    Binds: [],
    Mounts: [volumeMount("/data", false, "data")],
    CapDrop: ["MKNOD"],
  });
});

test("the workspace directory itself is mounted read-only without a subpath when asked with ro", () => {
  const body = forwardedBody(create({ Binds: ["/work/agent:/w/:ro"] }));
  assert.deepEqual(hostConfigOf(body)["Mounts"], [volumeMount("/w", true)]);
});

test("a bind in Mounts is rewritten while a named volume and a temporary mount stay as sent", () => {
  const named = { Type: "volume", Source: "agent-data", Target: "/named" };
  const temporary = { Type: "tmpfs", Target: "/scratch" };
  const bind = { Type: "bind", Source: "/work/agent/data", Target: "/data", ReadOnly: true };
  const body = forwardedBody(create({ Mounts: [named, bind, temporary] }));
  assert.deepEqual(hostConfigOf(body)["Mounts"], [
    named,
    volumeMount("/data", true, "data"),
    temporary,
  ]);
});

test("a source resolving outside the workspace directory is refused and named in both forms", () => {
  for (const source of ["/etc", "/work/agent/link", "/work/agent-other", "/work/agent/../other"]) {
    for (const hostConfig of [
      { Binds: [`${source}:/x`] },
      { Mounts: [{ Type: "bind", Source: source, Target: "/x" }] },
    ]) {
      assertDenies(create(hostConfig), {
        status: "forbidden",
        reason: `host bind mount "${source}" is not allowed: it resolves outside the workspace directory "/work/agent"`,
      });
    }
  }
});

test("a source that cannot be resolved is refused with the cause", () => {
  assertDenies(create({ Binds: ["/work/agent/loop:/x"] }), {
    status: "forbidden",
    reason: /"\/work\/agent\/loop" is not allowed: it cannot be resolved: ELOOP/,
  });
});

test("a missing source in Binds, or in a Mounts bind asking for it to be created, is accepted and marked for creation", () => {
  for (const hostConfig of [
    { Binds: ["/work/agent/new:/x"] },
    {
      Mounts: [
        {
          Type: "bind",
          Source: "/work/agent/new",
          Target: "/x",
          BindOptions: { CreateMountpoint: true, Propagation: "rprivate" },
        },
      ],
    },
  ]) {
    const decision = create(hostConfig);
    assert.equal(decision.decision, "allow", JSON.stringify(decision));
    assert.deepEqual(decision.dockerWorkspaceMounts?.directoriesToCreate, ["/work/agent/new"]);
  }
});

test("a Mounts bind with a missing source is refused and names the path unless it sets CreateMountpoint", () => {
  assertDenies(create({ Mounts: [{ Type: "bind", Source: "/work/agent/new", Target: "/x" }] }), {
    status: "forbidden",
    reason: /the path "\/work\/agent\/new" does not exist/,
  });
});

test("bind options that Docker ignores or applies by default do not prevent a mount", () => {
  for (const option of ["rw", "rprivate", "cached", "delegated", "consistent", "z", "Z"]) {
    const decision = create({ Binds: [`/work/agent/data:/x:${option}`] });
    assert.equal(decision.decision, "allow", `${option}: ${JSON.stringify(decision)}`);
  }
});

// `shared` and `slave` are Docker's mount propagation modes: they pass mounts made later on one
// side of the bind on to the other.
test("bind options that share later mounts between host and container, unknown options, and ro with rw are refused", () => {
  for (const options of ["shared", "rshared", "slave", "rslave", "nocopy", "ro,rw", "ro:extra"]) {
    assertDenies(create({ Binds: [`/work/agent/data:/x:${options}`] }), {
      status: "forbidden",
      reason: /"\/work\/agent\/data" is not allowed/,
    });
  }
});

test("bind settings other than creating the source and private propagation are refused", () => {
  for (const bindOptions of [{ Propagation: "rshared" }, { NonRecursive: true }]) {
    const mount = {
      Type: "bind",
      Source: "/work/agent/data",
      Target: "/x",
      BindOptions: bindOptions,
    };
    assert.equal(create({ Mounts: [mount] }).decision, "deny", JSON.stringify(bindOptions));
  }
});

test("relabelling is refused when the daemon reports SELinux or cannot say", () => {
  for (const selinux of [true, null]) {
    assertDenies(
      create(
        { Binds: ["/work/agent/data:/x:z"] },
        { resolved: resolvedObjects({ hostBindSources: SOURCES, selinux }) },
      ),
      { status: "forbidden", reason: /SELinux relabelling is not supported/ },
    );
  }
});

test("a host bind mount of an agent that may not use Docker workspace mounts is refused with the reason", () => {
  const agent = snapshot({ mountPermission: { allowed: false, reason: "a path is denied" } });
  assertDenies(create({ Binds: ["/work/agent/data:/x"] }, { agent }), {
    status: "forbidden",
    reason:
      'host bind mount "/work/agent/data" is not allowed: this agent may not use Docker workspace mounts: a path is denied',
  });
});

test("a daemon older than API 1.45 is refused with an error naming Docker 26", () => {
  assertDenies(create({ Binds: ["/work/agent/data:/x"] }, { daemonApiVersion: "1.44" }), {
    status: "forbidden",
    reason: /need Docker 26 or newer/,
  });
});

test("a create asked at API 1.24 is forwarded at 1.45 and a newer one keeps its version", () => {
  const cases = [
    ["/v1.24/containers/create", "/v1.45/containers/create"],
    ["/v1.50/containers/create", "/v1.50/containers/create"],
    ["/containers/create", "/v1.56/containers/create"],
  ];
  for (const [path, forwarded] of cases) {
    const decision = create({ Binds: ["/work/agent/data:/x"] }, { path });
    assert.equal(decision.decision, "allow", JSON.stringify(decision));
    assert.equal(decision.request.path, forwarded);
  }
});

test("a create inheriting another container's volumes drops device creation", () => {
  const body = forwardedBody(create({ VolumesFrom: ["agent-db"], CapDrop: ["NET_RAW"] }));
  assert.deepEqual(hostConfigOf(body)["CapDrop"], ["NET_RAW", "MKNOD"]);
});

test("a create that already drops every capability keeps its list", () => {
  const body = forwardedBody(create({ Binds: ["/work/agent/data:/x"], CapDrop: ["ALL"] }));
  assert.deepEqual(hostConfigOf(body)["CapDrop"], ["ALL"]);
});

test("an image volume declared for the same path as a workspace bind gets no anonymous volume", () => {
  const decision = create({ Binds: ["/work/agent/data:/data"] }, {}, { Volumes: { "/data/": {} } });
  const body = forwardedBody(decision);
  assert.deepEqual(hostConfigOf(body)["Binds"], []);
  assert.deepEqual(body["Volumes"], {});
});
