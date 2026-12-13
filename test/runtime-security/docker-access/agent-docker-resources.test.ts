import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import { createAgentDockerResourceStore } from "../../../src/runtime-security/docker-access/agent-docker-resources.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";

const fixtureParent = join(tmpdir(), "nono-paseo");
const CONTAINER_ID = "a".repeat(64);
const NETWORK_ID = "b".repeat(64);
const AGENT_PATH_KEY = agentPathKeyFor(agentIdFrom("agent-1"));

async function createRecordDirectory(): Promise<{
  readonly directory: string;
  readonly warnings: string[];
  cleanup(): Promise<void>;
}> {
  await mkdir(fixtureParent, { recursive: true, mode: 0o700 });
  await chmod(fixtureParent, 0o700);
  const root = await mkdtemp(join(fixtureParent, "agent-docker-resources-"));
  return {
    directory: join(root, "records"),
    warnings: [],
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("recorded containers networks and volumes are remembered after a restart", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    await resources.addNetwork(NETWORK_ID);
    await resources.addVolume("agent-data");

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
    assert.deepEqual(reloaded.volumes(), ["agent-data"]);
    assert.equal(reloaded.hasContainer(CONTAINER_ID), true);
    assert.equal(reloaded.hasNetwork(NETWORK_ID), true);
    assert.equal(reloaded.hasVolume("agent-data"), true);
  } finally {
    await fixture.cleanup();
  }
});

test("an agent with no record has no Docker resources", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-new");
    assert.equal(resources.hasContainer(CONTAINER_ID), false);
    assert.equal(resources.hasNetwork(NETWORK_ID), false);
    assert.equal(resources.hasVolume("agent-data"), false);
    assert.deepEqual(resources.containers(), []);
  } finally {
    await fixture.cleanup();
  }
});

test("a container is recognised only by its full ID", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    assert.equal(resources.hasContainer(CONTAINER_ID.slice(0, 12)), false);
  } finally {
    await fixture.cleanup();
  }
});

test("exec IDs are remembered only while the plugin process runs", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    resources.addExec("exec-1", CONTAINER_ID);
    assert.equal(resources.containerOfExec("exec-1"), CONTAINER_ID);
    assert.equal(resources.containerOfExec("exec-other"), null);

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.equal(reloaded.containerOfExec("exec-1"), null);
  } finally {
    await fixture.cleanup();
  }
});

test("an unreadable record is treated as empty and reported", async () => {
  const fixture = await createRecordDirectory();
  try {
    await mkdir(fixture.directory, { recursive: true });
    await writeFile(join(fixture.directory, `${AGENT_PATH_KEY}.json`), "{not json", "utf8");
    const store = createAgentDockerResourceStore(fixture.directory, (m) => fixture.warnings.push(m));
    const resources = await store.load("agent-1");
    assert.deepEqual(resources.containers(), []);
    assert.equal(fixture.warnings.length, 1);
    assert.match(fixture.warnings[0] ?? "", /agent-1/);
  } finally {
    await fixture.cleanup();
  }
});

test("generated volume names carry the agent hash and continue after a restart", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    const prefix = `nono-paseo-${AGENT_PATH_KEY}-anon-`;
    assert.equal(resources.nextAnonymousVolumeName(), `${prefix}1`);
    const second = resources.nextAnonymousVolumeName();
    assert.equal(second, `${prefix}2`);
    await resources.addVolume(second);

    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.equal(reloaded.nextAnonymousVolumeName(), `${prefix}3`);
  } finally {
    await fixture.cleanup();
  }
});

test("removing a container also forgets the execs that ran in it", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await resources.addContainer(CONTAINER_ID);
    resources.addExec("exec-1", CONTAINER_ID);
    await resources.removeContainer(CONTAINER_ID);
    assert.equal(resources.hasContainer(CONTAINER_ID), false);
    assert.equal(resources.containerOfExec("exec-1"), null);
  } finally {
    await fixture.cleanup();
  }
});

test("deleting a record removes its file and the agent from the listing", async () => {
  const fixture = await createRecordDirectory();
  try {
    const store = createAgentDockerResourceStore(fixture.directory);
    const resources = await store.load("agent-1");
    await resources.addVolume("agent-data");
    assert.deepEqual(await store.listAgentIds(), ["agent-1"]);
    await store.delete("agent-1");
    assert.deepEqual(await store.listAgentIds(), []);
    assert.deepEqual(await readdir(fixture.directory), []);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent changes leave one complete record file in a private directory", async () => {
  const fixture = await createRecordDirectory();
  try {
    const resources = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    await Promise.all([
      resources.addContainer(CONTAINER_ID),
      resources.addNetwork(NETWORK_ID),
      resources.addVolume("agent-data"),
      resources.addVolume("agent-cache"),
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

test("a failed save is reported and later saves still succeed", async () => {
  const fixture = await createRecordDirectory();
  try {
    const store = createAgentDockerResourceStore(fixture.directory, (m) => fixture.warnings.push(m));
    const resources = await store.load("agent-1");
    await rm(fixture.directory, { recursive: true, force: true });
    await resources.addContainer(CONTAINER_ID);
    assert.equal(fixture.warnings.length, 1);
    assert.equal(resources.hasContainer(CONTAINER_ID), true);

    await mkdir(fixture.directory, { recursive: true, mode: 0o700 });
    await resources.addNetwork(NETWORK_ID);
    const reloaded = await createAgentDockerResourceStore(fixture.directory).load("agent-1");
    assert.deepEqual(reloaded.containers(), [CONTAINER_ID]);
    assert.deepEqual(reloaded.networks(), [NETWORK_ID]);
  } finally {
    await fixture.cleanup();
  }
});
