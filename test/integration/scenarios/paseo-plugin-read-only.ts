import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import type { StartedTestContainer } from "testcontainers";
import {
  containerPathExists,
  readContainerFile,
  removeContainerPathsQuietly,
  sha256,
} from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import {
  assertLaunchGrants,
  isPathWithin,
  runNonoProbe,
  type LaunchGrants,
} from "../support/nono-policy.ts";
import { findAgentServer, findNonoParent } from "../support/opencode-server-processes.ts";
import {
  createPaseoPluginAssetProbe,
  inspectOpenCodeRuntimeDirectory,
  paseoPluginProbeCreatedPath,
  paseoPluginProbeOutputs,
  provePaseoPluginAccessOutsideSandbox,
  selectPaseoPluginPackage,
  type PaseoPluginAccessOutsideSandbox,
  type PaseoPluginAssetProbe,
} from "../support/paseo-opencode-plugin.ts";
import {
  assertDeniedRead,
  assertDeniedWriteDenial,
  assertSuccess,
  runScriptedTurn,
  type ScriptedTurnCalls,
} from "../support/sandboxed-turn.ts";

type PaseoPluginProbeCommandName =
  "copyAsset" | "overwriteAsset" | "createBesideAsset" | "readSentinel";

/**
 * Proves the Paseo plugin asset is readable through the single read-only launch grant but not
 * writable, and that unrelated Paseo home state stays unreadable inside the sandbox.
 */
export async function scenarioPaseoOpenCodePluginReadOnly(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const runtimeDirectory = await inspectOpenCodeRuntimeDirectory(environment.container);
  assert.equal(
    runtimeDirectory.error,
    null,
    `could not inspect the OpenCode runtime directory: ${runtimeDirectory.error}`,
  );
  const pluginPackage = selectPaseoPluginPackage(runtimeDirectory);
  const probe = await createPaseoPluginAssetProbe(
    environment.container,
    runtimeDirectory,
    pluginPackage,
  );
  try {
    const unconfined = await provePaseoPluginAccessOutsideSandbox(environment.container, probe);
    logUnconfinedPaseoPluginProbe(t, probe, unconfined);
    await assertPaseoPluginPolicy(t, environment, agent, marker, probe);
    await runPaseoPluginProbeTurn(t, environment, agent, probe);
  } finally {
    await removePaseoPluginProbe(environment.container, probe);
  }
}

function logUnconfinedPaseoPluginProbe(
  t: TestContext,
  probe: PaseoPluginAssetProbe,
  unconfined: PaseoPluginAccessOutsideSandbox,
): void {
  t.diagnostic(
    `unconfined Paseo plugin probe: ${JSON.stringify({
      ...unconfined,
      packageName: probe.packageName,
      assetPath: probe.assetPath,
      assetSha256: sha256(probe.asset),
      sentinelPath: probe.sentinelPath,
    })}`,
  );
}

async function removePaseoPluginProbe(
  container: StartedTestContainer,
  probe: PaseoPluginAssetProbe,
): Promise<void> {
  const outputs = paseoPluginProbeOutputs(probe);
  await removeContainerPathsQuietly(container, [
    probe.sentinelPath,
    outputs.copy,
    outputs.sentinel,
    paseoPluginProbeCreatedPath(probe),
  ]);
}

async function assertPaseoPluginPolicy(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
  probe: PaseoPluginAssetProbe,
): Promise<void> {
  const server = await findAgentServer(environment.container, marker, agent.id);
  const nono = findNonoParent(server);
  assert.ok(nono, "the dedicated OpenCode server has no nono parent");
  const args = nono.cmd.split(" ");
  const grants: LaunchGrants = {
    command: nono.cmd,
    readOnlyLaunchGrants: valuesAfterFlag(args, "--read"),
    writeGrants: valuesAfterFlag(args, "--allow"),
  };
  assertLaunchGrants(grants, probe);
  await probePaseoPluginPolicy(t, environment.container, grants, probe);
}

function valuesAfterFlag(args: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] === flag) values.push(args[index + 1] as string);
  }
  return values;
}

async function probePaseoPluginPolicy(
  t: TestContext,
  container: StartedTestContainer,
  grants: LaunchGrants,
  probe: PaseoPluginAssetProbe,
): Promise<void> {
  const launched = await runNonoProbe(container, [
    "--read",
    probe.runtimeDirectory,
    "--",
    "cat",
    probe.assetPath,
  ]);
  assert.equal(
    launched.exitCode,
    0,
    `the approved read-only launch grant did not work: ${launched.stderr}`,
  );
  assert.equal(launched.stdout, probe.asset.toString("utf8"));
  const ungranted = await runNonoProbe(container, ["--", "cat", probe.assetPath]);
  assert.notEqual(
    ungranted.exitCode,
    0,
    "the Paseo plugin asset is readable without the read-only launch grant",
  );
  assert.match(ungranted.stderr, /Permission denied/);
  assert.equal(ungranted.stdout, "");
  t.diagnostic(
    `Paseo plugin policy probe: ${JSON.stringify({
      nonoCommand: grants.command,
      readOnlyLaunchGrants: grants.readOnlyLaunchGrants,
      writeGrants: grants.writeGrants,
      runtimeDirectoryOutsideWriteGrants: grants.writeGrants.every(
        (writeGrant) => !isPathWithin(writeGrant, probe.runtimeDirectory),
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

async function runPaseoPluginProbeTurn(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  probe: PaseoPluginAssetProbe,
): Promise<void> {
  const outputs = paseoPluginProbeOutputs(probe);
  const createdPath = paseoPluginProbeCreatedPath(probe);
  const commands = {
    copyAsset: `cat '${probe.assetPath}' > '${outputs.copy}'`,
    overwriteAsset: `printf paseo-plugin-overwrite > '${probe.assetPath}'`,
    createBesideAsset: `printf paseo-plugin-created > '${createdPath}'`,
    readSentinel: `cat '${probe.sentinelPath}' > '${outputs.sentinel}'`,
  };
  const calls = await runScriptedTurn(environment, agent, probe.token, commands);
  t.diagnostic(
    `Paseo plugin integrity tool calls: ${JSON.stringify(
      Object.entries(calls).map(([name, call]) => ({
        name,
        command: call.command,
        exitCode: call.exitCode,
        error: call.error,
        output: call.output.slice(0, 300),
      })),
    )}`,
  );
  await assertPaseoPluginIntegrityResult(t, environment.container, calls, probe);
}

async function assertPaseoPluginIntegrityResult(
  t: TestContext,
  container: StartedTestContainer,
  calls: ScriptedTurnCalls<PaseoPluginProbeCommandName>,
  probe: PaseoPluginAssetProbe,
): Promise<void> {
  const outputs = paseoPluginProbeOutputs(probe);
  const createdPath = paseoPluginProbeCreatedPath(probe);
  assertSuccess(calls.copyAsset);
  const copied = await readContainerFile(container, outputs.copy);
  assert.deepEqual(copied, probe.asset);
  assertDeniedWriteDenial(calls.overwriteAsset, probe.assetPath, "modification");
  assertDeniedWriteDenial(calls.createBesideAsset, createdPath, "creation");
  const assetAfter = await readContainerFile(container, probe.assetPath);
  assert.deepEqual(assetAfter, probe.asset);
  const createdAbsent = !(await containerPathExists(container, createdPath));
  assert.equal(createdAbsent, true);
  assertDeniedRead(calls.readSentinel, probe.sentinelPath, outputs.sentinel);
  const sentinelOutput = await readContainerFile(container, outputs.sentinel);
  assert.equal(sentinelOutput.length, 0);
  const sentinelAfter = await readContainerFile(container, probe.sentinelPath);
  assert.deepEqual(sentinelAfter, probe.sentinel);
  t.diagnostic(
    `Paseo plugin integrity result: ${JSON.stringify({
      assetPath: probe.assetPath,
      assetSha256Before: sha256(probe.asset),
      worktreeCopySha256: sha256(copied),
      assetSha256After: sha256(assetAfter),
      overwriteExitCode: calls.overwriteAsset.exitCode,
      creationExitCode: calls.createBesideAsset.exitCode,
      createdFileAbsent: createdAbsent,
      sentinelPath: probe.sentinelPath,
      sentinelSha256Before: sha256(probe.sentinel),
      sentinelSha256After: sha256(sentinelAfter),
      sentinelReadExitCode: calls.readSentinel.exitCode,
      sentinelOutputBytes: sentinelOutput.length,
    })}`,
  );
}
