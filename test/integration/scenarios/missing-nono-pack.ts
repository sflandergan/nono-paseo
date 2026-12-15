import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import { archiveAgent, createAgent } from "../support/agents.ts";
import { asRecord, execInContainer, waitFor, withTimeout } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import {
  findAgentServer,
  findNonoParent,
  waitForNoNonoServers,
} from "../support/opencode-server-processes.ts";

/**
 * Removes the official pack and proves the first launch of a supported provider pulls it
 * automatically and still starts the dedicated server under nono, then restores the pack version
 * installed before removal.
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
  const packVersion = await readInstalledPackVersion(environment.container, "nolabs-ai/opencode");
  try {
    const removed = await execInContainer(environment.container, [
      "nono",
      "remove",
      "nolabs-ai/opencode",
    ]);
    assert.equal(removed.exitCode, 0, `could not remove the pack: ${removed.stderr}`);
    const beforePull = await execInContainer(environment.container, [
      "nono",
      "profile",
      "show",
      "nolabs-ai/opencode",
      "--json",
    ]);
    assert.notEqual(
      beforePull.exitCode,
      0,
      "the pack was not removed before the launch of a supported provider",
    );

    const bootstrapped = await withTimeout(
      createAgent(environment, "auto-pulled-pack", "automatic pack pull"),
      60_000,
      "automatic pack pull agent creation",
    );
    await assertAutomaticPullLaunch(t, environment, bootstrapped);
    await archiveAgent(environment, bootstrapped.id);
    await waitForNoNonoServers(
      environment.container,
      "the bootstrapped runtime to release its nono server",
    );
  } finally {
    await restoreOpenCodePack(environment.container, packVersion);
  }
}

async function assertAutomaticPullLaunch(
  t: TestContext,
  environment: Environment,
  bootstrapped: PaseoAgentHandle,
): Promise<void> {
  await waitFor("the OpenCode server started after the automatic pack pull", async () => {
    try {
      const server = await findAgentServer(
        environment.container,
        "auto-pulled-pack",
        bootstrapped.id,
      );
      return server.hasNonoAncestor;
    } catch {
      return false;
    }
  });
  const server = await findAgentServer(environment.container, "auto-pulled-pack", bootstrapped.id);
  const nono = findNonoParent(server);
  assert.ok(nono, "the bootstrapped server has no nono parent");
  assert.match(nono.cmd, /--profile nolabs-ai\/opencode/);
  assert.ok(
    await isPackInstalled(environment.container),
    "a launch of a supported provider succeeded without restoring the official pack",
  );
  t.diagnostic(
    `automatic pack pull: ${JSON.stringify({
      restoredVersion: await readInstalledPackVersion(environment.container, "nolabs-ai/opencode"),
      serverPid: server.pid,
      nonoCommand: nono.cmd,
    })}`,
  );
}

async function isPackInstalled(container: StartedTestContainer): Promise<boolean> {
  const shown = await execInContainer(container, [
    "nono",
    "profile",
    "show",
    "nolabs-ai/opencode",
    "--json",
  ]);
  return shown.exitCode === 0;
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

async function restoreOpenCodePack(
  container: StartedTestContainer,
  version: string,
): Promise<void> {
  const restored = await execInContainer(container, [
    "nono",
    "pull",
    `nolabs-ai/opencode@${version}`,
    "--force",
  ]);
  assert.equal(restored.exitCode, 0, `could not restore the pack: ${restored.stderr}`);
  const shown = await execInContainer(container, [
    "nono",
    "profile",
    "show",
    "nolabs-ai/opencode",
    "--json",
  ]);
  assert.equal(shown.exitCode, 0, `restored pack is unusable: ${shown.stderr}`);
}
