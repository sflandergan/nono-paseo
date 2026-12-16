import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_DOCKER_SOCKET_PATH,
  dockerEndpointFromEnvironment,
  resolveDockerEndpoint,
} from "../../../src/runtime-security/docker-access/docker-endpoint.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");

async function createSocketFixture(): Promise<{
  readonly directory: string;
  readonly socketPath: string;
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const directory = await mkdtemp(join(fixtureParent, "docker-endpoint-"));
  const socketPath = join(directory, "docker.sock");
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    directory,
    socketPath,
    cleanup: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("an unset Docker host uses the default daemon socket", () => {
  assert.deepEqual(dockerEndpointFromEnvironment({}), {
    available: true,
    socketPath: DEFAULT_DOCKER_SOCKET_PATH,
  });
  assert.deepEqual(dockerEndpointFromEnvironment({ DOCKER_HOST: "" }), {
    available: true,
    socketPath: DEFAULT_DOCKER_SOCKET_PATH,
  });
});

test("a unix Docker host names its socket", () => {
  assert.deepEqual(dockerEndpointFromEnvironment({ DOCKER_HOST: "unix:///run/user/docker.sock" }), {
    available: true,
    socketPath: "/run/user/docker.sock",
  });
});

test("a tcp Docker host leaves Docker access unavailable and says why", () => {
  const endpoint = dockerEndpointFromEnvironment({ DOCKER_HOST: "tcp://127.0.0.1:2375" });
  assert.equal(endpoint.available, false);
  assert.match(endpoint.available ? "" : endpoint.reason, /tcp:\/\/.*only a local unix socket/);
});

test("an ssh Docker host leaves Docker access unavailable", () => {
  const endpoint = dockerEndpointFromEnvironment({ DOCKER_HOST: "ssh://user@host" });
  assert.equal(endpoint.available, false);
});

test("a relative unix Docker host leaves Docker access unavailable", () => {
  assert.equal(
    dockerEndpointFromEnvironment({ DOCKER_HOST: "unix://relative.sock" }).available,
    false,
  );
  assert.equal(dockerEndpointFromEnvironment({ DOCKER_HOST: "unix://" }).available, false);
});

test("an existing daemon socket is available", async () => {
  const fixture = await createSocketFixture();
  try {
    assert.deepEqual(await resolveDockerEndpoint({ DOCKER_HOST: `unix://${fixture.socketPath}` }), {
      available: true,
      socketPath: fixture.socketPath,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a missing daemon socket is unavailable", async () => {
  const fixture = await createSocketFixture();
  try {
    const endpoint = await resolveDockerEndpoint({
      DOCKER_HOST: `unix://${join(fixture.directory, "absent.sock")}`,
    });
    assert.equal(endpoint.available, false);
    assert.match(endpoint.available ? "" : endpoint.reason, /absent\.sock/);
  } finally {
    await fixture.cleanup();
  }
});

test("a regular file at the daemon socket path is unavailable", async () => {
  const fixture = await createSocketFixture();
  const regularFile = join(fixture.directory, "not-a-socket");
  try {
    await writeFile(regularFile, "plain file");
    const endpoint = await resolveDockerEndpoint({ DOCKER_HOST: `unix://${regularFile}` });
    assert.equal(endpoint.available, false);
  } finally {
    await fixture.cleanup();
  }
});
