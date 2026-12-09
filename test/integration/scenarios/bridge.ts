import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_BRIDGE_TOOLS } from "../support/constants.ts";
import { newToken } from "../support/commands.ts";
import {
  assertGeneratedBridgeEntry,
  assertGeneratedBridgeLoaded,
  findGeneratedBridgePluginUrl,
  inspectGeneratedRuntimeDirectory,
} from "../support/generated-runtime.ts";
import { findAgentServer } from "../support/processes.ts";
import {
  assertSuccess,
  readTurnToolNames,
  runScriptedTurn,
} from "../support/timeline.ts";
import type { Environment } from "../support/types.ts";

/**
 * Proves the generated bridge loaded inside the sandbox and that the current turn offers its
 * Paseo tools. A materialized file or a running plugin status alone is not bridge evidence.
 */
export async function scenarioGeneratedBridge(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  await assertGeneratedBridgeLoadedFromConfiguration(t, environment, agent, marker);
  await assertCurrentTurnBridgeTools(t, environment, agent);
}

async function assertGeneratedBridgeLoadedFromConfiguration(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const runtimeDirectory = await inspectGeneratedRuntimeDirectory(environment.container);
  t.diagnostic(`Paseo home generated runtime directory: ${JSON.stringify(runtimeDirectory)}`);
  assert.equal(
    runtimeDirectory.error,
    null,
    `could not inspect the generated runtime directory: ${runtimeDirectory.error}`,
  );
  const pluginFile = runtimeDirectory.entries.find(
    (entry) => entry.isFile && /^paseo-[0-9a-f]{64}\.mjs$/.test(entry.name),
  );
  assert.ok(
    pluginFile,
    `no materialized Paseo OpenCode bridge plugin in ${runtimeDirectory.directory}`,
  );
  assert.ok(pluginFile.size > 0, "the materialized Paseo OpenCode bridge plugin is empty");

  const server = await findAgentServer(environment.container, marker, agent.id);
  assert.ok(server.opencodeConfig, "the OpenCode server has no OPENCODE_CONFIG_CONTENT");
  const bridgePath = fileURLToPath(
    findGeneratedBridgePluginUrl(server.opencodeConfig, runtimeDirectory.directory),
  );
  assertGeneratedBridgeEntry(runtimeDirectory, bridgePath);
  await assertGeneratedBridgeLoaded(t, environment.container, bridgePath);
}

async function assertCurrentTurnBridgeTools(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = newToken("bridge-tools");
  const calls = await runScriptedTurn(environment, agent, token, ["true"]);
  assertSuccess(calls.get(0));
  const { requestCount, toolNames } = await readTurnToolNames(environment.container, token);
  assert.ok(requestCount > 0, `the fixture model recorded no request for turn ${token}`);
  t.diagnostic(
    `current-turn model tool names: ${JSON.stringify({
      token,
      requestCount,
      bridgeTools: toolNames.filter((name) => name.startsWith("paseo_")),
    })}`,
  );
  for (const required of REQUIRED_BRIDGE_TOOLS) {
    assert.ok(
      toolNames.includes(required),
      `the current turn registered no ${required} bridge tool: ${toolNames.join(", ")}`,
    );
  }
}
