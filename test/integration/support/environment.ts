import assert from "node:assert/strict";
import { createPaseoClient } from "@getpaseo/client";
import type { PaseoClient, PaseoWorkspaceHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  execInContainer,
  waitFor,
} from "./commands.ts";
import type { ContainerHandle } from "./container.ts";
import {
  FIXTURE_MODEL_PORT,
  HOME_LINK,
  TMP_LINK,
  WORKTREE,
} from "./fixture-worktree.ts";
import { logEffectivePackPolicy } from "./nono-policy.ts";
import { PROCESS_TIMEOUT_MS } from "./opencode-server-processes.ts";
import { inspectOpenCodeRuntimeDirectory } from "./paseo-opencode-plugin.ts";
import { DAEMON_PORT, PASEO_HOME } from "./paseo-daemon.ts";

export interface SetupResult {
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

export interface Environment extends ContainerHandle {
  readonly client: PaseoClient;
  readonly workspace: PaseoWorkspaceHandle;
  readonly setup: SetupResult;
  readonly agents: Set<string>;
}

/**
 * Verifies the pinned toolchain, prepares the fixture worktree and model endpoint, installs the
 * plugin, and connects the Paseo client to the disposable daemon.
 */
export async function createEnvironment(
  t: TestContext,
  handle: ContainerHandle,
): Promise<Environment> {
  await verifyToolVersions(handle.container);
  await logEffectivePackPolicy(t, handle.container);
  const setup = await prepareFixtures(handle.container);
  await startModelServer(handle.container);
  const runtimeDirectory = await inspectOpenCodeRuntimeDirectory(handle.container);
  t.diagnostic(`Paseo home OpenCode runtime directory: ${JSON.stringify(runtimeDirectory)}`);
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
  const opencode = await execInContainer(container, ["opencode", "--version"]);
  assert.equal(opencode.exitCode, 0, `OpenCode version check failed: ${opencode.stderr}`);
  assert.match(opencode.stdout, /v2\.3\.2/);
  const nono = await execInContainer(container, ["nono", "--version"]);
  assert.equal(nono.exitCode, 0, `nono version check failed: ${nono.stderr}`);
  assert.match(nono.stdout, /0\.83\.0/);
  const paseo = await execInContainer(container, ["paseo", "--version"]);
  assert.equal(paseo.exitCode, 0, `Paseo version check failed: ${paseo.stderr}`);
  assert.equal(paseo.stdout.trim(), "0.18.2");
  const packs = await execInContainer(container, ["nono", "list", "--installed", "--json"]);
  assert.equal(packs.exitCode, 0, `nono pack listing failed: ${packs.stderr}`);
  assert.match(packs.stdout, /0\.4\.2/);
}

async function prepareFixtures(container: StartedTestContainer): Promise<SetupResult> {
  const result = await execInContainer(container, ["node", "/fixtures/setup.mjs"]);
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
  const result = await execInContainer(container, ["bash", "-c", command]);
  assert.equal(result.exitCode, 0, `model server did not start: ${result.stderr}`);
  await waitFor(
    "fixture model endpoint",
    async () =>
      (await execInContainer(container, [
        "curl", "-sf", `http://127.0.0.1:${FIXTURE_MODEL_PORT}/health`,
      ])).exitCode === 0,
    PROCESS_TIMEOUT_MS,
  );
}

async function installPlugin(
  t: TestContext,
  container: StartedTestContainer,
): Promise<void> {
  const install = await execInContainer(container, [
    "paseo", "plugin", "install", "/fixtures/plugin", "--home", PASEO_HOME, "--json",
  ]);
  assert.equal(install.exitCode, 0, `plugin install failed: ${install.stderr}`);
  const reload = await execInContainer(container, [
    "paseo", "plugin", "reload", "nono-paseo", "--home", PASEO_HOME, "--json",
  ]);
  assert.equal(reload.exitCode, 0, `plugin reload failed: ${reload.stderr}`);
  const reloadStatus = JSON.parse(reload.stdout) as { status?: unknown };
  assert.equal(reloadStatus.status, "running");
  const listed = await execInContainer(container, [
    "paseo", "plugin", "ls", "--home", PASEO_HOME, "--json",
  ]);
  assert.equal(listed.exitCode, 0, `plugin status failed: ${listed.stderr}`);
  const plugins = JSON.parse(listed.stdout) as Array<{
    id?: unknown;
    status?: unknown;
    enabled?: unknown;
  }>;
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
