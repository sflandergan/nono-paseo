import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginHookContext, PluginLaunchWrap } from "@getpaseo/plugin/server";
import { agentIdFrom } from "../../../src/runtime-security/agent-id.ts";
import {
  agentDockerObjectsFiles,
  type AgentDockerObjectsFiles,
} from "../../../src/runtime-security/docker-access/agent-docker-objects-file.ts";
import type { AgentDockerObjects } from "../../../src/runtime-security/docker-access/agent-docker-objects.ts";
import { dockerDaemonProxySocketPath } from "../../../src/runtime-security/docker-access/agent-proxy-registry.ts";
import { agentPathKeyFor } from "../../../src/runtime-security/docker-access/agent-path-key.ts";
import type { AgentLaunchDockerAccess } from "../../../src/runtime-security/docker-access/agent-launch-docker-access.ts";
import {
  createDockerAccess,
  type DockerAccess,
} from "../../../src/runtime-security/docker-access/docker-access.ts";
import { buildxDirectoryFor } from "../../../src/runtime-security/docker-access/docker-builder/buildx-builder-definition.ts";
import { DOCKER_BUILDER_IMAGE } from "../../../src/runtime-security/docker-access/docker-builder/docker-builder-image.ts";
import { dockerBuilderNameFor } from "../../../src/runtime-security/docker-access/docker-builder/docker-builder-name.ts";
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
import { hookDeadlineFrom } from "../../../src/runtime-security/hook-budget.ts";
import {
  type DirectoryPath,
  resolveDirectoryPath,
} from "../../../src/runtime-security/profile-application/directory-path.ts";
import type { DockerDaemonProxy } from "../../../src/runtime-security/docker-access/docker-daemon-proxy/docker-daemon-proxy.ts";
import { dockerWorkspaceVolumeName } from "../../../src/runtime-security/docker-access/docker-workspace-mounts/docker-workspace-volume.ts";
import { startFakeDockerDaemon, type FakeDockerDaemon } from "./fake-docker-daemon.ts";
import { eventually, messageOf, send } from "./docker-daemon-proxy/proxy-test-support.ts";

/** The Docker access lifecycle: proxy sockets, buildx definitions, Docker objects, and idle builders. */

type AgentState = "live" | "archived" | "missing" | "unreachable";

const RECORDING_DOCKER = `#!/bin/sh
PATH=/usr/bin:/bin
if [ "$1" = "info" ]; then
  dir=$(dirname "$0")
  printf '[{"Name":"compose","Path":"%s/docker-compose"},{"Name":"buildx","Path":"%s/docker-buildx"}]' "$dir" "$dir"
  exit 0
fi
printf '%s\\n' "$@" > "$BUILDX_CONFIG/arguments"
printf '%s' "$DOCKER_HOST" > "$BUILDX_CONFIG/docker-host"
`;

async function installDocker(binDirectory: string, script: string): Promise<void> {
  await writeFile(join(binDirectory, "docker"), script, { mode: 0o755 });
}

interface Fixture {
  readonly paseoHome: string;
  readonly canonicalHome: DirectoryPath;
  readonly workspace: string;
  readonly binDirectory: string;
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
  const binDirectory = join(root, "bin");
  await mkdir(binDirectory);
  await installDocker(binDirectory, RECORDING_DOCKER);
  await writeFile(join(binDirectory, "docker-compose"), "#!/bin/sh\n", { mode: 0o755 });
  await writeFile(join(binDirectory, "docker-buildx"), "#!/bin/sh\n", { mode: 0o755 });
  const daemon = await startFakeDockerDaemon(root);
  t.after(() => daemon.close());
  return {
    paseoHome,
    canonicalHome: await resolveDirectoryPath(paseoHome, "Paseo home directory"),
    workspace,
    binDirectory,
    daemon,
    warnings: [],
  };
}

function dockerConfigDirectoryOf(fixture: Fixture): string {
  return join(
    dirname(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))),
    "docker-config",
  );
}

function agentDirectoryOf(fixture: Fixture, agentId: string): string {
  return join(
    fixture.canonicalHome,
    "nono-paseo",
    "docker",
    "agents",
    agentPathKeyFor(agentIdFrom(agentId)),
  );
}

function agentObjectsFileOf(fixture: Fixture, agentId: string): string {
  return join(agentDirectoryOf(fixture, agentId), `${agentPathKeyFor(agentIdFrom(agentId))}.json`);
}

function createAccess(t: TestContext, fixture: Fixture, env?: NodeJS.ProcessEnv): DockerAccess {
  const access = createDockerAccess({
    logger: { warn: (message) => fixture.warnings.push(message) },
    resolvePaseoHome: async () => fixture.canonicalHome,
    env: env ?? { DOCKER_HOST: `unix://${fixture.daemon.socketPath}`, PATH: fixture.binDirectory },
  });
  t.after(() => access.shutdown());
  return access;
}

/** A nono that answers `why` with `status` and reports no denied paths. */
async function installNono(fixture: Fixture, status: string): Promise<PluginLaunchWrap> {
  const nono = join(fixture.binDirectory, "nono");
  await writeFile(
    nono,
    `#!/bin/sh
if [ "$1" = "why" ]; then printf '{"status":"${status}","access":"read+write"}'; else printf '{"filesystem":{"deny":[]}}'; fi
`,
    { mode: 0o755 },
  );
  const workspace = await realpath(fixture.workspace);
  return [nono, "run", "--silent", "--profile", "nolabs-ai/opencode", "--allow", workspace, "--"];
}

async function prepareMounts(
  access: DockerAccess,
  fixture: Fixture,
  status = "allowed",
): Promise<void> {
  const workspaceDirectory = await resolveDirectoryPath(fixture.workspace, "workspace directory");
  const launchWrap = await installNono(fixture, status);
  await access.prepareMounts(agentIdFrom("agent-1"), workspaceDirectory, launchWrap, {
    deadline: hookDeadlineFrom(),
  });
}

async function savedAgentState(fixture: Fixture): Promise<Record<string, unknown>> {
  const key = agentPathKeyFor(agentIdFrom("agent-1"));
  const path = join(fixture.canonicalHome, "nono-paseo", "docker", "agents", `${key}.json`);
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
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

async function openAgent(
  access: DockerAccess,
  agentId = "agent-1",
  context = hookContext(),
): Promise<string | null> {
  return (await openLaunchAccess(access, agentId, context))?.socketPath ?? null;
}

function openLaunchAccess(
  access: DockerAccess,
  agentId = "agent-1",
  context = hookContext(),
  deadline = hookDeadlineFrom(),
): Promise<AgentLaunchDockerAccess | null> {
  return access.openAgent(agentIdFrom(agentId), context, deadline);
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

function inspectContainerStatus(socketPath: string, name: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        method: "GET",
        path: `/containers/${encodeURIComponent(name)}/json`,
        agent: false,
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      },
    );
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

/** Opens an agent and creates one container that mounts its workspace directory. */
async function openWithWorkspaceMount(t: TestContext) {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  await prepareMounts(access, fixture);
  await writeFile(join(fixture.workspace, "kept.txt"), "kept");
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=app", body);
  assert.equal(reply.status, 201, reply.text);
  const volume = dockerWorkspaceVolumeName(agentIdFrom("agent-1"));
  return { fixture, access, volume };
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

test("opening an agent writes its buildx builder definition against the real daemon socket", async (t) => {
  const fixture = await createFixture(t);
  const launchAccess = await openLaunchAccess(createAccess(t, fixture));
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  assert.deepEqual(launchAccess?.buildx, { directory, builderName: "nono-paseo" });
  assert.match(
    await readFile(join(directory, "arguments"), "utf8"),
    new RegExp(`docker-container://${dockerBuilderNameFor(agentIdFrom("agent-1"))}\\n$`),
  );
  assert.equal(
    await readFile(join(directory, "docker-host"), "utf8"),
    `unix://${await realpath(fixture.daemon.socketPath)}`,
  );
});

test("opening an agent that never created a Docker object saves its file before preparing its directories", async (t) => {
  const fixture = await createFixture(t);
  await openAgent(createAccess(t, fixture));
  const agentId = agentIdFrom("agent-1");
  assert.ok((await agentFiles(fixture).agentsWithFiles()).includes(agentId));
  await stat(buildxDirectoryFor(fixture.canonicalHome, agentId));
  await stat(dockerConfigDirectoryOf(fixture));
});

test("opening an agent prepares its Docker client configuration directory with the host's compose and buildx plugin links", async (t) => {
  const fixture = await createFixture(t);
  const launchAccess = await openLaunchAccess(createAccess(t, fixture));
  const directory = dockerConfigDirectoryOf(fixture);
  assert.equal(launchAccess?.dockerClientConfigurationDirectory?.path, directory);
  const realCompose = await realpath(join(fixture.binDirectory, "docker-compose"));
  const realBuildx = await realpath(join(fixture.binDirectory, "docker-buildx"));
  assert.deepEqual(launchAccess?.dockerClientConfigurationDirectory?.dockerCliPluginFiles, [
    realCompose,
    realBuildx,
  ]);
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-compose")), realCompose);
  assert.equal(await readlink(join(directory, "cli-plugins", "docker-buildx")), realBuildx);
});

test("opening an agent starts pulling the Docker builder image in the background", async (t) => {
  const fixture = await createFixture(t);
  await openLaunchAccess(createAccess(t, fixture));
  await eventually(() => fixture.daemon.hasImage(DOCKER_BUILDER_IMAGE), "the image pull");
});

test("a failing docker buildx create opens the agent without a buildx definition and reports why", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(
    fixture.binDirectory,
    "#!/bin/sh\necho 'buildx is not installed' >&2\nexit 1\n",
  );
  const launchAccess = await openLaunchAccess(createAccess(t, fixture));
  assert.equal(launchAccess?.buildx, null);
  assert.ok(launchAccess?.socketPath);
  assert.equal(await pingStatus(launchAccess.socketPath), 200);
  assert.ok(
    fixture.warnings.some(
      (message) =>
        message.includes('buildx builder definition for agent "agent-1"') &&
        message.includes("buildx is not installed"),
    ),
  );
  assert.equal(fixture.daemon.pulls.length, 0);
});

test("an aborted opening opens the agent without a buildx definition", async (t) => {
  const fixture = await createFixture(t);
  await installDocker(fixture.binDirectory, "#!/bin/sh\nPATH=/usr/bin:/bin\nsleep 10\n");
  const controller = new AbortController();
  controller.abort();
  const context = { ...hookContext(), signal: controller.signal };
  const launchAccess = await openLaunchAccess(createAccess(t, fixture), "agent-1", context);
  assert.equal(launchAccess?.buildx, null);
  assert.ok(launchAccess?.socketPath);
  assert.equal(await pingStatus(launchAccess.socketPath), 200);
});

test("opening an agent whose DOCKER_HOST is not a unix socket gives no Docker access", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, { DOCKER_HOST: "tcp://127.0.0.1:2375" });
  assert.equal(await openLaunchAccess(access), null);
});

const SHORT_IDLE_ENV = { NONO_PASEO_DOCKER_BUILDER_IDLE_MS: "60" };

async function seedRunningDockerBuilder(
  fixture: Fixture,
  agentId: string,
  character: string,
): Promise<ContainerId> {
  const id = parseContainerId(character.repeat(64));
  assert.ok(id !== null);
  fixture.daemon.addContainer(`builder-of-${agentId}`, id, {
    image: DOCKER_BUILDER_IMAGE,
    running: true,
    securityOpt: ["seccomp=unconfined", "apparmor=unconfined"],
  });
  const objects = await loadObjects(fixture, agentId);
  await objects.recordDockerBuilder(id);
  return id;
}

function stopRequests(fixture: Fixture): string[] {
  return fixture.daemon.received
    .filter((entry) => entry.method === "POST" && entry.path.endsWith("/stop"))
    .map((entry) => entry.path);
}

test("archiving an agent removes its Docker builder with its other containers and deletes its buildx directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const builderId = await seedRunningDockerBuilder(fixture, "agent-1", "a");
  const launchAccess = await openLaunchAccess(access);
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"));
  assert.ok(launchAccess?.buildx);
  await stat(directory);
  await archiveAgent(access, "agent-1");
  assert.ok(removals(fixture).includes(`/containers/${builderId}?force=1&v=1`));
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("archiving an agent deletes its Docker client configuration directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const launchAccess = await openLaunchAccess(access);
  const directory = launchAccess?.dockerClientConfigurationDirectory?.path;
  assert.ok(directory);
  await stat(directory);
  await archiveAgent(access, "agent-1");
  await assert.rejects(stat(directory), { code: "ENOENT" });
});

test("archiving an agent while its Docker builder is being provisioned removes the builder and its file", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const socketPath = (await openAgent(access)) ?? "";
  fixture.daemon.holdCreates = true;
  const agentId = agentIdFrom("agent-1");
  const builderName = dockerBuilderNameFor(agentId);
  void inspectContainerStatus(socketPath, builderName).catch(() => undefined);
  await eventually(
    () =>
      fixture.daemon.received.some(
        (entry) => entry.method === "POST" && entry.path.includes("/containers/create"),
      ),
    "the Docker builder create",
  );
  const archived = archiveAgent(access, "agent-1");
  // Let a removal that does not wait for provisioning list and delete before the builder exists.
  await new Promise((resolve) => setTimeout(resolve, 50));
  fixture.daemon.releaseCreates();
  await archived;
  assert.equal(fixture.daemon.container(builderName), undefined);
  const objectsFile = join(
    fixture.canonicalHome,
    "nono-paseo",
    "docker",
    "agents",
    `${agentPathKeyFor(agentId)}.json`,
  );
  await assert.rejects(stat(objectsFile), { code: "ENOENT" });
  await assert.rejects(stat(buildxDirectoryFor(fixture.canonicalHome, agentId)), {
    code: "ENOENT",
  });
});

test("archiving an agent that never created a Docker object still deletes its buildx directory", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openLaunchAccess(access);
  await archiveAgent(access, "agent-1");
  await assert.rejects(stat(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1"))), {
    code: "ENOENT",
  });
});

test("archiving an agent keeps its buildx directory while the daemon refuses to remove one of its volumes", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await seedDockerObjects(fixture, "agent-1");
  await openLaunchAccess(access);
  fixture.daemon.volumeRemoveStatus = 409;
  await archiveAgent(access, "agent-1");
  await stat(buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-1")));
});

test("archiving an agent keeps its file when its Docker client configuration directory cannot be removed", async (t) => {
  if (process.getuid?.() === 0) {
    t.skip("root ignores directory permissions");
    return;
  }
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openAgent(access);
  const agentDirectory = agentDirectoryOf(fixture, "agent-1");
  await chmod(agentDirectory, 0o500);
  t.after(() => chmod(agentDirectory, 0o700).catch(() => undefined));
  try {
    await archiveAgent(access, "agent-1");
    assert.deepEqual(await agentFiles(fixture).agentsWithFiles(), [agentIdFrom("agent-1")]);
    assert.ok(
      fixture.warnings.some((message) => message.includes("the next plugin start retries")),
    );
  } finally {
    await chmod(agentDirectory, 0o700);
  }
});

test("the plugin-start clean-up removes the directories an earlier archive could not remove", async (t) => {
  if (process.getuid?.() === 0) {
    t.skip("root ignores directory permissions");
    return;
  }
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openAgent(access);
  const agentId = agentIdFrom("agent-1");
  const agentDirectory = agentDirectoryOf(fixture, "agent-1");
  await chmod(agentDirectory, 0o500);
  try {
    await archiveAgent(access, "agent-1");
    assert.deepEqual(await agentFiles(fixture).agentsWithFiles(), [agentId]);
  } finally {
    await chmod(agentDirectory, 0o700);
  }
  const cleanUpAccess = createAccess(t, fixture);
  await openAgent(cleanUpAccess, "agent-other", hookContext({ "agent-1": "archived" }));
  await cleanUpAccess.shutdown();
  await assert.rejects(stat(buildxDirectoryFor(fixture.canonicalHome, agentId)), {
    code: "ENOENT",
  });
  await assert.rejects(stat(dockerConfigDirectoryOf(fixture)), { code: "ENOENT" });
  await assert.rejects(stat(agentObjectsFileOf(fixture, "agent-1")), { code: "ENOENT" });
});

test("the plugin-start clean-up starts the idle watchdog of a live agent's running Docker builder", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    PATH: fixture.binDirectory,
    ...SHORT_IDLE_ENV,
  });
  const builderId = await seedRunningDockerBuilder(fixture, "agent-live", "a");
  await openAgent(access, "agent-other", hookContext({ "agent-live": "live" }));
  await eventually(
    () => stopRequests(fixture).includes(`/containers/${builderId}/stop`),
    "the idle stop of the live agent's Docker builder",
  );
  assert.equal(fixture.daemon.container(builderId)?.running, false);
});

test("the plugin-start clean-up removes the Docker builder and buildx directory of an archived agent and does not stop it", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture, {
    DOCKER_HOST: `unix://${fixture.daemon.socketPath}`,
    PATH: fixture.binDirectory,
    ...SHORT_IDLE_ENV,
  });
  const builderId = await seedRunningDockerBuilder(fixture, "agent-archived", "b");
  const directory = buildxDirectoryFor(fixture.canonicalHome, agentIdFrom("agent-archived"));
  await mkdir(directory, { recursive: true });
  await openAgent(access, "agent-other", hookContext({ "agent-archived": "archived" }));
  await access.shutdown();
  assert.ok(removals(fixture).includes(`/containers/${builderId}?force=1&v=1`));
  await assert.rejects(stat(directory), { code: "ENOENT" });
  assert.deepEqual(stopRequests(fixture), []);
});

test("preparing an agent's mounts saves its workspace directory identity with its Docker objects", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  await openAgent(access);
  await prepareMounts(access, fixture);
  const state = await savedAgentState(fixture);
  const identity = state["workspaceDirectoryIdentity"] as { realPath: string };
  assert.equal(identity.realPath, await realpath(fixture.workspace));
});

test("an agent whose workspace directory nono does not grant opens with Docker access and its host bind mounts are refused with the reason", async (t) => {
  const fixture = await createFixture(t);
  const access = createAccess(t, fixture);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  await prepareMounts(access, fixture, "denied");
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=app", body);
  assert.equal(reply.status, 403, reply.text);
  assert.match(messageOf(reply), /may not use Docker workspace mounts: nono grants no access/);
});

test("an agent opened again may not mount its workspace directory until nono is asked again", async (t) => {
  const { fixture, access } = await openWithWorkspaceMount(t);
  const socketPath = await openAgent(access);
  assert.ok(socketPath !== null);
  const proxy = { socketPath } as DockerDaemonProxy;
  const workspace = await realpath(fixture.workspace);
  const body = JSON.stringify({ Image: "alpine", HostConfig: { Binds: [`${workspace}:/w`] } });
  const reply = await send({ proxy }, "POST", "/v1.56/containers/create?name=again", body);
  assert.equal(reply.status, 403, reply.text);
  assert.match(messageOf(reply), /permission has not been checked yet/);
});

test("archiving removes the Docker workspace volume after the containers and leaves workspace files", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  await archiveAgent(access, "agent-1");
  // `removals` is this file's existing list of the daemon's DELETE paths.
  const removed = removals(fixture).map((path) => path.split("?")[0]!);
  assert.equal(removed.at(-1), `/volumes/${volume}`);
  assert.equal(removed.filter((path) => path.startsWith("/containers/")).length, 1);
  assert.equal(fixture.daemon.volume(volume), undefined);
  assert.equal(await readFile(join(fixture.workspace, "kept.txt"), "utf8"), "kept");
  await assert.rejects(savedAgentState(fixture));
});

test("archiving removes the Docker workspace volume when the workspace directory no longer exists", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  await rm(fixture.workspace, { recursive: true });
  await archiveAgent(access, "agent-1");
  assert.equal(fixture.daemon.volume(volume), undefined);
  await assert.rejects(savedAgentState(fixture));
});

test("a Docker workspace volume the daemon refuses to remove keeps the agent's file for the next plugin start", async (t) => {
  const { fixture, access, volume } = await openWithWorkspaceMount(t);
  fixture.daemon.volumeRemoveStatus = 409;
  await archiveAgent(access, "agent-1");
  const state = await savedAgentState(fixture);
  assert.equal((state["dockerWorkspaceVolume"] as { name: string }).name, volume);
});
