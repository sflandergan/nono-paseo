import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  openDockerImageMirrorChannel,
  type DockerImageMirrorChannel,
  type DockerImageProvider,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-image-mirror-channel.ts";
import {
  parseDockerImageId,
  type DockerImageId,
} from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  daemonClientFor,
  eventually,
  temporaryDirectory,
  withTimeout,
} from "../docker-daemon-proxy/proxy-test-support.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";

/** The Docker image mirror channel: limits on unread answers and concurrent image requests. */

const IMAGE = "docker.io/library/app:dev";
const COPY_NAME = "1".repeat(64);
const EXPECTED_ANSWER = `ready ${COPY_NAME}`;
const MANY_REQUESTS = 100_000;

interface ChannelFixture {
  readonly daemon: FakeDockerDaemon;
  readonly channel: DockerImageMirrorChannel;
}

function imageIdOf(copyName: string): DockerImageId {
  const id = parseDockerImageId(`sha256:${copyName}`);
  assert.ok(id !== null);
  return id;
}

async function createChannel(
  t: TestContext,
  provideImage: DockerImageProvider = async () => imageIdOf(COPY_NAME),
): Promise<ChannelFixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-mirror-channel-"));
  const containerId = parseContainerId("b".repeat(64));
  assert.ok(containerId !== null);
  daemon.addContainer("builder", containerId);
  const channel = await openDockerImageMirrorChannel(
    daemonClientFor(daemon),
    containerId,
    provideImage,
  );
  t.after(async () => {
    channel.close();
    await daemon.close();
  });
  return { daemon, channel };
}

function requestLines(count: number): string {
  let lines = "";
  for (let number = 1; number <= count; number += 1) lines += `${number} ${IMAGE}\n`;
  return lines;
}

async function waitUntilStable(read: () => number, label: string): Promise<number> {
  await eventually(() => read() > 0, `the first ${label}`);
  let last = read();
  let unchangedSince = Date.now();
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    const current = read();
    if (current !== last) {
      last = current;
      unchangedSince = Date.now();
    } else if (Date.now() - unchangedSince >= 100) {
      return current;
    }
  }
  throw new Error(`timed out waiting for ${label} to stop growing`);
}

test("a Docker builder that never reads its answers stops being asked for more requests", async (t) => {
  let provided = 0;
  const { daemon } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  daemon.mirror.sendRaw(requestLines(MANY_REQUESTS));
  const handled = await waitUntilStable(() => provided, "image request");
  assert.ok(
    handled < MANY_REQUESTS / 5,
    `expected fewer than ${MANY_REQUESTS / 5} image requests, got ${handled}`,
  );
});

test("requests held back while answers were unread are answered once the Docker builder reads again", async (t) => {
  let provided = 0;
  const { daemon } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  const answers = Array.from({ length: MANY_REQUESTS }, () => daemon.mirror.ask(IMAGE));
  await waitUntilStable(() => provided, "image request");
  daemon.mirror.resumeReadingAnswers();
  const received = await withTimeout(Promise.all(answers), 30_000, "all image answers");
  assert.ok(
    received.every((answer) => answer === EXPECTED_ANSWER),
    "expected every image request to be answered",
  );
});

test("a 65th request waits until one of 64 running requests is answered", async (t) => {
  let started = 0;
  const resolvers: Array<(id: DockerImageId | null) => void> = [];
  const { daemon } = await createChannel(t, () => {
    started += 1;
    return new Promise((resolve) => resolvers.push(resolve));
  });
  daemon.mirror.sendRaw(requestLines(65));
  await eventually(() => started >= 64, "64 image requests to start");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(started, 64);
  resolvers[0]?.(imageIdOf(COPY_NAME));
  await eventually(() => started === 65, "the 65th image request to start");
  for (const resolve of resolvers) resolve(imageIdOf(COPY_NAME));
});

test("a channel closed while it waits for unread answers reports that it is not open", async (t) => {
  let provided = 0;
  const { daemon, channel } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  daemon.mirror.sendRaw(requestLines(MANY_REQUESTS));
  await waitUntilStable(() => provided, "image request");
  daemon.mirror.dropChannels();
  await eventually(() => !channel.isOpen(), "the closed channel to report that it is not open");
});
