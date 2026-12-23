import assert from "node:assert/strict";
import test from "node:test";
import { parseAbsolutePath } from "../../../../src/runtime-security/absolute-path.ts";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { dockerWorkspaceVolumeName } from "../../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import {
  UPGRADE_HEADERS,
  createAgentContainer,
  openRawConnection,
  rawRequest,
  send,
  startFixture,
  textUntil,
  withTimeout,
} from "./proxy-test-support.ts";

/** The Docker daemon proxy's upgrade request relay: exec and attach streams, early bytes, refusals, and socket resets. */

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

test("an allowed upgrade body sent with the headers is forwarded and the stream upgrades", async (t) => {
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

test("an upgrade body sent with the headers is checked and a denied body is refused before the upgrade", async (t) => {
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
      `${UPGRADE_HEADERS}Content-Type: application/json\r\n\r\n{"Detach":false,"Tty":false,"Unknown":1}`,
  );
  const text = await withTimeout(
    textUntil(socket, (received) => received.endsWith("}")),
    2_000,
    "the refused upgrade reply",
  );
  socket.destroy();
  assert.match(text, /^HTTP\/1\.1 403/);
  const body = JSON.parse(text.slice(text.indexOf("\r\n\r\n") + 4)) as { message: string };
  assert.equal(body.message, 'nono-paseo: unknown field "Unknown" in exec-start is not allowed');
  assert.deepEqual(fixture.daemon.upgrades, []);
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

test("an exec start the daemon refuses with the Docker workspace volume's name shows the workspace directory instead", async (t) => {
  const fixture = await startFixture(t);
  await createAgentContainer(fixture, "web");
  const name = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));
  const workspaceDirectory = parseAbsolutePath("/work/agent")!;
  await fixture.resources.recordDockerWorkspaceVolume({ name, workspaceDirectory });
  const exec = await send(
    fixture,
    "POST",
    "/v1.56/containers/web/exec",
    '{"Cmd":["true"],"AttachStdout":true}',
  );
  const execId = (exec.json as { Id: string }).Id;
  fixture.daemon.upgradeReply = { status: 500, body: { message: `volume ${name} failed` } };
  const socket = await openRawConnection(fixture);
  socket.write(
    rawRequest(
      "POST",
      `/v1.56/exec/${execId}/start`,
      '{"Detach":false,"Tty":false}',
      UPGRADE_HEADERS,
    ),
  );
  const reply = await textUntil(socket, (text) => text.includes("failed"));
  socket.destroy();
  assert.match(reply, /^HTTP\/1\.1 500/);
  assert.ok(reply.includes("volume /work/agent failed"), reply);
  assert.equal(reply.includes(name), false);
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
