# 05 — Add the filtering Docker proxy

**Objective:** A per-agent unix-socket HTTP proxy checks every request on a connection, resolves every referenced container and network name to its full ID through the daemon, applies the policy, forwards allowed requests (re-serialised, at the negotiated API version) to the upstream socket, records created and removed agent Docker resources, filters listings, caps the advertised API version, and pipes interactive streams only after the request was allowed.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/upstream.ts`
- Create: `src/runtime-security/container-access/reference-resolution.ts`
- Create: `src/runtime-security/container-access/proxy-responses.ts`
- Create: `src/runtime-security/container-access/proxy.ts`
- Create: `test/runtime-security/container-access/fake-docker-daemon.ts` (shared test support; not a test file)
- Create: `test/runtime-security/container-access/proxy.test.ts`

**Interfaces:**
- Consumes: `prepareDockerRequest`, `decideDockerRequest`, `isDecision`, `MAX_CHECKED_BODY_BYTES` (`policy.ts`); `splitApiPath`, `matchRoute`, `BodyHandling`, `RouteKind` (`routes.ts`); `REVIEWED_DOCKER_API_VERSION`, `isApiVersion`, `lowerApiVersion` (`docker-api-version.ts`); `isJsonObject` (`checked-json.ts`); the listing filters (`listing-filters.ts`); `AgentDockerResources` and `createAgentDockerResourceStore` (`agent-docker-resources.ts`).
- Produces `[upstream.ts]`: `type UpstreamResult = { reachable: true; status; headers; json } | { reachable: false; reason }`, `upstreamJsonRequest(socketPath, method, path, body?)` (never rejects), `readDaemonApiVersion(socketPath)`, `collectBody(stream, limit)`, `parseJsonOrNull(text)`, `describeError(error)`.
- Produces `[reference-resolution.ts]`: `type Resolution = { reachable: true; resolved: ResolvedReferences } | { reachable: false; reason }` and `resolveReferences(socketPath, references)`.
- Produces `[proxy-responses.ts]`: `interface Exchange { prepared; decision; resolved; resources; daemonApiVersion }`, `HOP_BY_HOP_HEADERS`, `isBufferedRoute(route)`, `advertisedApiVersion(daemonApiVersion)`, `responseHeaders(headers, exchange)`, `recordExchange(exchange, status, body)`, `responseBody(exchange, body)`.
- Produces `[proxy.ts]`: `interface DockerProxyOptions { socketPath; upstreamSocketPath; resources: AgentDockerResources; onWarning?: (message: string) => void }`, `interface DockerProxyHandle { readonly socketPath: string; close(): Promise<void> }`, `startDockerProxy(options): Promise<DockerProxyHandle>`.
- Produces `[fake-docker-daemon.ts]` (tests): `startFakeDockerDaemon(directory)` returning `FakeDockerDaemon` with `socketPath`, `forwarded`, `upgrades`, `received`, `apiVersion`, `createStatus`, `volumeRemoveStatus`, `addContainer(name, id)`, `hasContainer(id)`, `close()`. Task 06 reuses it.

Request handling in `proxy.ts`, in order:

1. Read the body according to the route's body handling: a checked-JSON body is read whole (bytes
   beyond `MAX_CHECKED_BODY_BYTES` are drained, not kept, and the request is answered `400`); a
   streamed body (image load, build, archive upload) stays unread until the request is allowed; any
   other body is drained.
2. Read the daemon's API version from `GET /_ping` once per proxy (a failed read is retried on the
   next request) and call `prepareDockerRequest`.
3. Ask the daemon for the full ID of every container and network name the request uses
   (`resolveReferences`), then call `decideDockerRequest`.
4. Refusals become `403` (`deny`), `400` (`bad-request`), or `404` (`not-found`) with body
   `{"message":"nono-paseo: <reason>"}`; a daemon that cannot be reached becomes `502` with
   `nono-paseo: Docker daemon unreachable at <upstream path>`. A refused request's unread streamed
   body is drained so the client receives the answer.
5. An allowed request is forwarded with the decision's path, query, and body. Routes in
   `isBufferedRoute` are answered after the whole daemon response is read, so created resources are
   recorded and removed resources forgotten (only on a 2xx status) before the client sees the
   answer, and listings are filtered. Other responses are piped as they arrive.
6. A request with `Connection: Upgrade` (Docker CLI's attach and exec start) goes through steps 1–4
   on the raw socket. Only an allowed request is forwarded; after the daemon answers `101`, the two
   sockets are piped both ways, and closing either side closes the other.

Anonymous volumes generated for `docker run --rm` are named volumes to the daemon, so `--rm` does
not remove them; they stay recorded until the agent is archived (task 06).

- [ ] **Step 1: Write the fake Docker daemon**

Create `test/runtime-security/container-access/fake-docker-daemon.ts`:

```ts
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";

/** A request that reached the daemon on a versioned path, as the proxy forwards it. */
export interface ForwardedRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

/**
 * An in-process stand-in for the Docker daemon on a unix socket. Name lookups and pings arrive on
 * unversioned paths and are not listed in `forwarded`; requests the proxy forwards carry `/vX.Y`.
 */
export interface FakeDockerDaemon {
  readonly socketPath: string;
  readonly forwarded: ForwardedRequest[];
  /** Every request the daemon received, versioned or not. */
  readonly received: ForwardedRequest[];
  readonly upgrades: ForwardedRequest[];
  /** The API version the daemon reports from `/_ping` and `/version`. */
  apiVersion: string;
  /** The status a container create answers with. */
  createStatus: number;
  /** The status a volume remove answers with. */
  volumeRemoveStatus: number;
  addContainer(name: string, id: string): void;
  hasContainer(id: string): boolean;
  close(): Promise<void>;
}

interface FakeContainer {
  readonly id: string;
  readonly name: string;
}

export const BRIDGE_NETWORK = { Id: "1".repeat(64), Name: "bridge" };

export async function startFakeDockerDaemon(directory: string): Promise<FakeDockerDaemon> {
  const containers = new Map<string, FakeContainer>();
  const upgraded = new Set<Duplex>();
  const server = createServer((req, res) => {
    void readText(req).then((body) => answer(daemon, containers, req, res, body));
  });
  const daemon: FakeDockerDaemon = {
    socketPath: join(directory, "docker.sock"),
    forwarded: [],
    received: [],
    upgrades: [],
    apiVersion: "1.56",
    createStatus: 201,
    volumeRemoveStatus: 204,
    addContainer: (name, id) => {
      containers.set(name, { id, name });
      containers.set(id, { id, name });
    },
    hasContainer: (id) => containers.has(id),
    close: async () => {
      for (const socket of upgraded) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    upgraded.add(socket);
    daemon.upgrades.push({ method: req.method ?? "", path: req.url ?? "", body: head.toString("utf8") });
    socket.write("HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
    socket.on("data", (chunk: Buffer) => socket.write(chunk));
  });
  server.listen(daemon.socketPath);
  await once(server, "listening");
  return daemon;
}

/** Answers the few daemon routes the proxy tests use; `:ref` stands for the second path segment. */
function answer(
  daemon: FakeDockerDaemon,
  containers: Map<string, FakeContainer>,
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
): void {
  const url = new URL(req.url ?? "/", "http://docker");
  const versioned = /^\/v\d+\.\d+(?=\/)/.exec(url.pathname);
  daemon.received.push({ method: req.method ?? "", path: url.pathname + url.search, body });
  if (versioned !== null) daemon.forwarded.push({ method: req.method ?? "", path: url.pathname + url.search, body });
  const path = versioned === null ? url.pathname : url.pathname.slice(versioned[0].length);
  const [, first = "", reference = "", action = ""] = path.split("/");
  const container = containers.get(decodeURIComponent(reference));
  switch (`${req.method} ${first}${reference === "" ? "" : "/:ref"}${action === "" ? "" : `/${action}`}`) {
    case "GET _ping":
    case "HEAD _ping":
      return reply(res, 200, "OK", { "Api-Version": daemon.apiVersion, "Builder-Version": "2" });
    case "GET version":
      return reply(res, 200, { ApiVersion: daemon.apiVersion, MinAPIVersion: "1.24", Version: "29.0.0" });
    case "GET containers/:ref": // GET /containers/json lists all containers
      return reply(res, 200, [...new Set(containers.values())].map(listRow));
    case "POST containers/:ref": // POST /containers/create
      return createContainer(daemon, url, res);
    case "GET containers/:ref/json":
      return container === undefined ? reply(res, 404, { message: "No such container" }) : reply(res, 200, { Id: container.id, Name: `/${container.name}` });
    case "DELETE containers/:ref":
      return removeContainer(containers, container, res);
    case "POST containers/:ref/exec":
      return reply(res, 201, { Id: randomBytes(32).toString("hex") });
    case "GET networks/:ref":
      return reference === "bridge" || reference === BRIDGE_NETWORK.Id ? reply(res, 200, { ...BRIDGE_NETWORK, Containers: {} }) : reply(res, 404, { message: "network not found" });
    case "DELETE networks/:ref":
      return reply(res, 204, "");
    case "DELETE volumes/:ref":
      return reply(res, daemon.volumeRemoveStatus, daemon.volumeRemoveStatus === 204 ? "" : { message: "volume is in use" });
    default:
      return reply(res, 404, { message: "page not found" });
  }
}

function createContainer(daemon: FakeDockerDaemon, url: URL, res: ServerResponse): void {
  if (daemon.createStatus !== 201) return reply(res, daemon.createStatus, { message: "create failed" });
  const id = randomBytes(32).toString("hex");
  daemon.addContainer(url.searchParams.get("name") ?? id.slice(0, 12), id);
  reply(res, 201, { Id: id, Warnings: [] });
}

function removeContainer(containers: Map<string, FakeContainer>, container: FakeContainer | undefined, res: ServerResponse): void {
  if (container === undefined) return reply(res, 404, { message: "No such container" });
  containers.delete(container.id);
  containers.delete(container.name);
  reply(res, 204, "");
}

function listRow(container: FakeContainer): Record<string, unknown> {
  return { Id: container.id, Names: [`/${container.name}`], Image: "alpine", State: "running", Status: "Up", Ports: [], Mounts: [{ Source: "/secret" }] };
}

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)), ...headers });
  res.end(text);
}

async function readText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
```

- [ ] **Step 2: Write the failing proxy tests**

Create `test/runtime-security/container-access/proxy.test.ts`:

```ts
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  createAgentDockerResourceStore,
  type AgentDockerResources,
} from "../../../src/runtime-security/container-access/agent-docker-resources.ts";
import { startDockerProxy, type DockerProxyHandle } from "../../../src/runtime-security/container-access/proxy.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "./fake-docker-daemon.ts";

const OTHER_CONTAINER_ID = "d".repeat(64);
const UPGRADE_HEADERS = "Connection: Upgrade\r\nUpgrade: tcp\r\n";

interface ProxyFixture {
  readonly daemon: FakeDockerDaemon;
  readonly proxy: DockerProxyHandle;
  readonly resources: AgentDockerResources;
}

interface ProxyReply {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
  readonly json: unknown;
}

async function temporaryDirectory(t: TestContext, prefix: string): Promise<string> {
  const parent = join(tmpdir(), "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(parent, prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function startFixture(t: TestContext): Promise<ProxyFixture> {
  const directory = await temporaryDirectory(t, "docker-proxy-");
  const daemon = await startFakeDockerDaemon(directory);
  daemon.addContainer("other-db", OTHER_CONTAINER_ID);
  const resources = await createAgentDockerResourceStore(join(directory, "records")).load("agent-1");
  const proxy = await startDockerProxy({
    socketPath: join(directory, "proxy", "agent.sock"),
    upstreamSocketPath: daemon.socketPath,
    resources,
  });
  t.after(async () => {
    await proxy.close();
    await daemon.close();
  });
  return { daemon, proxy, resources };
}

function send(fixture: ProxyFixture, method: string, path: string, body?: string): Promise<ProxyReply> {
  return new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) };
    const req = request({ socketPath: fixture.proxy.socketPath, method, path, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: text === "" ? null : (JSON.parse(text) as unknown) });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

function messageOf(reply: ProxyReply): string {
  return (reply.json as { message: string }).message;
}

async function createAgentContainer(fixture: ProxyFixture, name: string): Promise<string> {
  const reply = await send(fixture, "POST", `/v1.56/containers/create?name=${name}`, '{"Image":"alpine","Cmd":["sleep","60"]}');
  assert.equal(reply.status, 201, reply.text);
  return (reply.json as { Id: string }).Id;
}

function rawRequest(method: string, path: string, body = "", extraHeaders = ""): string {
  return `${method} ${path} HTTP/1.1\r\nHost: docker\r\n${extraHeaders}Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

async function openRawConnection(fixture: ProxyFixture): Promise<Socket> {
  const socket = connect(fixture.proxy.socketPath);
  await once(socket, "connect");
  return socket;
}

/** Collects text from the socket until `done` accepts it or the socket closes. */
function textUntil(socket: Socket, done: (text: string) => boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const onData = (chunk: Buffer): void => {
      text += chunk.toString("utf8");
      if (done(text)) {
        socket.off("data", onData);
        resolve(text);
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.once("close", () => resolve(text));
  });
}

test("a refused container create never reaches the Docker daemon", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "POST", "/v1.56/containers/create", '{"Image":"alpine","HostConfig":{"Privileged":true}}');
  assert.equal(reply.status, 403);
  assert.match(messageOf(reply), /^nono-paseo: Privileged must be empty/);
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("an allowed container create reaches the daemon with the owner label and becomes the agent's container", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const forwarded = JSON.parse(fixture.daemon.forwarded[0]?.body ?? "{}") as { Labels: Record<string, string> };
  assert.equal(forwarded.Labels["nono-paseo.agent"], "agent-1");
  assert.equal(fixture.resources.hasContainer(id), true);
});

test("the agent's container is forwarded by its full ID when addressed by name", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  assert.equal((await send(fixture, "GET", "/v1.56/containers/web/json")).status, 200);
  assert.equal(fixture.daemon.forwarded.at(-1)?.path, `/v1.56/containers/${id}/json`);
});

test("a container name is looked up at request time, so a name now used by another container is refused", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addContainer("reused-name", OTHER_CONTAINER_ID);
  assert.equal((await send(fixture, "GET", "/v1.56/containers/reused-name/json")).status, 403);
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("every request on one connection is checked", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(rawRequest("GET", "/v1.56/containers/json"));
  socket.write(rawRequest("POST", "/v1.56/containers/create", '{"Image":"alpine","HostConfig":{"Privileged":true}}'));
  const text = await textUntil(socket, (received) => received.includes("403 Forbidden"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 200 OK/);
  assert.deepEqual(fixture.daemon.forwarded.map((entry) => entry.path), ["/v1.56/containers/json"]);
});

test("a malformed request body is rejected before it reaches the daemon", async (t) => {
  const fixture = await startFixture(t);
  assert.equal((await send(fixture, "POST", "/v1.56/containers/create", '{"Image":')).status, 400);
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("an oversized request body is rejected before it reaches the daemon", async (t) => {
  const fixture = await startFixture(t);
  const body = JSON.stringify({ Image: "alpine", Env: [`X=${"x".repeat(1_100_000)}`] });
  assert.equal((await send(fixture, "POST", "/v1.56/containers/create", body)).status, 400);
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("a request naming a container the daemon does not know is answered with not found", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/missing/json");
  assert.equal(reply.status, 404);
  assert.equal(messageOf(reply), "nono-paseo: no such container: missing");
});

test("an unreachable Docker daemon is reported with its socket path", async (t) => {
  const fixture = await startFixture(t);
  await fixture.daemon.close();
  const reply = await send(fixture, "GET", "/_ping");
  assert.equal(reply.status, 502);
  assert.equal(messageOf(reply), `nono-paseo: Docker daemon unreachable at ${fixture.daemon.socketPath}`);
});

test("the advertised API version never exceeds the reviewed version and only the legacy builder is offered", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.apiVersion = "1.99";
  const ping = await send(fixture, "HEAD", "/_ping");
  assert.equal(ping.headers["api-version"], "1.56");
  assert.equal(ping.headers["builder-version"], "1");
  assert.equal(((await send(fixture, "GET", "/version")).json as { ApiVersion: string }).ApiVersion, "1.56");
});

test("a request without a version is forwarded at the daemon's version when that is older", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.apiVersion = "1.50";
  await send(fixture, "GET", "/containers/json");
  assert.equal(fixture.daemon.forwarded[0]?.path, "/v1.50/containers/json");
});

test("a container listing shows other containers only by name, image, and state", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const rows = (await send(fixture, "GET", "/v1.56/containers/json?all=1")).json as Array<Record<string, unknown>>;
  const otherRow = rows.find((row) => row["Id"] === OTHER_CONTAINER_ID) ?? {};
  assert.deepEqual(Object.keys(otherRow).sort(), ["Id", "Image", "Names", "Ports", "State", "Status"]);
  assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
});

test("removing the agent's container forgets it", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  assert.equal((await send(fixture, "DELETE", `/v1.56/containers/${id}?force=1`)).status, 204);
  assert.equal(fixture.resources.hasContainer(id), false);
});

test("a container create the daemon rejects records nothing", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(fixture, "POST", "/v1.56/containers/create", '{"Image":"alpine","HostConfig":{"Binds":["/data"]}}');
  assert.equal(reply.status, 500);
  assert.deepEqual([fixture.resources.containers(), fixture.resources.volumes()], [[], []]);
});

test("a command in the agent's container streams both ways once it is allowed", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(fixture, "POST", "/v1.56/containers/web/exec", '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}');
  const execId = (exec.json as { Id: string }).Id;
  const socket = await openRawConnection(fixture);
  socket.write(rawRequest("POST", `/v1.56/exec/${execId}/start`, '{"Detach":false,"Tty":false}', UPGRADE_HEADERS));
  assert.match(await textUntil(socket, (text) => text.includes("\r\n\r\n")), /^HTTP\/1\.1 101/);
  socket.write("hello from the agent");
  assert.match(await textUntil(socket, (text) => text.includes("hello from the agent")), /hello from the agent/);
  socket.destroy();
  assert.equal(fixture.daemon.upgrades.length, 1);
});

test("a stream into another container is refused before anything is piped", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(rawRequest("POST", "/v1.56/containers/other-db/attach?stream=1&stdin=1", "", UPGRADE_HEADERS));
  const text = await textUntil(socket, (received) => received.includes("}"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 403/);
  assert.match(text, /nono-paseo: container \\?"other-db\\?" does not belong to this agent/);
  assert.deepEqual(fixture.daemon.upgrades, []);
});

test("starting the proxy replaces a stale socket file and makes the socket private to the user", async (t) => {
  const directory = await temporaryDirectory(t, "docker-proxy-stale-");
  const socketPath = join(directory, "agent.sock");
  await writeFile(socketPath, "stale");
  const resources = await createAgentDockerResourceStore(join(directory, "records")).load("agent-1");
  const proxy = await startDockerProxy({ socketPath, upstreamSocketPath: join(directory, "missing.sock"), resources });
  t.after(() => proxy.close());
  const status = await stat(socketPath);
  assert.equal(status.isSocket(), true);
  assert.equal(status.mode & 0o777, 0o600);
});

test("closing the proxy ends open connections and stops listening", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(rawRequest("GET", "/_ping"));
  await textUntil(socket, (text) => text.includes("OK"));
  const closed = once(socket, "close");
  await fixture.proxy.close();
  await closed;
  await assert.rejects(once(connect(fixture.proxy.socketPath), "connect"));
});
```

The fixture's `t.after` closes the proxy and the daemon again after tests that already closed them;
`close()` of both must tolerate a second call.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/proxy.test.ts`
Expected: FAIL — `proxy.ts` does not exist.

- [ ] **Step 4: Write the upstream client**

Create `src/runtime-security/container-access/upstream.ts`:

```ts
import { request, type IncomingHttpHeaders } from "node:http";
import { isApiVersion } from "./docker-api-version.ts";

const UPSTREAM_TIMEOUT_MS = 15_000;
const UPSTREAM_RESPONSE_LIMIT_BYTES = 16 * 1_048_576;

/** One answer from the daemon; HTTP error statuses are answers, not failures. */
export type UpstreamResult =
  | { readonly reachable: true; readonly status: number; readonly headers: IncomingHttpHeaders; readonly json: unknown }
  | { readonly reachable: false; readonly reason: string };

/** Sends one JSON request to the daemon over its unix socket. Never rejects. */
export function upstreamJsonRequest(
  socketPath: string,
  method: string,
  path: string,
  body: string | null = null,
): Promise<UpstreamResult> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(body, "utf8"));
    }
    const req = request({ socketPath, method, path, headers }, (res) => {
      collectBody(res, UPSTREAM_RESPONSE_LIMIT_BYTES).then(
        (text) => resolve({ reachable: true, status: res.statusCode ?? 0, headers: res.headers, json: parseJsonOrNull(text) }),
        (error: unknown) => resolve({ reachable: false, reason: describeError(error) }),
      );
    });
    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error(`no answer within ${UPSTREAM_TIMEOUT_MS} ms`)));
    req.on("error", (error) => resolve({ reachable: false, reason: error.message }));
    req.end(body ?? undefined);
  });
}

/** The newest API version the daemon supports, from `GET /_ping`, or `null` when it cannot be read. */
export async function readDaemonApiVersion(socketPath: string): Promise<string | null> {
  const result = await upstreamJsonRequest(socketPath, "GET", "/_ping");
  const version = result.reachable ? result.headers["api-version"] : undefined;
  return typeof version === "string" && isApiVersion(version) ? version : null;
}

/** Reads a whole daemon response body as UTF-8; rejects when it exceeds `limit` bytes. */
export async function collectBody(stream: AsyncIterable<unknown>, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    total += buffer.length;
    if (total > limit) throw new Error(`message body exceeds ${limit} bytes`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Parses daemon output; `null` for an empty or non-JSON body. */
export function parseJsonOrNull(text: string): unknown {
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
```

- [ ] **Step 5: Write the reference resolution**

Create `src/runtime-security/container-access/reference-resolution.ts`:

```ts
import { isJsonObject } from "./checked-json.ts";
import type { NetworkIdentity, ReferenceSet, ResolvedReferences } from "./decisions.ts";
import { upstreamJsonRequest } from "./upstream.ts";

export type Resolution =
  | { readonly reachable: true; readonly resolved: ResolvedReferences }
  | { readonly reachable: false; readonly reason: string };

/**
 * Asks the daemon what each container and network name means right now, with one inspect per
 * distinct name. A name the daemon does not answer with `200` resolves to `null`.
 */
export async function resolveReferences(socketPath: string, references: ReferenceSet): Promise<Resolution> {
  const containers = new Map<string, string | null>();
  const networks = new Map<string, NetworkIdentity | null>();
  for (const reference of new Set(references.containers)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/containers/${encodeURIComponent(reference)}/json`);
    if (!result.reachable) return result;
    containers.set(reference, result.status === 200 ? stringField(result.json, "Id") : null);
  }
  for (const reference of new Set(references.networks)) {
    const result = await upstreamJsonRequest(socketPath, "GET", `/networks/${encodeURIComponent(reference)}`);
    if (!result.reachable) return result;
    networks.set(reference, result.status === 200 ? networkIdentity(result.json) : null);
  }
  return {
    reachable: true,
    resolved: {
      containerId: (reference) => containers.get(reference) ?? null,
      network: (reference) => networks.get(reference) ?? null,
    },
  };
}

function networkIdentity(json: unknown): NetworkIdentity | null {
  const id = stringField(json, "Id");
  const name = stringField(json, "Name");
  return id === null || name === null ? null : { id, name };
}

function stringField(json: unknown, field: string): string | null {
  return isJsonObject(json) && typeof json[field] === "string" ? json[field] : null;
}
```

- [ ] **Step 6: Write the response handling**

Create `src/runtime-security/container-access/proxy-responses.ts`:

```ts
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import type { AgentDockerResources } from "./agent-docker-resources.ts";
import { isJsonObject } from "./checked-json.ts";
import type { AllowedDecision, PreparedDockerRequest, ResolvedReferences } from "./decisions.ts";
import { lowerApiVersion, REVIEWED_DOCKER_API_VERSION } from "./docker-api-version.ts";
import { filterContainerList, filterNetworkInspect, filterNetworkList, filterVolumeList } from "./listing-filters.ts";
import type { RouteKind } from "./routes.ts";

/** Everything known about one allowed request while its response is handled. */
export interface Exchange {
  readonly prepared: PreparedDockerRequest;
  readonly decision: AllowedDecision;
  readonly resolved: ResolvedReferences;
  readonly resources: AgentDockerResources;
  readonly daemonApiVersion: string;
}

/** Headers that describe one connection and are never copied between connections. */
export const HOP_BY_HOP_HEADERS: readonly string[] = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/** Routes whose response is read whole: to record, forget, filter, or cap the version. */
const BUFFERED_ROUTES: ReadonlySet<RouteKind> = new Set<RouteKind>([
  "version",
  "container-create",
  "exec-create",
  "network-create",
  "volume-create",
  "container-remove",
  "network-remove",
  "volume-remove",
  "container-list",
  "network-list",
  "network-inspect",
  "volume-list",
]);

export function isBufferedRoute(route: RouteKind): boolean {
  return BUFFERED_ROUTES.has(route);
}

/** The API version the proxy advertises: the daemon's, never above the reviewed version. */
export function advertisedApiVersion(daemonApiVersion: string): string {
  return lowerApiVersion(daemonApiVersion, REVIEWED_DOCKER_API_VERSION);
}

/** Response headers without hop-by-hop headers; a ping advertises the capped version and the legacy builder. */
export function responseHeaders(headers: IncomingHttpHeaders, exchange: Exchange): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.includes(name)) result[name] = value;
  }
  if (exchange.decision.route === "ping") {
    result["api-version"] = advertisedApiVersion(exchange.daemonApiVersion);
    result["builder-version"] = "1";
  }
  return result;
}

/** After a 2xx response: records created agent Docker resources and forgets removed ones. */
export async function recordExchange(exchange: Exchange, status: number, body: unknown): Promise<void> {
  if (status < 200 || status >= 300) return;
  const { resources } = exchange;
  const pathId = pathResourceId(exchange);
  switch (exchange.decision.route) {
    case "container-create":
      return recordCreatedContainer(exchange, stringField(body, "Id"));
    case "exec-create": {
      const execId = stringField(body, "Id");
      if (execId !== null && pathId !== null) resources.addExec(execId, pathId);
      return;
    }
    case "network-create":
      return ifPresent(stringField(body, "Id"), (id) => resources.addNetwork(id));
    case "volume-create":
      return ifPresent(stringField(body, "Name"), (name) => resources.addVolume(name));
    case "container-remove":
      return ifPresent(pathId, (id) => resources.removeContainer(id));
    case "network-remove":
      return ifPresent(pathId, (id) => resources.removeNetwork(id));
    case "volume-remove":
      return ifPresent(pathId, (name) => resources.removeVolume(name));
    default:
      return;
  }
}

/** The body to send back: listings filtered, `/version` capped, other bodies unchanged. */
export function responseBody(exchange: Exchange, body: unknown): unknown {
  const { resources } = exchange;
  switch (exchange.decision.route) {
    case "container-list":
      return filterContainerList(body, resources);
    case "network-list":
      return filterNetworkList(body, resources);
    case "network-inspect":
      return filterNetworkInspect(body, resources);
    case "volume-list":
      return filterVolumeList(body, resources);
    case "version":
      return isJsonObject(body) ? { ...body, ApiVersion: advertisedApiVersion(exchange.daemonApiVersion) } : body;
    default:
      return body;
  }
}

async function recordCreatedContainer(exchange: Exchange, id: string | null): Promise<void> {
  if (id === null) return;
  await exchange.resources.addContainer(id);
  for (const name of exchange.decision.anonymousVolumes) await exchange.resources.addVolume(name);
}

/** The full ID (container, network) or name (volume) the request path names, or `null`. */
function pathResourceId(exchange: Exchange): string | null {
  const reference = exchange.prepared.route.reference;
  if (reference === null) return null;
  if (reference.type === "container") return exchange.resolved.containerId(reference.value);
  if (reference.type === "network") return exchange.resolved.network(reference.value)?.id ?? null;
  return reference.value;
}

async function ifPresent(value: string | null, action: (value: string) => Promise<void>): Promise<void> {
  if (value !== null) await action(value);
}

function stringField(body: unknown, field: string): string | null {
  return isJsonObject(body) && typeof body[field] === "string" ? body[field] : null;
}
```

- [ ] **Step 7: Write the proxy**

Create `src/runtime-security/container-access/proxy.ts`:

```ts
import { chmod, mkdir, rm } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  STATUS_CODES,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import { dirname } from "node:path";
import type { Duplex } from "node:stream";
import type { AgentDockerResources } from "./agent-docker-resources.ts";
import type { AllowedDecision, DockerDecision } from "./decisions.ts";
import { decideDockerRequest, isDecision, MAX_CHECKED_BODY_BYTES, prepareDockerRequest } from "./policy.ts";
import {
  HOP_BY_HOP_HEADERS,
  isBufferedRoute,
  recordExchange,
  responseBody,
  responseHeaders,
  type Exchange,
} from "./proxy-responses.ts";
import { resolveReferences } from "./reference-resolution.ts";
import { matchRoute, splitApiPath, type BodyHandling } from "./routes.ts";
import { collectBody, describeError, parseJsonOrNull, readDaemonApiVersion } from "./upstream.ts";

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;
const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;
const REFUSAL_STATUS = { deny: 403, "bad-request": 400, "not-found": 404 } as const;

export interface DockerProxyOptions {
  /** Unix socket the sandboxed Docker client connects to. */
  readonly socketPath: string;
  /** The host's Docker daemon socket. */
  readonly upstreamSocketPath: string;
  /** The agent's Docker resources; the proxy records and forgets resources in it. */
  readonly resources: AgentDockerResources;
  readonly onWarning?: (message: string) => void;
}

export interface DockerProxyHandle {
  readonly socketPath: string;
  /** Stops listening and ends open connections. Safe to call more than once. */
  close(): Promise<void>;
}

interface ProxyState {
  readonly upstreamSocketPath: string;
  readonly resources: AgentDockerResources;
  readonly daemonApiVersion: () => Promise<string | null>;
  readonly warn: (message: string) => void;
}

interface IncomingDockerRequest {
  readonly method: string;
  readonly url: URL;
  readonly bodyText: string | null;
}

interface Reply {
  readonly kind: "reply";
  readonly status: number;
  readonly message: string;
}

type Handling = Reply | { readonly kind: "forward"; readonly exchange: Exchange };

/** Starts the agent's Docker proxy; replaces a stale socket file and makes the socket private. */
export async function startDockerProxy(options: DockerProxyOptions): Promise<DockerProxyHandle> {
  await mkdir(dirname(options.socketPath), { recursive: true, mode: PROXY_DIRECTORY_MODE });
  await rm(options.socketPath, { force: true });
  const proxy = proxyState(options);
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    handleRequest(req, res, proxy).catch((error: unknown) => failRequest(res, proxy, error));
  });
  server.on("connection", (socket: Socket) => track(sockets, socket));
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    track(sockets, socket);
    handleUpgrade(req, socket, head, proxy).catch((error: unknown) => failUpgrade(socket, proxy, error));
  });
  await listen(server, options.socketPath);
  await chmod(options.socketPath, PROXY_SOCKET_MODE);
  return { socketPath: options.socketPath, close: () => closeServer(server, sockets) };
}

function proxyState(options: DockerProxyOptions): ProxyState {
  let known: string | null = null;
  return {
    upstreamSocketPath: options.upstreamSocketPath,
    resources: options.resources,
    daemonApiVersion: async () => {
      known ??= await readDaemonApiVersion(options.upstreamSocketPath);
      return known;
    },
    warn: (message) => options.onWarning?.(`nono-paseo: ${message}`),
  };
}

/** Steps 2–4: daemon version, preparation, name resolution, and the policy decision. */
async function decideIncoming(incoming: IncomingDockerRequest, proxy: ProxyState): Promise<Handling> {
  const daemonApiVersion = await proxy.daemonApiVersion();
  if (daemonApiVersion === null) return unreachable(proxy);
  const prepared = prepareDockerRequest({
    method: incoming.method,
    path: incoming.url.pathname,
    query: incoming.url.searchParams,
    body: incoming.bodyText,
    daemonApiVersion,
  });
  if (isDecision(prepared)) return refusal(prepared);
  const resolution = await resolveReferences(proxy.upstreamSocketPath, prepared.references);
  if (!resolution.reachable) return unreachable(proxy);
  const decision = decideDockerRequest(prepared, proxy.resources, resolution.resolved);
  if (decision.outcome !== "allow") return refusal(decision);
  const exchange = { prepared, decision, resolved: resolution.resolved, resources: proxy.resources, daemonApiVersion };
  return { kind: "forward", exchange };
}

async function handleRequest(req: IncomingMessage, res: ServerResponse, proxy: ProxyState): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const bodyHandling = bodyHandlingOf(method, url);
  let bodyText: string | null = null;
  if (bodyHandling === "checked-json") {
    bodyText = await readCheckedBody(req);
    if (bodyText === null) return sendReply(res, { kind: "reply", status: 400, message: "nono-paseo: request body exceeds the 1 MiB checked-body limit" });
  } else if (bodyHandling === "none") {
    req.resume();
  }
  const handling = await decideIncoming({ method, url, bodyText: bodyText === "" ? null : bodyText }, proxy);
  if (handling.kind === "forward") return forward(req, res, handling.exchange, bodyHandling, proxy);
  if (bodyHandling === "stream") req.resume();
  sendReply(res, handling);
}

/** Reads a checked-JSON request body; `null` when it exceeds the limit (the rest is drained, not kept). */
async function readCheckedBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total <= MAX_CHECKED_BODY_BYTES) chunks.push(buffer);
  }
  return total > MAX_CHECKED_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf8");
}

function forward(req: IncomingMessage, res: ServerResponse, exchange: Exchange, bodyHandling: BodyHandling, proxy: ProxyState): void {
  const upstream = httpRequest({
    socketPath: proxy.upstreamSocketPath,
    method: exchange.prepared.method,
    path: forwardTarget(exchange.decision),
    headers: forwardRequestHeaders(req.headers, exchange.decision, { upgrade: false, streamBody: bodyHandling === "stream" }),
  });
  upstream.on("error", (error) => failRequest(res, proxy, error));
  upstream.on("response", (upstreamResponse) => {
    relayResponse(upstreamResponse, res, exchange).catch((error: unknown) => failRequest(res, proxy, error));
  });
  if (exchange.decision.forwardBody !== null) upstream.end(exchange.decision.forwardBody);
  else if (bodyHandling === "stream") req.pipe(upstream);
  else upstream.end();
}

/** Step 5: buffered routes are recorded and filtered before the reply; others are piped. */
async function relayResponse(upstreamResponse: IncomingMessage, res: ServerResponse, exchange: Exchange): Promise<void> {
  const status = upstreamResponse.statusCode ?? 502;
  const headers = responseHeaders(upstreamResponse.headers, exchange);
  if (!isBufferedRoute(exchange.decision.route)) {
    res.writeHead(status, headers);
    upstreamResponse.pipe(res);
    return;
  }
  const text = await collectBody(upstreamResponse, BUFFERED_RESPONSE_LIMIT_BYTES);
  const json = parseJsonOrNull(text);
  await recordExchange(exchange, status, json);
  const body = json === null ? text : JSON.stringify(responseBody(exchange, json));
  res.writeHead(status, { ...headers, "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
}

/** Step 6: an upgrade request is decided like any other; only an allowed one reaches the daemon. */
async function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, proxy: ProxyState): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const length = bodyHandlingOf(method, url) === "checked-json" ? Number(req.headers["content-length"] ?? "0") : 0;
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_CHECKED_BODY_BYTES) {
    return writeRawReply(socket, 400, JSON.stringify({ message: "nono-paseo: invalid request body length" }));
  }
  const { body, rest } = await readExactly(socket, head, length);
  const handling = await decideIncoming({ method, url, bodyText: body.length === 0 ? null : body.toString("utf8") }, proxy);
  if (handling.kind === "reply") return writeRawReply(socket, handling.status, JSON.stringify({ message: handling.message }));
  pipeUpgrade(req, socket, rest, handling.exchange, proxy);
}

function pipeUpgrade(req: IncomingMessage, socket: Duplex, early: Buffer, exchange: Exchange, proxy: ProxyState): void {
  const upstream = httpRequest({
    socketPath: proxy.upstreamSocketPath,
    method: exchange.prepared.method,
    path: forwardTarget(exchange.decision),
    headers: forwardRequestHeaders(req.headers, exchange.decision, { upgrade: true, streamBody: false }),
  });
  upstream.on("upgrade", (upstreamResponse: IncomingMessage, upstreamSocket: Duplex, upstreamHead: Buffer) => {
    socket.write(rawResponseHead(upstreamResponse));
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (early.length > 0) upstreamSocket.write(early);
    socket.pipe(upstreamSocket);
    upstreamSocket.pipe(socket);
    socket.on("close", () => upstreamSocket.destroy());
    upstreamSocket.on("close", () => socket.destroy());
  });
  upstream.on("response", (upstreamResponse) => {
    collectBody(upstreamResponse, BUFFERED_RESPONSE_LIMIT_BYTES).then(
      (text) => writeRawReply(socket, upstreamResponse.statusCode ?? 502, text),
      (error: unknown) => failUpgrade(socket, proxy, error),
    );
  });
  upstream.on("error", (error) => failUpgrade(socket, proxy, error));
  upstream.end(exchange.decision.forwardBody ?? undefined);
}

/** Reads `length` body bytes that follow an upgrade request's headers; returns them and any bytes after. */
async function readExactly(socket: Duplex, head: Buffer, length: number): Promise<{ body: Buffer; rest: Buffer }> {
  const chunks: Buffer[] = [head];
  let total = head.length;
  while (total < length) {
    const chunk = await nextChunk(socket);
    if (chunk === null) break;
    chunks.push(chunk);
    total += chunk.length;
  }
  const combined = Buffer.concat(chunks);
  return { body: combined.subarray(0, length), rest: combined.subarray(length) };
}

function nextChunk(socket: Duplex): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const onData = (chunk: Buffer): void => finish(chunk);
    const onEnd = (): void => finish(null);
    const finish = (chunk: Buffer | null): void => {
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
      socket.pause();
      resolve(chunk);
    };
    socket.on("data", onData);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    socket.resume();
  });
}

function bodyHandlingOf(method: string, url: URL): BodyHandling {
  const path = splitApiPath(url.pathname);
  return "problem" in path ? "none" : (matchRoute(method, path.segments)?.bodyHandling ?? "none");
}

function forwardTarget(decision: AllowedDecision): string {
  const query = decision.forwardQuery.toString();
  return query === "" ? decision.forwardPath : `${decision.forwardPath}?${query}`;
}

function forwardRequestHeaders(
  headers: IncomingHttpHeaders,
  decision: AllowedDecision,
  options: { readonly upgrade: boolean; readonly streamBody: boolean },
): OutgoingHttpHeaders {
  const forwarded: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || name === "host" || HOP_BY_HOP_HEADERS.includes(name)) continue;
    if (name === "content-length" && !options.streamBody) continue;
    forwarded[name] = value;
  }
  if (decision.forwardBody !== null) forwarded["content-length"] = Buffer.byteLength(decision.forwardBody, "utf8");
  if (options.upgrade) {
    forwarded["connection"] = "Upgrade";
    forwarded["upgrade"] = typeof headers.upgrade === "string" ? headers.upgrade : "tcp";
  }
  return forwarded;
}

function refusal(decision: DockerDecision): Reply {
  if (decision.outcome === "allow") {
    return { kind: "reply", status: 500, message: "nono-paseo: request was allowed before its names were resolved" };
  }
  return { kind: "reply", status: REFUSAL_STATUS[decision.outcome], message: `nono-paseo: ${decision.reason}` };
}

function unreachable(proxy: ProxyState): Reply {
  return { kind: "reply", status: 502, message: `nono-paseo: Docker daemon unreachable at ${proxy.upstreamSocketPath}` };
}

function sendReply(res: ServerResponse, reply: Reply): void {
  const body = JSON.stringify({ message: reply.message });
  res.writeHead(reply.status, { "content-type": "application/json", "content-length": Buffer.byteLength(body, "utf8") });
  res.end(body);
}

function failRequest(res: ServerResponse, proxy: ProxyState, error: unknown): void {
  proxy.warn(`Docker proxy request failed: ${describeError(error)}`);
  if (res.headersSent) res.destroy();
  else sendReply(res, unreachable(proxy));
}

function failUpgrade(socket: Duplex, proxy: ProxyState, error: unknown): void {
  proxy.warn(`Docker proxy stream failed: ${describeError(error)}`);
  socket.destroy();
}

function writeRawReply(socket: Duplex, status: number, body: string): void {
  const reason = STATUS_CODES[status] ?? "";
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\nConnection: close\r\n\r\n${body}`,
  );
}

function rawResponseHead(response: IncomingMessage): string {
  let head = `HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? ""}\r\n`;
  for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
    head += `${response.rawHeaders[index]}: ${response.rawHeaders[index + 1]}\r\n`;
  }
  return `${head}\r\n`;
}

function track(sockets: Set<Duplex>, socket: Duplex): void {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
}

function listen(server: Server, socketPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function closeServer(server: Server, sockets: Set<Duplex>): Promise<void> {
  for (const socket of sockets) socket.destroy();
  if (!server.listening) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
```

- [ ] **Step 8: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/proxy.test.ts`
Expected: PASS (18 tests).

Run: `node --test test/runtime-security/container-access/*.test.ts`
Expected: PASS (all container access tests, including tasks 01–04).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/runtime-security/container-access/upstream.ts src/runtime-security/container-access/reference-resolution.ts src/runtime-security/container-access/proxy-responses.ts src/runtime-security/container-access/proxy.ts test/runtime-security/container-access/fake-docker-daemon.ts test/runtime-security/container-access/proxy.test.ts
git commit -m "feat: proxy sandboxed Docker requests through the agent's policy"
```
