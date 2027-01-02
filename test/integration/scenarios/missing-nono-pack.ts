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
  inspectServers,
  waitForNoNonoServers,
} from "../support/opencode-server-processes.ts";

const MISSING_PACK_MESSAGE =
  `The official OpenCode pack "nolabs-ai/opencode" is not installed. Run ` +
  `"nono pull nolabs-ai/opencode" on the Paseo daemon's host as the user that runs the daemon, ` +
  `then open the agent again. The pull can run pack hooks and change your OpenCode configuration.`;
const MISSING_PACK_MARKER = "missing-pack";
const MANUALLY_PULLED_MARKER = "manually-pulled-pack";

/**
 * Removes the official OpenCode pack and proves that opening an agent is refused with the manual
 * pull command while the pack stays missing and no server starts, then pulls the previously
 * installed pack version in the container without reloading the plugin and proves the next opening
 * starts its server under nono. Restores the pack even when a step fails.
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
    await removeOfficialOpenCodePack(environment);
    await assertOpeningRefused(environment);
    await assertPackStillMissingAndNoServerStarted(environment);
    await pullOfficialOpenCodePack(environment.container, packVersion);
    const recovered = await withTimeout(
      createAgent(environment, MANUALLY_PULLED_MARKER, "manual pack pull"),
      60_000,
      "manual pack pull agent creation",
    );
    await assertManuallyPulledLaunch(t, environment, recovered);
    await archiveAgent(environment, recovered.id);
    await waitForNoNonoServers(
      environment.container,
      "the manually pulled runtime to release its nono server",
    );
  } finally {
    await restoreOpenCodePack(environment.container, packVersion);
  }
}

async function removeOfficialOpenCodePack(environment: Environment): Promise<void> {
  const removed = await execInContainer(environment.container, [
    "nono",
    "remove",
    "nolabs-ai/opencode",
  ]);
  assert.equal(
    removed.exitCode,
    0,
    `could not remove the official OpenCode pack: ${removed.stderr}`,
  );
  const shown = await execInContainer(environment.container, [
    "nono",
    "profile",
    "show",
    "nolabs-ai/opencode",
    "--json",
  ]);
  assert.notEqual(
    shown.exitCode,
    0,
    "the official OpenCode pack was not removed before the opening",
  );
}

async function assertOpeningRefused(environment: Environment): Promise<void> {
  await assert.rejects(
    withTimeout(
      createAgent(environment, MISSING_PACK_MARKER, "missing official OpenCode pack"),
      60_000,
      "missing official OpenCode pack agent creation",
    ),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      assert.ok(
        message.includes(MISSING_PACK_MESSAGE),
        `the refusal does not tell the user to pull the official OpenCode pack manually: ${message}`,
      );
      return true;
    },
    "opening an agent without the official OpenCode pack was not refused",
  );
}

async function assertPackStillMissingAndNoServerStarted(environment: Environment): Promise<void> {
  const shown = await execInContainer(environment.container, [
    "nono",
    "profile",
    "show",
    "nolabs-ai/opencode",
    "--json",
  ]);
  assert.notEqual(
    shown.exitCode,
    0,
    "the official OpenCode pack appeared after an opening was refused",
  );
  await waitForNoNonoServers(environment.container, "the refused opening to leave no nono server");
  const servers = await inspectServers(environment.container);
  assert.equal(
    servers.some((server) => server.marker === MISSING_PACK_MARKER),
    false,
    "an OpenCode server started for the refused opening",
  );
}

async function pullOfficialOpenCodePack(
  container: StartedTestContainer,
  version: string,
): Promise<void> {
  const pulled = await execInContainer(container, [
    "nono",
    "pull",
    `nolabs-ai/opencode@${version}`,
    "--force",
  ]);
  assert.equal(
    pulled.exitCode,
    0,
    `could not pull the official OpenCode pack manually: ${pulled.stderr}`,
  );
}

async function assertManuallyPulledLaunch(
  t: TestContext,
  environment: Environment,
  recovered: PaseoAgentHandle,
): Promise<void> {
  await waitFor("the OpenCode server started after the manual pack pull", async () => {
    try {
      const server = await findAgentServer(
        environment.container,
        MANUALLY_PULLED_MARKER,
        recovered.id,
      );
      return server.hasNonoAncestor;
    } catch {
      return false;
    }
  });
  const server = await findAgentServer(environment.container, MANUALLY_PULLED_MARKER, recovered.id);
  const nono = findNonoParent(server);
  assert.ok(nono, "the server started after the manual pack pull has no nono parent");
  assert.match(nono.cmd, /--profile nolabs-ai\/opencode/);
  assert.ok(
    await isPackInstalled(environment.container),
    "a launch of a supported provider succeeded without the official OpenCode pack",
  );
  t.diagnostic(
    `manual pack pull: ${JSON.stringify({
      pulledVersion: await readInstalledPackVersion(environment.container, "nolabs-ai/opencode"),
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
