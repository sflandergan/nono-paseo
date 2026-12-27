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

test("a Docker builder that never reads its answers stops the plugin from reading more image requests", async (t) => {
  let provided = 0;
  const { daemon } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  daemon.mirror.sendRaw(requestLines(MANY_REQUESTS));
  const handled = await waitUntilStable(() => provided, "image request");
  // 100,000 answers exceed the socket buffers, so the provider call count stops far below them.
  assert.ok(
    handled < MANY_REQUESTS / 5,
    `expected fewer than ${MANY_REQUESTS / 5} image requests, got ${handled}`,
  );
});

test("image requests held back while answers are unread are all answered after the Docker builder resumes reading", async (t) => {
  let provided = 0;
  const { daemon } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  const answers = Array.from({ length: MANY_REQUESTS }, () => daemon.mirror.ask(IMAGE));
  await waitUntilStable(() => provided, "image request");
  const heldBack = provided;
  assert.ok(heldBack > 0, "expected some image requests to be handled while answers are unread");
  assert.ok(
    heldBack < MANY_REQUESTS / 5,
    `expected fewer than ${MANY_REQUESTS / 5} image requests while answers are unread, got ${heldBack}`,
  );
  daemon.mirror.resumeReadingAnswers();
  const received = await withTimeout(Promise.all(answers), 30_000, "all image answers");
  assert.ok(
    received.every((answer) => answer === EXPECTED_ANSWER),
    "expected every image request to be answered",
  );
});

test("the plugin runs at most 64 image requests in parallel", async (t) => {
  let active = 0;
  let maxActive = 0;
  const resolvers: Array<() => void> = [];
  const { daemon } = await createChannel(t, () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    return new Promise((resolve) => {
      resolvers.push(() => {
        active -= 1;
        resolve(imageIdOf(COPY_NAME));
      });
    });
  });
  const answers = Array.from({ length: 65 }, () => daemon.mirror.ask(IMAGE));
  await eventually(() => resolvers.length === 64, "64 image requests to start");
  assert.equal(resolvers.length, 64);
  assert.equal(maxActive, 64);
  const first = resolvers[0];
  assert.ok(first !== undefined);
  first();
  await eventually(() => resolvers.length === 65, "the 65th image request to start");
  assert.equal(maxActive, 64);
  for (const resolve of resolvers.slice(1)) resolve();
  const received = await Promise.all(answers);
  assert.ok(
    received.every((answer) => answer === EXPECTED_ANSWER),
    "expected every image request to be answered",
  );
});

test("closing a channel while its request loop waits for unread answers marks it closed", async (t) => {
  let provided = 0;
  const { daemon, channel } = await createChannel(t, async () => {
    provided += 1;
    return imageIdOf(COPY_NAME);
  });
  daemon.mirror.stopReadingAnswers();
  daemon.mirror.sendRaw(requestLines(MANY_REQUESTS));
  await waitUntilStable(() => provided, "image request");
  daemon.mirror.dropChannels();
  await eventually(
    () => !channel.isOpen() && daemon.mirror.openChannels === 0,
    "the closed channel to report that it is not open with no channel left open",
  );
});
