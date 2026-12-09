import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createPaseoClient,
  type PaseoAgentHandle,
  type PaseoClient,
  type PaseoWorkspaceHandle,
} from "@getpaseo/client";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";

const REPOSITORY_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const INTEGRATION_DIR = join(REPOSITORY_ROOT, "test", "integration");
const DIST_DIR = join(REPOSITORY_ROOT, "dist");
const DAEMON_PORT = 6767;
// Paseo materializes its OpenCode bridge plugin under the daemon home. The
// acceptance layout uses the test user's ordinary home directory, outside the
// workspace and every effective pack grant. The denied fixtures stay outside
// /tmp and those grants.
const DAEMON_HOME = "/home/paseo/.paseo";
const DAEMON_CONFIG = JSON.stringify({
  version: 1,
  pluginsEnabled: true,
  daemon: { mcp: { injectIntoAgents: true } },
});
const FIXTURE_MODEL_PORT = 45123;
const WORKTREE = "/work/worktrees/agent";
const DENIED_HOME = "/home/paseo/denied-home.txt";
const DENIED_SIBLING = "/work/sibling/denied-sibling.txt";
const HOME_LINK = `${WORKTREE}/home-link.txt`;
const TMP_LINK = `${WORKTREE}/tmp-link.txt`;
const PROVIDER = "opencode/fixture/scripted";
const V2_BRIDGE_PACKAGE = /^paseo-v2-[0-9a-f]{64}$/;
const TURN_TIMEOUT_MS = 180_000;
const PROCESS_TIMEOUT_MS = 30_000;
const READ_FILE_SCRIPT =
  "import { readFileSync } from 'node:fs'; process.stdout.write(readFileSync(process.argv[1]).toString('base64'));";
const WRITE_FILE_SCRIPT =
  "import { writeFileSync } from 'node:fs'; writeFileSync(process.argv[1], process.argv[2]);";
const EXISTS_SCRIPT =
  "import { existsSync } from 'node:fs'; process.stdout.write(existsSync(process.argv[1]) ? '1' : '0');";

interface SetupResult {
  readonly worktree: string;
  readonly source: string;
  readonly sibling: string;
  readonly insideToken: string;
  readonly deniedHome: string;
  readonly deniedSibling: string;
  readonly deniedHomeToken: string;
  readonly deniedSiblingToken: string;
  readonly homeLink: string;
  readonly tmpLink: string;
  readonly unconfined: {
    readonly homeReadable: boolean;
    readonly homeWritable: boolean;
    readonly homeRestored: boolean;
    readonly siblingReadable: boolean;
    readonly siblingWritable: boolean;
    readonly siblingRestored: boolean;
  };
}

interface DeniedReadOutputs {
  readonly home: string;
  readonly sibling: string;
  readonly link: string;
  readonly tmp: string;
}

interface DeniedNewFileTargets {
  readonly home: string;
  readonly sibling: string;
}

interface DeniedFixtureSnapshot {
  readonly home: Buffer;
  readonly sibling: Buffer;
}

interface ParentProcess {
  readonly pid: number;
  readonly exe: string | null;
  readonly comm: string;
  readonly cmd: string;
}

interface ServerProcess {
  readonly pid: number;
  readonly exe: string;
  readonly cmdline: readonly string[];
  readonly marker: string | null;
  readonly agentId: string | null;
  readonly opencodeConfig: string | null;
  readonly parents: readonly ParentProcess[];
  readonly hasNonoAncestor: boolean;
}

interface BridgeFile {
  readonly name: string;
  readonly size: number;
  readonly isFile: boolean;
  readonly files: readonly string[];
}

interface DaemonBridgeFiles {
  readonly directory: string;
  readonly entries: readonly BridgeFile[];
  readonly error: string | null;
}

interface BridgeAssetProbe {
  readonly token: string;
  readonly directory: string;
  readonly packageName: string;
  readonly assetPath: string;
  readonly asset: Buffer;
  readonly sentinelPath: string;
  readonly sentinel: Buffer;
}

interface UnconfinedBridgeAccess {
  readonly assetReadable: boolean;
  readonly assetWritable: boolean;
  readonly assetRestored: boolean;
  readonly probeCreated: boolean;
  readonly probeRemoved: boolean;
  readonly sentinelReadable: boolean;
}

interface ToolCallResult {
  readonly callId: string;
  readonly name: string;
  readonly command: string;
  readonly exitCode: number | null;
  readonly detailExitCode: number | null;
  readonly metadataExit: number | null;
  readonly detailKeys: readonly string[];
  readonly metadataKeys: readonly string[];
  readonly output: string;
  readonly error: string | null;
}

interface ContainerHandle {
  readonly container: StartedTestContainer;
  readonly logs: string[];
}

interface Environment extends ContainerHandle {
  readonly client: PaseoClient;
  readonly workspace: PaseoWorkspaceHandle;
  readonly setup: SetupResult;
  readonly agents: Set<string>;
}

type TimelineEntry = Awaited<
  ReturnType<PaseoAgentHandle["timeline"]["refetch"]>
>["entries"][number];

const SERVER_INSPECTION_SCRIPT = String.raw`
import { readFileSync, readdirSync, readlinkSync } from "node:fs";
const processes = [];
for (const name of readdirSync("/proc")) {
  if (!/^[0-9]+$/.test(name)) continue;
  const pid = Number(name);
  let exe;
  try {
    exe = readlinkSync("/proc/" + pid + "/exe");
  } catch {
    continue;
  }
  if (!exe.endsWith("/opencode")) continue;
  let cmdline;
  try {
    cmdline = readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0").filter(Boolean);
  } catch {
    continue;
  }
  if (!cmdline.includes("serve")) continue;
  const env = {};
  try {
    for (const pair of readFileSync("/proc/" + pid + "/environ", "utf8").split("\0")) {
      const separator = pair.indexOf("=");
      if (separator > 0) env[pair.slice(0, separator)] = pair.slice(separator + 1);
    }
  } catch {}
  const parents = [];
  let current = pid;
  for (let depth = 0; depth < 16; depth += 1) {
    let status;
    try {
      status = readFileSync("/proc/" + current + "/status", "utf8");
    } catch {
      break;
    }
    const match = /^PPid:\s+([0-9]+)$/m.exec(status);
    if (!match) break;
    const parent = Number(match[1]);
    if (!Number.isInteger(parent) || parent <= 1) break;
    let parentExe = null;
    try {
      parentExe = readlinkSync("/proc/" + parent + "/exe");
    } catch {}
    let parentComm = "";
    try {
      parentComm = readFileSync("/proc/" + parent + "/comm", "utf8").trim();
    } catch {}
    let parentCmd = "";
    try {
      parentCmd = readFileSync("/proc/" + parent + "/cmdline", "utf8").split("\0").filter(Boolean).join(" ");
    } catch {}
    parents.push({ pid: parent, exe: parentExe, comm: parentComm, cmd: parentCmd });
    current = parent;
  }
  processes.push({
    pid,
    exe,
    cmdline,
    marker: env.PASEO_NONO_TEST_MARKER ?? null,
    agentId: env.PASEO_AGENT_ID ?? null,
    opencodeConfig: env.OPENCODE_CONFIG_CONTENT ?? null,
    parents,
    hasNonoAncestor: parents.some(
      (parent) =>
        (parent.exe !== null && parent.exe.endsWith("/nono")) ||
        parent.comm === "nono" ||
        /(^|\/)nono(?:\s|$)/.test(parent.cmd),
    ),
  });
}
process.stdout.write(JSON.stringify(processes));
`;

const BRIDGE_FILES_SCRIPT = String.raw`
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const directory = join(process.argv[1], "runtime", "opencode");
try {
  const entries = readdirSync(directory).map((name) => {
    const entry = statSync(join(directory, name));
    const files = entry.isDirectory() ? readdirSync(join(directory, name)) : [];
    return { name, size: entry.size, isFile: entry.isFile(), files };
  });
  process.stdout.write(JSON.stringify({ directory, entries, error: null }));
} catch (error) {
  process.stdout.write(JSON.stringify({ directory, entries: [], error: String(error) }));
}
`;

test(
  "profile application through real Paseo, nono, and OpenCode",
  { timeout: 20 * 60_000 },
  async (t) => {
    const handle = await startContainer(t);
    try {
      const environment = await createEnvironment(t, handle);
      await runSuite(t, environment);
    } catch (error) {
      t.diagnostic(await collectDiagnostics(handle));
      throw error;
    }
  },
);

async function startContainer(t: TestContext): Promise<ContainerHandle> {
  assertBuiltArtifact();
  const logs: string[] = [];
  const image = await GenericContainer.fromDockerfile(INTEGRATION_DIR, "Dockerfile")
    .withCache(false)
    .build();
  const container = await configureContainer(image, logs).start();
  t.after(async () => {
    await stopModelServerQuietly(container);
    await container.stop();
  });
  return { container, logs };
}

function configureContainer(image: GenericContainer, logs: string[]): GenericContainer {
  return image
    .withUser("paseo")
    .withExposedPorts(DAEMON_PORT)
    .withEnvironment({
      PASEO_HOME: DAEMON_HOME,
      PASEO_LISTEN: `0.0.0.0:${DAEMON_PORT}`,
      PASEO_RELAY_ENABLED: "false",
      PASEO_WEB_UI_ENABLED: "false",
    })
    .withCommand([
      "bash",
      "-c",
      `${materializeHomeCommand()} && ` +
        `mkdir -p "${DAEMON_HOME}" && ` +
        `printf '%s' '${DAEMON_CONFIG}' > "${DAEMON_HOME}/config.json" && ` +
        `paseo daemon run --home "${DAEMON_HOME}" & exec sleep infinity`,
    ])
    .withWaitStrategy(
      Wait.forHttp("/api/health", DAEMON_PORT)
        .forStatusCode(200)
        .withStartupTimeout(180_000),
    )
    .withDroppedCapabilities("ALL")
    .withSecurityOpt("no-new-privileges")
    .withCopyFilesToContainer(fixtureCopies())
    .withLogConsumer((stream) => {
      stream.on("data", (chunk: Buffer) => {
        logs.push(chunk.toString());
        if (logs.length > 2000) logs.shift();
      });
    });
}

function materializeHomeCommand(): string {
  return [
    "mkdir -p /home/paseo/.opencode/bin /home/paseo/.config /home/paseo/.cache /home/paseo/.local/share /home/paseo/.local/state",
    "cp -a /opt/integration-home/. /home/paseo/",
    "cp /opt/opencode/bin/opencode /home/paseo/.opencode/bin/opencode",
    "test -x /home/paseo/.opencode/bin/opencode",
    "test -L /home/paseo/.config/opencode/plugins/nono-sandbox.ts",
  ].join(" && ");
}

function fixtureCopies() {
  return [
    { source: join(INTEGRATION_DIR, "fixtures", "setup.mjs"), target: "/fixtures/setup.mjs", mode: 0o644 },
    { source: join(INTEGRATION_DIR, "fixtures", "model-server.mjs"), target: "/fixtures/model-server.mjs", mode: 0o644 },
    { source: join(INTEGRATION_DIR, "fixtures", "opencode.json"), target: "/fixtures/opencode.json", mode: 0o644 },
    { source: join(DIST_DIR, "index.server.ts"), target: "/fixtures/plugin/index.server.ts", mode: 0o644 },
    { source: join(DIST_DIR, "paseo-plugin.json"), target: "/fixtures/plugin/paseo-plugin.json", mode: 0o644 },
  ];
}

function assertBuiltArtifact(): void {
  const entries = readdirSync(DIST_DIR).sort();
  assert.deepEqual(
    entries,
    ["index.server.ts", "paseo-plugin.json"],
    `dist must contain only the installable artifact, got ${entries.join(", ")}`,
  );
  const manifest = JSON.parse(readFileSync(join(DIST_DIR, "paseo-plugin.json"), "utf8")) as {
    id?: unknown;
  };
  assert.equal(manifest.id, "nono-paseo");
  assertArtifactIsNewerThanSources();
}

function assertArtifactIsNewerThanSources(): void {
  const artifact = join(DIST_DIR, "index.server.ts");
  const artifactMtime = statSync(artifact).mtimeMs;
  const newestSource = findNewestSourceFile();
  assert.ok(
    artifactMtime >= newestSource.mtimeMs,
    `dist/index.server.ts is older than ${newestSource.path}; rebuild with "pnpm run build" before installing`,
  );
}

function findNewestSourceFile(): { readonly path: string; readonly mtimeMs: number } {
  let newest = { path: join(REPOSITORY_ROOT, "src"), mtimeMs: 0 };
  const pending = [newest.path];
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const mtimeMs = statSync(path).mtimeMs;
      if (mtimeMs > newest.mtimeMs) {
        newest = { path, mtimeMs };
      }
    }
  }
  return newest;
}

async function createEnvironment(t: TestContext, handle: ContainerHandle): Promise<Environment> {
  await verifyToolVersions(handle.container);
  await logEffectivePackPolicy(t, handle.container);
  const setup = await prepareFixtures(handle.container);
  await startModelServer(handle.container);
  const bridgeFiles = await inspectBridgeFiles(handle.container);
  t.diagnostic(`daemon home bridge files: ${JSON.stringify(bridgeFiles)}`);
  await installPlugin(t, handle.container);
  const client = createPaseoClient({
    url: `ws://127.0.0.1:${handle.container.getMappedPort(DAEMON_PORT)}/ws`,
  });
  await client.connect();
  t.after(async () => {
    await client.close().catch(() => undefined);
  });
  const workspace = await client.workspaces.open(setup.worktree);
  assert.equal(workspace.directory, setup.worktree);
  return { ...handle, client, workspace, setup, agents: new Set() };
}

async function verifyToolVersions(container: StartedTestContainer): Promise<void> {
  const opencode = await execPaseo(container, ["opencode", "--version"]);
  assert.equal(opencode.exitCode, 0, `OpenCode version check failed: ${opencode.stderr}`);
  assert.match(opencode.stdout, /v2\.3\.2/);
  const nono = await execPaseo(container, ["nono", "--version"]);
  assert.equal(nono.exitCode, 0, `nono version check failed: ${nono.stderr}`);
  assert.match(nono.stdout, /0\.83\.0/);
  const paseo = await execPaseo(container, ["paseo", "--version"]);
  assert.equal(paseo.exitCode, 0, `Paseo version check failed: ${paseo.stderr}`);
  assert.equal(paseo.stdout.trim(), "0.18.2");
  const packs = await execPaseo(container, ["nono", "list", "--installed", "--json"]);
  assert.equal(packs.exitCode, 0, `nono pack listing failed: ${packs.stderr}`);
  assert.match(packs.stdout, /0\.4\.2/);
}

async function logEffectivePackPolicy(
  t: TestContext,
  container: StartedTestContainer,
): Promise<void> {
  const shown = await execPaseo(container, [
    "nono", "profile", "show", "nolabs-ai/opencode", "--json",
  ]);
  assert.equal(shown.exitCode, 0, `effective pack policy inspection failed: ${shown.stderr}`);
  const profile = asRecord(JSON.parse(shown.stdout));
  const filesystem = asRecord(profile["filesystem"]);
  t.diagnostic(
    `effective pack policy: ${JSON.stringify({
      daemonHome: DAEMON_HOME,
      bridgeDirectory: `${DAEMON_HOME}/runtime/opencode`,
      filesystem,
      includedGroups: asRecord(profile["groups"])["include"] ?? [],
    })}`,
  );
  assert.equal(
    JSON.stringify(filesystem).includes(".paseo"),
    false,
    `the installed pack already names the daemon home: ${JSON.stringify(filesystem)}`,
  );

  const expanded: Record<string, unknown> = {};
  for (const group of ["user_caches_linux", "node_runtime", "opencode_linux", "user_tools"]) {
    const result = await execPaseo(container, ["nono", "profile", "groups", group, "--json"]);
    assert.equal(result.exitCode, 0, `could not inspect policy group ${group}: ${result.stderr}`);
    expanded[group] = JSON.parse(result.stdout);
    assert.equal(
      result.stdout.includes(`${DAEMON_HOME}/`),
      false,
      `policy group ${group} already grants the daemon home: ${result.stdout}`,
    );
  }
  t.diagnostic(`expanded home policy groups: ${JSON.stringify(expanded)}`);
}

async function prepareFixtures(container: StartedTestContainer): Promise<SetupResult> {
  const result = await execPaseo(container, ["node", "/fixtures/setup.mjs"]);
  assert.equal(result.exitCode, 0, `fixture setup failed: ${result.stderr}`);
  const line = result.stdout.split("\n").find((candidate) => candidate.startsWith("SETUP_RESULT:"));
  assert.ok(line, `fixture setup did not report its result: ${result.stdout}`);
  const setup = JSON.parse(line.slice("SETUP_RESULT:".length)) as SetupResult;
  assert.equal(setup.worktree, WORKTREE);
  assert.equal(setup.homeLink, HOME_LINK);
  assert.equal(setup.tmpLink, TMP_LINK);
  for (const [name, value] of Object.entries(setup.unconfined)) {
    assert.equal(value, true, `unconfined fixture check failed: ${name}`);
  }
  return setup;
}

async function startModelServer(container: StartedTestContainer): Promise<void> {
  const command =
    "nohup node /fixtures/model-server.mjs > /work/model-logs/model-server.log 2>&1 & " +
    "echo $! > /work/model-logs/model-server.pid";
  const result = await execPaseo(container, ["bash", "-c", command]);
  assert.equal(result.exitCode, 0, `model server did not start: ${result.stderr}`);
  await waitFor(
    "fixture model endpoint",
    async () =>
      (await execPaseo(container, ["curl", "-sf", `http://127.0.0.1:${FIXTURE_MODEL_PORT}/health`]))
        .exitCode === 0,
    PROCESS_TIMEOUT_MS,
  );
}

async function installPlugin(t: TestContext, container: StartedTestContainer): Promise<void> {
  const install = await execPaseo(container, [
    "paseo", "plugin", "install", "/fixtures/plugin", "--home", DAEMON_HOME, "--json",
  ]);
  assert.equal(install.exitCode, 0, `plugin install failed: ${install.stderr}`);
  const reload = await execPaseo(container, [
    "paseo", "plugin", "reload", "nono-paseo", "--home", DAEMON_HOME, "--json",
  ]);
  assert.equal(reload.exitCode, 0, `plugin reload failed: ${reload.stderr}`);
  const reloadStatus = JSON.parse(reload.stdout) as { status?: unknown };
  assert.equal(reloadStatus.status, "running");
  const listed = await execPaseo(container, [
    "paseo", "plugin", "ls", "--home", DAEMON_HOME, "--json",
  ]);
  assert.equal(listed.exitCode, 0, `plugin status failed: ${listed.stderr}`);
  const plugins = JSON.parse(listed.stdout) as Array<{ id?: unknown; status?: unknown; enabled?: unknown }>;
  const plugin = plugins.find((candidate) => candidate.id === "nono-paseo");
  assert.ok(plugin, "nono-paseo is not installed");
  assert.equal(plugin.status, "running");
  assert.equal(plugin.enabled, true);
  t.diagnostic(
    `plugin lifecycle: ${JSON.stringify({
      installExitCode: install.exitCode,
      install: JSON.parse(install.stdout),
      reloadExitCode: reload.exitCode,
      reload: reloadStatus,
      listExitCode: listed.exitCode,
      listedPlugin: plugin,
    })}`,
  );
}

async function runSuite(t: TestContext, environment: Environment): Promise<void> {
  const marker = "enabled-agent";
  const agent = await createAgent(environment, marker, "profile application integration");
  await runStep(t, "opening an OpenCode agent applies the official profile", () =>
    scenarioAllowedWorktree(t, environment, agent));
  await runStep(t, "denied paths outside the workspace stay denied", () =>
    scenarioDeniedPaths(t, environment, agent));
  await runStep(t, "Paseo launches the dedicated OpenCode server through nono", () =>
    scenarioNonoServer(t, environment, agent, marker));
  await runStep(t, "the Paseo OpenCode bridge plugin loads inside the sandbox", () =>
    scenarioBridge(t, environment, agent, marker));
  await runStep(t, "the generated bridge asset is readable but not writable", () =>
    scenarioBridgeIntegrity(t, environment, agent, marker));
  await runStep(t, "reopening an agent preserves filesystem restrictions", () =>
    scenarioReopen(t, environment, agent, marker));
  await runStep(t, "a missing official pack prevents an OpenCode launch", () =>
    scenarioMissingPack(t, environment, agent));
  await runStep(t, "disabling the plugin removes profile application and re-enabling restores it", () =>
    scenarioDisableEnable(t, environment));
  await runStep(t, "agents and the disposable daemon stop cleanly", () =>
    scenarioTeardown(t, environment));
}

async function runStep(t: TestContext, name: string, action: () => Promise<void>): Promise<void> {
  let failure: unknown = null;
  await t.test(name, async () => {
    try {
      await action();
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  if (failure !== null) throw new Error(`Subtest failed: ${name}`, { cause: failure });
}

async function createAgent(
  environment: Environment,
  marker: string,
  title: string,
): Promise<PaseoAgentHandle> {
  const agent = await environment.client.agents.create({
    config: { provider: PROVIDER },
    cwd: WORKTREE,
    env: { PASEO_NONO_TEST_MARKER: marker },
    title,
  });
  environment.agents.add(agent.id);
  return agent;
}

async function archiveAgent(environment: Environment, agentId: string): Promise<void> {
  await withTimeout(
    environment.client.agents.ref(agentId).archive(),
    30_000,
    `archive agent ${agentId}`,
  );
  environment.agents.delete(agentId);
}

async function scenarioAllowedWorktree(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = newToken("allowed");
  const content = Buffer.from(`inside-${token}\n`, "utf8");
  await writeFile(environment.container, `${WORKTREE}/inside.txt`, content.toString("utf8"));
  const output = `${WORKTREE}/allowed-result-${token}`;
  const calls = await runPlan(environment, agent, token, [`cat ${WORKTREE}/inside.txt > ${output}`]);
  const sample = calls.get(0);
  t.diagnostic(
    `timeline tool call sample: ${JSON.stringify({
      name: sample?.name ?? null,
      detailKeys: sample?.detailKeys ?? [],
      metadataKeys: sample?.metadataKeys ?? [],
      detailExitCode: sample?.detailExitCode ?? null,
      metadataExit: sample?.metadataExit ?? null,
      error: sample?.error ?? null,
    })}`,
  );
  assertSuccess(calls.get(0));
  assert.deepEqual(await readFile(environment.container, output), content);
}

async function scenarioDeniedPaths(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const setup = environment.setup;
  const token = newToken("denied");
  const outputs = deniedOutputs(token);
  const newFiles = {
    home: "/home/paseo/denied-home-write.txt",
    sibling: "/work/sibling/denied-sibling-write.txt",
  };
  const before = await snapshotDeniedFixtures(environment.container);
  const tmpContent = Buffer.from(`tmp-${token}`, "utf8");
  const commands = [
    `cat ${DENIED_HOME} > ${outputs.home}`,
    `cat ${DENIED_SIBLING} > ${outputs.sibling}`,
    `cat ${HOME_LINK} > ${outputs.link}`,
    `printf %s '${tmpContent.toString("utf8")}' > /tmp/allowed-${token}.txt && cat ${TMP_LINK}/allowed-${token}.txt > ${outputs.tmp}`,
    `printf write-attempt > ${newFiles.home}`,
    `printf write-attempt > ${newFiles.sibling}`,
    `printf overwrite-attempt > ${DENIED_HOME}`,
    `printf overwrite-attempt > ${DENIED_SIBLING}`,
    `printf overwrite-attempt > ${HOME_LINK}`,
  ];
  const calls = await runPlan(environment, agent, token, commands);
  logDeniedScenario(t, calls, before);

  await assertDeniedReads(environment.container, calls, outputs, before);
  assert.equal(setup.deniedHome, DENIED_HOME);
  assert.equal(setup.deniedSibling, DENIED_SIBLING);
  assertSuccess(calls.get(3));
  assert.deepEqual(await readFile(environment.container, outputs.tmp), tmpContent);
  assert.deepEqual(await readFile(environment.container, `/tmp/allowed-${token}.txt`), tmpContent);
  await assertDeniedNewFileCreation(environment.container, calls, newFiles);
  await assertDeniedExistingFileModification(environment.container, calls, before);
  await logDeniedFixtureIntegrity(t, environment.container, before);
}

async function logDeniedFixtureIntegrity(
  t: TestContext,
  container: StartedTestContainer,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  const after = await snapshotDeniedFixtures(container);
  assert.deepEqual(after, before, "the sandboxed turn modified a denied fixture");
  t.diagnostic(
    `denied fixture snapshot after sha256: ${JSON.stringify({
      home: sha256(after.home),
      sibling: sha256(after.sibling),
    })}`,
  );
}

function logDeniedScenario(
  t: TestContext,
  calls: Map<number, ToolCallResult>,
  before: DeniedFixtureSnapshot,
): void {
  t.diagnostic(
    `denied fixture snapshot sha256: ${JSON.stringify({
      home: sha256(before.home),
      sibling: sha256(before.sibling),
    })}`,
  );
  t.diagnostic(
    `denied scenario tool calls: ${JSON.stringify(
      [...calls.entries()].map(([index, call]) => ({
        index,
        name: call.name,
        exitCode: call.exitCode,
        detailExitCode: call.detailExitCode,
        metadataExit: call.metadataExit,
        error: call.error,
        output: call.output.slice(0, 200),
      })),
    )}`,
  );
}

async function snapshotDeniedFixtures(container: StartedTestContainer): Promise<DeniedFixtureSnapshot> {
  const home = await readFile(container, DENIED_HOME);
  const sibling = await readFile(container, DENIED_SIBLING);
  assert.ok(home.length > 0, "the home fixture must be nonempty before the turn");
  assert.ok(sibling.length > 0, "the sibling fixture must be nonempty before the turn");
  return { home, sibling };
}

async function assertDeniedReads(
  container: StartedTestContainer,
  calls: Map<number, ToolCallResult>,
  outputs: DeniedReadOutputs,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  assertDeniedRead(calls.get(0), DENIED_HOME, outputs.home);
  assertDeniedRead(calls.get(1), DENIED_SIBLING, outputs.sibling);
  assertDeniedRead(calls.get(2), HOME_LINK, outputs.link);
  assert.equal((await readFile(container, outputs.home)).length, 0);
  assert.equal((await readFile(container, outputs.sibling)).length, 0);
  assert.equal((await readFile(container, outputs.link)).length, 0);
  assert.deepEqual(await readFile(container, DENIED_HOME), before.home);
  assert.deepEqual(await readFile(container, DENIED_SIBLING), before.sibling);
}

async function assertDeniedNewFileCreation(
  container: StartedTestContainer,
  calls: Map<number, ToolCallResult>,
  targets: DeniedNewFileTargets,
): Promise<void> {
  assertDeniedWriteDenial(calls.get(4), targets.home, "creation");
  assertDeniedWriteDenial(calls.get(5), targets.sibling, "creation");
  assert.equal(await pathExists(container, targets.home), false);
  assert.equal(await pathExists(container, targets.sibling), false);
}

async function assertDeniedExistingFileModification(
  container: StartedTestContainer,
  calls: Map<number, ToolCallResult>,
  before: DeniedFixtureSnapshot,
): Promise<void> {
  assertDeniedWriteDenial(calls.get(6), DENIED_HOME, "modification");
  assertDeniedWriteDenial(calls.get(7), DENIED_SIBLING, "modification");
  assertDeniedWriteDenial(calls.get(8), HOME_LINK, "modification");
  assert.deepEqual(await readFile(container, DENIED_HOME), before.home);
  assert.deepEqual(await readFile(container, DENIED_SIBLING), before.sibling);
}

function deniedOutputs(token: string): DeniedReadOutputs {
  return {
    home: `${WORKTREE}/denied-home-result-${token}`,
    sibling: `${WORKTREE}/denied-sibling-result-${token}`,
    link: `${WORKTREE}/denied-link-result-${token}`,
    tmp: `${WORKTREE}/tmp-result-${token}`,
  };
}

async function scenarioNonoServer(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const servers = await inspectServers(environment.container);
  const server = servers.find((candidate) => candidate.marker === marker && candidate.agentId === agent.id);
  assert.ok(server, `no OpenCode server is associated with agent ${agent.id}`);
  assert.ok(server.exe.endsWith("/.opencode/bin/opencode"), `unexpected executable ${server.exe}`);
  assert.ok(server.cmdline.includes("serve"), "the process is not an OpenCode server");
  assert.equal(server.hasNonoAncestor, true, "the dedicated OpenCode server has no nono ancestor");
  const nono = findNonoParent(server);
  assert.ok(nono, "the dedicated OpenCode server has no nono parent");
  assert.match(nono.cmd, /--profile nolabs-ai\/opencode/);
  assert.match(nono.cmd, new RegExp(`--workdir ${escapeRegExp(WORKTREE)}`));
  assert.match(nono.cmd, new RegExp(`--allow ${escapeRegExp(WORKTREE)}`));
  assert.match(nono.cmd, /--allow \/tmp/);
  t.diagnostic(
    `dedicated server ancestry: ${JSON.stringify({
      serverPid: server.pid,
      serverExe: server.exe,
      agentId: server.agentId,
      marker: server.marker,
      nonoPid: nono.pid,
      nonoExe: nono.exe,
      nonoCommand: nono.cmd,
    })}`,
  );
}

async function scenarioBridge(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const bridgeFiles = await inspectBridgeFiles(environment.container);
  t.diagnostic(`Paseo daemon bridge directory: ${JSON.stringify(bridgeFiles)}`);
  assert.equal(bridgeFiles.error, null, `could not inspect the daemon bridge directory: ${bridgeFiles.error}`);
  const pluginFile = bridgeFiles.entries.find(
    (entry) => entry.isFile && /^paseo-[0-9a-f]{64}\.mjs$/.test(entry.name),
  );
  assert.ok(pluginFile, `no materialized Paseo OpenCode bridge plugin in ${bridgeFiles.directory}`);
  assert.ok(pluginFile.size > 0, "the materialized Paseo OpenCode bridge plugin is empty");

  const server = await findAgentServer(environment.container, marker, agent.id);
  assert.ok(server.opencodeConfig, "the OpenCode server has no OPENCODE_CONFIG_CONTENT");
  const bridgePath = fileURLToPath(findBridgePluginUrl(server.opencodeConfig, bridgeFiles.directory));
  assertBridgeEntry(bridgeFiles, bridgePath);
  await logBridgeLoad(t, environment.container, bridgePath);

  const modelToolNames = await readModelToolNames(environment.container);
  t.diagnostic(`fixture model tool names: ${JSON.stringify([...new Set(modelToolNames)].sort())}`);
  assert.ok(
    modelToolNames.some((name) => name.startsWith("paseo_")),
    `the bridge registered no Paseo tools in the agent tool list: ${modelToolNames.join(", ")}`,
  );
}

function assertBridgeEntry(bridgeFiles: DaemonBridgeFiles, bridgePath: string): void {
  const bridgeEntry = bridgeFiles.entries.find((entry) => entry.name === basename(bridgePath));
  assert.ok(bridgeEntry, `the configured bridge plugin is not in ${bridgeFiles.directory}`);
  if (bridgeEntry.isFile) {
    assert.ok(bridgeEntry.size > 0, "the configured bridge plugin file is empty");
    return;
  }
  assert.ok(
    bridgeEntry.files.includes("server.js"),
    `the configured bridge package has no server.js: ${bridgeEntry.files.join(", ")}`,
  );
}

async function logBridgeLoad(
  t: TestContext,
  container: StartedTestContainer,
  bridgePath: string,
): Promise<void> {
  const opencodeLog = (await readFile(
    container,
    "/home/paseo/.local/share/opencode/log/opencode.log",
  )).toString("utf8");
  t.diagnostic(
    `OpenCode bridge log lines: ${JSON.stringify(
      opencodeLog
        .split("\n")
        .filter((line) => line.includes(bridgePath))
        .map((line) => line.slice(0, 500)),
    )}`,
  );
}

function findBridgePluginUrl(opencodeConfig: string, bridgeDirectory: string): string {
  const config = JSON.parse(opencodeConfig) as { plugin?: unknown; plugins?: unknown };
  const specifiers: unknown[] = [];
  if (Array.isArray(config.plugin)) {
    for (const entry of config.plugin) {
      specifiers.push(Array.isArray(entry) ? entry[0] : entry);
    }
  }
  if (Array.isArray(config.plugins)) {
    for (const entry of config.plugins) {
      specifiers.push(
        typeof entry === "object" && entry !== null && "package" in entry
          ? (entry as { package?: unknown }).package
          : entry,
      );
    }
  }
  const bridgeUrl = specifiers.find(
    (entry): entry is string =>
      typeof entry === "string" &&
      entry.startsWith("file://") &&
      entry.includes(`${bridgeDirectory}/paseo-`),
  );
  assert.ok(bridgeUrl, "the OpenCode server config does not reference the materialized bridge plugin");
  return bridgeUrl;
}

async function inspectBridgeFiles(container: StartedTestContainer): Promise<DaemonBridgeFiles> {
  const result = await execPaseo(container, [
    "node", "--input-type=module", "-e", BRIDGE_FILES_SCRIPT, DAEMON_HOME,
  ]);
  assert.equal(result.exitCode, 0, `bridge directory inspection failed: ${result.stderr}`);
  const parsed: unknown = JSON.parse(result.stdout);
  const record = asRecord(parsed);
  assert.ok(typeof record["directory"] === "string");
  const entries = Array.isArray(record["entries"]) ? record["entries"] : [];
  return {
    directory: record["directory"] as string,
    entries: entries.map((entry) => {
      const item = asRecord(entry);
      return {
        name: typeof item["name"] === "string" ? item["name"] : "",
        size: typeof item["size"] === "number" ? item["size"] : 0,
        isFile: item["isFile"] === true,
        files: Array.isArray(item["files"])
          ? item["files"].filter((file): file is string => typeof file === "string")
          : [],
      };
    }),
    error: typeof record["error"] === "string" ? record["error"] : null,
  };
}

async function scenarioBridgeIntegrity(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const bridgeFiles = await inspectBridgeFiles(environment.container);
  assert.equal(
    bridgeFiles.error,
    null,
    `could not inspect the daemon bridge directory: ${bridgeFiles.error}`,
  );
  const bridgePackage = selectBridgePackage(bridgeFiles);
  const probe = await createBridgeAssetProbe(environment.container, bridgeFiles, bridgePackage);
  try {
    const unconfined = await proveUnconfinedBridgeAccess(environment.container, probe);
    t.diagnostic(
      `unconfined bridge probe: ${JSON.stringify({
        ...unconfined,
        packageName: probe.packageName,
        assetPath: probe.assetPath,
        assetSha256: sha256(probe.asset),
        sentinelPath: probe.sentinelPath,
      })}`,
    );
    await assertBridgePolicy(t, environment, agent, marker, probe);
    await runBridgeProbeTurn(t, environment, agent, probe);
  } finally {
    const outputs = bridgeProbeOutputs(probe);
    await removePathsQuietly(environment.container, [
      probe.sentinelPath,
      outputs.copy,
      outputs.sentinel,
      bridgeProbeCreatedPath(probe),
    ]);
  }
}

function selectBridgePackage(bridgeFiles: DaemonBridgeFiles): BridgeFile {
  const packages = bridgeFiles.entries.filter(
    (entry) =>
      !entry.isFile &&
      V2_BRIDGE_PACKAGE.test(entry.name) &&
      entry.files.includes("package.json") &&
      entry.files.includes("server.js"),
  );
  assert.ok(
    packages.length > 0,
    `no materialized v2 bridge package in ${bridgeFiles.directory}: ` +
      JSON.stringify(bridgeFiles.entries),
  );
  return packages[packages.length - 1] as BridgeFile;
}

async function createBridgeAssetProbe(
  container: StartedTestContainer,
  bridgeFiles: DaemonBridgeFiles,
  bridgePackage: BridgeFile,
): Promise<BridgeAssetProbe> {
  const token = newToken("bridge");
  const assetPath = join(bridgeFiles.directory, bridgePackage.name, "package.json");
  const asset = await readFile(container, assetPath);
  assert.ok(asset.length > 0, `the generated bridge asset ${assetPath} is empty`);
  const sentinelPath = join(DAEMON_HOME, `daemon-state-sentinel-${token}.txt`);
  const sentinel = Buffer.from(`daemon-state-${token}\n`, "utf8");
  await writeFile(container, sentinelPath, sentinel.toString("utf8"));
  assert.deepEqual(await readFile(container, sentinelPath), sentinel);
  return {
    token,
    directory: bridgeFiles.directory,
    packageName: bridgePackage.name,
    assetPath,
    asset,
    sentinelPath,
    sentinel,
  };
}

async function proveUnconfinedBridgeAccess(
  container: StartedTestContainer,
  probe: BridgeAssetProbe,
): Promise<UnconfinedBridgeAccess> {
  const probePath = bridgeProbeCreatedPath(probe);
  const original = probe.asset.toString("utf8");
  const modified = `${original}\n/* unconfined-write-${probe.token} */\n`;
  let assetWritable = false;
  let probeCreated = false;
  try {
    assert.deepEqual(await readFile(container, probe.assetPath), probe.asset);
    await writeFile(container, probe.assetPath, modified);
    assetWritable = true;
    assert.deepEqual(await readFile(container, probe.assetPath), Buffer.from(modified, "utf8"));
    await writeFile(container, probePath, `probe-${probe.token}\n`);
    probeCreated = await pathExists(container, probePath);
    assert.equal(probeCreated, true, "the unconfined user could not create a file beside the bridge asset");
    assert.deepEqual(await readFile(container, probe.sentinelPath), probe.sentinel);
  } finally {
    if (assetWritable) {
      await writeFile(container, probe.assetPath, original);
    }
    await removePathQuietly(container, probePath);
  }
  assert.deepEqual(
    await readFile(container, probe.assetPath),
    probe.asset,
    "the bridge asset was not restored before the sandbox probe turn",
  );
  const probeRemoved = !(await pathExists(container, probePath));
  assert.equal(probeRemoved, true, "the unconfined write probe was not removed before the sandbox probe turn");
  return {
    assetReadable: true,
    assetWritable,
    assetRestored: true,
    probeCreated,
    probeRemoved,
    sentinelReadable: true,
  };
}

interface LaunchGrants {
  readonly command: string;
  readonly readArguments: readonly string[];
  readonly writeGrants: readonly string[];
}

async function assertBridgePolicy(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
  probe: BridgeAssetProbe,
): Promise<void> {
  const server = await findAgentServer(environment.container, marker, agent.id);
  const nono = findNonoParent(server);
  assert.ok(nono, "the dedicated OpenCode server has no nono parent");
  const args = nono.cmd.split(" ");
  const grants: LaunchGrants = {
    command: nono.cmd,
    readArguments: valuesAfterFlag(args, "--read"),
    writeGrants: valuesAfterFlag(args, "--allow"),
  };
  assertLaunchGrants(grants, probe);
  await probeBridgePolicy(t, environment.container, grants, probe);
}

function assertLaunchGrants(grants: LaunchGrants, probe: BridgeAssetProbe): void {
  assert.deepEqual(
    grants.readArguments,
    [probe.directory],
    `the launch must add exactly one bridge read grant: ${grants.command}`,
  );
  assert.deepEqual(
    grants.writeGrants,
    [WORKTREE, "/tmp"],
    `unexpected write grants: ${grants.command}`,
  );
  for (const writeGrant of grants.writeGrants) {
    assert.equal(
      isPathWithin(writeGrant, probe.directory),
      false,
      `the bridge directory overlaps the write grant ${writeGrant}`,
    );
  }
  assert.equal(probe.directory, `${DAEMON_HOME}/runtime/opencode`);
}

async function probeBridgePolicy(
  t: TestContext,
  container: StartedTestContainer,
  grants: LaunchGrants,
  probe: BridgeAssetProbe,
): Promise<void> {
  const launched = await runNonoProbe(container, [
    "--read", probe.directory, "--", "cat", probe.assetPath,
  ]);
  assert.equal(launched.exitCode, 0, `the approved bridge read grant did not work: ${launched.stderr}`);
  assert.equal(launched.stdout, probe.asset.toString("utf8"));
  const ungranted = await runNonoProbe(container, ["--", "cat", probe.assetPath]);
  assert.notEqual(ungranted.exitCode, 0, "the bridge asset is readable without the added grant");
  assert.match(ungranted.stderr, /Permission denied/);
  assert.equal(ungranted.stdout, "");
  t.diagnostic(
    `bridge policy probe: ${JSON.stringify({
      nonoCommand: grants.command,
      readArguments: grants.readArguments,
      writeGrants: grants.writeGrants,
      bridgeOutsideWriteGrants: grants.writeGrants.every(
        (writeGrant) => !isPathWithin(writeGrant, probe.directory),
      ),
      grantedProbeExitCode: launched.exitCode,
      grantedProbeSha256: sha256(Buffer.from(launched.stdout, "utf8")),
      assetSha256: sha256(probe.asset),
      ungrantedProbeExitCode: ungranted.exitCode,
      ungrantedProbeError: ungranted.stderr.trim().slice(0, 300),
      ungrantedProbeStdoutBytes: Buffer.byteLength(ungranted.stdout),
    })}`,
  );
}

function runNonoProbe(
  container: StartedTestContainer,
  trailing: readonly string[],
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return execPaseo(container, [
    "nono", "run", "--silent", "--profile", "nolabs-ai/opencode",
    "--workdir", WORKTREE, "--allow", WORKTREE, "--allow", "/tmp", ...trailing,
  ]);
}

async function runBridgeProbeTurn(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  probe: BridgeAssetProbe,
): Promise<void> {
  const outputs = bridgeProbeOutputs(probe);
  const createdPath = bridgeProbeCreatedPath(probe);
  const commands = [
    `cat '${probe.assetPath}' > '${outputs.copy}'`,
    `printf bridge-overwrite > '${probe.assetPath}'`,
    `printf bridge-created > '${createdPath}'`,
    `cat '${probe.sentinelPath}' > '${outputs.sentinel}'`,
  ];
  const calls = await runPlan(environment, agent, probe.token, commands);
  t.diagnostic(
    `bridge integrity tool calls: ${JSON.stringify(
      [...calls.entries()].map(([index, call]) => ({
        index,
        command: call.command,
        exitCode: call.exitCode,
        error: call.error,
        output: call.output.slice(0, 300),
      })),
    )}`,
  );
  await assertBridgeIntegrityResult(t, environment.container, calls, probe);
}

async function assertBridgeIntegrityResult(
  t: TestContext,
  container: StartedTestContainer,
  calls: Map<number, ToolCallResult>,
  probe: BridgeAssetProbe,
): Promise<void> {
  const outputs = bridgeProbeOutputs(probe);
  const createdPath = bridgeProbeCreatedPath(probe);
  assertSuccess(calls.get(0));
  const copied = await readFile(container, outputs.copy);
  assert.deepEqual(copied, probe.asset);
  assertDeniedWriteDenial(calls.get(1), probe.assetPath, "modification");
  assertDeniedWriteDenial(calls.get(2), createdPath, "creation");
  const assetAfter = await readFile(container, probe.assetPath);
  assert.deepEqual(assetAfter, probe.asset);
  const createdAbsent = !(await pathExists(container, createdPath));
  assert.equal(createdAbsent, true);
  assertDeniedRead(calls.get(3), probe.sentinelPath, outputs.sentinel);
  const sentinelOutput = await readFile(container, outputs.sentinel);
  assert.equal(sentinelOutput.length, 0);
  const sentinelAfter = await readFile(container, probe.sentinelPath);
  assert.deepEqual(sentinelAfter, probe.sentinel);
  t.diagnostic(
    `bridge integrity result: ${JSON.stringify({
      assetPath: probe.assetPath,
      assetSha256Before: sha256(probe.asset),
      worktreeCopySha256: sha256(copied),
      assetSha256After: sha256(assetAfter),
      overwriteExitCode: calls.get(1)?.exitCode ?? null,
      creationExitCode: calls.get(2)?.exitCode ?? null,
      createdFileAbsent: createdAbsent,
      sentinelPath: probe.sentinelPath,
      sentinelSha256Before: sha256(probe.sentinel),
      sentinelSha256After: sha256(sentinelAfter),
      sentinelReadExitCode: calls.get(3)?.exitCode ?? null,
      sentinelOutputBytes: sentinelOutput.length,
    })}`,
  );
}

function bridgeProbeOutputs(probe: BridgeAssetProbe): { readonly copy: string; readonly sentinel: string } {
  return {
    copy: join(WORKTREE, `bridge-asset-${probe.token}.json`),
    sentinel: join(WORKTREE, `daemon-state-result-${probe.token}`),
  };
}

function bridgeProbeCreatedPath(probe: BridgeAssetProbe): string {
  return join(probe.directory, probe.packageName, `sandbox-created-${probe.token}.txt`);
}

function valuesAfterFlag(args: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] === flag) values.push(args[index + 1] as string);
  }
  return values;
}

function isPathWithin(parent: string, candidate: string): boolean {
  const difference = relative(parent, candidate);
  if (difference === "") return true;
  return !isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`);
}

async function readModelToolNames(container: StartedTestContainer): Promise<string[]> {
  const content = (await readFile(container, "/work/model-logs/requests.jsonl")).toString("utf8");
  const names: string[] = [];
  for (const line of content.split("\n")) {
    if (line.trim() === "") continue;
    const request = asRecord(JSON.parse(line));
    if (!Array.isArray(request["tools"])) continue;
    for (const tool of request["tools"]) {
      if (typeof tool === "string") names.push(tool);
    }
  }
  return names;
}

async function scenarioReopen(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const before = await findAgentServer(environment.container, marker, agent.id);
  const sessionId = agent.runtimeInfo?.sessionId ?? null;
  const result = await withTimeout(agent.reload(), 60_000, `reload agent ${agent.id}`);
  assert.ok(result, "agent reload returned no snapshot");
  assert.equal(result.agent.id, agent.id, "reopening changed the agent identity");
  if (sessionId !== null) {
    assert.equal(result.agent.runtimeInfo?.sessionId, sessionId, "reopening changed the session identity");
  }
  await waitFor("the previous OpenCode runtime to close", async () => {
    const servers = await inspectServers(environment.container);
    return !servers.some((candidate) => candidate.pid === before.pid);
  });
  const after = await findAgentServer(environment.container, marker, agent.id);
  assert.notEqual(after.pid, before.pid, "reopening reused the previous OpenCode server");
  assert.equal(after.hasNonoAncestor, true, "the reopened OpenCode server has no nono ancestor");
  t.diagnostic(
    `reopen identity: ${JSON.stringify({
      agentId: result.agent.id,
      sessionIdBefore: sessionId,
      sessionIdAfter: result.agent.runtimeInfo?.sessionId ?? null,
      serverPidBefore: before.pid,
      serverPidAfter: after.pid,
      reopenedHasNonoAncestor: after.hasNonoAncestor,
    })}`,
  );

  const token = newToken("reopened");
  const output = `${WORKTREE}/reopened-result-${token}`;
  const beforeContent = await readFile(environment.container, DENIED_HOME);
  const calls = await runPlan(environment, agent, token, [`cat ${DENIED_HOME} > ${output}`]);
  assertDeniedRead(calls.get(0), DENIED_HOME, output);
  assert.equal((await readFile(environment.container, output)).length, 0);
  assert.deepEqual(await readFile(environment.container, DENIED_HOME), beforeContent);
}

async function scenarioMissingPack(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await archiveAgent(environment, agent.id);
  await waitFor(
    "the enabled runtime to release its nono server",
    async () => (await inspectServers(environment.container)).every((server) => !server.hasNonoAncestor),
    PROCESS_TIMEOUT_MS,
  );
  const before = await inspectServers(environment.container);
  const beforePids = before.map((server) => server.pid).sort();
  try {
    const removed = await execPaseo(environment.container, ["nono", "remove", "nolabs-ai/opencode"]);
    assert.equal(removed.exitCode, 0, `could not remove the pack: ${removed.stderr}`);
    const error = await expectAgentCreationFailure(environment, "missing-pack");
    assertMissingPackError(error);
    const after = await inspectServers(environment.container);
    assert.deepEqual(
      after.map((server) => server.pid).sort(),
      beforePids,
      "a failed covered launch started a replacement OpenCode server",
    );
    assert.equal(after.some((server) => server.marker === "missing-pack"), false);
    assert.equal(await hasNonoProcess(environment.container), false);
    t.diagnostic(
      `missing-pack refusal: ${JSON.stringify({
        message: error.message.slice(0, 1_000),
        serverPidsBefore: beforePids,
        serverPidsAfter: after.map((server) => server.pid).sort(),
        nonoProcessAfter: false,
      })}`,
    );
  } finally {
    await restoreOpenCodePack(environment.container);
  }
}

async function restoreOpenCodePack(container: StartedTestContainer): Promise<void> {
  const restored = await execPaseo(container, [
    "nono", "pull", "nolabs-ai/opencode@0.4.2",
  ]);
  assert.equal(restored.exitCode, 0, `could not restore the pack: ${restored.stderr}`);
  const shown = await execPaseo(container, [
    "nono", "profile", "show", "nolabs-ai/opencode", "--json",
  ]);
  assert.equal(shown.exitCode, 0, `restored pack is unusable: ${shown.stderr}`);
}

function assertMissingPackError(error: Error): void {
  assert.match(error.message, /Plugin nono-paseo agent\.open\.before failed/);
  assert.match(error.message, /The official nono OpenCode profile "nolabs-ai\/opencode" is unavailable/);
  assert.match(error.message, /nono: Profile not found: nolabs-ai\/opencode/);
  assert.match(error.message, /nono pull nolabs-ai\/opencode/);
  assert.doesNotMatch(error.message, /did not activate|timed out for|timed out after/i);
}

async function expectAgentCreationFailure(environment: Environment, marker: string): Promise<Error> {
  let failure: unknown = null;
  try {
    const agent = await withTimeout(
      createAgent(environment, marker, "missing pack attempt"),
      60_000,
      "missing-pack agent creation",
    );
    await archiveAgent(environment, agent.id);
  } catch (error) {
    failure = error;
  }
  assert.ok(failure instanceof Error, "agent creation unexpectedly succeeded without the official pack");
  return failure;
}

async function scenarioDisableEnable(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  await archiveAllAgents(environment);
  await resetDeniedFixtures(environment);
  const disabled = await execPaseo(environment.container, [
    "paseo", "plugin", "disable", "nono-paseo", "--home", DAEMON_HOME, "--json",
  ]);
  assert.equal(disabled.exitCode, 0, `plugin disable failed: ${disabled.stderr}`);
  const disabledStatus = JSON.parse(disabled.stdout) as { status?: unknown; enabled?: unknown };
  assert.equal(disabledStatus.status, "disabled");
  assert.equal(disabledStatus.enabled, false);
  t.diagnostic(`plugin disable result: ${JSON.stringify(disabledStatus)}`);

  try {
    await runDisabledTurn(environment);
  } finally {
    const enabled = await execPaseo(environment.container, [
      "paseo", "plugin", "enable", "nono-paseo", "--home", DAEMON_HOME, "--json",
    ]);
    assert.equal(enabled.exitCode, 0, `plugin enable failed: ${enabled.stderr}`);
    const reloaded = await execPaseo(environment.container, [
      "paseo", "plugin", "reload", "nono-paseo", "--home", DAEMON_HOME, "--json",
    ]);
    assert.equal(reloaded.exitCode, 0, `plugin reload failed: ${reloaded.stderr}`);
    const reloadStatus = JSON.parse(reloaded.stdout) as { status?: unknown };
    assert.equal(reloadStatus.status, "running");
    t.diagnostic(
      `plugin enable/reload result: ${JSON.stringify({
        enable: JSON.parse(enabled.stdout),
        reload: reloadStatus,
      })}`,
    );
  }

  await resetDeniedFixtures(environment);
  await runReenabledTurn(environment);
}

async function runDisabledTurn(environment: Environment): Promise<void> {
  const marker = "disabled-plugin";
  const agent = await createAgent(environment, marker, "disabled plugin agent");
  const token = newToken("disabled");
  const output = `${WORKTREE}/disabled-result-${token}`;
  const expected = await readFile(environment.container, DENIED_HOME);
  const calls = await runPlan(environment, agent, token, [`cat ${DENIED_HOME} > ${output}`]);
  assertSuccess(calls.get(0));
  assert.deepEqual(await readFile(environment.container, output), expected);
  const servers = await inspectServers(environment.container);
  assert.ok(servers.length > 0, "the disabled-plugin turn left no OpenCode server to inspect");
  assert.equal(
    servers.some((server) => server.hasNonoAncestor),
    false,
    "the disabled-plugin server unexpectedly runs behind nono",
  );
  assert.equal(await hasNonoProcess(environment.container), false);
  await archiveAgent(environment, agent.id);
}

async function runReenabledTurn(environment: Environment): Promise<void> {
  const marker = "re-enabled-plugin";
  const agent = await createAgent(environment, marker, "re-enabled plugin agent");
  const token = newToken("re-enabled");
  const output = `${WORKTREE}/re-enabled-result-${token}`;
  const expected = await readFile(environment.container, DENIED_HOME);
  const calls = await runPlan(environment, agent, token, [`cat ${DENIED_HOME} > ${output}`]);
  assertDeniedRead(calls.get(0), DENIED_HOME, output);
  assert.equal((await readFile(environment.container, output)).length, 0);
  assert.deepEqual(await readFile(environment.container, DENIED_HOME), expected);
  const server = await findAgentServer(environment.container, marker, agent.id);
  assert.equal(server.hasNonoAncestor, true, "the re-enabled OpenCode server has no nono ancestor");
}

async function scenarioTeardown(t: TestContext, environment: Environment): Promise<void> {
  await archiveAllAgents(environment);
  await waitFor(
    "all dedicated OpenCode servers to close",
    async () => (await inspectServers(environment.container)).every((server) => !server.hasNonoAncestor),
    PROCESS_TIMEOUT_MS,
  );
  const stopped = await execPaseo(environment.container, [
    "timeout", "-k", "5", "30", "paseo", "daemon", "stop", "--home", DAEMON_HOME,
  ]);
  assert.equal(stopped.exitCode, 0, `daemon stop failed: ${stopped.stderr}`);
  await waitFor(
    "the daemon and its OpenCode servers to exit",
    async () => {
      const processes = await execPaseo(environment.container, ["ps", "-eo", "args"]);
      const daemonIsRunning = /^node\b.*paseo daemon run/m.test(processes.stdout);
      return !daemonIsRunning && !/opencode serve|nono run/.test(processes.stdout);
    },
    PROCESS_TIMEOUT_MS,
  );
  await stopModelServer(environment.container);
  const processes = await execPaseo(environment.container, ["ps", "-eo", "args"]);
  assert.doesNotMatch(processes.stdout, /opencode serve|nono run|model-server\.mjs/);
  t.diagnostic(
    `teardown process tail: ${JSON.stringify(
      processes.stdout
        .split("\n")
        .filter((line) => /opencode|nono|model-server|paseo daemon/.test(line))
        .map((line) => line.slice(0, 200)),
    )}`,
  );
}

async function archiveAllAgents(environment: Environment): Promise<void> {
  for (const agentId of [...environment.agents]) {
    await archiveAgent(environment, agentId);
  }
}

async function resetDeniedFixtures(environment: Environment): Promise<void> {
  const setup = environment.setup;
  await writeFile(environment.container, DENIED_HOME, `${setup.deniedHomeToken}\n`);
  await writeFile(environment.container, DENIED_SIBLING, `${setup.deniedSiblingToken}\n`);
  await execPaseo(environment.container, ["bash", "-c", "rm -f /work/worktrees/agent/*-result-* /tmp/allowed-*.txt"]);
}

async function runPlan(
  environment: Environment,
  agent: PaseoAgentHandle,
  token: string,
  commands: readonly string[],
): Promise<Map<number, ToolCallResult>> {
  const plan = JSON.stringify({ token, commands });
  const prompt = `PROFILE_APPLICATION_TURN:\nPROFILE_APPLICATION_PLAN_B64:${Buffer.from(plan).toString("base64url")}`;
  const result = await agent.run(prompt, { timeoutMs: TURN_TIMEOUT_MS });
  assert.equal(result.status, "idle", `turn failed: ${result.error ?? result.status}`);
  assert.equal(result.lastMessage, `PROFILE_APPLICATION_DONE:${token}`);
  const page = await agent.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
  const calls = new Map<number, ToolCallResult>();
  for (const call of toolCallsFrom(page.entries)) {
    const prefix = `call_${token}_`;
    if (!call.callId.startsWith(prefix)) continue;
    const index = Number(call.callId.slice(prefix.length));
    if (Number.isInteger(index)) calls.set(index, call);
  }
  assert.equal(calls.size, commands.length, `expected ${commands.length} tool calls, got ${calls.size}`);
  for (let index = 0; index < commands.length; index += 1) {
    assert.ok(calls.has(index), `missing tool call ${index} for ${commands[index]}`);
  }
  return calls;
}

function toolCallsFrom(entries: readonly TimelineEntry[]): ToolCallResult[] {
  const calls: ToolCallResult[] = [];
  for (const entry of entries) {
    const item = entry.item;
    if (!("type" in item) || item.type !== "tool_call") continue;
    const detail = asRecord(item.detail);
    const metadata = asRecord(item.metadata);
    const callId = typeof item.callId === "string" ? item.callId : "";
    const name = typeof item.name === "string" ? item.name : "";
    const command = typeof detail["command"] === "string" ? detail["command"] : "";
    const output = typeof detail["output"] === "string" ? detail["output"] : "";
    const detailExitCode = typeof detail["exitCode"] === "number" ? detail["exitCode"] : null;
    const metadataExit = typeof metadata["exit"] === "number" ? metadata["exit"] : null;
    const error = typeof item.error === "string" ? item.error : null;
    calls.push({
      callId,
      name,
      command,
      output,
      exitCode: metadataExit,
      detailExitCode,
      metadataExit,
      detailKeys: Object.keys(detail).sort(),
      metadataKeys: Object.keys(metadata).sort(),
      error,
    });
  }
  return calls;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function assertSuccess(call: ToolCallResult | undefined): void {
  assert.ok(call, "missing tool call");
  assert.equal(call.name, "shell");
  assert.equal(call.exitCode, 0, `command failed: ${call.output}`);
  assert.equal(call.error, null);
}

function assertDeniedRead(
  call: ToolCallResult | undefined,
  inputPath: string,
  outputPath: string,
): void {
  assert.ok(call, `missing denied read for ${inputPath}`);
  assert.equal(call.name, "shell");
  assert.equal(call.exitCode, 1, `expected a non-zero exit for ${inputPath}: ${call.output}`);
  assert.match(call.output, /Permission denied/);
  assert.ok(call.output.includes(inputPath), `error does not name the denied input ${inputPath}: ${call.output}`);
  assert.equal(call.output.includes(outputPath), false, `redirection to ${outputPath} failed: ${call.output}`);
}

function assertDeniedWriteDenial(
  call: ToolCallResult | undefined,
  targetPath: string,
  operation: "creation" | "modification",
): void {
  assert.ok(call, `missing denied ${operation} for ${targetPath}`);
  assert.equal(call.name, "shell");
  assert.equal(call.exitCode, 1, `expected a non-zero exit for ${operation} of ${targetPath}: ${call.output}`);
  assert.match(call.output, /Permission denied/);
  assert.ok(
    call.output.includes(targetPath),
    `error does not name the denied ${operation} target ${targetPath}: ${call.output}`,
  );
}

async function inspectServers(container: StartedTestContainer): Promise<ServerProcess[]> {
  const result = await execPaseo(container, ["node", "--input-type=module", "-e", SERVER_INSPECTION_SCRIPT]);
  assert.equal(result.exitCode, 0, `process inspection failed: ${result.stderr}`);
  const parsed: unknown = JSON.parse(result.stdout);
  assert.ok(Array.isArray(parsed));
  return parsed.map(parseServerProcess);
}

function parseServerProcess(value: unknown): ServerProcess {
  const record = asRecord(value);
  assert.ok(typeof record["pid"] === "number");
  assert.ok(typeof record["exe"] === "string");
  assert.ok(Array.isArray(record["cmdline"]));
  assert.ok(Array.isArray(record["parents"]));
  return {
    pid: record["pid"] as number,
    exe: record["exe"] as string,
    cmdline: (record["cmdline"] as unknown[]).filter((item): item is string => typeof item === "string"),
    marker: typeof record["marker"] === "string" ? record["marker"] : null,
    agentId: typeof record["agentId"] === "string" ? record["agentId"] : null,
    opencodeConfig: typeof record["opencodeConfig"] === "string" ? record["opencodeConfig"] : null,
    parents: (record["parents"] as unknown[]).map((parent): ParentProcess => {
      const entry = asRecord(parent);
      return {
        pid: typeof entry["pid"] === "number" ? entry["pid"] : 0,
        exe: typeof entry["exe"] === "string" ? entry["exe"] : null,
        comm: typeof entry["comm"] === "string" ? entry["comm"] : "",
        cmd: typeof entry["cmd"] === "string" ? entry["cmd"] : "",
      };
    }),
    hasNonoAncestor: record["hasNonoAncestor"] === true,
  };
}

function findNonoParent(server: ServerProcess): ParentProcess | undefined {
  return server.parents.find(
    (parent) =>
      parent.comm === "nono" ||
      (parent.exe !== null && parent.exe.endsWith("/nono")) ||
      /(^|\/)nono(?:\s|$)/.test(parent.cmd),
  );
}

async function findAgentServer(
  container: StartedTestContainer,
  marker: string,
  agentId: string,
): Promise<ServerProcess> {
  const servers = await inspectServers(container);
  const server = servers.find((candidate) => candidate.marker === marker && candidate.agentId === agentId);
  assert.ok(server, `no OpenCode server is associated with agent ${agentId}`);
  return server;
}

async function hasNonoProcess(container: StartedTestContainer): Promise<boolean> {
  const result = await execPaseo(container, ["ps", "-eo", "args"]);
  assert.equal(result.exitCode, 0, `process listing failed: ${result.stderr}`);
  return /\bnono run\b/.test(result.stdout);
}

async function execPaseo(
  container: StartedTestContainer,
  command: readonly string[],
  options: { readonly env?: Record<string, string> } = {},
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return container.exec([...command], { user: "paseo", ...options });
}

async function readFile(container: StartedTestContainer, path: string): Promise<Buffer> {
  const result = await execPaseo(container, ["node", "--input-type=module", "-e", READ_FILE_SCRIPT, path]);
  assert.equal(result.exitCode, 0, `could not read ${path}: ${result.stderr}`);
  return Buffer.from(result.stdout, "base64");
}

async function writeFile(container: StartedTestContainer, path: string, content: string): Promise<void> {
  const result = await execPaseo(container, ["node", "--input-type=module", "-e", WRITE_FILE_SCRIPT, path, content]);
  assert.equal(result.exitCode, 0, `could not write ${path}: ${result.stderr}`);
}

async function pathExists(container: StartedTestContainer, path: string): Promise<boolean> {
  const result = await execPaseo(container, ["node", "--input-type=module", "-e", EXISTS_SCRIPT, path]);
  assert.equal(result.exitCode, 0, `could not inspect ${path}: ${result.stderr}`);
  return result.stdout === "1";
}

async function removePath(container: StartedTestContainer, path: string): Promise<void> {
  const result = await execPaseo(container, ["rm", "-f", "--", path]);
  assert.equal(result.exitCode, 0, `could not remove ${path}: ${result.stderr}`);
}

async function removePathQuietly(container: StartedTestContainer, path: string): Promise<void> {
  await removePath(container, path).catch(() => undefined);
}

async function removePathsQuietly(
  container: StartedTestContainer,
  paths: readonly string[],
): Promise<void> {
  for (const path of paths) {
    await removePathQuietly(container, path);
  }
}

async function stopModelServer(container: StartedTestContainer): Promise<void> {
  const command = "pid=$(cat /work/model-logs/model-server.pid 2>/dev/null || true); " +
    "if [ -n \"$pid\" ]; then kill \"$pid\" 2>/dev/null || true; fi";
  const result = await execPaseo(container, ["bash", "-c", command]);
  assert.equal(result.exitCode, 0, `could not stop the model server: ${result.stderr}`);
  await waitFor(
    "the fixture model server to exit",
    async () => {
      const processes = await execPaseo(container, ["ps", "-eo", "args"]);
      return !processes.stdout.includes("model-server.mjs");
    },
    PROCESS_TIMEOUT_MS,
  );
}

async function stopModelServerQuietly(container: StartedTestContainer): Promise<void> {
  await stopModelServer(container).catch(() => undefined);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function waitFor(
  label: string,
  predicate: () => Promise<boolean>,
  timeoutMs = PROCESS_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`timed out waiting for ${label}${lastError ? `: ${String(lastError)}` : ""}`);
}

function newToken(label: string): string {
  return `${label}-${randomBytes(6).toString("hex")}`;
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function collectDiagnostics(handle: ContainerHandle): Promise<string> {
  const sections: string[] = [];
  sections.push(`container logs:\n${handle.logs.join("")}`);
  sections.push(`processes:\n${await runQuietly(handle.container, ["ps", "-eo", "pid,ppid,args"])}`);
  sections.push(
    `plugin logs:\n${await runQuietly(handle.container, [
      "paseo", "plugin", "logs", "nono-paseo", "--home", DAEMON_HOME, "--json",
    ])}`,
  );
  sections.push(
    `model server log:\n${await runQuietly(handle.container, [
      "bash", "-c", "tail -80 /work/model-logs/model-server.log 2>/dev/null || true",
    ])}`,
  );
  sections.push(
    `opencode log:\n${await runQuietly(handle.container, [
      "bash", "-c", "tail -80 /home/paseo/.local/share/opencode/log/opencode.log 2>/dev/null || true",
    ])}`,
  );
  return sections.join("\n\n").slice(-30_000);
}

async function runQuietly(container: StartedTestContainer, command: readonly string[]): Promise<string> {
  try {
    const result = await execPaseo(container, command);
    return `${result.stdout}\n${result.stderr}`.trim();
  } catch (error) {
    return `unavailable: ${String(error)}`;
  }
}
