import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import {
  OTHER_CONTAINER_ID,
  createAgentContainer,
  messageOf,
  openRawConnection,
  rawRequest,
  send,
  startFixture,
  textUntil,
  withTimeout,
} from "./proxy-test-support.ts";

/**
 * The Docker daemon proxy's HTTP request relay: create, forward, and deny requests; body limits;
 * keep-alive; listing shaping; wait headers; and streamed or oversized replies.
 */

test("creation of privileged containers is refused and not forwarded to docker daemon", async (t) => {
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

test("a refused request after an allowed one on the same keep-alive connection is not forwarded", async (t) => {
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

test("a daemon error on a volume lookup is relayed and the volume is not created", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.addVolume("taken");
  fixture.daemon.failLookup("/volumes/taken", 500, { message: "boom" });
  const reply = await send(fixture, "POST", "/v1.56/volumes/create", '{"Name":"taken"}');
  assert.equal(reply.status, 500);
  assert.equal(messageOf(reply), "boom");
  assert.deepEqual(fixture.daemon.forwarded, []);
  assert.deepEqual(fixture.resources.volumes(), []);
});

test("a daemon error on a container lookup is relayed, not reported as not found", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.failLookup("/containers/web/json", 500, { message: "boom" });
  const reply = await send(fixture, "GET", "/v1.56/containers/web/json");
  assert.equal(reply.status, 500);
  assert.equal(messageOf(reply), "boom");
});

test("a daemon error reply without a message is relayed with the status and lookup path", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.failLookup("/containers/web/json", 500, {});
  const reply = await send(fixture, "GET", "/v1.56/containers/web/json");
  assert.equal(reply.status, 500);
  assert.equal(messageOf(reply), "Docker daemon answered 500 to /containers/web/json");
});

test("a container listing shows other containers reduced to their visible fields", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const rows = (await send(fixture, "GET", "/v1.56/containers/json?all=1")).json as Array<
    Record<string, unknown>
  >;
  const otherRow = rows.find((row) => row["Id"] === OTHER_CONTAINER_ID) ?? {};
  assert.deepEqual(Object.keys(otherRow).sort(), [
    "Created",
    "Id",
    "Image",
    "Names",
    "Ports",
    "State",
    "Status",
  ]);
  assert.equal(otherRow["Created"], 1700000000);
  assert.ok("Mounts" in (rows.find((row) => row["Id"] === id) ?? {}));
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
