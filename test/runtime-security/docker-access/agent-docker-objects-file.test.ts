import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseAbsolutePath } from "../../../src/runtime-security/absolute-path.ts";
import { agentIdFrom, type AgentId } from "../../../src/runtime-security/agent-id.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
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
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";

/** The file-backed agent Docker object records: persistence, private storage, and failed saves. */

const fixtureParent = join(tmpdir(), "nono-paseo");
const AGENT_ID: AgentId = agentIdFrom("agent-1");
const AGENT_PATH_KEY = agentPathKeyFor(AGENT_ID);
const CONTAINER_ID = containerIdFixture("a");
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

interface FileFixture {
  readonly paseoHome: DirectoryPath;
  readonly directory: string;
  readonly warnings: string[];
  cleanup(): Promise<void>;
}

async function createFileFixture(): Promise<FileFixture> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "agent-docker-objects-"));
  const paseoHome = await resolveDirectoryPath(root, "Paseo home directory");
  return {
    paseoHome,
    directory: join(paseoHome, "nono-paseo", "docker", "agents"),
    warnings: [],
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function filesOf(fixture: FileFixture): AgentDockerObjectsFiles {
  return agentDockerObjectsFiles(fixture.paseoHome, {
    warn: (message) => fixture.warnings.push(message),
  });
}

test("an agent's containers networks and volumes are remembered after a restart", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    await objects.add({ kind: "container", id: CONTAINER_ID });
    await objects.add({ kind: "network", id: NETWORK_ID });
    await objects.add({ kind: "volume", name: VOLUME_NAME });
    const filePath = join(fixture.directory, `${AGENT_PATH_KEY}.json`);
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    assert.equal((await stat(fixture.directory)).mode & 0o777, 0o700);

    const reloaded = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
    assert.deepEqual(reloaded.volumes(), [VOLUME_NAME]);
    assert.equal(reloaded.hasContainer(CONTAINER_ID), true);
    assert.equal(reloaded.hasNetwork(NETWORK_ID), true);
    assert.equal(reloaded.hasVolume(VOLUME_NAME), true);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent with no file has no Docker objects", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(agentIdFrom("agent-new"));
    assert.equal(objects.hasContainer(CONTAINER_ID), false);
    assert.equal(objects.hasNetwork(NETWORK_ID), false);
    assert.equal(objects.hasVolume(VOLUME_NAME), false);
    assert.deepEqual(objects.containers(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("every getOrCreate call in one process returns the same instance per agent", async () => {
  const fixture = await createFileFixture();
  try {
    const files = filesOf(fixture);
    assert.equal(await files.getOrCreate(AGENT_ID), await files.getOrCreate(AGENT_ID));
  } finally {
    await fixture.cleanup();
  }
});

test("generated volume names carry the agent key and continue after a restart", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    const prefix = `nono-paseo-${AGENT_PATH_KEY}-anon-`;
    assert.equal(objects.reserveAnonymousVolumeName(), `${prefix}1`);
    const second = objects.reserveAnonymousVolumeName();
    assert.equal(second, `${prefix}2`);
    await objects.add({ kind: "volume", name: second });

    const reloaded = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.equal(reloaded.reserveAnonymousVolumeName(), `${prefix}3`);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent changes leave one complete file in a private directory", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    await Promise.all([
      objects.add({ kind: "container", id: CONTAINER_ID }),
      objects.add({ kind: "network", id: NETWORK_ID }),
      objects.add({ kind: "volume", name: VOLUME_NAME }),
      objects.add({ kind: "volume", name: volumeNameFixture("agent-cache") }),
    ]);
    const files = await readdir(fixture.directory);
    assert.deepEqual(files, [`${AGENT_PATH_KEY}.json`]);
    const stored = JSON.parse(await readFile(join(fixture.directory, files[0] ?? ""), "utf8")) as {
      volumes: string[];
    };
    assert.deepEqual([...stored.volumes].sort(), ["agent-cache", "agent-data"]);
    assert.equal((await stat(fixture.directory)).mode & 0o777, 0o700);
  } finally {
    await fixture.cleanup();
  }
});

test("a failed save logs a warning and later saves still succeed", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    await mkdir(join(fixture.paseoHome, "nono-paseo", "docker"), { recursive: true, mode: 0o700 });
    await writeFile(fixture.directory, "not a directory", "utf8");
    await objects.add({ kind: "container", id: CONTAINER_ID });
    assert.equal(fixture.warnings.length, 1);
    assert.equal(objects.hasContainer(CONTAINER_ID), true);

    await rm(fixture.directory, { force: true });
    await objects.add({ kind: "network", id: NETWORK_ID });
    const reloaded = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
  } finally {
    await fixture.cleanup();
  }
});

test("an unreadable file is treated as empty and logs a warning naming the agent", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    await writeFile(join(fixture.directory, `${AGENT_PATH_KEY}.json`), "{not json", "utf8");
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), []);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("a saved file with a container name instead of a full ID is unreadable and treated as empty", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: ["named-container"],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), []);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("deleting the file removes it and the agent from the listing", async () => {
  const fixture = await createFileFixture();
  try {
    const files = filesOf(fixture);
    const objects = await files.getOrCreate(AGENT_ID);
    await objects.add({ kind: "volume", name: VOLUME_NAME });
    assert.deepEqual(await files.agentsWithFiles(), [AGENT_ID]);
    await files.delete(AGENT_ID);
    assert.deepEqual(await files.agentsWithFiles(), []);
    assert.deepEqual(await readdir(fixture.directory), []);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent whose file path cannot be read loads as empty and logs a warning naming the agent", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(join(fixture.paseoHome, "nono-paseo", "docker"), { recursive: true });
    await writeFile(fixture.directory, "not a directory", "utf8");
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual([objects.containers(), objects.networks(), objects.volumes()], [[], [], []]);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("the listing reports why a file could not be read", async () => {
  const fixture = await createFileFixture();
  try {
    await (await filesOf(fixture).getOrCreate(AGENT_ID)).add({ kind: "volume", name: VOLUME_NAME });
    const unreadableAgent = agentIdFrom("agent-unreadable");
    await mkdir(join(fixture.directory, `${agentPathKeyFor(unreadableAgent)}.json`));
    assert.deepEqual(await filesOf(fixture).agentsWithFiles(), [AGENT_ID]);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /EISDIR|EPERM|EACCES/);
  } finally {
    await fixture.cleanup();
  }
});

test("the listing skips an unreadable file and reports it", async () => {
  const fixture = await createFileFixture();
  try {
    await (await filesOf(fixture).getOrCreate(AGENT_ID)).add({ kind: "volume", name: VOLUME_NAME });
    const otherAgent = agentIdFrom("agent-broken");
    await writeFile(
      join(fixture.directory, `${agentPathKeyFor(otherAgent)}.json`),
      "{not json",
      "utf8",
    );
    assert.deepEqual(await filesOf(fixture).agentsWithFiles(), [AGENT_ID]);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", new RegExp(`${agentPathKeyFor(otherAgent)}\\.json`));
  } finally {
    await fixture.cleanup();
  }
});

test("an agent's Docker builder is remembered after a restart", async () => {
  const fixture = await createFileFixture();
  try {
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    await objects.recordDockerBuilder(CONTAINER_ID);
    const reloaded = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.equal(reloaded.dockerBuilder(), CONTAINER_ID);
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Docker objects file written before Docker builders existed loads with no Docker builder", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.equal(objects.dockerBuilder(), null);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.deepEqual(fixture.warnings, []);
  } finally {
    await fixture.cleanup();
  }
});

test("the workspace directory identity and Docker workspace volume survive a plugin restart", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "nono-paseo-records-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const paseoHome = await resolveDirectoryPath(home, "Paseo home directory");
  const agentId = agentIdFrom("agent-1");
  const workspaceDirectory = parseAbsolutePath("/work/agent")!;
  const identity = { realPath: workspaceDirectory, device: "1", inode: "2" };
  const volume = { name: dockerWorkspaceVolumeName(agentId), workspaceDirectory };
  const before = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentId,
  );
  await before.recordWorkspaceDirectory(identity, { allowed: true, workspaceDirectory });
  await before.recordDockerWorkspaceVolume(volume);

  const after = await agentDockerObjectsFiles(paseoHome, { warn: () => undefined }).getOrCreate(
    agentId,
  );
  assert.deepEqual(after.workspaceDirectoryIdentity(), identity);
  assert.deepEqual(after.dockerWorkspaceVolume(), volume);
  assert.equal(after.mountPermission().allowed, false);
});

test("a Docker objects file saved without workspace records loads with no identity and no Docker workspace volume", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      anonymousVolumeCount: 0,
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.equal(objects.workspaceDirectoryIdentity(), null);
    assert.equal(objects.dockerWorkspaceVolume(), null);
    assert.deepEqual(fixture.warnings, []);
  } finally {
    await fixture.cleanup();
  }
});

test("a saved workspace directory identity with a relative path is ignored", async () => {
  const fixture = await createFileFixture();
  try {
    await mkdir(fixture.directory, { recursive: true });
    const stored = {
      agentId: "agent-1",
      containers: [CONTAINER_ID],
      networks: [],
      volumes: [],
      workspaceDirectoryIdentity: { realPath: "workspace", device: "1", inode: "2" },
    };
    await writeFile(
      join(fixture.directory, `${AGENT_PATH_KEY}.json`),
      JSON.stringify(stored),
      "utf8",
    );
    const objects = await filesOf(fixture).getOrCreate(AGENT_ID);
    assert.deepEqual(objects.containers(), [CONTAINER_ID]);
    assert.equal(objects.workspaceDirectoryIdentity(), null);
  } finally {
    await fixture.cleanup();
  }
});
