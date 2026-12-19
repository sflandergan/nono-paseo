import assert from "node:assert/strict";
import { once } from "node:events";
import { stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import { agentDockerObjectsFiles } from "../../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import { createDockerDaemonClient } from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import { startDockerDaemonProxy } from "../../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { resolveDirectoryPath } from "../../../../src/runtime-security/profile-application/directory-path.ts";
import {
  nonProvisioningDockerBuilderFor,
  openRawConnection,
  rawRequest,
  startFixture,
  temporaryDirectory,
  textUntil,
} from "./proxy-test-support.ts";

/** The Docker daemon proxy's socket setup and close lifecycle. */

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
    dockerBuilder: nonProvisioningDockerBuilderFor(agentIdFrom("agent-1")),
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
