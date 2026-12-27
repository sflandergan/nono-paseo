import assert from "node:assert/strict";
import test from "node:test";
import { parseAbsolutePath } from "../../../src/runtime-security/absolute-path.ts";
import { agentIdFrom, type AgentId } from "../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
  type AgentDockerObjectsState,
} from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  parseContainerId,
  parseNetworkId,
  type ContainerId,
  type NetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import { dockerWorkspaceVolumeName } from "../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../src/runtime-security/docker-access/volume-name.ts";

const AGENT_ID: AgentId = agentIdFrom("agent-1");
const AGENT_PATH_KEY = agentPathKeyFor(AGENT_ID);
const CONTAINER_ID = containerIdFixture("a");
const OTHER_CONTAINER_ID = containerIdFixture("c");
const NETWORK_ID = networkIdFixture("b");
const VOLUME_NAME = volumeNameFixture("agent-data");

function containerIdFixture(character: string): ContainerId {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function networkIdFixture(character: string): NetworkId {
  const id = parseNetworkId(character.repeat(64));
  assert.ok(id !== null);
  return id;
}

function volumeNameFixture(name: string): VolumeName {
  const volumeName = parseVolumeName(name);
  assert.ok(volumeName !== null);
  return volumeName;
}

interface AggregateFixture {
  readonly objects: AgentDockerObjects;
  readonly saves: AgentDockerObjectsState[];
}

function createAggregate(overrides: Partial<AgentDockerObjectsState> = {}): AggregateFixture {
  const saves: AgentDockerObjectsState[] = [];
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
      ...overrides,
    },
    async (state) => {
      saves.push(state);
    },
  );
  return { objects, saves };
}

test("an agent with no saved Docker objects has none", () => {
  const { objects } = createAggregate();
  assert.equal(objects.hasContainer(CONTAINER_ID), false);
  assert.equal(objects.hasNetwork(NETWORK_ID), false);
  assert.equal(objects.hasVolume(VOLUME_NAME), false);
  assert.deepEqual([objects.containers(), objects.networks(), objects.volumes()], [[], [], []]);
});

test("added containers networks and volumes are remembered and saved", async () => {
  const { objects, saves } = createAggregate();
  await objects.add({ kind: "container", id: CONTAINER_ID });
  await objects.add({ kind: "network", id: NETWORK_ID });
  await objects.add({ kind: "volume", name: VOLUME_NAME });
  assert.equal(objects.hasContainer(CONTAINER_ID), true);
  assert.equal(objects.hasNetwork(NETWORK_ID), true);
  assert.equal(objects.hasVolume(VOLUME_NAME), true);
  assert.deepEqual(objects.containers(), [CONTAINER_ID]);
  assert.deepEqual(objects.networks(), [NETWORK_ID]);
  assert.deepEqual(objects.volumes(), [VOLUME_NAME]);
  assert.deepEqual(saves.at(-1)?.containers, [CONTAINER_ID]);
  assert.deepEqual(saves.at(-1)?.networks, [NETWORK_ID]);
  assert.deepEqual(saves.at(-1)?.volumes, [VOLUME_NAME]);
});

test("a container is recognised only by its full ID", async () => {
  const { objects } = createAggregate();
  await objects.add({ kind: "container", id: CONTAINER_ID });
  assert.equal(objects.hasContainer(CONTAINER_ID.slice(0, 12) as ContainerId), false);
});

test("a saved state resumes the objects and the next generated volume name", () => {
  const { objects } = createAggregate({ containers: [CONTAINER_ID], anonymousVolumeCount: 2 });
  assert.equal(objects.hasContainer(CONTAINER_ID), true);
  assert.equal(objects.reserveAnonymousVolumeName(), `nono-paseo-${AGENT_PATH_KEY}-anon-3`);
});

test("generated volume names carry the agent key", async () => {
  const { objects, saves } = createAggregate();
  const prefix = `nono-paseo-${AGENT_PATH_KEY}-anon-`;
  assert.equal(objects.reserveAnonymousVolumeName(), `${prefix}1`);
  const second = objects.reserveAnonymousVolumeName();
  assert.equal(second, `${prefix}2`);
  await objects.add({ kind: "volume", name: second });
  assert.equal(saves.at(-1)?.anonymousVolumeCount, 2);
  assert.deepEqual(saves.at(-1)?.volumes, [second]);
});

test("a reserved anonymous volume name is saved before the next change", () => {
  const { objects, saves } = createAggregate();
  assert.equal(objects.reserveAnonymousVolumeName(), `nono-paseo-${AGENT_PATH_KEY}-anon-1`);
  const saved = saves.at(-1);
  assert.ok(saved !== undefined);
  assert.equal(saved.anonymousVolumeCount, 1);
  const resumed = createAgentDockerObjects(saved, async () => {});
  assert.equal(resumed.reserveAnonymousVolumeName(), `nono-paseo-${AGENT_PATH_KEY}-anon-2`);
});

test("removing networks and volumes forgets them", async () => {
  const { objects } = createAggregate({ networks: [NETWORK_ID], volumes: [VOLUME_NAME] });
  await objects.remove({ kind: "network", id: NETWORK_ID });
  await objects.remove({ kind: "volume", name: VOLUME_NAME });
  assert.deepEqual([objects.networks(), objects.volumes()], [[], []]);
});

test("a snapshot does not change when the agent's objects change afterwards", async () => {
  const { objects } = createAggregate({
    containers: [CONTAINER_ID],
    networks: [NETWORK_ID],
    volumes: [VOLUME_NAME],
  });
  const snapshot = objects.snapshot();
  await objects.add({ kind: "container", id: OTHER_CONTAINER_ID });
  await objects.remove({ kind: "network", id: NETWORK_ID });

  assert.equal(snapshot.agentId, AGENT_ID);
  assert.deepEqual([...snapshot.containers], [CONTAINER_ID]);
  assert.deepEqual([...snapshot.networks], [NETWORK_ID]);
  assert.deepEqual([...snapshot.volumes], [VOLUME_NAME]);
  assert.deepEqual(objects.containers(), [CONTAINER_ID, OTHER_CONTAINER_ID]);
  assert.deepEqual(objects.networks(), []);
});

test("a snapshot reports the recorded Docker builder container ID", async () => {
  const { objects } = createAggregate();
  await objects.recordDockerBuilder(CONTAINER_ID);
  assert.equal(objects.snapshot().dockerBuilder, CONTAINER_ID);
});

test("a snapshot reports no Docker builder when the agent has none recorded", () => {
  const { objects } = createAggregate();
  assert.equal(objects.snapshot().dockerBuilder, null);
});

test("a recorded Docker builder is one of the agent's containers and is saved with its state", async () => {
  const { objects, saves } = createAggregate();
  await objects.recordDockerBuilder(CONTAINER_ID);
  assert.equal(objects.dockerBuilder(), CONTAINER_ID);
  assert.equal(objects.hasContainer(CONTAINER_ID), true);
  assert.equal(saves.at(-1)?.dockerBuilder, CONTAINER_ID);
  assert.deepEqual(saves.at(-1)?.containers, [CONTAINER_ID]);
});

test("removing the Docker builder's container forgets it as the Docker builder", async () => {
  const { objects, saves } = createAggregate();
  await objects.recordDockerBuilder(CONTAINER_ID);
  await objects.remove({ kind: "container", id: CONTAINER_ID });
  assert.equal(objects.dockerBuilder(), null);
  assert.equal(saves.at(-1)?.dockerBuilder, null);
});

test("removing another container keeps the Docker builder", async () => {
  const { objects } = createAggregate({ containers: [OTHER_CONTAINER_ID] });
  await objects.recordDockerBuilder(CONTAINER_ID);
  await objects.remove({ kind: "container", id: OTHER_CONTAINER_ID });
  assert.equal(objects.dockerBuilder(), CONTAINER_ID);
});

test("a saved Docker builder that is not among the saved containers is ignored", () => {
  const { objects } = createAggregate({ dockerBuilder: CONTAINER_ID, containers: [] });
  assert.equal(objects.dockerBuilder(), null);
});

const WORKSPACE = parseAbsolutePath("/work/agent")!;
const WORKSPACE_IDENTITY = { realPath: WORKSPACE, device: "1", inode: "2" };
const ALLOWED = { allowed: true, workspaceDirectory: WORKSPACE } as const;

test("an agent whose mount permission was never checked may not use Docker workspace mounts", () => {
  const { objects } = createAggregate();
  assert.equal(objects.mountPermission().allowed, false);
});

test("an agent allowed to mount its workspace directory may use Docker workspace mounts of it", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, ALLOWED);
  assert.deepEqual(objects.mountPermission(), ALLOWED);
});

test("an agent refused Docker workspace mounts keeps its workspace directory identity and the reason", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, {
    allowed: false,
    reason: "a path is denied",
  });
  assert.deepEqual(objects.mountPermission(), { allowed: false, reason: "a path is denied" });
  assert.deepEqual(objects.workspaceDirectoryIdentity(), WORKSPACE_IDENTITY);
});

test("an agent opened again may not use Docker workspace mounts until its permission is checked again", async () => {
  const { objects } = createAggregate();
  await objects.recordWorkspaceDirectory(WORKSPACE_IDENTITY, ALLOWED);
  objects.resetMountPermission();
  assert.equal(objects.mountPermission().allowed, false);
});

test("the Docker workspace volume is not one of the agent's volumes", async () => {
  const { objects, saves } = createAggregate();
  const name = dockerWorkspaceVolumeName(AGENT_ID);
  await objects.recordDockerWorkspaceVolume({ name, workspaceDirectory: WORKSPACE });
  assert.equal(objects.hasVolume(name), false);
  assert.deepEqual(objects.volumes(), []);
  assert.equal(saves.at(-1)?.dockerWorkspaceVolume?.name, name);
  await objects.forgetDockerWorkspaceVolume();
  assert.equal(saves.at(-1)?.dockerWorkspaceVolume, null);
});
