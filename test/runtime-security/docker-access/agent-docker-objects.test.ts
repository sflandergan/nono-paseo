import assert from "node:assert/strict";
import test from "node:test";
import { agentIdFrom, type AgentId } from "../../../src/runtime-security/agent-id.ts";
import {
  createAgentDockerObjects,
  type AgentDockerObjects,
  type AgentDockerObjectsState,
} from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import {
  parseContainerId,
  parseExecId,
  parseNetworkId,
  type ContainerId,
  type ExecId,
  type NetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import { parseVolumeName, type VolumeName } from "../../../src/runtime-security/docker-access/volume-name.ts";

const AGENT_ID: AgentId = agentIdFrom("agent-1");
const AGENT_PATH_KEY = agentPathKeyFor(AGENT_ID);
const CONTAINER_ID = containerIdFixture("a");
const NETWORK_ID = networkIdFixture("b");
const VOLUME_NAME = volumeNameFixture("agent-data");
const EXEC_ID = execIdFixture("e");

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

function execIdFixture(character: string): ExecId {
  const id = parseExecId(character.repeat(64));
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
    { agentId: AGENT_ID, containers: [], networks: [], volumes: [], anonymousVolumeCount: 0, ...overrides },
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

test("exec IDs are remembered only while the plugin process runs", () => {
  const { objects, saves } = createAggregate();
  objects.addExec(EXEC_ID, CONTAINER_ID);
  assert.equal(objects.containerOfExec(EXEC_ID), CONTAINER_ID);
  assert.equal(objects.containerOfExec(execIdFixture("f")), null);
  assert.deepEqual(saves, []);
});

test("generated volume names carry the agent key and are saved with the next change", async () => {
  const { objects, saves } = createAggregate();
  const prefix = `nono-paseo-${AGENT_PATH_KEY}-anon-`;
  assert.equal(objects.reserveAnonymousVolumeName(), `${prefix}1`);
  const second = objects.reserveAnonymousVolumeName();
  assert.equal(second, `${prefix}2`);
  assert.equal(saves.length, 0);
  await objects.add({ kind: "volume", name: second });
  assert.equal(saves.at(-1)?.anonymousVolumeCount, 2);
  assert.deepEqual(saves.at(-1)?.volumes, [second]);
});

test("removing a container also forgets the execs that ran in it", async () => {
  const { objects } = createAggregate();
  await objects.add({ kind: "container", id: CONTAINER_ID });
  objects.addExec(EXEC_ID, CONTAINER_ID);
  await objects.remove({ kind: "container", id: CONTAINER_ID });
  assert.equal(objects.hasContainer(CONTAINER_ID), false);
  assert.equal(objects.containerOfExec(EXEC_ID), null);
});

test("removing networks and volumes forgets them", async () => {
  const { objects } = createAggregate({ networks: [NETWORK_ID], volumes: [VOLUME_NAME] });
  await objects.remove({ kind: "network", id: NETWORK_ID });
  await objects.remove({ kind: "volume", name: VOLUME_NAME });
  assert.deepEqual([objects.networks(), objects.volumes()], [[], []]);
});
