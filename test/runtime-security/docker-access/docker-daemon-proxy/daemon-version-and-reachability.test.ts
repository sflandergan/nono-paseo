import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentDockerObjectsFiles } from "../../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import { createDockerDaemonClient } from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import { startDockerDaemonProxy } from "../../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import {
  messageOf,
  nonProvisioningDockerBuilderFor,
  proxySocketPathIn,
  send,
  startFixture,
  temporaryDirectory,
} from "./proxy-test-support.ts";

/**
 * The Docker daemon proxy's advertised API version, unversioned forwarding, and unreachable-daemon
 * replies.
 */

test("an unreachable Docker daemon is answered with a 502 naming its socket path", async (t) => {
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

test("an unreachable Docker daemon is answered with a 502 naming the failure reason", async (t) => {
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
    dockerBuilder: nonProvisioningDockerBuilderFor(agentIdFrom("agent-1")),
    logger: { warn: () => undefined },
  });
  t.after(() => proxy.close());
  const reply = await send({ proxy }, "GET", "/_ping");
  assert.equal(reply.status, 502);
  const message = messageOf(reply);
  assert.ok(message.startsWith(`nono-paseo: Docker daemon unreachable at ${missingSocketPath} (`));
  assert.match(message, /ENOENT|ECONNREFUSED/);
});

test("a malformed request body is rejected with malformed status even when the Docker daemon is unreachable", async (t) => {
  const fixture = await startFixture(t);
  await fixture.daemon.close();
  const reply = await send(fixture, "POST", "/v1.56/containers/create", '{"Image":');
  assert.equal(reply.status, 400);
  assert.equal(messageOf(reply), "nono-paseo: malformed JSON request body");
});

test("an unknown query parameter is rejected with forbidden status even when the Docker daemon is unreachable", async (t) => {
  const fixture = await startFixture(t);
  await fixture.daemon.close();
  const reply = await send(fixture, "GET", "/v1.56/containers/json?unlisted=1");
  assert.equal(reply.status, 403);
  assert.equal(messageOf(reply), 'nono-paseo: unknown parameter "unlisted" is not allowed');
});

test("the advertised API version never exceeds the Reviewed Docker API version and only the legacy builder is offered", async (t) => {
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

test("an unversioned request is forwarded at the daemon's API version when it is older than the Reviewed Docker API version", async (t) => {
  const fixture = await startFixture(t);
  fixture.daemon.apiVersion = "1.50";
  await send(fixture, "GET", "/containers/json");
  assert.equal(fixture.daemon.forwarded[0]?.path, "/v1.50/containers/json");
});
