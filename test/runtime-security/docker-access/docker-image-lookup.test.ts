import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  lookUpDockerImageId,
  lookUpDockerImageIds,
  readDockerImageList,
} from "../../../src/runtime-security/docker-access/docker-image-lookup.ts";
import {
  parseDockerImageId,
  type DockerImageId,
} from "../../../src/runtime-security/docker-access/docker-image-id.ts";
import {
  parseDockerImageName,
  type DockerImageName,
} from "../../../src/runtime-security/docker-access/docker-image-name.ts";
import { daemonClientFor, temporaryDirectory } from "./docker-daemon-proxy/proxy-test-support.ts";
import { startFakeDockerDaemon } from "./fake-docker-daemon.ts";

/** Tests for looking up image IDs in the Docker daemon and reading its image list. */

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-lookup-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

function imageName(text: string): DockerImageName {
  const name = parseDockerImageName(text);
  assert.ok(name !== null, `expected "${text}" to parse as an image name`);
  return name;
}

function imageId(character: string): DockerImageId {
  const id = parseDockerImageId(`sha256:${character.repeat(64)}`);
  assert.ok(id !== null);
  return id;
}

test("looking up app:dev returns the image it points to in the daemon", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const name = imageName("app:dev");
  const id = imageId("a");
  daemon.addImage(name, id);
  assert.equal(await lookUpDockerImageId(client, name), id);
});

test("looking up an image name the daemon does not have finds nothing", async (t) => {
  const { client } = await startDaemon(t);
  assert.equal(await lookUpDockerImageId(client, imageName("app:dev")), null);
});

test("a daemon that answers an image lookup with status 500 makes the lookup fail with that status", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const name = imageName("app:dev");
  daemon.failLookup(`/images/${name}/json`, 500, { message: "boom" });
  await assert.rejects(lookUpDockerImageId(client, name), /status 500/);
});

test("listing the daemon's images returns every name of an image with 2 names and leaves out an image without a name", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const first = imageName("app:dev");
  const second = imageName("ghcr.io/me/app:dev");
  const namedId = imageId("a");
  const unnamedId = imageId("b");
  daemon.addImage(first, namedId);
  daemon.addImage(second, namedId);
  daemon.addImage("old:latest", unnamedId);
  daemon.removeImage("old:latest");

  const images = await lookUpDockerImageIds(client);

  assert.equal(images.size, 2);
  assert.equal(images.get(first), namedId);
  assert.equal(images.get(second), namedId);
  assert.equal(images.has(imageName("old:latest")), false);
});

test("an image list skips tags and rows that cannot be parsed", () => {
  const id = imageId("a");
  const images = readDockerImageList([
    { Id: id, RepoTags: ["<none>:<none>", "app:dev"] },
    { Id: "not-an-image-id", RepoTags: ["docker.io/library/bad:latest"] },
    "not a row",
  ]);
  assert.deepEqual(images, new Map([[imageName("app:dev"), id]]));
});

test("an image list answer that is not a list is refused", () => {
  assert.equal(readDockerImageList({ images: [] }), null);
  assert.equal(readDockerImageList(null), null);
});
