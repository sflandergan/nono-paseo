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

async function createFixture(
  t: TestContext,
  daemonAvailable = true,
  idleMs = IDLE_MS,
): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "docker-builders-"));
  const warnings: string[] = [];
  const builders = createDockerBuilders({
    logger: { warn: (message) => warnings.push(message) },
    daemonSocket: {
      available: async () =>
        daemonAvailable ? unixSocketPath(daemon.socketPath, "Docker daemon socket") : null,
    },
    idleMs,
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
      workspaceDirectoryIdentity: null,
      dockerWorkspaceVolume: null,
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

test("an exec connection into any other container is not Docker builder activity", async (t) => {
  const { builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  const other = parseContainerId("d".repeat(64));
  assert.ok(other !== null);
  assert.equal(builder.watchExecConnection(other), null);
});

test("at plugin start a running Docker builder is stopped once idle", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const runningId = parseContainerId("a".repeat(64));
  assert.ok(runningId !== null);
  daemon.addContainer("running-builder", runningId, {
    image: DOCKER_BUILDER_IMAGE,
    running: true,
    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
  });
  const running = emptyObjects(agentIdFrom("agent-running"));
  await running.recordDockerBuilder(runningId);
  await builders.startIdleWatchdog(agentIdFrom("agent-running"), running);
  await eventually(() => daemon.container("running-builder")?.running === false, "the stop");
  assert.equal(stops(daemon), 1);
});

test("at plugin start a stopped Docker builder gets no stop request", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const stoppedId = parseContainerId("b".repeat(64));
  assert.ok(stoppedId !== null);
  daemon.addContainer("stopped-builder", stoppedId, {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
  });
  const stopped = emptyObjects(agentIdFrom("agent-stopped"));
  await stopped.recordDockerBuilder(stoppedId);
  await builders.startIdleWatchdog(agentIdFrom("agent-stopped"), stopped);
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 2));
  assert.equal(stops(daemon), 0);
});

test("an agent without a Docker builder gets no stop request at plugin start", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.startIdleWatchdog(AGENT_ID, emptyObjects());
  await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 2));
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

test("a background image pull the daemon refuses is logged as a warning", async (t) => {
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

test("provisioning the Docker builder fails when the Docker daemon is unavailable", async (t) => {
  const { builders } = await createFixture(t, false);
  await assert.rejects(
    builders.forAgent(AGENT_ID, emptyObjects()).provision(),
    /Docker daemon is unavailable/,
  );
});

test("the Docker image mirror channel closes when the idle Docker builder stops and opens again for the next build", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  await builder.ensureReadyForBuild();
  assert.equal(daemon.mirror.openChannels, 1);
  await eventually(() => daemon.container(BUILDER_NAME)?.running === false, "the idle stop");
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
  await builder.ensureReadyForBuild();
  assert.equal(daemon.mirror.openChannels, 1);
});

test("the Docker image mirror channel closes when the agent is archived", async (t) => {
  const { daemon, builders } = await createFixture(t);
  await builders.forAgent(AGENT_ID, emptyObjects()).ensureReadyForBuild();
  await builders.forgetAgent(AGENT_ID);
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
});

test("closing the plugin closes the open Docker image mirror channel", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  await builder.ensureReadyForBuild();
  builders.close();
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
});

test("a build after the plugin closes does not reopen the Docker image mirror channel", async (t) => {
  const { daemon, builders } = await createFixture(t);
  const builder = builders.forAgent(AGENT_ID, emptyObjects());
  await builder.ensureReadyForBuild();
  builders.close();
  await eventually(() => daemon.mirror.openChannels === 0, "the channel to close");
  await builder.ensureReadyForBuild();
  assert.equal(daemon.mirror.channelsOpened, 1);
  assert.equal(daemon.mirror.openChannels, 0);
});

test("a Docker builder with an open agent exec connection postpones the restart for a new Docker registry host until it closes", async (t) => {
  const { daemon, builders } = await createFixture(t, true, 5_000);
  const objects = emptyObjects();
  const builder = builders.forAgent(AGENT_ID, objects);
  await builder.ensureReadyForBuild();
  const containerId = objects.dockerBuilder();
  assert.ok(containerId !== null);
  daemon.addImage("ghcr.io/me/app:dev", `sha256:${"1".repeat(64)}`);
  const release = builder.watchExecConnection(containerId);
  assert.ok(release !== null);
  await builder.ensureReadyForBuild();
  assert.deepEqual([...daemon.mirror.configuredHosts], []);
  release();
  await builder.ensureReadyForBuild();
  assert.deepEqual([...daemon.mirror.configuredHosts], ["ghcr.io"]);
});
