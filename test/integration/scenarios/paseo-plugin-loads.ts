import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Environment } from "../support/environment.ts";
import { uniqueName } from "../support/fixture-worktree.ts";
import { findAgentServer } from "../support/opencode-server-processes.ts";
import {
  assertPaseoPluginEntry,
  assertPaseoPluginLoaded,
  findPaseoPluginUrl,
  inspectOpenCodeRuntimeDirectory,
  REQUIRED_PASEO_TOOLS,
} from "../support/paseo-opencode-plugin.ts";
import { assertSuccess, readTurnToolNames, runScriptedTurn } from "../support/sandboxed-turn.ts";

/**
 * Proves the Paseo OpenCode plugin loaded inside the sandbox and that the current turn offers its
 * Paseo tools. A materialized file or a running plugin status alone is not plugin evidence.
 */
export async function scenarioPaseoOpenCodePluginLoads(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  await assertPaseoPluginLoadedFromConfiguration(t, environment, agent, marker);
  await assertCurrentTurnPaseoPluginTools(t, environment, agent);
}

async function assertPaseoPluginLoadedFromConfiguration(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const runtimeDirectory = await inspectOpenCodeRuntimeDirectory(environment.container);
  t.diagnostic(`Paseo home OpenCode runtime directory: ${JSON.stringify(runtimeDirectory)}`);
  assert.equal(
    runtimeDirectory.error,
    null,
    `could not inspect the OpenCode runtime directory: ${runtimeDirectory.error}`,
  );
  const pluginFile = runtimeDirectory.entries.find(
    (entry) => entry.isFile && /^paseo-[0-9a-f]{64}\.mjs$/.test(entry.name),
  );
  assert.ok(pluginFile, `no materialized Paseo OpenCode plugin in ${runtimeDirectory.directory}`);
  assert.ok(pluginFile.size > 0, "the materialized Paseo OpenCode plugin is empty");

  const server = await findAgentServer(environment.container, marker, agent.id);
  assert.ok(server.opencodeConfig, "the OpenCode server has no OPENCODE_CONFIG_CONTENT");
  const pluginPath = fileURLToPath(
    findPaseoPluginUrl(server.opencodeConfig, runtimeDirectory.directory),
  );
  assertPaseoPluginEntry(runtimeDirectory, pluginPath);
  await assertPaseoPluginLoaded(t, environment.container, pluginPath);
}

async function assertCurrentTurnPaseoPluginTools(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = uniqueName("paseo-plugin-tools");
  const calls = await runScriptedTurn(environment, agent, token, {
    runTrivialCommand: "true",
  });
  assertSuccess(calls.runTrivialCommand);
  const { requestCount, toolNames } = await readTurnToolNames(environment.container, token);
  assert.ok(requestCount > 0, `the fixture model recorded no request for turn ${token}`);
  t.diagnostic(
    `current-turn model tool names: ${JSON.stringify({
      token,
      requestCount,
      paseoPluginTools: toolNames.filter((name) => name.startsWith("paseo_")),
    })}`,
  );
  for (const required of REQUIRED_PASEO_TOOLS) {
    assert.ok(
      toolNames.includes(required),
      `the current turn registered no ${required} Paseo plugin tool: ${toolNames.join(", ")}`,
    );
  }
}
