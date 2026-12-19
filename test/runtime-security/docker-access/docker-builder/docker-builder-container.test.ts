import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  createDockerBuilderContainer,
  dockerBuilderContainerBody,
  findDockerBuilderContainerByName,
  inspectDockerBuilderContainer,
  removeDockerBuilderContainer,
  startDockerBuilderContainer,
  stopDockerBuilderContainer,
} from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-container.ts";
import { DOCKER_BUILDER_IMAGE } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
import {
  parseContainerId,
  type ContainerId,
} from "../../../../src/runtime-security/docker-access/docker-object-id.ts";
import type { DockerDaemonClient } from "../../../../src/runtime-security/docker-access/docker-daemon-client.ts";
import { OWNER_LABEL } from "../../../../src/runtime-security/docker-access/request-policy/owner-label.ts";
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

/** The Docker builder container's reviewed configuration and the daemon calls that manage it. */

const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-container-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

async function createBuilder(client: DockerDaemonClient): Promise<ContainerId> {
  const id = await createDockerBuilderContainer(client, AGENT_ID);
  assert.ok(id !== null);
  return id;
}

test("the Docker builder container is rootless BuildKit with only seccomp unconfined widened", () => {
  assert.deepEqual(dockerBuilderContainerBody(AGENT_ID), {
    Image: DOCKER_BUILDER_IMAGE,
    Cmd: ["--oci-worker-no-process-sandbox"],
    Labels: { "nono-paseo.agent": "agent-1" },
    HostConfig: { SecurityOpt: ["seccomp=unconfined"] },
  });
});

test("the Docker builder container is created under the agent's Docker builder name from its reviewed configuration", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createBuilder(client);
  const created = daemon.received.find((entry) => entry.path.startsWith("/containers/create"));
  assert.equal(created?.path, `/containers/create?name=${BUILDER_NAME}`);
  assert.deepEqual(JSON.parse(created?.body ?? ""), dockerBuilderContainerBody(AGENT_ID));
  assert.equal(daemon.container(BUILDER_NAME)?.id, id);
});

test("creating the Docker builder container reports a taken name as null", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addContainer(BUILDER_NAME, "e".repeat(64));
  assert.equal(await createDockerBuilderContainer(client, AGENT_ID), null);
});

test("finding the agent's Docker builder by name reports the container it created", async (t) => {
  const { client } = await startDaemon(t);
  const id = await createBuilder(client);
  assert.equal(await findDockerBuilderContainerByName(client, AGENT_ID), id);
});

test("a container holding the Docker builder name without the builder's configuration is not the agent's Docker builder", async (t) => {
  const id = parseContainerId("e".repeat(64));
  assert.ok(id !== null);
  const cases = [
    {
      name: "a different owner label",
      options: {
        image: DOCKER_BUILDER_IMAGE,
        labels: { [OWNER_LABEL]: "agent-2" },
        securityOpt: ["seccomp=unconfined"],
      },
    },
    {
      name: "a different image",
      options: {
        image: "alpine",
        labels: { [OWNER_LABEL]: AGENT_ID },
        securityOpt: ["seccomp=unconfined"],
      },
    },
    {
      name: "missing seccomp=unconfined",
      options: {
        image: DOCKER_BUILDER_IMAGE,
        labels: { [OWNER_LABEL]: AGENT_ID },
        securityOpt: [],
      },
    },
  ];
  for (const subcase of cases) {
    await t.test(subcase.name, async (t) => {
      const { daemon, client } = await startDaemon(t);
      daemon.addContainer(BUILDER_NAME, id, { ...subcase.options, running: false });
      assert.equal(await findDockerBuilderContainerByName(client, AGENT_ID), null);
    });
  }
});

test("inspecting a Docker builder container reports its image and whether it runs", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = parseContainerId("b".repeat(64));
  assert.ok(id !== null);
  daemon.addContainer("builder", id, { image: DOCKER_BUILDER_IMAGE, running: false });
  assert.deepEqual(await inspectDockerBuilderContainer(client, id), {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
  });
});

test("inspecting a Docker builder container the daemon does not have reports it as missing", async (t) => {
  const { client } = await startDaemon(t);
  const id = parseContainerId("c".repeat(64));
  assert.ok(id !== null);
  assert.equal(await inspectDockerBuilderContainer(client, id), null);
});

test("starting and stopping a Docker builder container changes whether it runs", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createBuilder(client);
  await startDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME)?.running, true);
  await stopDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME)?.running, false);
});

test("starting a Docker builder container the daemon refuses fails with its status", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createBuilder(client);
  daemon.startStatus = 500;
  await assert.rejects(startDockerBuilderContainer(client, id), /starting.*status 500/);
});

test("removing a Docker builder container the daemon no longer has succeeds", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createBuilder(client);
  await removeDockerBuilderContainer(client, id);
  assert.equal(daemon.container(BUILDER_NAME), undefined);
  await removeDockerBuilderContainer(client, id);
});
