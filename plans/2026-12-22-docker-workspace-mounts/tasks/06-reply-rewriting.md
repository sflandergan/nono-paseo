# Task 6: Show Docker workspace mounts as binds in replies

**Objective:** Restore the bind view in container inspect and the agent's list rows, and keep the Docker workspace volume's name and daemon path out of every reply.

**Dependencies:** Tasks 1, 4, and 5.

**Consumes:**

```ts
// AgentDockerObjects
dockerWorkspaceVolume(): DockerWorkspaceVolume | null   // { name: VolumeName; workspaceDirectory: DirectoryPath }
// request-policy/docker-workspace-volume-redaction.ts
redactDockerWorkspaceVolume(value: unknown, volume: DockerWorkspaceVolume): unknown
redactDockerWorkspaceVolumeText(text: string, volume: DockerWorkspaceVolume): string
```

**Context:** All source paths are under `src/runtime-security/docker-access/`. Daemon facts: inspect's `HostConfig.Mounts` keeps `VolumeOptions.Subpath`; `Mounts` entries (`{Type, Name, Source, Destination, Driver, Mode, RW, Propagation}`) and list rows do not. A mount inherited through `VolumesFrom` is absent from `HostConfig.Mounts` and shows the workspace directory. Daemon errors quote the volume's mountpoint, for example `path concatenation escapes the base directory, base: /var/lib/docker/volumes/<name>/_data, subpath: escape`; they reach the client through error replies, `POST /containers/{id}/wait`, inspect's `State.Error`, and refused upgrades. `docker wait` needs its headers before its body, so a rewritten reply is sent with headers first and no `content-length`.

**Files:**
- Create: `request-policy/docker-workspace-mount-reply.ts`
- Create: `docker-daemon-proxy/docker-workspace-mount-replies.ts`
- Modify: `docker-daemon-proxy/http-request-relay.ts`, `docker-daemon-proxy/upgrade-request-relay.ts`
- Modify: `test/runtime-security/docker-access/fake-docker-daemon.ts`
- Test: `test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`

**Interfaces produced:**

```ts
inspectWithHostBinds(body: unknown, volume: DockerWorkspaceVolume): unknown
listRowWithHostBinds(row: Record<string, unknown>, requestedMounts: unknown,
  volume: DockerWorkspaceVolume): Record<string, unknown>
mountsDockerWorkspaceVolume(row: unknown, volume: DockerWorkspaceVolume): boolean
```

- [ ] **Step 1: Extend the fake daemon**

In `fake-docker-daemon.ts`:

Add to the `FakeDockerDaemon` interface, initialised with `startError: "start failed"`, `stateError: ""`, and `waitReply: { StatusCode: 0 }`:

```ts
  /** The message of a failing container start. */
  startError: string;
  /** `State.Error` in container inspect replies. */
  stateError: string;
  /** The body of a released container wait. */
  waitReply: unknown;
```

Add `mounts: Record<string, unknown>[]` to `FakeContainer`, `readonly mounts?: readonly Record<string, unknown>[]` to the `addContainer` options, and `mounts: [...(options.mounts ?? [])]` in `addContainer`. In `createContainer`, pass `mounts: mountsFrom(request)`. In `startContainer` reply `{ message: daemon.startError }`; in `holdContainerWait` end with `JSON.stringify(daemon.waitReply)`. Replace the inspect reply's `State` and `HostConfig`, and add `Mounts`:

```ts
            State: { Running: container.running, Error: daemon.stateError },
            HostConfig: {
              SecurityOpt: container.securityOpt,
              ...(container.mounts.length === 0 ? {} : { Mounts: container.mounts }),
            },
            Mounts: mountPoints(container),
```

In `listRow` use `Mounts: container.mounts.length === 0 ? [{ Source: "/secret" }] : mountPoints(container),`. Add:

```ts
function mountsFrom(request: Record<string, unknown>): Record<string, unknown>[] {
  const hostConfig = request["HostConfig"];
  const mounts = (hostConfig as Record<string, unknown> | undefined)?.["Mounts"];
  return Array.isArray(mounts) ? (mounts as Record<string, unknown>[]) : [];
}

/** The daemon's view of volume mounts, which drops the subpath. */
function mountPoints(container: FakeContainer): Record<string, unknown>[] {
  return container.mounts.map((mount) => ({
    Type: "volume",
    Name: mount["Source"],
    Source: `/var/lib/docker/volumes/${String(mount["Source"])}/_data`,
    Destination: mount["Target"],
    Driver: "local",
    Mode: "z",
    RW: mount["ReadOnly"] !== true,
    Propagation: "",
  }));
}
```

- [ ] **Step 2: Write the failing tests**

Append to `docker-workspace-mount-proxy.test.ts` (add `eventually` to the support import):

```ts
function bindView(source: string, destination: string, readOnly: boolean) {
  return {
    Type: "bind",
    Source: source,
    Destination: destination,
    Mode: readOnly ? "ro" : "",
    RW: !readOnly,
    Propagation: "rprivate",
  };
}

async function createMounted(t: TestContext) {
  const fixture = await startWorkspaceFixture(t);
  await mkdir(join(fixture.workspace, "data"));
  const reply = await createWith(fixture, "app", {
    Binds: [`${fixture.workspace}/data:/data:ro`, `${fixture.workspace}:/w`],
  });
  assert.equal(reply.status, 201, reply.text);
  return fixture;
}

test("inspecting a container shows each Docker workspace mount as a bind of its host path", async (t) => {
  const fixture = await createMounted(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/app/json");
  const body = reply.json as Record<string, any>;
  assert.deepEqual(body["Mounts"], [
    bindView(`${fixture.workspace}/data`, "/data", true),
    bindView(fixture.workspace, "/w", false),
  ]);
  assert.deepEqual(body["HostConfig"]["Mounts"], [
    { Type: "bind", Source: `${fixture.workspace}/data`, Target: "/data", ReadOnly: true },
    { Type: "bind", Source: fixture.workspace, Target: "/w" },
  ]);
  assert.equal(reply.text.includes(VOLUME), false);
});

test("the agent's own list rows show the same binds", async (t) => {
  const fixture = await createMounted(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  const row = (reply.json as Record<string, any>[]).find((entry) => entry["Names"][0] === "/app");
  assert.deepEqual(row?.["Mounts"], [
    bindView(`${fixture.workspace}/data`, "/data", true),
    bindView(fixture.workspace, "/w", false),
  ]);
  assert.equal(reply.text.includes(VOLUME), false);
});

test("a mount inherited from another container shows the workspace directory", async (t) => {
  const fixture = await createMounted(t);
  await fixture.resources.add({ kind: "container", id: addInherited(fixture) });
  const reply = await send(fixture, "GET", "/v1.56/containers/inherited/json");
  assert.deepEqual((reply.json as Record<string, any>)["Mounts"], [
    bindView(fixture.workspace, "/w", false),
  ]);
});

test("a start Docker refuses names the workspace directory instead of the volume", async (t) => {
  const fixture = await createMounted(t);
  fixture.daemon.startStatus = 400;
  fixture.daemon.startError = `escapes the base directory, base: /var/lib/docker/volumes/${VOLUME}/_data, subpath: data`;
  const reply = await send(fixture, "POST", "/v1.56/containers/app/start");
  assert.equal(reply.status, 400);
  assert.equal(
    messageOf(reply),
    `escapes the base directory, base: ${fixture.workspace}, subpath: data`,
  );
});

test("a wait reply and an inspect error that quote the volume name the workspace directory", async (t) => {
  const fixture = await createMounted(t);
  const quoted = `error while mounting volume '/var/lib/docker/volumes/${VOLUME}/_data'`;
  fixture.daemon.stateError = quoted;
  fixture.daemon.waitReply = { StatusCode: 128, Error: { Message: quoted } };
  const inspected = await send(fixture, "GET", "/v1.56/containers/app/json");
  assert.equal(inspected.text.includes(VOLUME), false);
  const waiting = send(fixture, "POST", "/v1.56/containers/app/wait");
  await eventually(() => fixture.daemon.heldWaits.length === 1, "the held wait");
  fixture.daemon.releaseWaits();
  const waited = await waiting;
  assert.deepEqual(waited.json, {
    StatusCode: 128,
    Error: { Message: `error while mounting volume '${fixture.workspace}'` },
  });
});
```

and add this helper above the tests (import `parseContainerId` from `docker-object-id.ts`):

```ts
/** A container whose workspace mount the daemon reports without a `HostConfig.Mounts` entry. */
function addInherited(fixture: ProxyFixture) {
  const id = parseContainerId("e".repeat(64))!;
  fixture.daemon.addContainer("inherited", id, {
    mounts: [{ Source: VOLUME, Target: "/w" }],
  });
  return id;
}
```

The fake daemon reports an added container's mounts in `HostConfig.Mounts` too; with no `VolumeOptions` the expected path is the workspace directory, which is what a real inherited mount shows.

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test test/runtime-security/docker-access/docker-daemon-proxy/docker-workspace-mount-proxy.test.ts`
Expected: FAIL, replies show `"Type":"volume"` and the volume name

- [ ] **Step 4: Create the pure reply module**

`request-policy/docker-workspace-mount-reply.ts`:

```ts
import { posix } from "node:path";
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";
import { isJsonObject } from "../strict-json.ts";

/**
 * Shows each Docker workspace mount in a container reply as the host bind mount the client asked
 * for.
 */

/** A container inspect body with `Mounts` and `HostConfig.Mounts` as binds. */
export function inspectWithHostBinds(body: unknown, volume: DockerWorkspaceVolume): unknown {
  if (!isJsonObject(body)) return body;
  const hostConfig = body["HostConfig"];
  const requested = isJsonObject(hostConfig) ? hostConfig["Mounts"] : undefined;
  const shown = listRowWithHostBinds(body, requested, volume);
  if (!isJsonObject(hostConfig) || !Array.isArray(requested)) return shown;
  return {
    ...shown,
    HostConfig: {
      ...hostConfig,
      Mounts: requested.map((mount) => requestedAsBind(mount, volume)),
    },
  };
}

/**
 * A container row with `Mounts` as binds. `requestedMounts` is the container's
 * `HostConfig.Mounts`; a mount it does not list, such as an inherited one, shows the workspace
 * directory.
 */
export function listRowWithHostBinds(
  row: Record<string, unknown>,
  requestedMounts: unknown,
  volume: DockerWorkspaceVolume,
): Record<string, unknown> {
  const mounts = row["Mounts"];
  if (!Array.isArray(mounts)) return row;
  const subpaths = subpathsByTarget(requestedMounts, volume);
  return {
    ...row,
    Mounts: mounts.map((mount) => {
      if (!isJsonObject(mount) || mount["Name"] !== volume.name) return mount;
      const readWrite = mount["RW"] !== false;
      return {
        Type: "bind",
        Source: hostPath(subpaths.get(String(mount["Destination"])), volume),
        Destination: mount["Destination"],
        Mode: readWrite ? "" : "ro",
        RW: readWrite,
        Propagation: "rprivate",
      };
    }),
  };
}

export function mountsDockerWorkspaceVolume(row: unknown, volume: DockerWorkspaceVolume): boolean {
  if (!isJsonObject(row) || !Array.isArray(row["Mounts"])) return false;
  return row["Mounts"].some((mount) => isJsonObject(mount) && mount["Name"] === volume.name);
}

function requestedAsBind(mount: unknown, volume: DockerWorkspaceVolume): unknown {
  if (!isJsonObject(mount) || mount["Source"] !== volume.name) return mount;
  return {
    Type: "bind",
    Source: hostPath(subpathOf(mount), volume),
    Target: mount["Target"],
    ...(mount["ReadOnly"] === true ? { ReadOnly: true } : {}),
  };
}

function subpathsByTarget(
  requestedMounts: unknown,
  volume: DockerWorkspaceVolume,
): ReadonlyMap<string, string | undefined> {
  const requested = Array.isArray(requestedMounts) ? requestedMounts : [];
  return new Map(
    requested.flatMap((mount) =>
      isJsonObject(mount) && mount["Source"] === volume.name
        ? [[String(mount["Target"]), subpathOf(mount)] as const]
        : [],
    ),
  );
}

function subpathOf(mount: Record<string, unknown>): string | undefined {
  const options = mount["VolumeOptions"];
  const subpath = isJsonObject(options) ? options["Subpath"] : undefined;
  return typeof subpath === "string" ? subpath : undefined;
}

function hostPath(subpath: string | undefined, volume: DockerWorkspaceVolume): string {
  return subpath === undefined
    ? volume.workspaceDirectory
    : posix.join(volume.workspaceDirectory, subpath);
}
```

- [ ] **Step 5: Create the proxy reply module**

`docker-daemon-proxy/docker-workspace-mount-replies.ts`:

```ts
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { parseJsonOrNull, readBody } from "../docker-daemon-client.ts";
import { parseContainerId } from "../docker-object-id.ts";
import type { DockerWorkspaceVolume } from "../docker-workspace-mounts/docker-workspace-volume.ts";
import { isAgentContainer } from "../request-policy/agent-docker-object-checks.ts";
import {
  inspectWithHostBinds,
  listRowWithHostBinds,
  mountsDockerWorkspaceVolume,
} from "../request-policy/docker-workspace-mount-reply.ts";
import {
  redactDockerWorkspaceVolume,
  redactDockerWorkspaceVolumeText,
} from "../request-policy/docker-workspace-volume-redaction.ts";
import { isJsonObject } from "../strict-json.ts";
import type { DockerProxyContext } from "./docker-request-decision.ts";
import { BUFFERED_RESPONSE_LIMIT_BYTES } from "./proxy-body.ts";

/**
 * Rewrites the daemon replies that can show the Docker workspace volume: container inspect, list,
 * and wait, and every error reply.
 */

const ROUTES_SHOWING_VOLUMES: readonly string[] = [
  "container-inspect",
  "container-list",
  "container-wait",
];

/** The volume to hide from this reply, or `null` when the reply cannot show it. */
export function dockerWorkspaceVolumeInReply(
  routeName: string,
  status: number,
  context: DockerProxyContext,
): DockerWorkspaceVolume | null {
  const shows = status >= 400 || ROUTES_SHOWING_VOLUMES.includes(routeName);
  return shows ? context.objects.dockerWorkspaceVolume() : null;
}

export async function replyWithoutDockerWorkspaceVolume(
  text: string,
  routeName: string,
  volume: DockerWorkspaceVolume,
  context: DockerProxyContext,
): Promise<string> {
  const json = parseJsonOrNull(text);
  if (json === null) return redactDockerWorkspaceVolumeText(text, volume);
  const shown = await withHostBinds(json, routeName, volume, context);
  return JSON.stringify(redactDockerWorkspaceVolume(shown, volume));
}

/** Sends the headers at once, then the whole rewritten body; a held wait needs its headers first. */
export async function relayWithoutDockerWorkspaceVolume(
  daemonResponse: IncomingMessage,
  res: ServerResponse,
  head: { readonly status: number; readonly headers: OutgoingHttpHeaders },
  rewrite: (text: string) => Promise<string>,
): Promise<void> {
  const { "content-length": _length, ...headers } = head.headers;
  res.writeHead(head.status, headers);
  res.flushHeaders();
  res.end(await rewrite(await readBody(daemonResponse, BUFFERED_RESPONSE_LIMIT_BYTES)));
}

async function withHostBinds(
  json: unknown,
  routeName: string,
  volume: DockerWorkspaceVolume,
  context: DockerProxyContext,
): Promise<unknown> {
  if (routeName === "container-inspect") return inspectWithHostBinds(json, volume);
  if (routeName !== "container-list" || !Array.isArray(json)) return json;
  const agent = context.objects.snapshot();
  return Promise.all(
    json.map(async (row: unknown) => {
      if (!isJsonObject(row) || !isAgentContainer(row["Id"], agent)) return row;
      if (!mountsDockerWorkspaceVolume(row, volume)) return row;
      return listRowWithHostBinds(row, await requestedMounts(row["Id"], context), volume);
    }),
  );
}

/** List rows omit the subpath, so it comes from the container's inspect reply. */
async function requestedMounts(id: unknown, context: DockerProxyContext): Promise<unknown> {
  const containerId = parseContainerId(id);
  if (containerId === null) return undefined;
  const answer = await context.daemon.requestJson("GET", `/containers/${containerId}/json`);
  if (!answer.reachable || answer.status !== 200 || !isJsonObject(answer.json)) return undefined;
  const hostConfig = answer.json["HostConfig"];
  return isJsonObject(hostConfig) ? hostConfig["Mounts"] : undefined;
}
```

- [ ] **Step 6: Use it in `http-request-relay.ts`**

Import the three functions. In `relayDaemonReply`, after `const headers = ...`, add:

```ts
  const routeName = inFlight.request.routeMatch.policy.route.name;
  const volume = dockerWorkspaceVolumeInReply(routeName, status, context);
```

Replace the streaming branch with:

```ts
  if (handling?.body === undefined && handling?.changes === undefined) {
    if (volume !== null) {
      return relayWithoutDockerWorkspaceVolume(daemonResponse, res, { status, headers }, (text) =>
        replyWithoutDockerWorkspaceVolume(text, routeName, volume, context),
      );
    }
    res.writeHead(status, headers);
    // A held response (for example `POST /containers/{id}/wait`) sends its headers long before its
    // body; without flushing, Node holds them until the first body chunk and the client deadlocks.
    res.flushHeaders();
    daemonResponse.pipe(res);
    return;
  }
```

and replace the `const body = ...` line of the buffered branch with:

```ts
  const shown = json === null ? text : JSON.stringify(shaped);
  const body =
    volume === null
      ? shown
      : await replyWithoutDockerWorkspaceVolume(shown, routeName, volume, context);
```

The file passes 250 lines. Keep it whole, since it has one concern (relaying one plain HTTP request), and name that in the changed-code audit.

- [ ] **Step 7: Redact refused upgrades**

In `upgrade-request-relay.ts`, import `redactDockerWorkspaceVolumeText` and replace the `daemonRequest.on("response", ...)` success callback:

```ts
      (text) => {
        const volume = context.objects.dockerWorkspaceVolume();
        const body = volume === null ? text : redactDockerWorkspaceVolumeText(text, volume);
        writeRawErrorReply(socket, daemonResponse.statusCode ?? 502, body);
      },
```

- [ ] **Step 8: Verify and commit**

Run: `pnpm run format && pnpm run typecheck && pnpm test && pnpm run format:check`
Expected: all pass, including the 5 new tests

```bash
git add src/runtime-security test/runtime-security
git commit -m "Show Docker workspace mounts as binds in daemon replies (#24)"
```
