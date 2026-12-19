import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentDockerObjectsFiles } from "../../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import { startDockerDaemonProxy } from "../../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import { parseVolumeName } from "../../../../src/runtime-security/docker-access/volume-name.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import {
  UPGRADE_HEADERS,
  anonymousVolumeNameFor,
  createAgentContainer,
  daemonClientFor,
  nonProvisioningDockerBuilderFor,
  openRawConnection,
  proxySocketPathIn,
  rawRequest,
  send,
  startFixture,
  temporaryDirectory,
  textUntil,
  type ProxyFixture,
} from "./proxy-test-support.ts";

/**
 * The Docker daemon proxy records the containers, volumes, and exec instances that agent requests
 * create or remove, including on rejected, unreadable, or cut-off replies.
 */

test("an allowed container create reaches the daemon with the owner label and becomes the agent's container", async (t) => {
  const fixture = await startFixture(t);
  const id = await createAgentContainer(fixture, "web");
  const forwarded = JSON.parse(fixture.daemon.forwarded[0]?.body ?? "{}") as {
    Labels: Record<string, string>;
  };
  assert.equal(forwarded.Labels["nono-paseo.agent"], "agent-1");
  assert.equal(fixture.resources.hasContainer(id), true);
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

test("a container create whose successful reply is not JSON still keeps its anonymous volumes as agent objects", async (t) => {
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

test("a container create whose successful reply is cut off still keeps its anonymous volumes as agent objects", async (t) => {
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
    const dockerBuilder = nonProvisioningDockerBuilderFor(agentIdFrom("agent-1"));
    const proxy = await startDockerDaemonProxy({
      socketPath,
      daemon: daemonClientFor(daemon),
      objects: resources,
      dockerBuilder,
      logger: { warn: (message) => warnings.push(message) },
    });
    return { daemon, proxy, resources, warnings, builderName: dockerBuilder.name };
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
