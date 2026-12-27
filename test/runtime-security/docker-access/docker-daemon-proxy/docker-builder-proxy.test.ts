import assert from "node:assert/strict";
import test from "node:test";
import {
  UPGRADE_HEADERS,
  eventually,
  messageOf,
  openRawConnection,
  rawRequest,
  send,
  startFixture,
  textUntil,
} from "./proxy-test-support.ts";

/** The Docker daemon proxy's handling of an agent's Docker builder: provisioning on inspect and container list, and exec activity. */

function creations(daemon: { readonly received: readonly { method: string; path: string }[] }) {
  return daemon.received.filter(
    (entry) => entry.method === "POST" && entry.path.startsWith("/containers/create"),
  ).length;
}

test("inspecting the agent's Docker builder by name creates, records, and starts it before the inspect is answered", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  const id = (reply.json as { Id: string }).Id;
  assert.equal(fixture.resources.dockerBuilder(), id);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
});

test("inspecting another container does not create a Docker builder", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "GET", "/v1.56/containers/other-db/json");
  assert.equal(creations(fixture.daemon), 0);
  assert.equal(fixture.resources.dockerBuilder(), null);
});

test("an inspect finds a stopped Docker builder and starts it again", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  await send(fixture, "POST", `/v1.56/containers/${fixture.builderName}/stop`);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, false);
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  assert.equal(creations(fixture.daemon), 1);
});

test("listing containers starts a missing Docker builder and shows its row in full", async (t) => {
  const fixture = await startFixture(t);
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  assert.equal(reply.status, 200, reply.text);
  const builderId = fixture.resources.dockerBuilder();
  assert.ok(builderId !== null);
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  assert.equal(creations(fixture.daemon), 1);
  const rows = reply.json as Array<Record<string, unknown>>;
  const builderRow = rows.find((row) => row["Id"] === builderId) ?? {};
  assert.deepEqual(builderRow["Names"], [`/${fixture.builderName}`]);
  assert.ok("Mounts" in builderRow);
});

test("a container list that failed to start a Docker builder still shows the daemon's other containers", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(fixture, "GET", "/v1.56/containers/json?all=1");
  assert.equal(reply.status, 200, reply.text);
  assert.equal(creations(fixture.daemon), 1);
  assert.equal(fixture.resources.dockerBuilder(), null);
  const rows = reply.json as Array<Record<string, unknown>>;
  assert.ok(
    rows.some((row) =>
      ((row["Names"] as readonly string[] | undefined) ?? []).includes("/other-db"),
    ),
  );
  assert.equal(
    rows.some((row) =>
      ((row["Names"] as readonly string[] | undefined) ?? []).includes(`/${fixture.builderName}`),
    ),
    false,
  );
});

test("an inspect that cannot prepare the Docker builder is answered 500", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.createStatus = 500;
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 500);
  assert.match(
    messageOf(reply),
    /^nono-paseo: could not prepare the agent's Docker builder: creating the Docker builder container failed with status 500/,
  );
  assert.ok(fixture.warnings.includes(messageOf(reply)));
});

test("an exec stream into the Docker builder keeps it running and its close lets it stop when idle", async (t) => {
  const fixture = await startFixture(t, { idleMs: 150 });
  await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  const exec = await send(
    fixture,
    "POST",
    `/v1.56/containers/${fixture.builderName}/exec`,
    '{"Cmd":["buildctl","dial-stdio"],"AttachStdin":true,"AttachStdout":true}',
  );
  assert.equal(exec.status, 201, exec.text);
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
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(fixture.daemon.container(fixture.builderName)?.running, true);
  socket.destroy();
  await eventually(
    () => fixture.daemon.container(fixture.builderName)?.running === false,
    "the Docker builder to stop",
  );
});

test("inspecting the Docker builder makes a daemon image available as a build base before the inspect is answered", async (t) => {
  const fixture = await startFixture(t);
  const copy = "1".repeat(64);
  fixture.daemon.addImage("docker.io/library/app:dev", `sha256:${copy}`);
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  assert.equal(fixture.daemon.mirror.openChannels, 1);
  assert.equal(await fixture.daemon.mirror.ask("docker.io/library/app:dev"), `ready ${copy}`);
});

test("listing containers opens no Docker image mirror channel", async (t) => {
  const fixture = await startFixture(t);
  await send(fixture, "GET", "/v1.56/containers/json?all=1");
  assert.equal(fixture.daemon.mirror.channelsOpened, 0);
});

test("a Docker image mirror channel that cannot be opened leaves the inspect of the Docker builder successful", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.mirror.refusesChannels = true;
  const reply = await send(fixture, "GET", `/v1.56/containers/${fixture.builderName}/json`);
  assert.equal(reply.status, 200, reply.text);
  assert.match(fixture.warnings[0], /opening the Docker image mirror channel .* failed/);
});
