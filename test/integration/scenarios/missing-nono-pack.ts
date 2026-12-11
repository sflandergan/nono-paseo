import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  archiveAgent,
  createAgent,
} from "../support/agents.ts";
import {
  asRecord,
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
 * server or leaving a nono process, then restores the pack that was installed before removal.
 */
export async function scenarioMissingNonoPack(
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
  const packVersion = await readInstalledPackVersion(
    environment.container,
    "nolabs-ai/opencode",
  );
  try {
    const removed = await execInContainer(environment.container, [
      "nono", "remove", "nolabs-ai/opencode",
    ]);
    assert.equal(removed.exitCode, 0, `could not remove the pack: ${removed.stderr}`);
    const error = await createAgentExpectingMissingPackFailure(environment, "missing-pack");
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
    await restoreOpenCodePack(environment.container, packVersion);
  }
}

async function readInstalledPackVersion(
  container: StartedTestContainer,
  packName: string,
): Promise<string> {
  const listed = await execInContainer(container, ["nono", "list", "--installed", "--json"]);
  assert.equal(listed.exitCode, 0, `could not list the installed packs: ${listed.stderr}`);
  const packages = asRecord(asRecord(JSON.parse(listed.stdout))["packages"]);
  assert.ok(
    Object.hasOwn(packages, packName),
    `installed pack ${packName} is absent from nono list --installed: ${listed.stdout}`,
  );
  const version = asRecord(packages[packName])["version"];
  assert.ok(
    typeof version === "string" && version.length > 0,
    `installed pack ${packName} has no version in nono list --installed: ${listed.stdout}`,
  );
  return version;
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

async function restoreOpenCodePack(
  container: StartedTestContainer,
  version: string,
): Promise<void> {
  const restored = await execInContainer(container, [
    "nono", "pull", `nolabs-ai/opencode@${version}`,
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

async function createAgentExpectingMissingPackFailure(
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
