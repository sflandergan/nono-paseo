import assert from "node:assert/strict";
import { setImmediate } from "node:timers";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createDockerImageMirror,
  type DockerImageMirror,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-image-mirror.ts";
import type { DockerDaemonClient } from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import {
  parseDockerImageId,
  type DockerImageId,
} from "../../../../src/runtime-security/docker-access/docker-image-id.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import {
  daemonClientFor,
  eventually,
  temporaryDirectory,
} from "../docker-daemon-proxy/proxy-test-support.ts";

/** Making one agent's Docker image mirror ready before a build and serving images from the daemon. */

const AGENT_ID = agentIdFrom("agent-1");
const APP = "docker.io/library/app:dev";
const TOOL = "docker.io/library/tool:1";
const GHCR_APP = "ghcr.io/me/app:dev";
const MIRROR_ADDRESS_APP = "127.0.0.1:39514/library/app:dev";
const OLD_COPY = "1".repeat(64);
const NEW_COPY = "2".repeat(64);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly mirror: DockerImageMirror;
  readonly warnings: string[];
  /** Whether a build of the agent is connected to the Docker builder. */
  buildRunning: boolean;
  ensureReady(): Promise<void>;
  exports(): number;
  restarts(): number;
  /** How many times the mirror has asked for its daemon client; its provider asks for it first. */
  daemonCalls(): number;
}

function imageId(copyName: string): DockerImageId {
  const id = parseDockerImageId(`sha256:${copyName}`);
  assert.ok(id !== null);
  return id;
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "image-mirror-"));
  const client: DockerDaemonClient = daemonClientFor(daemon);
  const containerId = parseContainerId("b".repeat(64));
  assert.ok(containerId !== null);
  daemon.addContainer("builder", containerId);
  const warnings: string[] = [];
  let daemonCalls = 0;
  const mirror = createDockerImageMirror({
    agentId: AGENT_ID,
    daemon: async () => {
      daemonCalls += 1;
      return client;
    },
    hasOpenConnection: () => fixture.buildRunning,
    logger: { warn: (message) => warnings.push(message) },
  });
  t.after(async () => {
    mirror.shutDown();
    await daemon.close();
  });
  const requestsMatching = (pattern: RegExp): number =>
    daemon.received.filter((entry) => pattern.test(entry.path)).length;
  const fixture: Fixture = {
    daemon,
    mirror,
    warnings,
    buildRunning: false,
    ensureReady: () => mirror.ensureReady(containerId),
    exports: () => requestsMatching(/^\/images\/get/),
    restarts: () => requestsMatching(/\/restart$/),
    daemonCalls: () => daemonCalls,
  };
  return fixture;
}

test("an image app:dev in the daemon is copied and served", async (t) => {
  const { daemon, ensureReady } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  assert.deepEqual([...daemon.mirror.copies], [OLD_COPY]);
});

test("an image name the daemon does not have is answered as not found without copying anything", async (t) => {
  const { daemon, warnings, ensureReady, exports } = await createFixture(t);
  await ensureReady();
  assert.equal(await daemon.mirror.ask(APP), "not found");
  assert.equal(exports(), 0);
  assert.deepEqual(warnings, []);
});

test("an app:dev that was rebuilt since the last build is served as its new image", async (t) => {
  const { daemon, ensureReady } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  daemon.removeImage(APP);
  daemon.addImage(APP, imageId(NEW_COPY));
  assert.equal(await daemon.mirror.ask(APP), `ready ${NEW_COPY}`);
});

test("two builds that need app:dev at the same time share one copy", async (t) => {
  const { daemon, ensureReady, exports } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  const answers = await Promise.all([daemon.mirror.ask(APP), daemon.mirror.ask(APP)]);
  assert.deepEqual(answers, [`ready ${OLD_COPY}`, `ready ${OLD_COPY}`]);
  assert.equal(exports(), 1);
});

test("an image that cannot be copied is answered as not found, logged, and copied for the next request", async (t) => {
  const { daemon, ensureReady, warnings } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  daemon.exportStatus = 500;
  assert.equal(await daemon.mirror.ask(APP), "not found");
  assert.match(warnings[0], /copying the image docker\.io\/library\/app:dev .*status 500/);
  daemon.exportStatus = 200;
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  assert.deepEqual([...daemon.mirror.copies], [OLD_COPY]);
});

test("an invalid or overlong image name is answered not found without asking the daemon", async (t) => {
  const { daemon, ensureReady, daemonCalls } = await createFixture(t);
  await ensureReady();
  const receivedBefore = daemon.received.length;
  const daemonCallsBefore = daemonCalls();
  for (const name of ["../../etc/passwd", "docker.io/library/app:dev;id", "a".repeat(600)]) {
    assert.equal(await daemon.mirror.ask(name), "not found");
  }
  assert.equal(daemonCalls(), daemonCallsBefore);
  assert.equal(daemon.received.length, receivedBefore);
});

test("malformed request lines and a line longer than 1,024 characters are ignored while the next request is served", async (t) => {
  const { daemon, ensureReady } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  daemon.mirror.sendRaw(`no request number\n7\n12345678901 ${APP}\n8 ${"a".repeat(5_000)}\n`);
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  assert.deepEqual([...daemon.mirror.copies], [OLD_COPY]);
});

test("a slow copy of app:dev does not delay the answer for tool:1", async (t) => {
  const { daemon, ensureReady, exports } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  daemon.addImage(TOOL, imageId(NEW_COPY));
  await ensureReady();
  daemon.holdExports = true;
  const appAnswer = daemon.mirror.ask(APP);
  await eventually(() => exports() === 1, "the export of app:dev");
  daemon.holdExports = false;
  assert.equal(await daemon.mirror.ask(TOOL), `ready ${NEW_COPY}`);
  daemon.releaseExports();
  assert.equal(await appAnswer, `ready ${OLD_COPY}`);
});

test("a second build reuses the open Docker image mirror channel", async (t) => {
  const { daemon, ensureReady } = await createFixture(t);
  await ensureReady();
  await ensureReady();
  assert.equal(daemon.mirror.channelsOpened, 1);
  assert.equal(daemon.mirror.openChannels, 1);
});

test("a build after the Docker image mirror channel dropped opens a new one", async (t) => {
  const { daemon, ensureReady } = await createFixture(t);
  await ensureReady();
  assert.equal(daemon.mirror.channelsOpened, 1);
  daemon.mirror.dropChannels();
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to drop");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await ensureReady();
  assert.equal(daemon.mirror.channelsOpened, 2);
});

test("a mirror that does not answer for 5 seconds is given up with a warning", async (t) => {
  const { daemon, warnings, ensureReady } = await createFixture(t);
  daemon.mirror.silent = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preparing = ensureReady();
  while (daemon.mirror.channelsOpened === 0) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5_000);
  await preparing;
  assert.match(
    warnings[0],
    /opening the Docker image mirror channel for agent "agent-1" failed \(no answer within 5000 ms\)/,
  );
});

test("the first image on ghcr.io restarts the Docker builder once and is then served", async (t) => {
  const { daemon, ensureReady, restarts } = await createFixture(t);
  daemon.addImage(GHCR_APP, imageId(OLD_COPY));
  await ensureReady();
  await ensureReady();
  assert.equal(restarts(), 1);
  assert.deepEqual([...daemon.mirror.configuredHosts], ["ghcr.io"]);
  assert.equal(await daemon.mirror.ask(GHCR_APP), `ready ${OLD_COPY}`);
});

test("images on docker.io alone do not restart the Docker builder", async (t) => {
  const { daemon, ensureReady, restarts } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  await ensureReady();
  assert.equal(restarts(), 0);
});

test("an image whose Docker registry host is the mirror's own address adds no mirror host configuration or restart", async (t) => {
  const { daemon, ensureReady, restarts } = await createFixture(t);
  daemon.addImage(MIRROR_ADDRESS_APP, imageId(OLD_COPY));
  await ensureReady();
  assert.deepEqual([...daemon.mirror.configuredHosts], []);
  assert.equal(restarts(), 0);
  assert.equal(await daemon.mirror.ask(MIRROR_ADDRESS_APP), `ready ${OLD_COPY}`);
});

test("the restart for ghcr.io waits until no build is running", async (t) => {
  const fixture = await createFixture(t);
  fixture.daemon.addImage(GHCR_APP, imageId(OLD_COPY));
  fixture.buildRunning = true;
  await fixture.ensureReady();
  assert.equal(fixture.restarts(), 0);
  assert.deepEqual([...fixture.daemon.mirror.configuredHosts], []);
  assert.match(
    fixture.warnings[0],
    /must restart to use images from ghcr\.io, but a build is running/,
  );
  fixture.buildRunning = false;
  await fixture.ensureReady();
  assert.equal(fixture.restarts(), 1);
  assert.deepEqual([...fixture.daemon.mirror.configuredHosts], ["ghcr.io"]);
});

test("the copy of an image without a name in the daemon is removed once no build is running", async (t) => {
  const fixture = await createFixture(t);
  fixture.daemon.mirror.copies.add(OLD_COPY).add(NEW_COPY);
  fixture.daemon.addImage(APP, imageId(NEW_COPY));
  fixture.buildRunning = true;
  await fixture.ensureReady();
  assert.deepEqual([...fixture.daemon.mirror.copies], [OLD_COPY, NEW_COPY]);
  fixture.buildRunning = false;
  await fixture.ensureReady();
  assert.deepEqual([...fixture.daemon.mirror.copies], [NEW_COPY]);
});

test("a daemon that needs longer than 10 seconds to list its images still gets app:dev served through the opened channel", async (t) => {
  const { daemon, warnings, ensureReady } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  daemon.holdImageLists = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preparing = ensureReady();
  while (daemon.heldImageLists.length === 0) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(10_000);
  await preparing;
  assert.match(warnings[0], /listing the daemon's images .*no answer within 10000 ms/);
  assert.equal(daemon.mirror.openChannels, 1);
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
  daemon.releaseImageLists();
});

test("a daemon that cannot list its images leaves the Docker image mirror channel open for app:dev", async (t) => {
  const { daemon, warnings, ensureReady } = await createFixture(t);
  daemon.addImage(APP, imageId(OLD_COPY));
  daemon.failLookup("/images/json", 500, { message: "boom" });
  await ensureReady();
  assert.match(warnings[0], /listing the daemon's images .*status 500/);
  assert.equal(daemon.mirror.openChannels, 1);
  assert.equal(await daemon.mirror.ask(APP), `ready ${OLD_COPY}`);
});
