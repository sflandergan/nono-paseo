# 05 — Add the filtering Docker proxy

**Objective:** A per-agent unix-socket HTTP proxy parses every request on a connection, applies the policy, resolves names to full IDs, forwards re-serialised requests upstream, records created IDs, filters listings, and pipes hijacked streams only after an allowed request.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/upstream.ts`
- Create: `src/runtime-security/container-access/proxy.ts`
- Create: `test/runtime-security/container-access/proxy.test.ts`

**Interfaces:**
- Consumes: `decideDockerRequest`, `dockerBodyHandling`, `routeRefForResolution`, listing filters, `PINNED_API_VERSION`, `MAX_CHECKED_BODY_BYTES` from `policy.ts`; `OwnershipRecord` from `ownership.ts`.
- Produces:
  - `[upstream.ts]` `class UpstreamUnavailableError extends Error { readonly socketPath: string }` and `upstreamJsonRequest(socketPath: string, method: string, path: string, body?: string | null): Promise<{ status: number; json: unknown; text: string }>` — one JSON request over the unix socket, 15s timeout, throws `UpstreamUnavailableError` on connection failure.
  - `[proxy.ts]` `interface DockerProxyOptions { agentId: string; socketPath: string; upstreamSocketPath: string; ownership: OwnershipRecord; onWarning?: (message: string) => void }`, `interface DockerProxyHandle { readonly socketPath: string; close(): Promise<void> }`, and `startDockerProxy(options: DockerProxyOptions): Promise<DockerProxyHandle>` — removes any stale socket file, listens on the unix socket, tracks live connections so `close()` ends them.

- [ ] **Step 1: Write the failing proxy tests with a fake upstream**

Create `test/runtime-security/container-access/proxy.test.ts`:

```ts
import assert from "node:assert/strict";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OwnershipStore } from "../../../src/runtime-security/container-access/ownership.ts";
import { startDockerProxy, type DockerProxyHandle } from "../../../src/runtime-security/container-access/proxy.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const CONTAINER_ID = "c".repeat(64);
const NETWORK_ID = "b".repeat(64);

type FakeHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  body: Buffer,
) => void;

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly body: string;
}

async function createFakeUpstream(handler: FakeHandler): Promise<{
  readonly socketPath: string;
  readonly requests: RecordedRequest[];
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const directory = await mkdtemp(join(fixtureParent, "fake-upstream-"));
  const socketPath = join(directory, "upstream.sock");
  const requests: RecordedRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method ?? "", url: req.url ?? "", body: body.toString("utf8") });
      handler(req, res, body);
    });
  });
  server.on("upgrade", (req, socket) => {
    requests.push({ method: req.method ?? "", url: req.url ?? "", body: "upgrade" });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
    socket.on("data", (chunk: Buffer) => {
      socket.write(`echo:${chunk.toString("utf8")}`);
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    requests,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

function jsonResponse(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function createProxyFixture(handler: FakeHandler): Promise<{
  readonly upstream: Awaited<ReturnType<typeof createFakeUpstream>>;
  readonly proxy: DockerProxyHandle;
  readonly ownership: Awaited<ReturnType<OwnershipStore["load"]>>;
  cleanup(): Promise<void>;
}> {
  const upstream = await createFakeUpstream(handler);
  const directory = await mkdtemp(join(fixtureParent, "proxy-"));
  const store = new OwnershipStore(join(directory, "ownership"));
  const ownership = await store.load("agent-1");
  const proxySocket = join(directory, "proxy.sock");
  const proxy = await startDockerProxy({
    agentId: "agent-1",
    socketPath: proxySocket,
    upstreamSocketPath: upstream.socketPath,
    ownership,
  });
  return {
    upstream,
    proxy,
    ownership,
    cleanup: async () => {
      await proxy.close();
      await upstream.cleanup();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

interface ClientResponse {
  readonly status: number;
  readonly body: string;
}

async function callViaProxy(
  proxySocket: string,
  method: string,
  path: string,
  body?: string,
): Promise<ClientResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        socketPath: proxySocket,
        method,
        path,
        headers: body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test("a denied container create never reaches the upstream daemon", async () => {
  const fixture = await createProxyFixture((_req, res) => jsonResponse(res, 201, { Id: CONTAINER_ID }));
  try {
    const response = await callViaProxy(
      fixture.proxy.socketPath,
      "POST",
      "/containers/create",
      '{"Image":"alpine","HostConfig":{"Privileged":true}}',
    );
    assert.equal(response.status, 403);
    assert.match(response.body, /nono-paseo: .*Privileged/);
    assert.equal(fixture.upstream.requests.length, 0);
  } finally {
    await fixture.cleanup();
  }
});

test("an allowed container create forwards the re-serialised body with the ownership label", async () => {
  const fixture = await createProxyFixture((req, res) => {
    if (req.url?.includes("/containers/create")) {
      jsonResponse(res, 201, { Id: CONTAINER_ID, Warnings: null });
    } else if (req.url?.includes(CONTAINER_ID)) {
      jsonResponse(res, 200, { Id: CONTAINER_ID, Name: "/agent-work" });
    } else {
      jsonResponse(res, 200, {});
    }
  });
  try {
    const sent = '{ "Image" : "alpine", "Cmd" : ["true"], "HostConfig" : {} }';
    const response = await callViaProxy(fixture.proxy.socketPath, "POST", "/containers/create?name=agent-work", sent);
    assert.equal(response.status, 201);
    const forwarded = fixture.upstream.requests.find((r) => r.url.includes("/containers/create"));
    assert.ok(forwarded);
    assert.notEqual(forwarded.body, sent);
    const parsed = JSON.parse(forwarded.body) as Record<string, any>;
    assert.equal(parsed["Labels"]["nono-paseo.agent"], "agent-1");
    assert.equal(fixture.ownership.ownsContainerRef(CONTAINER_ID), true);
    assert.equal(fixture.ownership.ownsContainerRef("agent-work"), true);
  } finally {
    await fixture.cleanup();
  }
});

test("a created container can be reached by name through the proxy", async () => {
  const fixture = await createProxyFixture((req, res) => {
    if (req.url?.includes("/containers/create")) {
      jsonResponse(res, 201, { Id: CONTAINER_ID, Warnings: null });
    } else if (req.url?.includes("agent-work")) {
      jsonResponse(res, 200, { Id: CONTAINER_ID, Name: "/agent-work", State: { Running: true } });
    } else {
      jsonResponse(res, 200, { Id: CONTAINER_ID, Name: "/agent-work" });
    }
  });
  try {
    await callViaProxy(fixture.proxy.socketPath, "POST", "/containers/create?name=agent-work", '{"Image":"alpine","HostConfig":{}}');
    const response = await callViaProxy(fixture.proxy.socketPath, "GET", "/containers/agent-work/json");
    assert.equal(response.status, 200);
    const inspect = fixture.upstream.requests.at(-1);
    assert.ok(inspect?.url.includes(CONTAINER_ID), "the proxy resolves the name to the full id upstream");
    const shortIdResponse = await callViaProxy(fixture.proxy.socketPath, "GET", "/containers/ccccc/json");
    assert.equal(shortIdResponse.status, 200);
    assert.ok(
      fixture.upstream.requests.at(-1)?.url.includes(CONTAINER_ID),
      "the proxy resolves a short id to the full id upstream",
    );
  } finally {
    await fixture.cleanup();
  }
});

test("multiple requests on one keep-alive connection are each checked", async () => {
  const fixture = await createProxyFixture((req, res) => {
    if (req.url?.includes("_ping")) {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("OK");
    } else {
      jsonResponse(res, 201, { Id: CONTAINER_ID });
    }
  });
  try {
    const { Agent } = await import("node:http");
    const agent = new Agent({ keepAlive: true });
    const call = (method: string, path: string, body?: string) =>
      new Promise<ClientResponse>((resolve, reject) => {
        const req = httpRequest(
          {
            socketPath: fixture.proxy.socketPath,
            method,
            path,
            agent,
            headers: body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {},
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          },
        );
        req.on("error", reject);
        if (body) req.write(body);
        req.end();
      });
    const first = await call("GET", "/_ping");
    assert.equal(first.status, 200);
    const second = await call("POST", "/containers/create", '{"Image":"alpine","HostConfig":{"Binds":["/etc:/h"]}}');
    assert.equal(second.status, 403);
    assert.equal(fixture.upstream.requests.length, 1);
    agent.destroy();
  } finally {
    await fixture.cleanup();
  }
});

test("a malformed checked body is refused before forwarding", async () => {
  const fixture = await createProxyFixture((_req, res) => jsonResponse(res, 201, { Id: CONTAINER_ID }));
  try {
    const response = await callViaProxy(
      fixture.proxy.socketPath,
      "POST",
      "/containers/create",
      '{"Image":"alpine","Image":"busybox"}',
    );
    assert.equal(response.status, 400);
    assert.equal(fixture.upstream.requests.length, 0);
  } finally {
    await fixture.cleanup();
  }
});

test("an unreachable upstream daemon yields 502 naming the daemon path", async () => {
  const directory = await mkdtemp(join(fixtureParent, "proxy-down-"));
  const store = new OwnershipStore(join(directory, "ownership"));
  const ownership = await store.load("agent-1");
  const proxy = await startDockerProxy({
    agentId: "agent-1",
    socketPath: join(directory, "proxy.sock"),
    upstreamSocketPath: join(directory, "absent.sock"),
    ownership,
  });
  try {
    const response = await callViaProxy(proxy.socketPath, "GET", "/_ping");
    assert.equal(response.status, 502);
    assert.match(response.body, /Docker daemon unreachable at .*absent\.sock/);
  } finally {
    await proxy.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("container listings redact foreign rows through the proxy", async () => {
  const fixture = await createProxyFixture((_req, res) => {
    jsonResponse(res, 200, [
      { Id: CONTAINER_ID, Names: ["/agent-db"], Mounts: [{ Source: "/agent" }] },
      {
        Id: "d".repeat(64),
        Names: ["/someone-db"],
        Image: "postgres",
        State: "running",
        Status: "Up",
        Ports: [],
        Mounts: [{ Source: "/home/user/secret" }],
      },
    ]);
  });
  try {
    await fixture.ownership.recordContainer(CONTAINER_ID, "agent-db");
    const response = await callViaProxy(fixture.proxy.socketPath, "GET", "/containers/json?all=1");
    assert.equal(response.status, 200);
    const rows = JSON.parse(response.body) as Array<Record<string, unknown>>;
    assert.equal(rows[0]?.["Mounts"] !== undefined, true);
    assert.equal(rows[1]?.["Mounts"], undefined);
    assert.equal(rows[1]?.["Names"]?.toString().includes("someone-db"), true);
  } finally {
    await fixture.cleanup();
  }
});

test("removing an owned container through the proxy forgets it", async () => {
  const fixture = await createProxyFixture((req, res) => {
    if (req.url?.includes(CONTAINER_ID) && req.method === "GET") {
      jsonResponse(res, 200, { Id: CONTAINER_ID, Name: "/agent-db" });
    } else {
      res.writeHead(204);
      res.end();
    }
  });
  try {
    await fixture.ownership.recordContainer(CONTAINER_ID, "agent-db");
    const response = await callViaProxy(
      fixture.proxy.socketPath,
      "DELETE",
      `/containers/${CONTAINER_ID}?force=true`,
    );
    assert.equal(response.status, 204);
    assert.equal(fixture.ownership.ownsContainerRef(CONTAINER_ID), false);
  } finally {
    await fixture.cleanup();
  }
});

test("a hijacked attach stream is piped after the allowed request", async () => {
  const fixture = await createProxyFixture((_req, res) => jsonResponse(res, 200, {}));
  try {
    await fixture.ownership.recordContainer(CONTAINER_ID, "agent-db");
    const socket: Socket = connect(fixture.proxy.socketPath);
    await once(socket, "connect");
    const received: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => received.push(chunk));
    socket.write(
      `POST /containers/${CONTAINER_ID}/attach?stream=1&stdin=1&stdout=1 HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\n`,
    );
    const deadline = Date.now() + 10_000;
    while (!Buffer.concat(received).toString("utf8").includes("101")) {
      if (Date.now() > deadline) throw new Error("timed out waiting for the hijack response");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    socket.write("hello-stdin");
    const echoDeadline = Date.now() + 10_000;
    while (!Buffer.concat(received).toString("utf8").includes("echo:hello-stdin")) {
      if (Date.now() > echoDeadline) throw new Error("timed out waiting for the piped stream");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    socket.destroy();
  } finally {
    await fixture.cleanup();
  }
});

test("a hijack attempt into a foreign container is refused without piping", async () => {
  const fixture = await createProxyFixture((_req, res) => jsonResponse(res, 200, {}));
  try {
    const socket: Socket = connect(fixture.proxy.socketPath);
    await once(socket, "connect");
    const received: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => received.push(chunk));
    socket.write(
      `POST /containers/${"d".repeat(64)}/attach?stream=1&stdout=1 HTTP/1.1\r\nHost: docker\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: 0\r\n\r\n`,
    );
    const deadline = Date.now() + 10_000;
    while (Buffer.concat(received).length === 0) {
      if (Date.now() > deadline) throw new Error("timed out waiting for the refusal");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const text = Buffer.concat(received).toString("utf8");
    assert.match(text, /403/);
    assert.match(text, /nono-paseo:/);
    socket.destroy();
  } finally {
    await fixture.cleanup();
  }
});
```

The keep-alive test imports `Agent` from `node:http` dynamically to keep the top-level imports
short; everything else is statically imported.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/proxy.test.ts`
Expected: FAIL with `Cannot find module .../proxy.ts`.

- [ ] **Step 3: Write the upstream JSON client**

Create `src/runtime-security/container-access/upstream.ts`:

```ts
import { request } from "node:http";

const UPSTREAM_TIMEOUT_MS = 15_000;
const UPSTREAM_RESPONSE_LIMIT_BYTES = 16 * 1_048_576;

/** Thrown when the upstream daemon socket cannot be reached at all. */
export class UpstreamUnavailableError extends Error {
  readonly socketPath: string;

  constructor(socketPath: string, cause?: unknown) {
    super(`Docker daemon unreachable at ${socketPath}: ${describeCause(cause)}`);
    this.name = "UpstreamUnavailableError";
    this.socketPath = socketPath;
  }
}

/** One completed upstream JSON exchange (any HTTP status, like a raw client would see). */
export interface UpstreamJsonResult {
  readonly status: number;
  readonly json: unknown;
  readonly text: string;
}

/**
 * Runs one request against the daemon over its unix socket and collects the JSON response.
 *
 * Connection failures, timeouts, and oversized responses throw `UpstreamUnavailableError` so
 * callers can map them to the spec's 502. HTTP error statuses are returned, not thrown.
 */
export async function upstreamJsonRequest(
  socketPath: string,
  method: string,
  path: string,
  body?: string | null,
): Promise<UpstreamJsonResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined && body !== null) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(body, "utf8"));
    }
    const req = request({ socketPath, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > UPSTREAM_RESPONSE_LIMIT_BYTES) {
          req.destroy(new Error("upstream response too large"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: unknown = null;
        try {
          json = text === "" ? null : (JSON.parse(text) as unknown);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, json, text });
      });
      res.on("error", (error: Error) => reject(new UpstreamUnavailableError(socketPath, error)));
    });
    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
      req.destroy(new Error(`timed out after ${UPSTREAM_TIMEOUT_MS}ms`));
    });
    req.on("error", (error: Error) => reject(new UpstreamUnavailableError(socketPath, error)));
    if (body !== undefined && body !== null) {
      req.write(body);
    }
    req.end();
  });
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
```

- [ ] **Step 4: Write the proxy**

Create `src/runtime-security/container-access/proxy.ts`:

```ts
import { chmod, mkdir, unlink } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import { dirname } from "node:path";
import type { OwnershipRecord } from "./ownership.ts";
import {
  decideDockerRequest,
  dockerBodyHandling,
  filterContainerList,
  filterNamedList,
  filterNetworkInspect,
  MAX_CHECKED_BODY_BYTES,
  PINNED_API_VERSION,
  PREDEFINED_NETWORK_NAMES,
  routeRefForResolution,
  type DockerRequestInput,
  type PolicyDecision,
  type ResolvedRouteRef,
} from "./policy.ts";
import { upstreamJsonRequest, UpstreamUnavailableError } from "./upstream.ts";

const PROXY_DIRECTORY_MODE = 0o700;
const PROXY_SOCKET_MODE = 0o600;
const BUFFERED_RESPONSE_LIMIT_BYTES = 32 * 1_048_576;
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const BUFFERED_ROUTES = new Set([
  "container-list",
  "network-list",
  "volume-list",
  "container-create",
  "network-create",
  "volume-create",
  "exec-create",
]);

/** Everything the per-request proxy logic needs. */
export interface DockerProxyOptions {
  /** The agent this proxy serves; also namespaces its ownership label checks. */
  readonly agentId: string;
  /** Plugin-owned unix socket path the sandboxed client connects to. */
  readonly socketPath: string;
  /** Trusted upstream daemon socket path on the host. */
  readonly upstreamSocketPath: string;
  /** The agent's ownership record (shared with the lifecycle handlers). */
  readonly ownership: OwnershipRecord;
  /** Receives proxy warnings (for example a failed name lookup after create). */
  readonly onWarning?: (message: string) => void;
}

/** A listening Docker proxy and its shutdown handle. */
export interface DockerProxyHandle {
  readonly socketPath: string;
  /** Stops listening, ends live client connections, and removes nothing else. */
  close(): Promise<void>;
}

/**
 * Starts the per-agent Docker proxy on its unix socket.
 *
 * The socket directory is created mode 0700 and any stale socket file is removed first, so a
 * reopen always re-listens at the same path. Every connection is parsed request by request
 * (keep-alive included): checked bodies are size-capped and strictly decided, owned-object refs
 * are resolved upstream to full IDs, listings are filtered, created IDs are recorded before the
 * response is relayed, and hijacked streams are piped both ways only after an allowed decision.
 */
export async function startDockerProxy(options: DockerProxyOptions): Promise<DockerProxyHandle> {
  await mkdir(dirname(options.socketPath), { recursive: true, mode: PROXY_DIRECTORY_MODE });
  await unlink(options.socketPath).catch((error: unknown) => {
    if ((error as { code?: unknown }).code !== "ENOENT") {
      throw error;
    }
  });
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    void handleRequest(req, res, options).catch((error: unknown) => {
      logWarning(options, `request handling failed: ${describeError(error)}`);
      if (!res.headersSent) {
        sendMessage(res, 502, daemonUnreachableMessage(options.upstreamSocketPath));
      }
      res.destroy();
    });
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    void handleUpgrade(req, socket, head, options).catch((error: unknown) => {
      logWarning(options, `hijack handling failed: ${describeError(error)}`);
      socket.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.socketPath, resolve);
  });
  await chmod(options.socketPath, PROXY_SOCKET_MODE).catch(() => undefined);
  return {
    socketPath: options.socketPath,
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface Resolution {
  readonly forwardInputPath: string;
  readonly resolvedNetworkName: string | null;
}

/** Resolves one path ref upstream; relays upstream status when the ref does not resolve. */
async function resolveRequestRef(
  res: ServerResponse,
  ref: ResolvedRouteRef,
  originalPath: string,
  options: DockerProxyOptions,
): Promise<Resolution | null> {
  let inspected: { readonly status: number; readonly json: unknown; readonly text: string };
  try {
    const upstreamPath =
      ref.kind === "container"
        ? `/v${PINNED_API_VERSION}/containers/${encodeURIComponent(ref.ref)}/json`
        : ref.kind === "network"
          ? `/v${PINNED_API_VERSION}/networks/${encodeURIComponent(ref.ref)}`
          : `/v${PINNED_API_VERSION}/volumes/${encodeURIComponent(ref.ref)}`;
    inspected = await upstreamJsonRequest(options.upstreamSocketPath, "GET", upstreamPath);
  } catch (error) {
    if (error instanceof UpstreamUnavailableError) {
      sendMessage(res, 502, daemonUnreachableMessage(options.upstreamSocketPath));
      return null;
    }
    throw error;
  }
  if (inspected.status < 200 || inspected.status >= 300 || !isRecord(inspected.json)) {
    relayText(res, inspected.status === 0 ? 502 : inspected.status, inspected.text);
    return null;
  }
  const json = inspected.json;
  if (ref.kind === "volume") {
    const name = typeof json["Name"] === "string" ? json["Name"] : ref.ref;
    return {
      forwardInputPath: rewriteRefSegment(originalPath, name),
      resolvedNetworkName: null,
    };
  }
  const id = typeof json["Id"] === "string" ? json["Id"] : null;
  if (id === null) {
    relayText(res, 502, daemonUnreachableMessage(options.upstreamSocketPath));
    return null;
  }
  return {
    forwardInputPath: rewriteRefSegment(originalPath, id),
    resolvedNetworkName:
      ref.kind === "network" && typeof json["Name"] === "string" ? json["Name"] : null,
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: DockerProxyOptions,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const originalPath = url.pathname;
  const handling = dockerBodyHandling(method, originalPath);

  let bodyText: string | null = null;
  if (handling === "checked-json") {
    let bodyBuffer: Buffer;
    try {
      bodyBuffer = await readCheckedBody(req);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        sendMessage(res, 400, "nono-paseo: request body exceeds the 1 MiB checked-body limit");
        return;
      }
      throw error;
    }
    bodyText = bodyBuffer.length === 0 ? null : bodyBuffer.toString("utf8");
  } else if (handling === "no-body") {
    req.resume();
  }

  const ref = routeRefForResolution(method, originalPath);
  let decisionInputPath = originalPath;
  let resolvedNetworkName: string | null = null;
  if (ref !== null) {
    const resolution = await resolveRequestRef(res, ref, originalPath, options);
    if (resolution === null) {
      return;
    }
    decisionInputPath = resolution.forwardInputPath;
    resolvedNetworkName = resolution.resolvedNetworkName;
  }

  const decision = decideDockerRequest(
    {
      method,
      path: decisionInputPath,
      query: url.searchParams,
      body: bodyText,
      contentType: typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : null,
      resolvedNetworkName,
    } satisfies DockerRequestInput,
    options.ownership,
  );
  if (decision.outcome === "deny") {
    if (handling === "stream-through") req.resume();
    sendMessage(res, 403, `nono-paseo: ${decision.reason}`);
    return;
  }
  if (decision.outcome === "bad-request") {
    sendMessage(res, 400, `nono-paseo: ${decision.reason}`);
    return;
  }

  await forwardRequest(req, res, decision, handling, options);
}

async function forwardRequest(
  req: IncomingMessage,
  res: ServerResponse,
  decision: Extract<PolicyDecision, { outcome: "allow" }>,
  handling: ReturnType<typeof dockerBodyHandling>,
  options: DockerProxyOptions,
): Promise<void> {
  const queryString = decision.forwardQuery.toString();
  const forwardPath = queryString === "" ? decision.forwardPath : `${decision.forwardPath}?${queryString}`;
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP_HEADERS.has(name) || name === "host" || name === "content-length" || value === undefined) {
      continue;
    }
    headers[name] = value;
  }
  if (decision.forwardBody !== null) {
    headers["content-length"] = String(Buffer.byteLength(decision.forwardBody, "utf8"));
  }
  const upstreamReq = httpRequest({
    socketPath: options.upstreamSocketPath,
    method: req.method ?? "GET",
    path: forwardPath,
    headers,
  });
  upstreamReq.on("error", (error: Error) => {
    if (!res.headersSent) {
      sendMessage(res, 502, daemonUnreachableMessage(options.upstreamSocketPath, error));
    } else {
      res.destroy(error);
    }
  });
  let buffered = BUFFERED_ROUTES.has(decision.route);
  if (decision.route === "owned-container" || decision.route === "owned-network" || decision.route === "owned-volume") {
    buffered = buffered || req.method === "DELETE";
  }
  if (decision.route === "owned-network" && req.method === "GET") {
    buffered = true;
  }

  upstreamReq.on("upgrade", (_upRes, upSocket, _head) => {
    // A request-event client that the daemon hijacks: answer 101 raw on the client socket.
    const clientSocket = res.socket;
    if (clientSocket === null) {
      upSocket.destroy();
      return;
    }
    clientSocket.write(
      `HTTP/1.1 101 Switching Protocols\r\n${rawHeaders(_upRes.rawHeaders)}\r\n`,
    );
    upSocket.pipe(clientSocket);
    clientSocket.pipe(upSocket);
  });

  upstreamReq.on("response", (upRes) => {
    const status = upRes.statusCode ?? 502;
    if (!buffered) {
      res.writeHead(status, forwardHeaders(upRes.headers));
      upRes.pipe(res);
      return;
    }
    void collectResponse(upRes, res, status, decision, req.method ?? "GET", options).catch((error: unknown) => {
      logWarning(options, `response handling failed: ${describeError(error)}`);
      res.destroy();
    });
  });

  if (decision.forwardBody !== null) {
    upstreamReq.write(decision.forwardBody);
    upstreamReq.end();
  } else if (handling === "stream-through") {
    req.pipe(upstreamReq);
  } else {
    upstreamReq.end();
  }
}

async function collectResponse(
  upRes: IncomingMessage,
  res: ServerResponse,
  status: number,
  decision: Extract<PolicyDecision, { outcome: "allow" }>,
  method: string,
  options: DockerProxyOptions,
): Promise<void> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of upRes) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > BUFFERED_RESPONSE_LIMIT_BYTES) {
      throw new Error("upstream response too large to filter");
    }
    chunks.push(buffer);
  }
  let body = Buffer.concat(chunks);
  const success = status >= 200 && status < 300;
  if (success) {
    body = await transformBufferedBody(body, decision, method, options);
  }
  const headers = forwardHeaders(upRes.headers);
  headers["content-length"] = String(body.length);
  res.writeHead(status, headers);
  res.end(body);
}

async function transformBufferedBody(
  body: Buffer,
  decision: Extract<PolicyDecision, { outcome: "allow" }>,
  method: string,
  options: DockerProxyOptions,
): Promise<Buffer> {
  const record = options.ownership;
  const text = body.toString("utf8");
  let parsed: unknown;
  try {
    parsed = text === "" ? null : (JSON.parse(text) as unknown);
  } catch {
    parsed = null;
  }
  const segments = decision.forwardPath.split("/").filter((segment) => segment !== "");
  const pathRef = segments[2] ?? "";
  switch (decision.route) {
    case "container-list": {
      if (parsed === null) return body;
      return jsonBuffer(filterContainerList(parsed, (id) => record.ownsContainerRef(id)));
    }
    case "network-list": {
      if (parsed === null) return body;
      return jsonBuffer(
        filterNamedList(parsed, (row) => {
          const id = typeof row["Id"] === "string" ? row["Id"] : "";
          const name = typeof row["Name"] === "string" ? row["Name"] : "";
          return (
            record.ownsNetworkRef(id) ||
            record.ownsNetworkRef(name) ||
            (PREDEFINED_NETWORK_NAMES as readonly string[]).includes(name)
          );
        }),
      );
    }
    case "volume-list": {
      if (parsed === null) return body;
      return jsonBuffer(
        filterNamedList(parsed, (row) => typeof row["Name"] === "string" && record.ownsVolumeName(row["Name"])),
      );
    }
    case "container-create": {
      if (isRecord(parsed)) {
        for (const name of decision.anonymousVolumes) {
          await record.recordVolume(name);
        }
        const id = typeof parsed["Id"] === "string" ? parsed["Id"] : null;
        if (id !== null) {
          await record.recordContainer(id, await lookupContainerName(id, options));
        }
      }
      return body;
    }
    case "network-create": {
      if (isRecord(parsed) && typeof parsed["Id"] === "string" && typeof parsed["Name"] === "string") {
        await record.recordNetwork(parsed["Id"], parsed["Name"]);
      }
      return body;
    }
    case "volume-create": {
      if (isRecord(parsed) && typeof parsed["Name"] === "string") {
        await record.recordVolume(parsed["Name"]);
      }
      return body;
    }
    case "exec-create": {
      if (isRecord(parsed) && typeof parsed["Id"] === "string") {
        record.recordExec(parsed["Id"], safeDecode(pathRef));
      }
      return body;
    }
    case "owned-container": {
      if (method === "DELETE") {
        await record.forgetContainer(safeDecode(pathRef));
      }
      return body;
    }
    case "owned-network": {
      if (method === "DELETE") {
        await record.forgetNetwork(safeDecode(pathRef));
        return body;
      }
      // Network inspect bodies carry a Containers map; connect/disconnect responses do not.
      return isRecord(parsed) && "Containers" in parsed
        ? jsonBuffer(filterNetworkInspect(parsed, (r) => record.ownsContainerRef(r)))
        : body;
    }
    case "owned-volume": {
      if (method === "DELETE") {
        await record.forgetVolume(safeDecode(pathRef));
      }
      return body;
    }
    default:
      return body;
  }
}

async function lookupContainerName(id: string, options: DockerProxyOptions): Promise<string | null> {
  try {
    const inspected = await upstreamJsonRequest(
      options.upstreamSocketPath,
      "GET",
      `/v${PINNED_API_VERSION}/containers/${encodeURIComponent(id)}/json`,
    );
    if (isRecord(inspected.json) && typeof inspected.json["Name"] === "string") {
      return inspected.json["Name"].replace(/^\//, "");
    }
  } catch (error) {
    logWarning(options, `could not inspect created container ${id}: ${describeError(error)}`);
  }
  return null;
}

async function handleUpgrade(
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
  options: DockerProxyOptions,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://docker");
  const contentLength = Number.parseInt(req.headers["content-length"] ?? "0", 10) || 0;
  const { body, early } = await readUpgradePrefix(socket, head, contentLength);
  const bodyText = body.length === 0 ? null : body.toString("utf8");

  const ref = routeRefForResolution(method, url.pathname);
  let decisionInputPath = url.pathname;
  let resolvedNetworkName: string | null = null;
  if (ref !== null) {
    let inspected: { readonly status: number; readonly json: unknown; readonly text: string };
    try {
      const upstreamPath =
        ref.kind === "container"
          ? `/v${PINNED_API_VERSION}/containers/${encodeURIComponent(ref.ref)}/json`
          : ref.kind === "network"
            ? `/v${PINNED_API_VERSION}/networks/${encodeURIComponent(ref.ref)}`
            : `/v${PINNED_API_VERSION}/volumes/${encodeURIComponent(ref.ref)}`;
      inspected = await upstreamJsonRequest(options.upstreamSocketPath, "GET", upstreamPath);
    } catch (error) {
      if (error instanceof UpstreamUnavailableError) {
        writeRawMessage(socket, 502, daemonUnreachableMessage(options.upstreamSocketPath));
        return;
      }
      throw error;
    }
    if (inspected.status < 200 || inspected.status >= 300 || !isRecord(inspected.json)) {
      writeRawMessage(socket, inspected.status === 0 ? 502 : inspected.status, inspected.text);
      return;
    }
    if (ref.kind === "volume") {
      const name = typeof inspected.json["Name"] === "string" ? inspected.json["Name"] : ref.ref;
      decisionInputPath = rewriteRefSegment(url.pathname, name);
    } else {
      const id = typeof inspected.json["Id"] === "string" ? inspected.json["Id"] : null;
      if (id === null) {
        writeRawMessage(socket, 502, daemonUnreachableMessage(options.upstreamSocketPath));
        return;
      }
      decisionInputPath = rewriteRefSegment(url.pathname, id);
      resolvedNetworkName =
        ref.kind === "network" && typeof inspected.json["Name"] === "string"
          ? inspected.json["Name"]
          : null;
    }
  }

  const decision = decideDockerRequest(
    {
      method,
      path: decisionInputPath,
      query: url.searchParams,
      body: bodyText,
      contentType: typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : null,
      resolvedNetworkName,
    } satisfies DockerRequestInput,
    options.ownership,
  );
  if (decision.outcome !== "allow") {
    const status = decision.outcome === "deny" ? 403 : 400;
    writeRawMessage(socket, status, `nono-paseo: ${decision.reason}`);
    return;
  }

  const queryString = decision.forwardQuery.toString();
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (name === "host" || name === "content-length" || value === undefined) continue;
    headers[name] = value;
  }
  if (decision.forwardBody !== null) {
    headers["content-length"] = String(Buffer.byteLength(decision.forwardBody, "utf8"));
  }
  const upstreamReq = httpRequest({
    socketPath: options.upstreamSocketPath,
    method,
    path: queryString === "" ? decision.forwardPath : `${decision.forwardPath}?${queryString}`,
    headers,
    setHost: false,
  });
  upstreamReq.on("error", (error: Error) => {
    logWarning(options, `upstream hijack failed: ${error.message}`);
    socket.destroy();
  });
  upstreamReq.on("upgrade", (_upRes, upSocket) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${rawHeaders(_upRes.rawHeaders)}\r\n`);
    if (early.length > 0) {
      upSocket.write(early);
    }
    socket.pipe(upSocket);
    upSocket.pipe(socket);
    upSocket.once("error", () => socket.destroy());
    socket.once("error", () => upSocket.destroy());
  });
  upstreamReq.on("response", (upRes) => {
    const chunks: Buffer[] = [];
    upRes.on("data", (chunk: Buffer) => chunks.push(chunk));
    upRes.on("end", () => {
      const status = upRes.statusCode ?? 502;
      const reason = upRes.statusMessage ?? "";
      socket.end(
        `HTTP/1.1 ${status} ${reason}\r\n${rawHeaders(upRes.rawHeaders)}${Buffer.concat(chunks).toString("utf8")}`,
      );
    });
  });
  if (decision.forwardBody !== null) {
    upstreamReq.write(decision.forwardBody);
  }
  upstreamReq.end();
}

class BodyTooLargeError extends Error {}

async function readCheckedBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > MAX_CHECKED_BODY_BYTES) {
      req.resume();
      throw new BodyTooLargeError("checked body too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readUpgradePrefix(
  socket: Socket,
  head: Buffer,
  contentLength: number,
): Promise<{ readonly body: Buffer; readonly early: Buffer }> {
  if (head.length >= contentLength) {
    return {
      body: head.subarray(0, contentLength),
      early: head.subarray(contentLength),
    };
  }
  const chunks: Buffer[] = [head];
  let total = head.length;
  socket.resume();
  await new Promise<void>((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= contentLength) {
        socket.removeListener("data", onData);
        socket.pause();
        resolve();
      }
    };
    socket.once("error", reject);
    socket.once("close", () => {
      socket.removeListener("data", onData);
      resolve();
    });
    socket.on("data", onData);
  });
  const combined = Buffer.concat(chunks);
  return {
    body: combined.subarray(0, contentLength),
    early: combined.subarray(contentLength),
  };
}

function rewriteRefSegment(path: string, resolvedId: string): string {
  const parts = path.split("/");
  const offset = /^\/v\d+\.\d+\//.test(path) ? 3 : 2;
  parts[offset] = encodeURIComponent(resolvedId);
  return parts.join("/");
}

function forwardHeaders(
  headers: IncomingMessage["headers"],
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP_HEADERS.has(name) || name === "content-length" || value === undefined) {
      continue;
    }
    result[name] = value;
  }
  return result;
}

function rawHeaders(raw: readonly string[]): string {
  let result = "";
  for (let index = 0; index + 1 < raw.length; index += 2) {
    result += `${raw[index]}: ${raw[index + 1]}\r\n`;
  }
  return result;
}

function sendMessage(res: ServerResponse, status: number, message: string): void {
  const body = JSON.stringify({ message });
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function relayText(res: ServerResponse, status: number, text: string): void {
  const body = text === "" ? JSON.stringify({ message: "nono-paseo: upstream error" }) : text;
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function writeRawMessage(socket: Socket, status: number, message: string): void {
  const reason = status === 403 ? "Forbidden" : status === 400 ? "Bad Request" : "Bad Gateway";
  const body = JSON.stringify({ message });
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\nConnection: close\r\n\r\n${body}`,
  );
}

function daemonUnreachableMessage(socketPath: string, cause?: unknown): string {
  const suffix = cause === undefined ? "" : `: ${describeError(cause)}`;
  return `nono-paseo: Docker daemon unreachable at ${socketPath}${suffix}`;
}

function jsonBuffer(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), "utf8");
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function logWarning(options: DockerProxyOptions, message: string): void {
  options.onWarning?.(`nono-paseo: ${message}`);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
```

Behavior notes the implementer must preserve:
- `forwardRequest` decides buffering before any response is sent; streamed routes (pull progress,
  logs, build, stats, events) pipe chunk-by-chunk.
- Delete-recording happens inside `transformBufferedBody` only on 2xx (`success` gate in
  `collectResponse`), so a failed upstream delete keeps the object recorded.
- `collectResponse`'s `for await` over `upRes` requires the response to flow; do not add
  `upRes.resume()` delays.

- [ ] **Step 5: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/proxy.test.ts`
Expected: PASS (9 tests).

Run: `pnpm run typecheck`
Expected: PASS.

If the hijack tests fail because the fake upstream's `upgrade` handling and Node's client
`upgrade` event disagree on header casing, adjust only the test fake (echo format), never the
proxy's 101 construction: the proxy must relay the upstream `rawHeaders` unchanged after the
status line.

- [ ] **Step 6: Commit**

```bash
git add src/runtime-security/container-access/proxy.ts src/runtime-security/container-access/upstream.ts test/runtime-security/container-access/proxy.test.ts
git commit -m "feat: add filtering Docker proxy"
```
