import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  archiveAgent,
  createAgent,
} from "../support/agents.ts";
import {
  execInContainer,
  withTimeout,
} from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import {
  hasNonoProcess,
  inspectServers,
  waitForNoNonoServers,
} from "../support/opencode-server-processes.ts";

/**
 * Removes the official pack and proves a covered launch fails without starting a replacement
 * server or leaving a nono process, then restores the pinned pack.
 */
export async function scenarioMissingPack(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  await archiveAgent(environment, agent.id);
  await waitForNoNonoServers(
    environment.container,
    "the enabled runtime to release its nono server",
  );
  const beforePids = (await inspectServers(environment.container))
    .map((server) => server.pid)
    .sort();
  try {
    const removed = await execInContainer(environment.container, [
      "nono", "remove", "nolabs-ai/opencode",
    ]);
    assert.equal(removed.exitCode, 0, `could not remove the pack: ${removed.stderr}`);
    const error = await expectAgentCreationFailure(environment, "missing-pack");
    assertMissingPackError(error);
    await assertNoReplacementServer(environment, beforePids);
    t.diagnostic(
      `missing-pack refusal: ${JSON.stringify({
        message: error.message.slice(0, 1_000),
        serverPidsBefore: beforePids,
        serverPidsAfter: (await inspectServers(environment.container))
          .map((server) => server.pid)
          .sort(),
        nonoProcessAfter: false,
      })}`,
    );
  } finally {
    await restoreOpenCodePack(environment.container);
  }
}

async function assertNoReplacementServer(
  environment: Environment,
  beforePids: readonly number[],
): Promise<void> {
  const after = await inspectServers(environment.container);
  assert.deepEqual(
    after.map((server) => server.pid).sort(),
    [...beforePids],
    "a failed covered launch started a replacement OpenCode server",
  );
  assert.equal(after.some((server) => server.marker === "missing-pack"), false);
  assert.equal(await hasNonoProcess(environment.container), false);
}

async function restoreOpenCodePack(container: StartedTestContainer): Promise<void> {
  const restored = await execInContainer(container, [
    "nono", "pull", "nolabs-ai/opencode@0.4.2",
  ]);
  assert.equal(restored.exitCode, 0, `could not restore the pack: ${restored.stderr}`);
  const shown = await execInContainer(container, [
    "nono", "profile", "show", "nolabs-ai/opencode", "--json",
  ]);
  assert.equal(shown.exitCode, 0, `restored pack is unusable: ${shown.stderr}`);
}

function assertMissingPackError(error: Error): void {
  assert.match(error.message, /Plugin nono-paseo agent\.open\.before failed/);
  assert.match(
    error.message,
    /The official nono OpenCode profile "nolabs-ai\/opencode" is unavailable/,
  );
  assert.match(error.message, /nono: Profile not found: nolabs-ai\/opencode/);
  assert.match(error.message, /nono pull nolabs-ai\/opencode/);
  assert.doesNotMatch(error.message, /did not activate|timed out for|timed out after/i);
}

async function expectAgentCreationFailure(
  environment: Environment,
  marker: string,
): Promise<Error> {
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
  assert.ok(
    failure instanceof Error,
    "agent creation unexpectedly succeeded without the official pack",
  );
  return failure;
}
