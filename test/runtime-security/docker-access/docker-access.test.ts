import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginHookContext } from "@getpaseo/plugin/server";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { dockerDaemonProxySocketPath } from "../../../src/runtime-security/docker-access/agent-proxy-registry.ts";
import {
  createDockerAccess,
  type DockerAccess,
} from "../../../src/runtime-security/docker-access/docker-access.ts";
import {
  parseContainerId,
  parseNetworkId,
  type ContainerId,
  type NetworkId,
} from "../../../src/runtime-security/docker-access/docker-object-id.ts";
import {
  parseVolumeName,
  type VolumeName,
} from "../../../src/runtime-security/docker-access/volume-name.ts";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "./fake-docker-daemon.ts";

type AgentState = "live" | "archived" | "missing" | "unreachable";

interface Fixture {
  readonly paseoHome: string;
  readonly canonicalHome: DirectoryPath;
  readonly workspace: string;
  readonly daemon: FakeDockerDaemon;
  readonly warnings: string[];
}

/**
 * Builds a Paseo home, a workspace, and a fake Docker daemon. The directory lives under /tmp
 * rather than the platform temporary directory because macOS temporary paths are long enough to
 * push the agent's socket path past the unix socket path limit.
 */
async function createFixture(t: TestContext): Promise<Fixture> {
  const parent = join("/tmp", "nono-paseo");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(parent, "da-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paseoHome = join(root, "home");
  await mkdir(paseoHome);
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const daemon = await startFakeDockerDaemon(root);
  t.after(() => daemon.close());
  return {
    paseoHome,
    canonicalHome: await resolveDirectoryPath(paseoHome, "Paseo home directory"),
    workspace,
    daemon,
    warnings: [],
  };
}

function createAccess(t: TestContext, fixture: Fixture, env?: NodeJS.ProcessEnv): DockerAccess {
  const access = createDockerAccess({
    logger: { warn: (message) => fixture.warnings.push(message) },
    resolvePaseoHome: async () => fixture.canonicalHome,
    env: env ?? { DOCKER_HOST: `unix://${fixture.daemon.socketPath}` },
  });
  t.after(() => access.shutdown());
  return access;
}

function hookContext(agents: Readonly<Record<string, AgentState>> = {}): PluginHookContext {
  const refresh = async (agentId: string): Promise<unknown> => {
    const state = agents[agentId] ?? "live";
    if (state === "unreachable") throw new Error("Paseo did not answer");
    if (state === "missing") return null;
    return {
      agent: { id: agentId, archivedAt: state === "archived" ? "2026-12-12T00:00:00Z" : null },
    };
  };
  return {
    signal: new AbortController().signal,
    paseo: {
      agents: { ref: (agentId: string) => ({ refresh: () => refresh(agentId) }) },
      workspaces: { ref: () => ({ refresh: async () => null }) },
    } as unknown as PluginHookContext["paseo"],
  };
}

function openAgent(
  access: DockerAccess,
  agentId = "agent-1",
  context = hookContext(),
): Promise<string | null> {
  return access.openAgent(agentIdFrom(agentId), context);
}

function archiveAgent(
  access: DockerAccess,
  agentId: string,
  context = hookContext(),
): Promise<void> {
  return access.archiveAgent(agentIdFrom(agentId), context);
}

function pingStatus(socketPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method: "GET", path: "/_ping", agent: false }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

function objectIdOf(seed: string): string {
  return createHash("sha256").update(seed).digest("hex");
}

function containerIdOf(agentId: string): ContainerId {
  const id = parseContainerId(objectIdOf(`container-${agentId}`));
  assert.ok(id !== null);
  return id;
}

function networkIdOf(agentId: string): NetworkId {
  const id = parseNetworkId(objectIdOf(`network-${agentId}`));
  assert.ok(id !== null);
  return id;
}

function volumeNameOf(agentId: string): VolumeName {
  const name = parseVolumeName(`volume-of-${agentId}`);
  assert.ok(name !== null);
  return name;
}

function agentFiles(fixture: Fixture): AgentDockerObjectsFiles {
  return agentDockerObjectsFiles(fixture.canonicalHome, {
    warn: (message) => fixture.warnings.push(message),
  });
}

async function loadObjects(fixture: Fixture, agentId: string): Promise<AgentDockerObjects> {
  return agentFiles(fixture).getOrCreate(agentIdFrom(agentId));
}

async function seedDockerObjects(fixture: Fixture, agentId: string): Promise<void> {
  const objects = await loadObjects(fixture, agentId);
  await objects.add({ kind: "container", id: containerIdOf(agentId) });
  await objects.add({ kind: "network", id: networkIdOf(agentId) });
  await objects.add({ kind: "volume", name: volumeNameOf(agentId) });
}

async function savedDockerObjects(
  fixture: Fixture,
  agentId: string,
): Promise<readonly (readonly string[])[]> {
  const objects = await loadObjects(fixture, agentId);
  return [objects.containers(), objects.networks(), objects.volumes()];
}

function removals(fixture: Fixture): string[] {
  return fixture.daemon.received
    .filter((entry) => entry.method === "DELETE")
    .map((entry) => entry.path);
}

test("the Docker daemon proxy socket lies under the Paseo home and outside the agent's workspace", async (t) => {
  const fixture = await createFixture(t);
  const socketPath = await openAgent(createAccess(t, fixture));
  assert.ok(socketPath?.startsWith(join(fixture.canonicalHome, "nono-paseo", "docker") + "/"));
  assert.ok(!socketPath?.startsWith(await realpath(fixture.workspace)));
});

test("reopening an agent reuses its socket and the listening proxy", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const first = await openAgent(access);
  const second = await openAgent(access);
  assert.equal(second, first);
  assert.equal(await pingStatus(second ?? ""), 200);
});

test("a stale socket file at the agent's socket path is replaced", async (t) => {
  const fixture = await createFixture(t);
  const socketPath = dockerDaemonProxySocketPath(fixture.canonicalHome, agentIdFrom("agent-1"));
  await mkdir(join(fixture.canonicalHome, "nono-paseo", "docker"), { recursive: true });
  await writeFile(socketPath, "stale");
  await openAgent(createAccess(t, fixture));
  assert.equal(await pingStatus(socketPath), 200);
});

test("an unavailable Docker daemon opens the agent without a proxy and reports the reason once", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, { DOCKER_HOST: "tcp://127.0.0.1:2375" });
  assert.equal(await openAgent(access, "agent-1"), null);
  assert.equal(await openAgent(access, "agent-2"), null);
  assert.equal(
    fixture.warnings.filter((message) => message.includes("DOCKER_HOST uses tcp://")).length,
    1,
  );
});

test("plugin cleanup closes every proxy and keeps every agent's Docker objects", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await seedDockerObjects(fixture, "agent-1");
  const socketPath = (await openAgent(access)) ?? "";
  await access.shutdown();
  await assert.rejects(pingStatus(socketPath));
  assert.deepEqual(await savedDockerObjects(fixture, "agent-1"), [
    [containerIdOf("agent-1")],
    [networkIdOf("agent-1")],
    [volumeNameOf("agent-1")],
  ]);
  assert.deepEqual(removals(fixture), []);
});

test("archiving an agent stops its proxy and removes its containers, then networks, then volumes", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await seedDockerObjects(fixture, "agent-1");
  const socketPath = (await openAgent(access)) ?? "";
  await archiveAgent(access, "agent-1");
  await assert.rejects(pingStatus(socketPath));
  assert.deepEqual(removals(fixture), [
    `/containers/${containerIdOf("agent-1")}?force=1&v=1`,
    `/networks/${networkIdOf("agent-1")}`,
    `/volumes/${volumeNameOf("agent-1")}`,
  ]);
  assert.deepEqual(await agentFiles(fixture).agentsWithFiles(), []);
});

test("a Docker object the daemon refuses to remove on archive stays saved for the next plugin start", async (t) => {
  const fixture = await createFixture(t);
  fixture.daemon.volumeRemoveStatus = 409;
  await seedDockerObjects(fixture, "agent-1");
  await archiveAgent(createAccess(t, fixture), "agent-1");
  assert.deepEqual(await savedDockerObjects(fixture, "agent-1"), [
    [],
    [],
    [volumeNameOf("agent-1")],
  ]);
  assert.ok(
    fixture.warnings.some((message) => message.includes(`/volumes/${volumeNameOf("agent-1")}`)),
  );
});

test("the plugin-start clean-up removes the Docker objects of archived and missing agents and keeps live ones", async (t) => {
  const fixture = await createFixture(t);
  for (const agentId of ["agent-archived", "agent-missing", "agent-live"])
    await seedDockerObjects(fixture, agentId);
  const access = createAccess(t, fixture);
  const context = hookContext({
    "agent-archived": "archived",
    "agent-missing": "missing",
    "agent-live": "live",
  });
  await openAgent(access, "agent-other", context);
  await access.shutdown();
  assert.deepEqual(
    removals(fixture)
      .filter((path) => path.startsWith("/containers/"))
      .sort(),
    [
      `/containers/${containerIdOf("agent-archived")}?force=1&v=1`,
      `/containers/${containerIdOf("agent-missing")}?force=1&v=1`,
    ],
  );
  assert.deepEqual(await savedDockerObjects(fixture, "agent-live"), [
    [containerIdOf("agent-live")],
    [networkIdOf("agent-live")],
    [volumeNameOf("agent-live")],
  ]);
});

test("an agent Paseo cannot report on keeps its Docker objects during the clean-up", async (t) => {
  const fixture = await createFixture(t);
  await seedDockerObjects(fixture, "agent-1");
  const access = createAccess(t, fixture);
  await openAgent(access, "agent-other", hookContext({ "agent-1": "unreachable" }));
  await access.shutdown();
  assert.deepEqual(removals(fixture), []);
  assert.ok(fixture.warnings.some((message) => message.includes('"agent-1"')));
});
