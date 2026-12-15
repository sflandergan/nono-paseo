import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentDockerObjectsFiles } from "../../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { agentPathKeyFor } from "../../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  createDockerDaemonClient,
  type DockerDaemonClient,
} from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import {
  startDockerDaemonProxy,
  type DockerDaemonProxy,
} from "../../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import {
  parseContainerId,
  type ContainerId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  unixSocketPath,
  type UnixSocketPath,
} from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../../src/runtime-security/docker-access/volume-name.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";

/**
 * Tests for the Docker daemon proxy: request mediation, upgrade streams, connection lifetimes,
 * and socket setup against an in-process fake Docker daemon.
 */

const OTHER_CONTAINER_ID = "d".repeat(64);
const UPGRADE_HEADERS = "Connection: Upgrade\r\nUpgrade: tcp\r\n";

interface ProxyFixture {
  readonly daemon: FakeDockerDaemon;
  readonly proxy: DockerDaemonProxy;
  readonly resources: AgentDockerObjects;
  readonly warnings: string[];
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

function daemonClientFor(daemon: FakeDockerDaemon): DockerDaemonClient {
  return createDockerDaemonClient(unixSocketPath(daemon.socketPath, "Docker daemon socket"));
}

function proxySocketPathIn(directory: string): UnixSocketPath {
  return unixSocketPath(join(directory, "proxy", "agent.sock"), "Docker daemon proxy socket");
}

async function startFixture(t: TestContext): Promise<ProxyFixture> {
  const directory = await temporaryDirectory(t, "docker-proxy-");
  const daemon = await startFakeDockerDaemon(directory);
  daemon.addContainer("other-db", OTHER_CONTAINER_ID);
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const resources = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentIdFrom("agent-1"),
  );
  const warnings: string[] = [];
  const proxy = await startDockerDaemonProxy({
    socketPath: proxySocketPathIn(directory),
    daemon: daemonClientFor(daemon),
    objects: resources,
    logger: { warn: (message) => warnings.push(message) },
  });
  t.after(async () => {
    await proxy.close();
    await daemon.close();
  });
  return { daemon, proxy, resources, warnings };
}

function send(
  fixture: Pick<ProxyFixture, "proxy">,
  method: string,
  path: string,
  body?: string,
  contentType = "application/json",
): Promise<ProxyReply> {
  return new Promise((resolve, reject) => {
    const headers =
      body === undefined
        ? {}
        : { "Content-Type": contentType, "Content-Length": Buffer.byteLength(body) };
    const req = request(
      { socketPath: fixture.proxy.socketPath, method, path, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text,
            json: parseReplyJson(text),
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function parseReplyJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function anonymousVolumeNameFor(agentId: string): VolumeName {
  const name = parseVolumeName(`nono-paseo-${agentPathKeyFor(agentIdFrom(agentId))}-anon-1`);
  assert.ok(name !== null);
  return name;
}

function messageOf(reply: ProxyReply): string {
  return (reply.json as { message: string }).message;
}

async function createAgentContainer(fixture: ProxyFixture, name: string): Promise<ContainerId> {
  const reply = await send(
    fixture,
    "POST",
    `/v1.56/containers/create?name=${name}`,
    '{"Image":"alpine","Cmd":["sleep","60"]}',
  );
  assert.equal(reply.status, 201, reply.text);
  const id = parseContainerId((reply.json as { Id: string }).Id);
  assert.ok(id !== null);
  return id;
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

/** Rejects when `promise` does not settle within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

test("a refused container create never reaches the Docker daemon", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/containers/create",
    '{"Image":"alpine","HostConfig":{"Privileged":true}}',
  );
  assert.equal(reply.status, 403);
  assert.equal(messageOf(reply), "nono-paseo: Privileged must be empty for sandboxed agents");
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("an allowed container create reaches the daemon with the owner label and becomes the agent's container", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const forwarded = JSON.parse(fixture.daemon.forwarded[0]?.body ?? "{}") as {
    Labels: Record<string, string>;
  };
  assert.equal(forwarded.Labels["nono-paseo.agent"], "agent-1");
  assert.equal(fixture.resources.hasContainer(id), true);
});

test("an allowed JSON body is forwarded as application/json", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/containers/create?name=web",
    '{"Image":"alpine","Cmd":["sleep","60"]}',
    "text/plain",
  );
  assert.equal(reply.status, 201, reply.text);
  const forwarded = fixture.daemon.forwarded[0];
  assert.equal(forwarded?.path, "/v1.56/containers/create?name=web");
  assert.equal(forwarded?.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(forwarded?.body ?? "{}"), {
    Image: "alpine",
    Cmd: ["sleep", "60"],
    Labels: { "nono-paseo.agent": "agent-1" },
  });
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
  socket.write(
    rawRequest(
      "POST",
      "/v1.56/containers/create",
      '{"Image":"alpine","HostConfig":{"Privileged":true}}',
    ),
  );
  const text = await textUntil(socket, (received) => received.includes("403 Forbidden"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 200 OK/);
  assert.deepEqual(
    fixture.daemon.forwarded.map((entry) => entry.path),
    ["/v1.56/containers/json"],
  );
});

test("a malformed request body is rejected before it reaches the daemon", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "POST", "/v1.56/containers/create", '{"Image":');
  assert.equal(reply.status, 400);
  assert.equal(messageOf(reply), "nono-paseo: malformed JSON request body");
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("an oversized request body is rejected before it reaches the daemon", async (t) => {
  const fixture = await startFixture(t);
  const body = JSON.stringify({ Image: "alpine", Env: [`X=${"x".repeat(1_100_000)}`] });
  const reply = await send(fixture, "POST", "/v1.56/containers/create", body);
  assert.equal(reply.status, 400);
  assert.equal(
    messageOf(reply),
    "nono-paseo: request body exceeds the 1 MiB strict-JSON body limit",
  );
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("a buffered daemon reply over the 32 MiB limit is rejected as too large, not as unreachable", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.volumeListPaddingBytes = 33 * 1_048_576;
  const reply = await send(fixture, "GET", "/v1.56/volumes");
  assert.equal(reply.status, 502);
  assert.equal(messageOf(reply), "nono-paseo: Docker daemon reply exceeds the 32 MiB limit");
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
  const message = messageOf(reply);
  assert.ok(
    message.startsWith(`nono-paseo: Docker daemon unreachable at ${fixture.daemon.socketPath} (`),
  );
  assert.ok(message.endsWith(")"));
});

test("an unreachable daemon is reported with its reason", async (t) => {
  const directory = await temporaryDirectory(t, "d-unreach-");
  const missingSocketPath = unixSocketPath(join(directory, "missing.sock"), "Docker daemon socket");
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const resources = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentIdFrom("agent-1"),
  );
  const proxy = await startDockerDaemonProxy({
    socketPath: proxySocketPathIn(directory),
    daemon: createDockerDaemonClient(missingSocketPath),
    objects: resources,
    logger: { warn: () => undefined },
  });
  t.after(() => proxy.close());
  const reply = await send({ proxy }, "GET", "/_ping");
  assert.equal(reply.status, 502);
  const message = messageOf(reply);
  assert.ok(message.startsWith(`nono-paseo: Docker daemon unreachable at ${missingSocketPath} (`));
  assert.match(message, /ENOENT|ECONNREFUSED/);
});

test("the advertised API version never exceeds the reviewed version and only the legacy builder is offered", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.apiVersion = "1.99";
  const ping = await send(fixture, "HEAD", "/_ping");
  assert.equal(ping.headers["api-version"], "1.56");
  assert.equal(ping.headers["builder-version"], "1");
  assert.equal(
    ((await send(fixture, "GET", "/version")).json as { ApiVersion: string }).ApiVersion,
    "1.56",
  );
});

test("an unversioned request is forwarded at the older version the daemon reports from its /_ping Api-Version header", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.apiVersion = "1.50";
  await send(fixture, "GET", "/containers/json");
  assert.equal(fixture.daemon.forwarded[0]?.path, "/v1.50/containers/json");
});

test("a container listing shows other containers only by name, image, and state", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const rows = (await send(fixture, "GET", "/v1.56/containers/json?all=1")).json as Array<
    Record<string, unknown>
  >;
  const otherRow = rows.find((row) => row["Id"] === OTHER_CONTAINER_ID) ?? {};
  assert.deepEqual(Object.keys(otherRow).sort(), [
    "Id",
    "Image",
    "Names",
    "Ports",
    "State",
    "Status",
  ]);
  assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
});

test("removing the agent's container forgets it", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  assert.equal((await send(fixture, "DELETE", `/v1.56/containers/${id}?force=1`)).status, 204);
  assert.equal(fixture.resources.hasContainer(id), false);
});

test("a container create the daemon rejects adds nothing", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/containers/create",
    '{"Image":"alpine","HostConfig":{"Binds":["/data"]}}',
  );
  assert.equal(reply.status, 500);
  assert.deepEqual([fixture.resources.containers(), fixture.resources.volumes()], [[], []]);
});

test("a container create whose successful reply is not JSON still records its anonymous volumes", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createReply = { status: 201, body: "created" };
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/containers/create?name=web",
    '{"Image":"alpine","HostConfig":{"Binds":["/data"]}}',
  );
  assert.equal(reply.status, 201, reply.text);
  assert.deepEqual(fixture.resources.volumes(), [anonymousVolumeNameFor("agent-1")]);
});

test("a container create whose successful reply breaks off still records its anonymous volumes", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createReply = {
    status: 201,
    body: `{"Id":"${"a".repeat(64)}"}`,
    breaksOff: true,
  };
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/containers/create?name=web",
    '{"Image":"alpine","HostConfig":{"Binds":["/data"]}}',
  );
  assert.equal(reply.status, 502, reply.text);
  assert.deepEqual(fixture.resources.volumes(), [anonymousVolumeNameFor("agent-1")]);
});

test("[volume-create] a volume the daemon already has is refused and never created", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addVolume("taken");
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/volumes/create",
    '{"Name":"taken","Driver":"local"}',
  );
  assert.equal(reply.status, 403);
  assert.equal(messageOf(reply), 'nono-paseo: volume "taken" already exists');
  assert.deepEqual(fixture.daemon.forwarded, []);
});

test("[volume-create] a new volume is created and then usable by the agent", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(
    fixture,
    "POST",
    "/v1.56/volumes/create",
    '{"Name":"new-data","Driver":"local"}',
  );
  assert.equal(reply.status, 201, reply.text);
  const name = parseVolumeName("new-data");
  assert.ok(name !== null);
  assert.equal(fixture.resources.hasVolume(name), true);
  assert.equal((await send(fixture, "GET", "/v1.56/volumes/new-data")).status, 200);
  assert.equal(fixture.daemon.forwarded.at(-1)?.path, "/v1.56/volumes/new-data");
});

test("a command in the agent's container streams both ways once it is allowed", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  assert.match(await textUntil(socket, (text) => text.includes("\r\n\r\n")), /^HTTP\/1\.1 101/);
  socket.write("hello from the agent");
  assert.match(
    await textUntil(socket, (text) => text.includes("hello from the agent")),
    /hello from the agent/,
  );
  socket.destroy();
  assert.equal(fixture.daemon.upgrades.length, 1);
});

test("an exec instance created before the plugin restarted can still be started", async (t) => {
  const directory = await temporaryDirectory(t, "docker-restart-");
  const daemon = await startFakeDockerDaemon(directory);
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const socketPath = proxySocketPathIn(directory);
  const startProxy = async (): Promise<ProxyFixture> => {
    const resources = await agentDockerObjectsFiles(paseoHome, {
      warn: () => undefined,
    }).getOrCreate(agentIdFrom("agent-1"));
    const warnings: string[] = [];
    const proxy = await startDockerDaemonProxy({
      socketPath,
      daemon: daemonClientFor(daemon),
      objects: resources,
      logger: { warn: (message) => warnings.push(message) },
    });
    return { daemon, proxy, resources, warnings };
  };
  const first = await startProxy();
  await createAgentContainer(first, "web");
  const exec = await send(
    first,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  await first.proxy.close();
  const restarted = await startProxy();
  t.after(async () => {
    await restarted.proxy.close();
    await daemon.close();
  });
  const socket = await openRawConnection(restarted);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  assert.match(await textUntil(socket, (text) => text.includes("\r\n\r\n")), /^HTTP\/1\.1 101/);
  socket.write("hello after restart");
  assert.match(
    await textUntil(socket, (text) => text.includes("hello after restart")),
    /hello after restart/,
  );
  socket.destroy();
  assert.equal(daemon.upgrades.length, 1);
});

test("an upgrade body delivered with the headers is checked before the upgrade", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["true"],"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  const socket = await openRawConnection(fixture);
  // Without Content-Length, Node delivers these body bytes in the upgrade request's `head`
  // buffer rather than its request stream.
  socket.write(
    `POST /v1.56/exec/${execId}/start HTTP/1.1\r\nHost: docker\r\n` +
      `${UPGRADE_HEADERS}Content-Type: application/json\r\n\r\n{"Detach":false,"Tty":false}`,
  );
  const text = await textUntil(socket, (received) => received.includes("\r\n\r\n"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 101/);
  assert.equal(fixture.daemon.upgrades.length, 1);
});

test("upgrade stream bytes sent past the body are forwarded after the upgrade", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  const body = '{"Detach":false,"Tty":false}';
  const socket = await openRawConnection(fixture);
  // Node routes these bytes past Content-Length into the upgrade request's `head` buffer.
  socket.write(
    `POST /v1.56/exec/${execId}/start HTTP/1.1\r\nHost: docker\r\n` +
      `${UPGRADE_HEADERS}Content-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}early-stream-bytes`,
  );
  const text = await textUntil(socket, (received) => received.includes("early-stream-bytes"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 101/);
  assert.match(text, /early-stream-bytes/);
});

test("an upgrade body over the strict-JSON limit is refused before the upgrade", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["true"],"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  const socket = await openRawConnection(fixture);
  socket.write(
    `POST /v1.56/exec/${execId}/start HTTP/1.1\r\nHost: docker\r\n` +
      `${UPGRADE_HEADERS}Content-Type: application/json\r\nContent-Length: 1100000\r\n\r\n`,
  );
  const text = await textUntil(socket, (received) => received.includes("400"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 400/);
  assert.deepEqual(fixture.daemon.upgrades, []);
});

test("an upgrade request to a route that does not switch protocols is refused before the daemon", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(rawRequest("GET", "/v1.56/containers/json", "", UPGRADE_HEADERS));
  const text = await withTimeout(
    textUntil(socket, (received) => received.endsWith("}")),
    2_000,
    "the refused upgrade reply",
  );
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 403/);
  const body = JSON.parse(text.slice(text.indexOf("\r\n\r\n") + 4)) as { message: string };
  assert.equal(body.message, "nono-paseo: container-list does not accept a connection upgrade");
  assert.deepEqual(fixture.daemon.upgrades, []);
  assert.deepEqual(fixture.daemon.received, []);
});

test("a container create sent as an upgrade is refused and nothing is created", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      "/v1.56/containers/create?name=web",
      '{"Image":"alpine","Cmd":["sleep","60"]}',
      UPGRADE_HEADERS,
    ),
  );
  const text = await withTimeout(
    textUntil(socket, (received) => received.endsWith("}")),
    2_000,
    "the refused upgrade reply",
  );
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 403/);
  const body = JSON.parse(text.slice(text.indexOf("\r\n\r\n") + 4)) as { message: string };
  assert.equal(body.message, "nono-paseo: container-create does not accept a connection upgrade");
  assert.deepEqual(fixture.daemon.received, []);
  assert.deepEqual(fixture.resources.containers(), []);
});

test("an exec start the daemon answers without upgrading is relayed with the daemon's status", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["true"],"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  fixture.daemon.upgradeReply = { status: 404, body: { message: "no such exec" } };
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  const text = await textUntil(socket, (received) => received.endsWith("}"));
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 404/);
  const body = JSON.parse(text.slice(text.indexOf("\r\n\r\n") + 4)) as { message: string };
  assert.equal(body.message, "no such exec");
});

test("a client that resets an upgraded stream closes the daemon stream", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  let uncaughtError: Error | null = null;
  const onUncaught = (error: Error): void => {
    uncaughtError = error;
  };
  process.once("uncaughtException", onUncaught);
  t.after(() => process.off("uncaughtException", onUncaught));
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  t.after(() => socket.destroy());
  assert.match(await textUntil(socket, (text) => text.includes("\r\n\r\n")), /^HTTP\/1\.1 101/);
  socket.destroy();
  const deadline = Date.now() + 2_000;
  while (fixture.daemon.closedUpgrades === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(fixture.daemon.closedUpgrades, 1, "the daemon's upgraded socket did not close");
  assert.equal(uncaughtError, null);
});

test("a client that leaves while its exec start is being checked never opens a daemon stream", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["cat"],"AttachStdin":true,"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  fixture.daemon.holdExecLookups = true;
  let uncaughtError: Error | null = null;
  const onUncaught = (error: Error): void => {
    uncaughtError = error;
  };
  process.once("uncaughtException", onUncaught);
  t.after(() => process.off("uncaughtException", onUncaught));
  const socket = await openRawConnection(fixture);
  socket.on("error", () => undefined);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  const lookupDeadline = Date.now() + 2_000;
  while (fixture.daemon.heldExecLookups.length === 0 && Date.now() < lookupDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(fixture.daemon.heldExecLookups.length, 1, "the exec lookup did not arrive");
  socket.destroy(new Error("reset"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  fixture.daemon.releaseExecLookups();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(fixture.daemon.upgrades, []);
  assert.equal(uncaughtError, null);
});

test("a wait reply's headers reach the client before the daemon sends its body", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const req = request({
    socketPath: fixture.proxy.socketPath,
    method: "POST",
    path: `/v1.56/containers/${id}/wait?condition=next-exit`,
    agent: false,
  });
  const response = once(req, "response");
  req.end();
  const [res] = await withTimeout(response, 5_000, "the wait response headers");
  assert.equal(res.statusCode, 200);
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  const ended = once(res, "end");
  assert.equal(chunks.length, 0, "the held body arrived before its headers");
  fixture.daemon.releaseWaits();
  await ended;
  assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString("utf8")), { StatusCode: 0 });
});

test("a client that leaves a held wait reply closes the daemon request", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const socket = await openRawConnection(fixture);
  t.after(() => socket.destroy());
  socket.write(rawRequest("POST", "/v1.56/containers/web/wait"));
  await withTimeout(
    textUntil(socket, (text) => text.includes("\r\n\r\n")),
    2_000,
    "the wait response headers",
  );
  socket.destroy();
  const deadline = Date.now() + 2_000;
  await withTimeout(
    (async () => {
      while (fixture.daemon.closedHeldWaits === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(
        fixture.daemon.closedHeldWaits,
        1,
        "the daemon's held wait response did not close",
      );
    })(),
    2_000,
    "the daemon's held wait response to close",
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(fixture.warnings, []);
});

test("a stream into another container is refused before anything is piped", async (t) => {
  const fixture = await startFixture(t);
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest("POST", "/v1.56/containers/other-db/attach?stream=1&stdin=1", "", UPGRADE_HEADERS),
  );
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
  const paseoHome = await resolveDirectoryPath(directory, "Paseo home directory");
  const resources = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentIdFrom("agent-1"),
  );
  const proxy = await startDockerDaemonProxy({
    socketPath: unixSocketPath(socketPath, "Docker daemon proxy socket"),
    daemon: createDockerDaemonClient(
      unixSocketPath(join(directory, "missing.sock"), "Docker daemon socket"),
    ),
    objects: resources,
    logger: { warn: () => undefined },
  });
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
