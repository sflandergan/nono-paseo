import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { DOCKER_BUILDER_IMAGE } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  createDockerBuilders,
  type DockerBuilders,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builders.ts";
import { parseContainerId } from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { unixSocketPath } from "../../../../src/runtime-security/docker-access/unix-socket-path.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import { eventually, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

const IDLE_MS = 80;
const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly builders: DockerBuilders;
  readonly warnings: string[];
}

async function createFixture(t: TestContext, daemonAvailable = true): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "docker-builders-"));
  const warnings: string[] = [];
  const builders = createDockerBuilders({
    logger: { warn: (message) => warnings.push(message) },
    daemonSocket: {
      available: async () =>
        daemonAvailable ? unixSocketPath(daemon.socketPath, "Docker daemon socket") : null,
    },
    idleMs: IDLE_MS,
  });
  t.after(async () => {
    builders.close();
    await daemon.close();
  });
  return { daemon, builders, warnings };
}

function emptyObjects(agent = AGENT_ID): AgentDockerObjects {
  return createAgentDockerObjects(
    {
      agentId: agent,
      containers: [],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
      dockerBuilder: null,
    },
    async () => {},
  );
}

function stops(daemon: FakeDockerDaemon): number {
  return daemon.received.filter((entry) => entry.path.endsWith("/stop")).length;
}

test("a Docker builder that was prepared and never connected to stops after the idle time", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.forAgent(AGENT_ID, emptyObjects()).provision();
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the builder to stop");
});

test("an exec connection into the Docker builder keeps it running until the connection closes", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const objects = emptyObjects();
  const builder = builders.forAgent(AGENT_ID, objects);
  await builder.provision();
  const id = objects.dockerBuilder();
  assert.ok(id !== null);
  const release = builder.watchExecConnection(id);
  assert.ok(release !== null);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  release();
  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the builder to stop");
});

test("an exec connection into any other container is not Docker builder activity", async (t) => {
  const { builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  const other = parseContainerId("d".repeat(64));
  assert.ok(other !== null);
  assert.equal(builder.watchExecConnection(other), null);
});

test("at plugin start a running Docker builder is stopped once idle and a stopped one gets no stop request", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const runningId = parseContainerId("a".repeat(64));
  const stoppedId = parseContainerId("b".repeat(64));
  assert.ok(runningId !== null && stoppedId !== null);
  daemon.addContainer("running-builder", runningId, { image: DOCKER_BUILDER_IMAGE, running: true });
  daemon.addContainer("stopped-builder", stoppedId, {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
  });
  const running = emptyObjects(agentIdFrom("agent-running"));
  const stopped = emptyObjects(agentIdFrom("agent-stopped"));
  await running.recordDockerBuilder(runningId);
  await stopped.recordDockerBuilder(stoppedId);
  await builders.startIdleWatchdog(agentIdFrom("agent-running"), running);
  await builders.startIdleWatchdog(agentIdFrom("agent-stopped"), stopped);
  await eventually(() => daemon.container("running-builder")?.running === false, "the stop");
  assert.equal(stops(daemon), 1);
});

test("an agent without a Docker builder gets no stop request at plugin start", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.startIdleWatchdog(AGENT_ID, emptyObjects());
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 2));
  assert.equal(stops(daemon), 0);
});

test("an archived agent's running Docker builder is not stopped once its idle watchdog is stopped", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.forAgent(AGENT_ID, emptyObjects()).provision();
  await builders.forgetAgent(AGENT_ID);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("forgetting an agent waits for its provisioning and leaves no idle countdown", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const objects = emptyObjects();
  daemon.holdCreates = true;
  const provisioning = builders.forAgent(AGENT_ID, objects).provision();
  await eventually(
    () =>
      daemon.received.some(
        (entry) => entry.method === "POST" && entry.path.includes("/containers/create"),
      ),
    "the Docker builder create",
  );
  const forgotten = builders.forgetAgent(AGENT_ID);
  let forgottenSettled = false;
  void forgotten.then(() => {
    forgottenSettled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  assert.equal(forgottenSettled, false);
  daemon.releaseCreates();
  await provisioning;
  await forgotten;
  assert.notEqual(objects.dockerBuilder(), null);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  assert.equal(stops(daemon), 0);
});

test("a build that inspects while an idle stop is in progress finds the Docker builder running afterwards", async (t) => {
  const { daemon, builders } = await createFixture(t);
  daemon.stopDelayMs = IDLE_MS / 2;
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  await builder.provision();
  await eventually(
    () => stops(daemon) > 0 && daemon.container(BUILDER_NAME)?.running === true,
    "the idle stop to be in progress",
  );
  const reprovisioning = builder.provision();
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  await reprovisioning;
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("a failed background pull is reported and not thrown", async (t) => {
  const { daemon, builders, warnings } = await createFixture(t);
  daemon.pullStatus = 500;
  builders.pullImageInBackground();
  await eventually(() => warnings.length > 0, "the pull warning");
  assert.match(warnings[0], /^nono-paseo: .*pulling the Docker builder image.*status 500/);
});

test("the background pull makes the pinned image available", async (t) => {
  const { daemon, builders } = await createFixture(t);
  builders.pullImageInBackground();
  await eventually(() => daemon.hasImage(DOCKER_BUILDER_IMAGE), "the pull");
});

test("provisioning the Docker builder fails with the reason when the Docker daemon is unavailable", async (t) => {
  const { builders } = await createFixture(t, false);
  await assert.rejects(
    builders.forAgent(AGENT_ID, emptyObjects()).provision(),
    /Docker daemon is unavailable/,
  );
});
