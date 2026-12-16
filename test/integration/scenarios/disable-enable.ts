import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { archiveAgent, archiveAllAgents, createAgent } from "../support/agents.ts";
import { execInContainer, readContainerFile, writeContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { DENIED_HOME, DENIED_SIBLING, uniqueName, WORKTREE } from "../support/fixture-worktree.ts";
import {
  findAgentServer,
  hasNonoProcess,
  inspectServers,
  waitForNoNonoServers,
} from "../support/opencode-server-processes.ts";
import { PASEO_HOME } from "../support/paseo-daemon.ts";
import { assertDeniedRead, assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

/**
 * Disables the plugin without uninstalling it, proves profile application is gone, then enables
 * and reloads it and proves enforcement returns. Archived servers must exit before the disabled
 * turn, otherwise an old nono-backed server could satisfy or fail the ancestry observation.
 */
export async function scenarioDisableEnable(
  t: TestContext,
  environment: Environment,
): Promise<void> {
  await archiveAllAgents(environment);
  await releaseArchivedServers(environment);
  await resetDeniedFixtures(environment);
  await disablePlugin(t, environment);

  try {
    await runPluginStateTurn(environment, {
      marker: "disabled-plugin",
      title: "disabled plugin agent",
      tokenLabel: "disabled",
      expectDenied: false,
    });
  } finally {
    await enableAndReloadPlugin(t, environment);
  }

  await resetDeniedFixtures(environment);
  await runPluginStateTurn(environment, {
    marker: "re-enabled-plugin",
    title: "re-enabled plugin agent",
    tokenLabel: "re-enabled",
    expectDenied: true,
  });
}

async function releaseArchivedServers(environment: Environment): Promise<void> {
  await waitForNoNonoServers(
    environment.container,
    "the archived enabled runtime to release its nono server",
  );
}

async function disablePlugin(t: TestContext, environment: Environment): Promise<void> {
  const disabled = await execInContainer(environment.container, [
    "paseo",
    "plugin",
    "disable",
    "nono-paseo",
    "--home",
    PASEO_HOME,
    "--json",
  ]);
  assert.equal(disabled.exitCode, 0, `plugin disable failed: ${disabled.stderr}`);
  const disabledStatus = JSON.parse(disabled.stdout) as { status?: unknown; enabled?: unknown };
  assert.equal(disabledStatus.status, "disabled");
  assert.equal(disabledStatus.enabled, false);
  t.diagnostic(`plugin disable result: ${JSON.stringify(disabledStatus)}`);
}

interface PluginStateTurnOptions {
  readonly marker: string;
  readonly title: string;
  readonly tokenLabel: string;
  readonly expectDenied: boolean;
}

async function runPluginStateTurn(
  environment: Environment,
  options: PluginStateTurnOptions,
): Promise<void> {
  const agent = await createAgent(environment, options.marker, options.title);
  const token = uniqueName(options.tokenLabel);
  const output = `${WORKTREE}/${options.tokenLabel}-result-${token}`;
  const expected = await readContainerFile(environment.container, DENIED_HOME);
  const calls = await runScriptedTurn(environment, agent, token, {
    readDeniedHome: `cat ${DENIED_HOME} > ${output}`,
  });
  if (options.expectDenied) {
    assertDeniedRead(calls.readDeniedHome, DENIED_HOME, output);
    assert.equal((await readContainerFile(environment.container, output)).length, 0);
    assert.deepEqual(await readContainerFile(environment.container, DENIED_HOME), expected);
    const server = await findAgentServer(environment.container, options.marker, agent.id);
    assert.equal(
      server.hasNonoAncestor,
      true,
      "the re-enabled OpenCode server has no nono ancestor",
    );
  } else {
    assertSuccess(calls.readDeniedHome);
    assert.deepEqual(await readContainerFile(environment.container, output), expected);
    const servers = await inspectServers(environment.container);
    assert.ok(servers.length > 0, "the disabled-plugin turn left no OpenCode server to inspect");
    assert.equal(
      servers.some((server) => server.hasNonoAncestor),
      false,
      "the disabled-plugin server unexpectedly runs behind nono",
    );
    assert.equal(await hasNonoProcess(environment.container), false);
  }
  await archiveAgent(environment, agent.id);
}

async function enableAndReloadPlugin(t: TestContext, environment: Environment): Promise<void> {
  const enabled = await execInContainer(environment.container, [
    "paseo",
    "plugin",
    "enable",
    "nono-paseo",
    "--home",
    PASEO_HOME,
    "--json",
  ]);
  assert.equal(enabled.exitCode, 0, `plugin enable failed: ${enabled.stderr}`);
  const reloaded = await execInContainer(environment.container, [
    "paseo",
    "plugin",
    "reload",
    "nono-paseo",
    "--home",
    PASEO_HOME,
    "--json",
  ]);
  assert.equal(reloaded.exitCode, 0, `plugin reload failed: ${reloaded.stderr}`);
  const reloadStatus = JSON.parse(reloaded.stdout) as { status?: unknown };
  assert.equal(reloadStatus.status, "running");
  const listed = await execInContainer(environment.container, [
    "paseo",
    "plugin",
    "ls",
    "--home",
    PASEO_HOME,
    "--json",
  ]);
  assert.equal(listed.exitCode, 0, `plugin status failed: ${listed.stderr}`);
  const plugins = JSON.parse(listed.stdout) as Array<{
    id?: unknown;
    status?: unknown;
    enabled?: unknown;
  }>;
  const plugin = plugins.find((candidate) => candidate.id === "nono-paseo");
  assert.ok(plugin, "nono-paseo is not installed after re-enabling");
  assert.equal(plugin.status, "running");
  assert.equal(plugin.enabled, true);
  t.diagnostic(
    `plugin enable/reload result: ${JSON.stringify({
      enable: JSON.parse(enabled.stdout),
      reload: reloadStatus,
      listedPlugin: plugin,
    })}`,
  );
}

async function resetDeniedFixtures(environment: Environment): Promise<void> {
  const setup = environment.setup;
  await writeContainerFile(environment.container, DENIED_HOME, `${setup.deniedHomeToken}\n`);
  await writeContainerFile(environment.container, DENIED_SIBLING, `${setup.deniedSiblingToken}\n`);
  await execInContainer(environment.container, [
    "bash",
    "-c",
    `rm -f ${WORKTREE}/*-result-* /tmp/allowed-*.txt`,
  ]);
}
