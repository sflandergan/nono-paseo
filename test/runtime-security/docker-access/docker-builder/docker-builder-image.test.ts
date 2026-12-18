import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  DOCKER_BUILDER_IMAGE,
  createDockerBuilderImage,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-image-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

test("the Docker builder image is referenced by an immutable digest", () => {
  assert.match(DOCKER_BUILDER_IMAGE, /^moby\/buildkit@sha256:[0-9a-f]{64}$/);
});

test("an image the daemon already has is not pulled", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addImage(DOCKER_BUILDER_IMAGE);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, []);
});

test("a missing image is pulled by its digest and found afterwards", async (t) => {
  const { daemon, client } = await startDaemon(t);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
  assert.equal(daemon.hasImage(DOCKER_BUILDER_IMAGE), true);
});

test("an image the daemon has under another tag or digest does not count, and only the pinned image is pulled", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addImage("moby/buildkit:rootless");
  daemon.addImage(`moby/buildkit@sha256:${"0".repeat(64)}`);
  await createDockerBuilderImage().ensurePresent(client);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
});

test("two requests for a missing image share one pull", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const image = createDockerBuilderImage();
  await Promise.all([image.ensurePresent(client), image.ensurePresent(client)]);
  assert.equal(daemon.pulls.length, 1);
});

test("a pull the daemon refuses with status 500 fails with that status", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.pullStatus = 500;
  await assert.rejects(createDockerBuilderImage().ensurePresent(client), /status 500/);
});
