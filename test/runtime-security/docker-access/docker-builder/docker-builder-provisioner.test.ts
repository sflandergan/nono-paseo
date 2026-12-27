import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
} from "../../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { DOCKER_BUILDER_START_COMMAND } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-container.ts";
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

/** How the daemon describes a Docker builder this plugin version created. */
const CURRENT_BUILDER = {
  image: DOCKER_BUILDER_IMAGE,
  labels: { [OWNER_LABEL]: AGENT_ID },
  securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
  entrypoint: DOCKER_BUILDER_START_COMMAND.slice(0, 2),
  command: DOCKER_BUILDER_START_COMMAND.slice(2),
};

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
      workspaceDirectoryIdentity: null,
      dockerWorkspaceVolume: null,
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

test("the first build of an agent pulls the pinned image, then creates, records, and starts its Docker builder", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  await provision();
  const builder = daemon.container(BUILDER_NAME);
  assert.deepEqual(daemon.pulls, [DOCKER_BUILDER_IMAGE]);
  assert.equal(builder?.running, true);
  assert.equal(builder?.image, DOCKER_BUILDER_IMAGE);
  assert.equal(objects.dockerBuilder(), builder?.id);
  assert.equal(objects.hasContainer(objects.dockerBuilder() ?? containerIdOf("0")), true);
});

test("a stopped recorded Docker builder is started again and no second one is created", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: false });
  await objects.recordDockerBuilder(id);
  await provision();
  assert.equal(creations(daemon), 0);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
});

test("a recorded Docker builder that is running is left alone", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: true });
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

test("a recorded Docker builder created without apparmor unconfined is replaced by one with both unconfined options", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const old = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, old, {
    image: DOCKER_BUILDER_IMAGE,
    running: true,
    securityOpt: ["seccomp=unconfined"],
  });
  await objects.recordDockerBuilder(old);
  await provision();
  assert.equal(daemon.container(old), undefined);
  assert.equal(objects.hasContainer(old), false);
  const builder = daemon.container(BUILDER_NAME);
  assert.deepEqual(builder?.securityOpt, ["seccomp=unconfined", "apparmor=unconfined"]);
  assert.equal(builder?.running, true);
  assert.equal(objects.dockerBuilder(), builder?.id);
});

for (const recorded of [true, false]) {
  test(`${recorded ? "a recorded" : "an unrecorded"} Docker builder that starts BuildKit without the Docker image mirror is replaced by one that starts the mirror`, async (t) => {
    const { daemon, objects, provision } = await createFixture(t);
    const old = containerIdOf("b");
    daemon.addContainer(BUILDER_NAME, old, {
      ...CURRENT_BUILDER,
      running: true,
      entrypoint: ["rootlesskit", "buildkitd"],
      command: ["--oci-worker-no-process-sandbox"],
    });
    if (recorded) await objects.recordDockerBuilder(old);
    await provision();
    assert.equal(daemon.container(old), undefined);
    const builder = daemon.container(BUILDER_NAME);
    assert.deepEqual(builder?.command, DOCKER_BUILDER_START_COMMAND.slice(2));
    assert.equal(builder?.running, true);
    assert.deepEqual(objects.containers(), [builder?.id]);
    assert.equal(objects.dockerBuilder(), builder?.id);
  });
}

test("a recorded Docker builder with an outdated start script is replaced by one with the current script", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const old = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, old, {
    ...CURRENT_BUILDER,
    running: true,
    entrypoint: ["sh", "-c"],
    command: ["exec rootlesskit buildkitd --oci-worker-no-process-sandbox"],
  });
  await objects.recordDockerBuilder(old);
  await provision();
  assert.equal(daemon.container(old), undefined);
  assert.equal(objects.hasContainer(old), false);
  const builder = daemon.container(BUILDER_NAME);
  assert.deepEqual(builder?.entrypoint, ["sh", "-c"]);
  assert.deepEqual(builder?.command, DOCKER_BUILDER_START_COMMAND.slice(2));
  assert.equal(builder?.running, true);
  assert.deepEqual(objects.containers(), [builder?.id]);
  assert.equal(objects.dockerBuilder(), builder?.id);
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

test("simultaneous builds create the Docker builder once", async (t) => {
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

test("an unrecorded Docker builder with the current start command is adopted, recorded, and started", async (t) => {
  const { daemon, objects, provision } = await createFixture(t);
  const id = containerIdOf("b");
  daemon.addContainer(BUILDER_NAME, id, { ...CURRENT_BUILDER, running: false });
  await provision();
  assert.equal(daemon.container(BUILDER_NAME)?.id, id);
  assert.equal(objects.dockerBuilder(), id);
  assert.equal(daemon.container(id)?.running, true);
});

/**
 * Why adoption must be strict: the provisioner adopts whatever container holds the Docker
 * builder's name when its record is lost — it records it, starts it, runs buildx's exec into it,
 * and force-removes it on archive. The Docker request policy leaves the create `name` parameter
 * unrestricted, so an agent can create its own container under its Docker builder's name first.
 * The agent's container carries its owner label (the proxy adds it) and can use the pinned image,
 * but it cannot carry `seccomp=unconfined` or `apparmor=unconfined` because the policy refuses those
 * options from agents. So `findDockerBuilderContainerByName` accepts only a container with the
 * agent's owner label, the pinned image, and exactly `seccomp=unconfined` and `apparmor=unconfined`.
 * Provisioning then fails with `the Docker builder
 * name … is held by a container that is not the agent's Docker builder`, leaves the container as
 * it was (not started, not removed), and records nothing.
 */
test("a container that holds the Docker builder name without being the plugin's Docker builder is not adopted: provisioning fails and the container is left alone", async (t) => {
  const cases = [
    {
      name: "an agent's container from another image",
      options: {
        image: "alpine",
        labels: { [OWNER_LABEL]: AGENT_ID },
        securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
      },
    },
    {
      name: "another agent's container",
      options: {
        image: DOCKER_BUILDER_IMAGE,
        labels: { [OWNER_LABEL]: "agent-2" },
        securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
      },
    },
    {
      name: "an agent's container from the pinned image without seccomp or apparmor unconfined",
      options: {
        image: DOCKER_BUILDER_IMAGE,
        labels: { [OWNER_LABEL]: AGENT_ID },
        securityOpt: [],
      },
    },
  ];
  for (const subcase of cases) {
    await t.test(subcase.name, async (t) => {
      const { daemon, objects, provision } = await createFixture(t);
      const squatter = containerIdOf("e");
      daemon.addContainer(BUILDER_NAME, squatter, { running: false, ...subcase.options });
      await assert.rejects(
        provision(),
        /the Docker builder name .* is held by a container that is not the agent's Docker builder/,
      );
      assert.equal(daemon.container(BUILDER_NAME)?.id, squatter);
      assert.equal(daemon.container(BUILDER_NAME)?.running, false);
      assert.equal(starts(daemon), 0);
      assert.equal(
        daemon.received.some((entry) => entry.method === "DELETE"),
        false,
      );
      assert.equal(objects.dockerBuilder(), null);
    });
  }
});
