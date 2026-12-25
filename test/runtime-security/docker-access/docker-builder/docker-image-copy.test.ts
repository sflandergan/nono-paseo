import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { copyDockerImage } from "../../../../src/runtime-security/docker-access/docker-builder/docker-image-copy.ts";
import { parseDockerImageId } from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

/** Copying one image from the daemon into a Docker builder. */

const COPY_NAME = "1".repeat(64);

async function createFixture(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-copy-"));
  t.after(() => daemon.close());
  const containerId = parseContainerId("b".repeat(64));
  const imageId = parseDockerImageId(`sha256:${COPY_NAME}`);
  assert.ok(containerId !== null && imageId !== null);
  daemon.addContainer("builder", containerId);
  const client = daemonClientFor(daemon);
  const copy = (signal = new AbortController().signal) =>
    copyDockerImage(client, containerId, imageId, signal);
  const exports = () => daemon.received.filter((entry) => entry.path.startsWith("/images/get"));
  return { daemon, copy, exports };
}

test("an image is exported by its ID and stored under that ID", async (t) => {
  const { daemon, copy } = await createFixture(t);
  await copy();
  assert.deepEqual([...daemon.mirror.copies], [COPY_NAME]);
  assert.deepEqual(daemon.mirror.archives, [`archive of sha256:${COPY_NAME}`]);
});

test("an image the Docker builder already has is not exported again", async (t) => {
  const { daemon, copy, exports } = await createFixture(t);
  daemon.mirror.copies.add(COPY_NAME);
  await copy();
  assert.equal(exports().length, 0);
});

test("a copy fails with status 500 when the daemon refuses the export with it", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.exportStatus = 500;
  await assert.rejects(copy(), /exporting the image failed with status 500/);
  assert.equal(daemon.mirror.copies.size, 0);
});

test("a copy fails with the Docker builder's reason when it cannot store the archive", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.mirror.storeError = "the image archive has no complete OCI layout";
  await assert.rejects(copy(), /the image archive has no complete OCI layout/);
});

test("a copy that takes longer than its time limit fails and stores nothing", async (t) => {
  const { daemon, copy } = await createFixture(t);
  daemon.holdExports = true;
  await assert.rejects(copy(AbortSignal.timeout(50)), /timeout/);
  assert.equal(daemon.mirror.copies.size, 0);
});
