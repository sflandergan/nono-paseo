# Task 4: Judge and rewrite host bind mounts in the Docker request policy

**Objective:** Accept host bind mounts inside the workspace directory in both request forms and rewrite them to mounts of the Docker workspace volume.

**Dependencies:** Tasks 1 and 2.

**Consumes:**

```ts
// AgentDockerObjectsSnapshot
mountPermission: { allowed: true; workspaceDirectory: AbsolutePath } | { allowed: false; reason: string }
// docker-workspace-mounts/docker-workspace-volume.ts
dockerWorkspaceVolumeName(agentId: AgentId): VolumeName
// runtime-security/absolute-path.ts
isPathWithin(scope: AbsolutePath, candidate: AbsolutePath): boolean
// resolved-path.ts
type ResolvedPath
parseResolvedPath(value: unknown): ResolvedPath | null
```

**Context:** The request policy is pure: no filesystem or daemon calls. A field policy's `references` collects what the proxy must look up; the proxy answers through `ResolvedDockerObjects`; `review` judges; the route's `decide` rewrites. Task 5 makes the proxy answer for host bind sources; until then they are refused as unresolved. All paths below are under `src/runtime-security/docker-access/`.

**Files:**
- Create: `docker-workspace-mounts/host-bind-source.ts`
- Create: `request-policy/route-policies/container-create/host-bind-mounts.ts`
- Create: `request-policy/route-policies/container-create/docker-workspace-mounts.ts`
- Modify: `request-policy/route-policies/container-create/mount-fields.ts`, `container-create-policy.ts`
- Modify: `request-policy/docker-object-references.ts`, `resolved-docker-objects.ts`, `docker-route-policy.ts`, `docker-request-policy.ts`, `docker-policy-decision.ts`
- Modify: `docker-api-version.ts`, `docker-object-resolution.ts`
- Test: `test/runtime-security/docker-access/request-policy/docker-workspace-mount-policy.test.ts`
- Modify: `request-policy-test-support.ts`, `container-create-policy.test.ts`

**Interfaces produced:**

```ts
type HostBindSource   // branded absolute path as the client wrote it
parseHostBindSource(value: unknown): HostBindSource | null
type ContainerPath    // branded normalised container path
parseContainerPath(value: unknown): ContainerPath | null
type HostBindSourceResolution =
  | { kind: "resolved"; path: ResolvedPath; exists: boolean }
  | { kind: "unresolvable"; reason: string }
// ResolvedDockerObjects gains:
hostBindSource(source: HostBindSource): HostBindSourceResolution | null
daemonReportsSelinux(): boolean | null
// DockerObjectReferences gains: hostBindSources: readonly HostBindSource[]; selinuxRelabel: boolean
interface DockerWorkspaceMountPreparation { directoriesToCreate: readonly ResolvedPath[] }
// Allow gains: dockerWorkspaceMounts?: DockerWorkspaceMountPreparation
// DockerRoutePolicy.decide gains a 4th argument: daemonApiVersion: DockerApiVersion
VOLUME_SUBPATH_API_VERSION: DockerApiVersion   // "1.45"
```

- [ ] **Step 1: Extend the test support**

In `request-policy-test-support.ts`, add to `ResolvedObjectOptions`:

```ts
  readonly hostBindSources?: Readonly<Record<string, HostBindSourceResolution>>;
  readonly selinux?: boolean | null;
```

and to the object `resolvedObjects` returns:

```ts
    hostBindSource: (source) => options.hostBindSources?.[source] ?? null,
    daemonReportsSelinux: () => (options.selinux === undefined ? false : options.selinux),
```

- [ ] **Step 2: Write the failing tests**

`test/runtime-security/docker-access/request-policy/docker-workspace-mount-policy.test.ts`:

```ts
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

function forwardedBody(decision: DockerPolicyDecision): Record<string, any> {
  assert.equal(decision.decision, "allow", JSON.stringify(decision));
  return JSON.parse(decision.request.body as string);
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
  assert.deepEqual(body["HostConfig"]["Mounts"], [volumeMount("/w", true)]);
});

test("a bind in Mounts is rewritten while a named volume and a temporary mount stay as sent", () => {
  const named = { Type: "volume", Source: "agent-data", Target: "/named" };
  const temporary = { Type: "tmpfs", Target: "/scratch" };
  const bind = { Type: "bind", Source: "/work/agent/data", Target: "/data", ReadOnly: true };
  const body = forwardedBody(create({ Mounts: [named, bind, temporary] }));
  assert.deepEqual(body["HostConfig"]["Mounts"], [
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

test("a missing source in a Mounts bind that does not ask for it to be created is refused and names the path", () => {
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

test("shared and slave propagation, unknown options, and ro with rw are refused", () => {
  for (const options of ["shared", "rshared", "slave", "rslave", "nocopy", "ro,rw", "ro:extra"]) {
    assertDenies(create({ Binds: [`/work/agent/data:/x:${options}`] }), {
      status: "forbidden",
      reason: /"\/work\/agent\/data" is not allowed/,
    });
  }
});

test("bind settings other than creating the source and private propagation are refused", () => {
  for (const bindOptions of [{ Propagation: "rshared" }, { NonRecursive: true }]) {
    const mount = { Type: "bind", Source: "/work/agent/data", Target: "/x", BindOptions: bindOptions };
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
  assert.deepEqual(body["HostConfig"]["CapDrop"], ["NET_RAW", "MKNOD"]);
});

test("a create that already drops every capability keeps its list", () => {
  const body = forwardedBody(create({ Binds: ["/work/agent/data:/x"], CapDrop: ["ALL"] }));
  assert.deepEqual(body["HostConfig"]["CapDrop"], ["ALL"]);
});

test("an image volume declared for the same path as a workspace bind gets no anonymous volume", () => {
  const decision = create(
    { Binds: ["/work/agent/data:/data"] },
    {},
    { Volumes: { "/data/": {} } },
  );
  const body = forwardedBody(decision);
  assert.deepEqual(body["HostConfig"]["Binds"], []);
  assert.deepEqual(body["Volumes"], {});
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/request-policy/docker-workspace-mount-policy.test.ts`
Expected: FAIL (refusals say `host bind mount ... mount one of the agent's named volumes instead`)

- [ ] **Step 4: Add the value object, references, answers, and decision types**

`docker-workspace-mounts/host-bind-source.ts`:

```ts
/** The source of a host bind mount: an absolute host path as the client wrote it. */

declare const hostBindSourceBrand: unique symbol;

export type HostBindSource = string & { readonly [hostBindSourceBrand]: "HostBindSource" };

/** An absolute path without NUL, or `null`. */
export function parseHostBindSource(value: unknown): HostBindSource | null {
  return typeof value === "string" && value.startsWith("/") && !value.includes("\0")
    ? (value as HostBindSource)
    : null;
}
```

`docker-object-references.ts`: import `type { HostBindSource } from "../docker-workspace-mounts/host-bind-source.ts"`; add to the interface:

```ts
  /** Host paths for the proxy to resolve with symlinks followed; refused by policy, not lookup. */
  readonly hostBindSources: readonly HostBindSource[];
  /** A bind asks for SELinux relabelling, so the proxy asks the daemon whether it uses SELinux. */
  readonly selinuxRelabel: boolean;
```

add `hostBindSources: [],` and `selinuxRelabel: false,` to `noDockerObjectReferences`, and to `mergeDockerObjectReferences`:

```ts
    hostBindSources: parts.flatMap((part) => part.hostBindSources),
    selinuxRelabel: parts.some((part) => part.selinuxRelabel),
```

`resolved-docker-objects.ts`: add the imports of `HostBindSource` and `ResolvedPath`, add before `ResolvedDockerObjects`:

```ts
/** Where a host bind source leads on the host, or why that cannot be said. */
export type HostBindSourceResolution =
  | { readonly kind: "resolved"; readonly path: ResolvedPath; readonly exists: boolean }
  | { readonly kind: "unresolvable"; readonly reason: string };
```

and to `ResolvedDockerObjects`:

```ts
  /** `null` when the source was not resolved. */
  hostBindSource(source: HostBindSource): HostBindSourceResolution | null;
  /** Whether the daemon reports SELinux; `null` when that cannot be determined. */
  daemonReportsSelinux(): boolean | null;
```

`docker-object-resolution.ts`: add to the returned `resolved` object:

```ts
      hostBindSource: () => null,
      daemonReportsSelinux: () => null,
```

`docker-policy-decision.ts`: import `type { ResolvedPath } from "../resolved-path.ts"`, add:

```ts
/** What the proxy must do before it forwards a create with Docker workspace mounts. */
export interface DockerWorkspaceMountPreparation {
  /** Missing sources inside the workspace directory. */
  readonly directoriesToCreate: readonly ResolvedPath[];
}
```

and to `Allow`:

```ts
  readonly dockerWorkspaceMounts?: DockerWorkspaceMountPreparation;
```

`docker-route-policy.ts`: add `daemonApiVersion: DockerApiVersion,` as the fourth parameter of `decide`.

`docker-request-policy.ts`: in `judgeRequestIn`, call `policy.decide(reviewed, agent, dockerObjects, daemonApiVersion)`.

`docker-api-version.ts`: add after `REVIEWED_DOCKER_API_VERSION`:

```ts
const volumeSubpathApiVersion = parseDockerApiVersion("1.45");
if (volumeSubpathApiVersion === null) {
  throw new Error("The volume subpath Docker API version must have the major.minor form.");
}

/** The oldest Docker API version with volume subpaths (Docker 26). */
export const VOLUME_SUBPATH_API_VERSION: DockerApiVersion = volumeSubpathApiVersion;
```

- [ ] **Step 5: Create `host-bind-mounts.ts`**

```ts
import { posix } from "node:path";
import { isPathWithin } from "../../../../absolute-path.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import {
  parseHostBindSource,
  type HostBindSource,
} from "../../../docker-workspace-mounts/host-bind-source.ts";
import { isJsonObject } from "../../../strict-json.ts";
import { deny, type Deny } from "../../docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";

/**
 * The host bind mounts of a container create, read from a `Binds` entry or a `Mounts` entry of
 * type `bind`, and the one rule set both are judged by.
 */

/** A normalised absolute path inside a container, without a trailing slash. */
export type ContainerPath = string & { readonly [containerPathBrand]: "ContainerPath" };

export interface HostBindMount {
  readonly source: HostBindSource;
  readonly target: ContainerPath;
  readonly readOnly: boolean;
  readonly createMissingSource: boolean;
  /** The client asked for SELinux relabelling with `z` or `Z`. */
  readonly relabel: boolean;
}

declare const containerPathBrand: unique symbol;

const ACCEPTED_BIND_OPTIONS: readonly string[] = [
  "ro",
  "rw",
  "rprivate",
  "cached",
  "delegated",
  "consistent",
  "z",
  "Z",
];

/** `null` when the entry is not `<absolute source>:<target>[:<options>]`. */
export function hostBindMountOfBind(entry: unknown): HostBindMount | Deny | null {
  if (typeof entry !== "string") return null;
  const [sourcePart = "", targetPart, optionList, ...extra] = entry.split(":");
  const source = parseHostBindSource(sourcePart);
  if (source === null || targetPart === undefined) return null;
  if (extra.length > 0) return refusal(source, "a Binds entry is source:target[:options]");
  const target = parseContainerPath(targetPart);
  if (target === null) return refusal(source, `target "${targetPart}" must be absolute`);
  const options = optionList === undefined ? [] : optionList.split(",");
  const unknown = options.find((option) => !ACCEPTED_BIND_OPTIONS.includes(option));
  if (unknown !== undefined) return refusal(source, `bind option "${unknown}" is not allowed`);
  if (options.includes("ro") && options.includes("rw")) {
    return refusal(source, 'bind options "ro" and "rw" contradict each other');
  }
  return {
    source,
    target,
    readOnly: options.includes("ro"),
    createMissingSource: true,
    relabel: options.includes("z") || options.includes("Z"),
  };
}

export function isBindMountEntry(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value) && value["Type"] === "bind";
}

/** The host bind mount of a `Mounts` entry of type `bind` whose fields were already reviewed. */
export function hostBindMountOfMount(entry: Record<string, unknown>): HostBindMount | Deny {
  const source = parseHostBindSource(entry["Source"]);
  if (source === null) {
    return deny(
      `bind mount source "${String(entry["Source"])}" must be an absolute host path`,
      "forbidden",
    );
  }
  const targetPart = entry["Target"];
  const target = parseContainerPath(targetPart);
  if (target === null) return refusal(source, `target "${String(targetPart)}" must be absolute`);
  const readOnly = entry["ReadOnly"] ?? false;
  if (typeof readOnly !== "boolean") return refusal(source, "ReadOnly must be a boolean");
  const bindOptions = entry["BindOptions"];
  return {
    source,
    target,
    readOnly,
    createMissingSource: isJsonObject(bindOptions) && bindOptions["CreateMountpoint"] === true,
    relabel: false,
  };
}

/** Accepts a host bind mount only as a Docker workspace mount. */
export function reviewHostBindMount(
  mount: HostBindMount,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const permission = agent.mountPermission;
  if (!permission.allowed) {
    return refusal(mount.source, `this agent may not use Docker workspace mounts: ${permission.reason}`);
  }
  const resolution = dockerObjects.hostBindSource(mount.source);
  if (resolution === null) return refusal(mount.source, "it was not resolved");
  if (resolution.kind === "unresolvable") return refusal(mount.source, resolution.reason);
  if (!isPathWithin(permission.workspaceDirectory, resolution.path)) {
    return refusal(
      mount.source,
      `it resolves outside the workspace directory "${permission.workspaceDirectory}"`,
    );
  }
  if (!resolution.exists && !mount.createMissingSource) {
    return refusal(mount.source, `the path "${resolution.path}" does not exist`);
  }
  if (mount.relabel && dockerObjects.daemonReportsSelinux() !== false) {
    return refusal(mount.source, "SELinux relabelling is not supported");
  }
  return null;
}

/** Normalises an absolute container path; `null` for anything else. */
export function parseContainerPath(value: unknown): ContainerPath | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const normalised = posix.normalize(value);
  const trimmed =
    normalised.length > 1 && normalised.endsWith("/") ? normalised.slice(0, -1) : normalised;
  return trimmed as ContainerPath;
}

function refusal(source: HostBindSource, why: string): Deny {
  return deny(`host bind mount "${source}" is not allowed: ${why}`, "forbidden");
}
```

- [ ] **Step 6: Update `mount-fields.ts`**

Replace the header comment with "The `Binds`, `Volumes`, and `Mounts` field policies of a container create body: the agent's named volumes, generated anonymous volumes, temporary mounts, and Docker workspace mounts." Add imports: `oneOf` to the expressions import, `isDeny` to the decision import, and

```ts
import {
  noDockerObjectReferences,
  type DockerObjectReferences,
} from "../../docker-object-references.ts";
import {
  hostBindMountOfBind,
  hostBindMountOfMount,
  isBindMountEntry,
  reviewHostBindMount,
  type HostBindMount,
} from "./host-bind-mounts.ts";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import type { Deny } from "../../docker-policy-decision.ts";
```

Add after `mountFields`:

```ts
/** The reviewed fields of a `HostConfig.Mounts` entry of type `bind`. */
const bindMountFields: DockerFieldPolicies = {
  ...mountFields,
  VolumeOptions: mustBeEmpty,
  TmpfsOptions: mustBeEmpty,
  BindOptions: nestedFields({
    CreateMountpoint: unrestricted,
    Propagation: oneOf(["", "rprivate"]),
  }),
};
```

Replace `bindEntry` and `mountEntry`:

```ts
function bindEntry(): DockerFieldPolicy {
  return {
    references: (value) => hostBindReferences(hostBindMountOfBind(value)),
    review: (value, _field, agent, dockerObjects) => {
      if (typeof value !== "string" || value === "") {
        return deny("Binds entries must be non-empty strings", "forbidden");
      }
      const hostBind = hostBindMountOfBind(value);
      if (hostBind !== null) {
        return isDeny(hostBind) ? hostBind : reviewHostBindMount(hostBind, agent, dockerObjects);
      }
      const [source = "", ...rest] = value.split(":");
      if (rest.length === 0) {
        return source.startsWith("/")
          ? null
          : deny(
              `anonymous volume target "${value}" must be an absolute container path`,
              "forbidden",
            );
      }
      if (source === "" || /^[/~.]/.test(source) || /[/\\]/.test(source)) {
        return deny(
          `host bind mount "${source}" is not allowed; mount one of the agent's named volumes instead`,
          "forbidden",
        );
      }
      const name = parseVolumeName(source);
      return name !== null && agent.volumes.has(name)
        ? null
        : deny(`volume "${source}" does not belong to this agent`, "forbidden");
    },
  };
}

function mountEntry(): DockerFieldPolicy {
  return {
    references: (value) =>
      isBindMountEntry(value)
        ? hostBindReferences(hostBindMountOfMount(value))
        : noDockerObjectReferences,
    review: (value, field, agent, dockerObjects) => {
      if (!isJsonObject(value)) return deny(`${field} entries must be objects`, "forbidden");
      if (isBindMountEntry(value)) return reviewBindMount(value, agent, dockerObjects);
      const denial = reviewFields(mountFields, value, "mount", agent, dockerObjects);
      if (denial !== null) return denial;
      const source = value["Source"];
      const hasSource = typeof source === "string" && source !== "";
      if (value["Type"] === "tmpfs") {
        return hasSource ? deny("a tmpfs mount must not have a Source", "forbidden") : null;
      }
      const name = parseVolumeName(source);
      return !hasSource || (name !== null && agent.volumes.has(name))
        ? null
        : deny(`volume "${String(source)}" does not belong to this agent`, "forbidden");
    },
  };
}
```

Replace `mountType`'s review with:

```ts
    review: (value) =>
      value === "volume" || value === "tmpfs" || value === "bind"
        ? null
        : deny(
            `mount type "${String(value)}" is not allowed; only bind, volume, and tmpfs mounts are reviewed`,
            "forbidden",
          ),
```

Add at the end of the file:

```ts
function reviewBindMount(
  entry: Record<string, unknown>,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Deny | null {
  const denial = reviewFields(bindMountFields, entry, "mount", agent, dockerObjects);
  if (denial !== null) return denial;
  const hostBind = hostBindMountOfMount(entry);
  return isDeny(hostBind) ? hostBind : reviewHostBindMount(hostBind, agent, dockerObjects);
}

function hostBindReferences(hostBind: HostBindMount | Deny | null): DockerObjectReferences {
  return hostBind === null || isDeny(hostBind)
    ? noDockerObjectReferences
    : {
        ...noDockerObjectReferences,
        hostBindSources: [hostBind.source],
        selinuxRelabel: hostBind.relabel,
      };
}
```

- [ ] **Step 7: Create the rewrite, `container-create/docker-workspace-mounts.ts`**

```ts
import { posix } from "node:path";
import type { AgentDockerObjectsSnapshot } from "../../../agent-docker-objects.ts";
import { dockerWorkspaceVolumeName } from "../../../docker-workspace-mounts/docker-workspace-volume.ts";
import type { ResolvedPath } from "../../../resolved-path.ts";
import { isJsonObject } from "../../../strict-json.ts";
import { isDeny, type Deny } from "../../docker-policy-decision.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import {
  parseContainerPath,
  hostBindMountOfBind,
  hostBindMountOfMount,
  isBindMountEntry,
  type HostBindMount,
} from "./host-bind-mounts.ts";

/**
 * Rewrites the reviewed host bind mounts of a container create into mounts of the Docker workspace
 * volume, and drops device creation where the container can reach the workspace directory.
 */

export interface DockerWorkspaceMountRewrite {
  readonly body: Record<string, unknown>;
  /** The host bind mounts that became Docker workspace mounts. */
  readonly hostBinds: readonly HostBindMount[];
  readonly directoriesToCreate: readonly ResolvedPath[];
}

const DEVICE_CAPABILITY_DROPS: readonly string[] = ["MKNOD", "CAP_MKNOD", "ALL"];

/** Returns a new body; a body without host bind mounts or `VolumesFrom` is returned unchanged. */
export function withDockerWorkspaceMounts(
  body: Readonly<Record<string, unknown>>,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): DockerWorkspaceMountRewrite {
  const hostConfig = isJsonObject(body["HostConfig"]) ? body["HostConfig"] : {};
  const { binds, mounts } = readMountEntries(hostConfig);
  const boundByBinds = binds.flatMap(({ hostBind }) => hostBind ?? []);
  const hostBinds = [...boundByBinds, ...mounts.flatMap(({ hostBind }) => hostBind ?? [])];
  if (hostBinds.length === 0 && listField(hostConfig, "VolumesFrom").length === 0) {
    return { body: { ...body }, hostBinds, directoriesToCreate: [] };
  }
  const asVolume = (hostBind: HostBindMount) => volumeMount(hostBind, agent, dockerObjects);
  const rewritten = {
    ...hostConfig,
    ...(boundByBinds.length === 0
      ? {}
      : { Binds: binds.filter(({ hostBind }) => hostBind === null).map(({ entry }) => entry) }),
    ...(hostBinds.length === 0
      ? {}
      : {
          Mounts: [
            ...mounts.map(({ entry, hostBind }) =>
              hostBind === null ? entry : asVolume(hostBind),
            ),
            ...boundByBinds.map(asVolume),
          ],
        }),
    CapDrop: withoutDeviceCreation(listField(hostConfig, "CapDrop")),
  };
  return {
    body: withoutShadowedVolumes({ ...body, HostConfig: rewritten }, hostBinds),
    hostBinds,
    directoriesToCreate: missingSources(hostBinds, dockerObjects),
  };
}

/** Each `Binds` and `Mounts` entry with the host bind mount it describes, if it is one. */
function readMountEntries(hostConfig: Readonly<Record<string, unknown>>) {
  return {
    binds: listField(hostConfig, "Binds").map((entry) => ({
      entry,
      hostBind: reviewed(hostBindMountOfBind(entry)),
    })),
    mounts: listField(hostConfig, "Mounts").map((entry) => ({
      entry,
      hostBind: isBindMountEntry(entry) ? reviewed(hostBindMountOfMount(entry)) : null,
    })),
  };
}

function volumeMount(
  mount: HostBindMount,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
): Record<string, unknown> {
  const permission = agent.mountPermission;
  const resolution = dockerObjects.hostBindSource(mount.source);
  if (!permission.allowed || resolution?.kind !== "resolved") {
    throw new Error(`Host bind mount "${mount.source}" was rewritten before it was reviewed.`);
  }
  const subpath = posix.relative(permission.workspaceDirectory, resolution.path);
  return {
    Type: "volume",
    Source: dockerWorkspaceVolumeName(agent.agentId),
    Target: mount.target,
    ReadOnly: mount.readOnly,
    // NoCopy keeps bind behaviour: Docker would otherwise copy image files into an empty directory.
    VolumeOptions: { NoCopy: true, ...(subpath === "" ? {} : { Subpath: subpath }) },
  };
}

function withoutDeviceCreation(dropped: readonly unknown[]): readonly unknown[] {
  const already = dropped.some(
    (entry) => typeof entry === "string" && DEVICE_CAPABILITY_DROPS.includes(entry.toUpperCase()),
  );
  return already ? dropped : [...dropped, "MKNOD"];
}

/** A `Volumes` entry for a bound path would add an anonymous volume at the same target. */
function withoutShadowedVolumes(
  body: Record<string, unknown>,
  hostBinds: readonly HostBindMount[],
): Record<string, unknown> {
  const volumes = body["Volumes"];
  if (!isJsonObject(volumes)) return body;
  const targets = new Set<string>(hostBinds.map((mount) => mount.target));
  const kept = Object.entries(volumes).filter(
    ([target]) => !targets.has(parseContainerPath(target) ?? target),
  );
  return { ...body, Volumes: Object.fromEntries(kept) };
}

function missingSources(
  hostBinds: readonly HostBindMount[],
  dockerObjects: ResolvedDockerObjects,
): readonly ResolvedPath[] {
  const missing = hostBinds.flatMap((mount) => {
    const resolution = dockerObjects.hostBindSource(mount.source);
    return resolution?.kind === "resolved" && !resolution.exists ? [resolution.path] : [];
  });
  return [...new Set(missing)];
}

function reviewed(hostBind: HostBindMount | Deny | null): HostBindMount | null {
  if (hostBind !== null && isDeny(hostBind)) {
    throw new Error(`A refused host bind mount reached the rewrite: ${hostBind.reason}`);
  }
  return hostBind;
}

function listField(object: Readonly<Record<string, unknown>>, field: string): readonly unknown[] {
  const value = object[field];
  return Array.isArray(value) ? value : [];
}
```

- [ ] **Step 8: Use the rewrite in `container-create-policy.ts`**

Add imports:

```ts
import {
  compareDockerApiVersions,
  olderDockerApiVersion,
  REVIEWED_DOCKER_API_VERSION,
  VOLUME_SUBPATH_API_VERSION,
  type DockerApiVersion,
} from "../../../docker-api-version.ts";
import { forwardPath } from "../../docker-forward-path.ts";
import type { ResolvedDockerObjects } from "../../resolved-docker-objects.ts";
import { withDockerWorkspaceMounts } from "./docker-workspace-mounts.ts";
```

Replace `decideContainerCreate`:

```ts
/**
 * Allows a create whose body carries the owner label: host bind mounts become Docker workspace
 * mounts, forwarded at an API version with volume subpaths, and each anonymous volume gets a name.
 */
function decideContainerCreate(
  request: ReviewedDockerRequest,
  agent: AgentDockerObjectsSnapshot,
  dockerObjects: ResolvedDockerObjects,
  daemonApiVersion: DockerApiVersion,
): DockerPolicyDecision {
  if (request.body === null) return deny("a container create needs a JSON body", "malformed");
  const rewrite = withDockerWorkspaceMounts(request.body, agent, dockerObjects);
  const body = withOwnerLabel(rewrite.body, agent.agentId);
  const [first] = rewrite.hostBinds;
  if (first === undefined) return allowWithAnonymousVolumes(request, body);
  if (compareDockerApiVersions(daemonApiVersion, VOLUME_SUBPATH_API_VERSION) < 0) {
    return deny(
      `host bind mount "${first.source}" is not allowed: Docker workspace mounts need Docker 26 or newer (API ${VOLUME_SUBPATH_API_VERSION}), and this daemon supports API ${daemonApiVersion}`,
      "forbidden",
    );
  }
  const allowed = allowWithAnonymousVolumes(
    atSubpathApiVersion(request, dockerObjects, daemonApiVersion),
    body,
  );
  return {
    ...allowed,
    dockerWorkspaceMounts: { directoriesToCreate: rewrite.directoriesToCreate },
  };
}

/** The request with its forward path raised to the oldest version that accepts a subpath. */
function atSubpathApiVersion(
  request: ReviewedDockerRequest,
  dockerObjects: ResolvedDockerObjects,
  daemonApiVersion: DockerApiVersion,
): ReviewedDockerRequest {
  const version =
    request.routeMatch.version ??
    olderDockerApiVersion(REVIEWED_DOCKER_API_VERSION, daemonApiVersion);
  if (compareDockerApiVersions(version, VOLUME_SUBPATH_API_VERSION) >= 0) return request;
  const path = forwardPath(request.routeMatch, VOLUME_SUBPATH_API_VERSION, dockerObjects);
  return { ...request, forward: { ...request.forward, path } };
}
```

- [ ] **Step 9: Update the old expectations in `container-create-policy.test.ts`**

- "a Binds source with a host or separator path is denied": remove the `/etc` case (it keeps `./data`, `~/data`, `evil/path`).
- "a host directory requested as a mount is denied": expect reason `'host bind mount "/etc" is not allowed: this agent may not use Docker workspace mounts: not granted'`.
- "volumes-from and links naming the agent's container are forwarded by full ID" and "volumes-from without a suffix forwards only the full ID": add `CapDrop: ["MKNOD"]` to the expected `HostConfig`.

- [ ] **Step 10: Verify**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass, including the 17 new tests

- [ ] **Step 11: Commit**

```bash
git add src/runtime-security test/runtime-security
git commit -m "Accept host bind mounts inside the workspace directory in the Docker request policy (#24)"
```
