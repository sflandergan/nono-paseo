import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { agentIdFrom } from "../../../../src/runtime-security/agent-id.ts";
import {
  DOCKER_BUILDER_START_COMMAND,
  createDockerBuilderContainer,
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
import { startFakeDockerDaemon } from "../fake-docker-daemon.ts";
import { daemonClientFor, temporaryDirectory } from "../docker-daemon-proxy/proxy-test-support.ts";

/** The Docker builder container's fixed security configuration and the daemon calls that manage it. */

const AGENT_ID = agentIdFrom("agent-1");
const BUILDER_NAME = dockerBuilderNameFor(AGENT_ID);

async function startDaemon(t: TestContext) {
  const daemon = await startFakeDockerDaemon(await temporaryDirectory(t, "builder-container-"));
  t.after(() => daemon.close());
  return { daemon, client: daemonClientFor(daemon) };
}

async function createBuilder(client: DockerDaemonClient): Promise<ContainerId> {
  const creation = await createDockerBuilderContainer(client, AGENT_ID);
  assert.equal(creation.kind, "created");
  return creation.id;
}

test("the Docker builder container request uses the pinned image, sh -c entrypoint, owner label, and only seccomp and apparmor unconfined", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = await createBuilder(client);
  const created = daemon.received.find((entry) => entry.path.startsWith("/containers/create"));
  assert.equal(created?.path, `/containers/create?name=${BUILDER_NAME}`);
  assert.deepEqual(JSON.parse(created?.body ?? ""), {
    Image: DOCKER_BUILDER_IMAGE,
    Entrypoint: ["sh", "-c"],
    Cmd: [DOCKER_BUILDER_START_COMMAND[2]],
    Labels: { "nono-paseo.agent": "agent-1" },
    HostConfig: { SecurityOpt: ["seccomp=unconfined", "apparmor=unconfined"] },
  });
  assert.equal(daemon.container(BUILDER_NAME)?.id, id);
});

test("the Docker builder start script serves its Docker image mirror on loopback and runs rootless BuildKit using the mirror's configuration", async (t) => {
  const { daemon, client } = await startDaemon(t);
  await createBuilder(client);
  const created = daemon.received.find((entry) => entry.path.startsWith("/containers/create"));
  const body = JSON.parse(created?.body ?? "") as { Cmd?: readonly string[] };
  const script = body.Cmd?.[0] ?? "";
  assert.match(script, /^export MIRROR_HOST="127\.0\.0\.1"$/m);
  assert.match(
    script,
    /nc -lk -s "\$MIRROR_HOST" -p "\$MIRROR_PORT" -e sh "\$MIRROR_DIRECTORY\/serve\.sh"/,
  );
  assert.ok(
    script
      .trimEnd()
      .endsWith(
        'exec rootlesskit buildkitd --oci-worker-no-process-sandbox --config "$MIRROR_DIRECTORY/buildkitd.toml"',
      ),
  );
});

test("creating the Docker builder container under a taken name reports a name conflict", async (t) => {
  const { daemon, client } = await startDaemon(t);
  daemon.addContainer(BUILDER_NAME, "e".repeat(64));
  assert.deepEqual(await createDockerBuilderContainer(client, AGENT_ID), {
    kind: "name-conflict",
  });
});

test("finding the agent's Docker builder by name returns the container the plugin created", async (t) => {
  const { client } = await startDaemon(t);
  const id = await createBuilder(client);
  assert.equal(await findDockerBuilderContainerByName(client, AGENT_ID), id);
});

test("inspecting a Docker builder container reports its image, security options, start command, and whether it runs", async (t) => {
  const { daemon, client } = await startDaemon(t);
  const id = parseContainerId("b".repeat(64));
  assert.ok(id !== null);
  daemon.addContainer("builder", id, {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
    entrypoint: ["sh", "-c"],
    command: ["buildkitd"],
  });
  assert.deepEqual(await inspectDockerBuilderContainer(client, id), {
    image: DOCKER_BUILDER_IMAGE,
    running: false,
    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
    startCommand: ["sh", "-c", "buildkitd"],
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
