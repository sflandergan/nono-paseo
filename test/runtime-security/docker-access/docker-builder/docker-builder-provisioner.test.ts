import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { createDockerBuilderProvisioner } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-provisioner.ts";
import {
  DOCKER_BUILDER_IMAGE,
  createDockerBuilderImage,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  parseContainerId,
  type ContainerId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import { OWNER_LABEL } from "../../../../src/runtime-security/docker-access/request-policy/owner-label.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

/** Provisioning one agent's Docker builder from its record, the pinned image, and its name. */

const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

interface Fixture {
  readonly daemon: FakeDockerDaemon;
  readonly objects: AgentDockerObjects;
  readonly provision: () => Promise<void>;
}

async function createFixture(t: TestContext): Promise<Fixture> {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-provisioner-"));
  t.after(() => daemon.close());
  const client = daemonClientFor(daemon);
  const objects = createAgentDockerObjects(
    {
      agentId: AGENT_ID,
      containers: [],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
      dockerBuilder: null,
    },
    async () => {},
  );
  const provisioner = createDockerBuilderProvisioner({
    agentId: AGENT_ID,
    objects,
    daemon: async () => client,
    image: createDockerBuilderImage(),
  });
  return { daemon, objects, provision: () => provisioner.provision() };
}

function containerIdOf(character: string): ContainerId {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function creations(daemon: FakeDockerDaemon): number {
  return daemon.received.filter(
    (entry) => entry.method === "POST" && entry.path.startsWith("/containers/create"),
  ).length;
}

function starts(daemon: FakeDockerDaemon): number {
  return daemon.received.filter((entry) => entry.path.endsWith("/start")).length;
}

test("an agent without a Docker builder gets one pulled, created, recorded, and started", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  await provision();
  const builder = daemon.container(BUILDER_NAME);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
  assert.equal(builder?.running, true);
  assert.equal(builder?.image, DOCKER_BUILDER_IMAGE);
  assert.equal(objects.dockerBuilder(), builder?.id);
  assert.equal(objects.hasContainer(objects.dockerBuilder() ?? containerIdOf("0")), true);
});

test("a recorded Docker builder that is stopped is started without creating another", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { image: DOCKER_BUILDER_IMAGE, running: false });
  await objects.recordDockerBuilder(id);
  await provision();
  assert.equal(creations(daemon), 0);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("a recorded Docker builder that is running is left alone", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { image: DOCKER_BUILDER_IMAGE, running: true });
  await objects.recordDockerBuilder(id);
  await provision();
  assert.equal(creations(daemon), 0);
  assert.equal(starts(daemon), 0);
});

test("a recorded Docker builder created from an older image is replaced by one from the pinned image", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const old = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, old, { image: "moby/buildkit@sha256:old", running: true });
  await objects.recordDockerBuilder(old);
  await provision();
  assert.equal(daemon.container(old), undefined);
  assert.equal(objects.hasContainer(old), false);
  assert.equal(daemon.container(BUILDER_NAME)?.image, DOCKER_BUILDER_IMAGE);
  assert.equal(objects.dockerBuilder(), daemon.container(BUILDER_NAME)?.id);
});

test("a recorded Docker builder the daemon no longer has is created again", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const gone = containerIdOf("b");
  await objects.recordDockerBuilder(gone);
  await provision();
  assert.equal(objects.hasContainer(gone), false);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  assert.equal(objects.dockerBuilder(), daemon.container(BUILDER_NAME)?.id);
});

test("three simultaneous builds create the Docker builder once", async (t) => {
  const { daemon, provision } = await createFixture(t);
  await Promise.all([provision(), provision(), provision()]);
  assert.equal(creations(daemon), 1);
});

test("a build after a failed Docker builder creation tries again", async (t) => {
  const { daemon, provision } = await createFixture(t);
  daemon.createStatus = 500;
  await assert.rejects(provision(), /creating the Docker builder container failed.*status 500/);
  daemon.createStatus = 201;
  await provision();
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("an unrecorded Docker builder holding its name is adopted, recorded, and started", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
    labels: { [OWNER_LABEL]: AGENT_ID },
    securityOpt: ["seccomp=unconfined"],
  });
  await provision();
  assert.equal(daemon.container(BUILDER_NAME)?.id, id);
  assert.equal(objects.dockerBuilder(), id);
  assert.equal(daemon.container(id)?.running, true);
});

test("a foreign container holding the Docker builder name fails provisioning and names the conflict", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const squatter = containerIdOf("e");
  daemon.addContainer(BUILDER_NAME, squatter, { image: "alpine", running: true });
  await assert.rejects(
    provision(),
    /the Docker builder name .* is held by a container that is not the agent's Docker builder/,
  );
  assert.equal(daemon.container(BUILDER_NAME)?.id, squatter);
  assert.equal(objects.dockerBuilder(), null);
});
