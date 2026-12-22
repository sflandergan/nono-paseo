# Task 5: Resolve sources and prepare the Docker workspace volume in the proxy

**Objective:** Make the Docker daemon proxy resolve host bind sources, check the workspace directory identity, create missing sources and the Docker workspace volume, and guard requests that open that volume.

**Dependencies:** Tasks 1, 2, and 4.

**Consumes:**

```ts
// AgentDockerObjects
agentId: AgentId
mountPermission(): MountPermission
workspaceDirectoryIdentity(): WorkspaceDirectoryIdentity | null
dockerWorkspaceVolume(): DockerWorkspaceVolume | null        // { name, workspaceDirectory }
recordDockerWorkspaceVolume(volume: DockerWorkspaceVolume): Promise<void>
// docker-workspace-mounts/
isUnchanged(identity: WorkspaceDirectoryIdentity): Promise<boolean>
dockerWorkspaceVolumeName(agentId: AgentId): VolumeName
type HostBindSource
// runtime-security/absolute-path.ts
parseAbsolutePath(value: unknown): AbsolutePath | null
// symlink-resolution.ts
resolveSymlinks(path: AbsolutePath): Promise<{ path: ResolvedPath; exists: boolean }>
// request-policy/
type HostBindSourceResolution = { kind: "resolved"; path: ResolvedPath; exists: boolean } | { kind: "unresolvable"; reason: string }
DockerObjectReferences.hostBindSources, DockerObjectReferences.selinuxRelabel
ResolvedDockerObjects.hostBindSource(source), ResolvedDockerObjects.daemonReportsSelinux()
Allow.dockerWorkspaceMounts?: { directoriesToCreate: readonly ResolvedPath[] }
```

**Context:** All paths below are under `src/runtime-security/docker-access/`. The Docker workspace volume is driver `local`, options `{type: "none", o: "bind", device: <workspace directory>}`, with the owner label `nono-paseo.agent`. It is recorded before it is created. An existing volume of that name is used only when its driver options match. The identity check applies to creates with host bind mounts and, once a volume exists, to container start, restart, and archive read or upload. A missing source is created with a plain recursive `mkdir`; the race is an accepted risk (ADR 0008).

**Files:**
- Create: `docker-workspace-mounts/workspace-directory-check.ts`
- Create: `docker-workspace-mounts/resolve-host-bind-sources.ts`
- Create: `docker-workspace-mounts/docker-workspace-volume-provisioning.ts`
- Create: `docker-daemon-selinux.ts`
- Create: `request-policy/docker-workspace-volume-redaction.ts`
- Create: `docker-daemon-proxy/docker-proxy-context.ts`, `docker-daemon-proxy/docker-workspace-mount-requests.ts`
- Modify (import of `DockerProxyContext`): `docker-daemon-proxy/docker-daemon-proxy.ts`, `http-request-relay.ts`, `upgrade-request-relay.ts`, `provision-docker-builder-on-request.ts`
- Modify: `docker-daemon-proxy/docker-request-decision.ts`, `request-policy/docker-route-policy.ts`, `request-policy/route-policies/container-operation-route-policies.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`

**Interfaces produced:**

```ts
canOpenWorkspace(objects: AgentDockerObjects): Promise<boolean>
replacedReason(objects: AgentDockerObjects): string
redactVolume(replyJson: unknown, volume: DockerWorkspaceVolume): unknown
redactVolumeText(text: string, volume: DockerWorkspaceVolume): string
// docker-daemon-proxy/docker-proxy-context.ts: DockerProxyContext, moved from docker-request-decision.ts
// DockerRoutePolicy gains: opensVolumes?: true
```

- [ ] **Step 1: Extend the fake daemon**

In `fake-docker-daemon.ts`:

Add to the `FakeDockerDaemon` interface (and change `addVolume`):

```ts
  /** The `GET /info` reply. */
  info: unknown;
  /** Makes the daemon answer `GET /volumes/{name}` with a `local` volume with these options. */
  addVolume(name: string, options?: Readonly<Record<string, string>>): void;
  /** The volume of this name, or `undefined`. */
  volume(name: string): FakeVolume | undefined;
```

Add the exported type:

```ts
export interface FakeVolume {
  readonly Name: string;
  readonly Driver: string;
  readonly Options: unknown;
  readonly Labels: unknown;
}
```

Change `const volumes = new Set<string>();` to `const volumes = new Map<string, FakeVolume>();`, change the `volumes: Set<string>` parameter types to `Map<string, FakeVolume>`, initialise `info: { SecurityOptions: ["name=seccomp,profile=builtin"] },`, and implement:

```ts
    addVolume: (name, options) => {
      volumes.set(name, { Name: name, Driver: "local", Options: options ?? null, Labels: {} });
    },
    volume: (name) => volumes.get(name),
```

In `answer`, add `case "GET info": return reply(res, 200, daemon.info);`, and replace the `GET volumes/:ref` and `DELETE volumes/:ref` cases:

```ts
    case "GET volumes/:ref": {
      const volume = volumes.get(decodeURIComponent(reference));
      return volume === undefined
        ? reply(res, 404, { message: "no such volume" })
        : reply(res, 200, volume);
    }
    case "DELETE volumes/:ref":
      if (daemon.volumeRemoveStatus === 204) volumes.delete(decodeURIComponent(reference));
      return reply(
        res,
        daemon.volumeRemoveStatus,
        daemon.volumeRemoveStatus === 204 ? "" : { message: "volume is in use" },
      );
```

Replace `createVolume`:

```ts
/** Creates a volume, or answers with the existing one of that name as Docker does. */
function createVolume(
  volumes: Map<string, FakeVolume>,
  res: ServerResponse,
  body: string,
): void {
  const request = requestBody(body);
  const name =
    typeof request["Name"] === "string" && request["Name"] !== ""
      ? request["Name"]
      : randomBytes(16).toString("hex");
  const volume = volumes.get(name) ?? {
    Name: name,
    Driver: "local",
    Options: request["DriverOpts"] ?? null,
    Labels: request["Labels"] ?? {},
  };
  volumes.set(name, volume);
  reply(res, 201, volume);
}
```

- [ ] **Step 2: Write the failing tests**

`docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`:

```ts
import assert from "node:assert/strict";
import { mkdir, rename, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { dockerWorkspaceVolumeName } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import { readWorkspaceDirectoryIdentity } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/workspace-directory-identity.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import {
  createAgentContainer,
  messageOf,
  send,
  startFixture,
  temporaryDirectory,
  type ProxyFixture,
  type ProxyReply,
} from "./proxy-test-support.ts";

/** Docker workspace mounts through the Docker daemon proxy, against a fake daemon. */

const VOLUME = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));

async function startWorkspaceFixture(t: TestContext) {
  const fixture = await startFixture(t);
  const root = await temporaryDirectory(t, "workspace-");
  await mkdir(join(root, "workspace"));
  const workspace = await resolveDirectoryPath(join(root, "workspace"), "workspace directory");
  await fixture.resources.recordWorkspaceDirectory(
    await readWorkspaceDirectoryIdentity(workspace),
    { allowed: true, workspaceDirectory: workspace },
  );
  return { ...fixture, root, workspace };
}

function createWith(
  fixture: ProxyFixture,
  name: string,
  hostConfig: Record<string, unknown>,
): Promise<ProxyReply> {
  return send(
    fixture,
    "POST",
    `/v1.56/containers/create?name=${name}`,
    JSON.stringify({ Image: "alpine", HostConfig: hostConfig }),
  );
}

function createBinding(fixture: ProxyFixture, name: string, source: string): Promise<ProxyReply> {
  return createWith(fixture, name, { Binds: [`${source}:/data`] });
}

test("a create with a host bind mount inside the workspace directory creates the Docker workspace volume and forwards a mount of it", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/data`);
  assert.equal(reply.status, 201, reply.text);
  assert.deepEqual(fixture.daemon.volume(VOLUME)?.Options, {
    type: "none",
    o: "bind",
    device: fixture.workspace,
  });
  assert.deepEqual(fixture.daemon.volume(VOLUME)?.Labels, { "nono-paseo.agent": "agent-1" });
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].Source, VOLUME);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "data");
  assert.equal(fixture.resources.dockerWorkspaceVolume()?.name, VOLUME);
});

test("a missing directory named by a host bind mount is created before the container", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/new/deep`);
  assert.equal(reply.status, 201, reply.text);
  assert.equal((await stat(join(fixture.workspace, "new", "deep"))).isDirectory(), true);
});

test("a host bind mount leading outside the workspace directory through a symlink or parent segments is refused before anything is created", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await symlink(fixture.root, join(fixture.workspace, "out"));
  for (const source of [
    `${fixture.workspace}/out`,
    `${fixture.workspace}/out/new`,
    `${fixture.workspace}/../outside`,
  ]) {
    const reply = await createBinding(fixture, "app", source);
    assert.equal(reply.status, 403, source);
    assert.match(messageOf(reply), /resolves outside the workspace directory/);
  }
  assert.equal(fixture.daemon.volume(VOLUME), undefined);
  assert.equal(fixture.daemon.forwarded.length, 0);
  await assert.rejects(stat(join(fixture.root, "new")));
});

test("a host bind mount whose parent segments stay inside the workspace directory mounts the directory they lead to", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "a"));
  await mkdir(join(fixture.workspace, "b"));
  const reply = await createBinding(fixture, "app", `${fixture.workspace}/a/../b`);
  assert.equal(reply.status, 201, reply.text);
  const body = JSON.parse(fixture.daemon.forwarded.at(-1)!.body);
  assert.equal(body.HostConfig.Mounts[0].VolumeOptions.Subpath, "b");
});

test("after the workspace directory is replaced by a symlink, create, start, restart, and docker cp are refused", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  await rename(fixture.workspace, join(fixture.root, "moved"));
  await symlink(fixture.root, fixture.workspace);
  const forwardedBefore = fixture.daemon.forwarded.length;
  const replies = [
    await createBinding(fixture, "second", fixture.workspace),
    await send(fixture, "POST", "/v1.56/containers/app/start"),
    await send(fixture, "POST", "/v1.56/containers/app/restart"),
    await send(fixture, "GET", "/v1.56/containers/app/archive?path=/data"),
    await send(fixture, "PUT", "/v1.56/containers/app/archive?path=/data", "tar", "application/x-tar"),
  ];
  for (const reply of replies) {
    assert.equal(reply.status, 403, reply.text);
    assert.match(messageOf(reply), /was moved or replaced since the agent was opened; restore/);
  }
  assert.equal(fixture.daemon.forwarded.length, forwardedBefore);
});

test("a container of an agent without a Docker workspace volume starts without an identity check", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "app");
  assert.equal((await send(fixture, "POST", "/v1.56/containers/app/start")).status, 204);
});

test("a volume of the reserved name with other options is refused", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  fixture.daemon.addVolume(VOLUME, { type: "none", o: "bind", device: fixture.root });
  const reply = await createBinding(fixture, "app", fixture.workspace);
  assert.equal(reply.status, 500, reply.text);
  assert.match(messageOf(reply), /could not prepare the Docker workspace mount/);
  assert.equal(messageOf(reply).includes(VOLUME), false);
});

test("the agent cannot mount, inspect, or remove its Docker workspace volume by name", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  assert.equal((await createBinding(fixture, "app", fixture.workspace)).status, 201);
  assert.equal((await createWith(fixture, "raw", { Binds: [`${VOLUME}:/x`] })).status, 403);
  assert.equal((await send(fixture, "GET", `/v1.56/volumes/${VOLUME}`)).status, 403);
  assert.equal((await send(fixture, "DELETE", `/v1.56/volumes/${VOLUME}`)).status, 403);
  assert.deepEqual(
    fixture.daemon.forwarded.filter((entry) => entry.path.includes("/volumes/")),
    [],
  );
});

test("a relabel option is dropped without SELinux and refused with SELinux or an unreadable daemon answer", async (t) => {
  const fixture = await startWorkspaceFixture(t);
  const bind = { Binds: [`${fixture.workspace}:/w:z`] };
  assert.equal((await createWith(fixture, "plain", bind)).status, 201);
  for (const info of [{ SecurityOptions: ["name=selinux"] }, {}]) {
    fixture.daemon.info = info;
    const reply = await createWith(fixture, "labelled", bind);
    assert.equal(reply.status, 403, reply.text);
    assert.match(messageOf(reply), /SELinux relabelling is not supported/);
  }
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`
Expected: FAIL, creates answer 403 `... it was not resolved`

- [ ] **Step 4: Create the modules**

Move the `DockerProxyContext` interface with its JSDoc from `docker-request-decision.ts` to `docker-daemon-proxy/docker-proxy-context.ts`, with the type imports it needs and the header comment "What one running Docker daemon proxy works with." Import it from there in `docker-request-decision.ts`, `docker-daemon-proxy.ts`, `http-request-relay.ts`, `upgrade-request-relay.ts`, and `provision-docker-builder-on-request.ts`, and remove the imports `docker-request-decision.ts` no longer uses. Without the move, `docker-request-decision.ts` and `docker-workspace-mount-requests.ts` would import each other.

`docker-workspace-mounts/workspace-directory-check.ts`:

```ts
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import { isUnchanged } from "./workspace-directory-identity.ts";

/** Whether an agent's workspace directory may still be opened through Docker. */

/**
 * True when the directory of the recorded identity is unchanged and the Docker workspace volume,
 * if there is one, is bound to that same path.
 */
export async function canOpenWorkspace(objects: AgentDockerObjects): Promise<boolean> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) return false;
  const volume = objects.dockerWorkspaceVolume();
  if (volume !== null && volume.workspaceDirectory !== identity.realPath) return false;
  return isUnchanged(identity);
}

/** It does not suggest reopening the agent, because opening follows a symlink left at that path. */
export function replacedReason(objects: AgentDockerObjects): string {
  const directory =
    objects.dockerWorkspaceVolume()?.workspaceDirectory ??
    objects.workspaceDirectoryIdentity()?.realPath;
  return `the workspace directory "${directory}" was moved or replaced since the agent was opened; restore the original directory`;
}
```

`docker-workspace-mounts/resolve-host-bind-sources.ts`:

```ts
import { parseAbsolutePath } from "../../absolute-path.ts";
import { describeError } from "../../error-description.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { HostBindSourceResolution } from "../request-policy/resolved-docker-objects.ts";
import { resolveSymlinks } from "../symlink-resolution.ts";
import type { HostBindSource } from "./host-bind-source.ts";
import {
  canOpenWorkspace,
  replacedReason,
} from "./workspace-directory-check.ts";

/** Resolves the host bind sources of one request after checking the workspace directory. */

export type HostBindSourcesResolution =
  | { readonly kind: "replaced"; readonly source: HostBindSource; readonly reason: string }
  | {
      readonly kind: "resolved";
      readonly resolutions: ReadonlyMap<HostBindSource, HostBindSourceResolution>;
    };

/** Resolves nothing for an agent without the mount permission: the request policy refuses it. */
export async function resolveHostBindSources(
  sources: readonly HostBindSource[],
  objects: AgentDockerObjects,
): Promise<HostBindSourcesResolution> {
  const [first] = sources;
  if (first === undefined || !objects.mountPermission().allowed) {
    return { kind: "resolved", resolutions: new Map() };
  }
  if (!(await canOpenWorkspace(objects))) {
    return { kind: "replaced", source: first, reason: replacedReason(objects) };
  }
  const resolutions = await Promise.all(
    [...new Set(sources)].map(async (source) => [source, await resolve(source)] as const),
  );
  return { kind: "resolved", resolutions: new Map(resolutions) };
}

async function resolve(source: HostBindSource): Promise<HostBindSourceResolution> {
  const normalised = parseAbsolutePath(source);
  if (normalised === null) return { kind: "unresolvable", reason: "it is not an absolute path" };
  try {
    const { path, exists } = await resolveSymlinks(normalised);
    return { kind: "resolved", path, exists };
  } catch (error) {
    return { kind: "unresolvable", reason: `it cannot be resolved: ${describeError(error)}` };
  }
}
```

`docker-workspace-mounts/docker-workspace-volume-provisioning.ts`:

```ts
import { mkdir } from "node:fs/promises";
import type { AgentId } from "../../agent-id.ts";
import type { AgentDockerObjects } from "../agent-docker-objects.ts";
import type { DockerDaemonClient } from "../docker-daemon-client.ts";
import { daemonFailure } from "../docker-daemon-failure.ts";
import type { DockerWorkspaceMountPreparation } from "../request-policy/docker-policy-decision.ts";
import { OWNER_LABEL } from "../request-policy/owner-label.ts";
import { isJsonObject } from "../strict-json.ts";
import { dockerWorkspaceVolumeName, type DockerWorkspaceVolume } from "./docker-workspace-volume.ts";

/** Creates what a create with Docker workspace mounts needs on the host before it is forwarded. */

export async function provisionMounts(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
  preparation: DockerWorkspaceMountPreparation,
): Promise<void> {
  for (const directory of preparation.directoriesToCreate) {
    await mkdir(directory, { recursive: true });
  }
  await ensureDockerWorkspaceVolume(daemon, objects);
}

/**
 * Uses an existing volume only when it is bound to the workspace directory; otherwise records the
 * volume before creating it, so clean-up always finds it.
 */
async function ensureDockerWorkspaceVolume(
  daemon: DockerDaemonClient,
  objects: AgentDockerObjects,
): Promise<void> {
  const identity = objects.workspaceDirectoryIdentity();
  if (identity === null) throw new Error("the workspace directory is not recorded");
  const volume: DockerWorkspaceVolume = {
    name: dockerWorkspaceVolumeName(objects.agentId),
    workspaceDirectory: identity.realPath,
  };
  const existing = await daemon.requestJson("GET", `/volumes/${volume.name}`);
  if (existing.reachable && existing.status === 200) {
    requireBoundTo(existing.json, volume);
    await objects.recordDockerWorkspaceVolume(volume);
    return;
  }
  if (!existing.reachable || existing.status !== 404) {
    throw daemonFailure("looking up the Docker workspace volume", existing);
  }
  await objects.recordDockerWorkspaceVolume(volume);
  const created = await daemon.requestJson(
    "POST",
    "/volumes/create",
    volumeCreateBody(objects.agentId, volume),
  );
  if (!created.reachable || created.status !== 201) {
    throw daemonFailure("creating the Docker workspace volume", created);
  }
  requireBoundTo(created.json, volume);
}

function volumeCreateBody(agentId: AgentId, volume: DockerWorkspaceVolume): string {
  return JSON.stringify({
    Name: volume.name,
    Driver: "local",
    DriverOpts: { type: "none", o: "bind", device: volume.workspaceDirectory },
    Labels: { [OWNER_LABEL]: agentId },
  });
}

function requireBoundTo(reply: unknown, volume: DockerWorkspaceVolume): void {
  const options = isJsonObject(reply) && reply["Driver"] === "local" ? reply["Options"] : null;
  const matches =
    isJsonObject(options) &&
    Object.keys(options).length === 3 &&
    options["type"] === "none" &&
    options["o"] === "bind" &&
    options["device"] === volume.workspaceDirectory;
  if (!matches) {
    throw new Error("a volume of the Docker workspace volume's name exists with other options");
  }
}
```

`docker-daemon-selinux.ts`:

```ts
import type { DockerDaemonClient } from "./docker-daemon-client.ts";
import { isJsonObject } from "./strict-json.ts";

/** Asks the daemon whether it confines containers with SELinux. */

/** `null` when `GET /info` cannot be read or lists no security options. */
export async function readDaemonSelinux(daemon: DockerDaemonClient): Promise<boolean | null> {
  const answer = await daemon.requestJson("GET", "/info");
  if (!answer.reachable || answer.status !== 200 || !isJsonObject(answer.json)) return null;
  const options = answer.json["SecurityOptions"];
  if (!Array.isArray(options) || !options.every((option) => typeof option === "string")) {
    return null;
  }
  return options.some((option) => option.split(",").includes("name=selinux"));
}
```

`request-policy/docker-workspace-volume-redaction.ts`:

```ts
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";
import { isJsonObject } from "../strict-json.ts";

/**
 * Keeps the Docker workspace volume out of replies: its path on the daemon and its name are
 * replaced by the workspace directory.
 */

/** A copy of a parsed daemon reply, or of any part of it, with every string redacted. */
export function redactVolume(replyJson: unknown, volume: DockerWorkspaceVolume): unknown {
  if (typeof replyJson === "string") return redactString(replyJson, volume);
  if (Array.isArray(replyJson)) return replyJson.map((entry) => redactVolume(entry, volume));
  if (!isJsonObject(replyJson)) return replyJson;
  return Object.fromEntries(
    Object.entries(replyJson).map(([key, entry]) => [key, redactVolume(entry, volume)]),
  );
}

/** Redacts a reply body, keeping it valid JSON when it is JSON. */
export function redactVolumeText(text: string, volume: DockerWorkspaceVolume): string {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return redactString(text, volume);
  }
  return JSON.stringify(redactVolume(json, volume));
}

function redactString(text: string, volume: DockerWorkspaceVolume): string {
  // A volume name holds no regular expression syntax beyond "." and "-".
  const mountpoint = new RegExp(`[^\\s,'"]*/volumes/${volume.name}/_data`, "g");
  return text
    .replace(mountpoint, () => volume.workspaceDirectory)
    .replaceAll(volume.name, () => volume.workspaceDirectory);
}
```

`docker-daemon-proxy/docker-workspace-mount-requests.ts`:

```ts
import { describeError } from "../../error-description.ts";
import { readDaemonSelinux } from "../docker-daemon-selinux.ts";
import { provisionMounts } from "../docker-workspace-mounts/docker-workspace-volume-provisioning.ts";
import { resolveHostBindSources } from "../docker-workspace-mounts/resolve-host-bind-sources.ts";
import {
  canOpenWorkspace,
  replacedReason,
} from "../docker-workspace-mounts/workspace-directory-check.ts";
import { deny, type Allow } from "../request-policy/docker-policy-decision.ts";
import type { DockerRequest, DockerRouteMatch } from "../request-policy/docker-route-policy.ts";
import { redactVolumeText } from "../request-policy/docker-workspace-volume-redaction.ts";
import type { ResolvedDockerObjects } from "../request-policy/resolved-docker-objects.ts";
import type { DockerProxyContext } from "./docker-proxy-context.ts";
import { deniedReply, type ProxyErrorReply } from "./proxy-error-reply.ts";

/**
 * What the Docker daemon proxy does for Docker workspace mounts around the request policy: answers
 * for host bind sources before it judges, and guards and provisions the volume after it allows.
 */

/** The daemon's answers completed with the host bind sources and SELinux, or the refusal. */
export async function resolveHostBindAnswers(
  request: DockerRequest,
  resolved: ResolvedDockerObjects,
  context: DockerProxyContext,
): Promise<ResolvedDockerObjects | ProxyErrorReply> {
  const sources = await resolveHostBindSources(
    request.references.hostBindSources,
    context.objects,
  );
  if (sources.kind === "replaced") {
    const reason = `host bind mount "${sources.source}" is not allowed: ${sources.reason}`;
    return deniedReply(deny(reason, "forbidden"));
  }
  const selinux = request.references.selinuxRelabel
    ? await readDaemonSelinux(context.daemon)
    : null;
  return {
    ...resolved,
    hostBindSource: (source) => sources.resolutions.get(source) ?? null,
    daemonReportsSelinux: () => selinux,
  };
}

/**
 * Refuses a request that would make the daemon open the Docker workspace volume after the
 * workspace directory was moved or replaced; `null` lets the request continue.
 */
export async function refuseReplacedWorkspace(
  matched: DockerRouteMatch,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (matched.policy.opensVolumes !== true || context.objects.dockerWorkspaceVolume() === null) {
    return null;
  }
  if (await canOpenWorkspace(context.objects)) return null;
  return deniedReply(deny(replacedReason(context.objects), "forbidden"));
}

/**
 * Creates the missing directories and the Docker workspace volume an allowed container create
 * needs; `null` when they exist or the request needs none.
 */
export async function provisionRequestedMounts(
  allowed: Allow,
  context: DockerProxyContext,
): Promise<ProxyErrorReply | null> {
  if (allowed.dockerWorkspaceMounts === undefined) return null;
  try {
    await provisionMounts(context.daemon, context.objects, allowed.dockerWorkspaceMounts);
    return null;
  } catch (error) {
    return provisioningFailureReply(error, context);
  }
}

function provisioningFailureReply(error: unknown, context: DockerProxyContext): ProxyErrorReply {
  const described = `nono-paseo: could not prepare the Docker workspace mount: ${describeError(error)}`;
  const volume = context.objects.dockerWorkspaceVolume();
  const message = volume === null ? described : redactVolumeText(described, volume);
  context.logger.warn(message);
  return { kind: "error", status: 500, message };
}
```

- [ ] **Step 5: Mark the routes that open volumes**

In `docker-route-policy.ts`, add to `DockerRoutePolicy`:

```ts
  /** The daemon opens the container's volumes to serve this request. */
  readonly opensVolumes?: true;
```

In `container-operation-route-policies.ts`, wrap the four entries `container-archive-read`, `container-archive-upload`, `container-start`, and `container-restart`:

```ts
  {
    ...containerOperationPolicy("container-archive-read", ["GET", "HEAD"], "/archive", ["path"]),
    opensVolumes: true,
  },
  {
    ...containerOperationPolicy(
      "container-archive-upload",
      ["PUT"],
      "/archive",
      ["path", "noOverwriteDirCheck", "copyUIDGID"],
      { kind: "stream" },
    ),
    opensVolumes: true,
  },
  { ...containerOperationPolicy("container-start", ["POST"], "/start", ["detachKeys"]), opensVolumes: true },
  { ...containerOperationPolicy("container-restart", ["POST"], "/restart", ["signal", "t"]), opensVolumes: true },
```

- [ ] **Step 6: Call them from `docker-request-decision.ts`**

Import `provisionRequestedMounts`, `refuseReplacedWorkspace`, and `resolveHostBindAnswers` from `./docker-workspace-mount-requests.ts`. Replace the code in `decideRequest` from `const judged = ...` to the end of the function:

```ts
  const resolved = await resolveHostBindAnswers(request, resolution.resolved, context);
  if ("kind" in resolved) return resolved;
  const judged = judgeDockerRequest(
    request,
    context.objects.snapshot(),
    resolved,
    daemonApiVersion,
  );
  if (isDeny(judged)) return deniedReply(judged);
  const failure =
    (await refuseReplacedWorkspace(matched, context)) ??
    (await provisionRequestedMounts(judged, context));
  if (failure !== null) return failure;
  const completed = reserveAnonymousVolumeNames(judged, context.objects);
  return {
    kind: "forward",
    allowed: completed.allowed,
    request,
    resolved,
    daemonApiVersion,
    reservedVolumeNames: completed.reservedVolumeNames,
  };
```

`ResolvedDockerObjects` has no `kind` member, so `"kind" in resolved` tells the two apart.

- [ ] **Step 7: Verify**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass, including the 9 new tests

- [ ] **Step 8: Commit**

```bash
git add src/runtime-security test/runtime-security
git commit -m "Serve Docker workspace mounts through the Docker daemon proxy (#24)"
```
