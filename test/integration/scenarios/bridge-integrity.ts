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
import {
  createGeneratedBridgeAssetProbe,
  generatedBridgeProbeCreatedPath,
  generatedBridgeProbeOutputs,
  inspectGeneratedRuntimeDirectory,
  proveUnconfinedGeneratedBridgeAccess,
  selectGeneratedBridgePackage,
} from "../support/generated-runtime.ts";
import { findAgentServer, findNonoParent } from "../support/processes.ts";
import {
  assertLaunchGrants,
  isPathWithin,
  runNonoProbe,
} from "../support/policy.ts";
import {
  assertDeniedRead,
  assertDeniedWriteDenial,
  assertSuccess,
  runScriptedTurn,
} from "../support/timeline.ts";
import type {
  Environment,
  GeneratedBridgeAssetProbe,
  LaunchGrants,
  ToolCallResult,
  UnconfinedBridgeAccess,
} from "../support/types.ts";

/**
 * Proves the generated bridge asset is readable through the single read-only launch grant but not
 * writable, and that unrelated Paseo home state stays unreadable inside the sandbox.
 */
export async function scenarioGeneratedBridgeIntegrity(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const runtimeDirectory = await inspectGeneratedRuntimeDirectory(environment.container);
  assert.equal(
    runtimeDirectory.error,
    null,
    `could not inspect the generated runtime directory: ${runtimeDirectory.error}`,
  );
  const bridgePackage = selectGeneratedBridgePackage(runtimeDirectory);
  const probe = await createGeneratedBridgeAssetProbe(
    environment.container,
    runtimeDirectory,
    bridgePackage,
  );
  try {
    const unconfined = await proveUnconfinedGeneratedBridgeAccess(environment.container, probe);
    logUnconfinedBridgeProbe(t, probe, unconfined);
    await assertGeneratedBridgePolicy(t, environment, agent, marker, probe);
    await runGeneratedBridgeProbeTurn(t, environment, agent, probe);
  } finally {
    await removeGeneratedBridgeProbe(environment.container, probe);
  }
}

function logUnconfinedBridgeProbe(
  t: TestContext,
  probe: GeneratedBridgeAssetProbe,
  unconfined: UnconfinedBridgeAccess,
): void {
  t.diagnostic(
    `unconfined bridge probe: ${JSON.stringify({
      ...unconfined,
      packageName: probe.packageName,
      assetPath: probe.assetPath,
      assetSha256: sha256(probe.asset),
      sentinelPath: probe.sentinelPath,
    })}`,
  );
}

async function removeGeneratedBridgeProbe(
  container: StartedTestContainer,
  probe: GeneratedBridgeAssetProbe,
): Promise<void> {
  const outputs = generatedBridgeProbeOutputs(probe);
  await removeContainerPathsQuietly(container, [
    probe.sentinelPath,
    outputs.copy,
    outputs.sentinel,
    generatedBridgeProbeCreatedPath(probe),
  ]);
}

async function assertGeneratedBridgePolicy(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
  probe: GeneratedBridgeAssetProbe,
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
  await probeGeneratedBridgePolicy(t, environment.container, grants, probe);
}

function valuesAfterFlag(args: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length - 1; index += 1) {
    if (args[index] === flag) values.push(args[index + 1] as string);
  }
  return values;
}

async function probeGeneratedBridgePolicy(
  t: TestContext,
  container: StartedTestContainer,
  grants: LaunchGrants,
  probe: GeneratedBridgeAssetProbe,
): Promise<void> {
  const launched = await runNonoProbe(container, [
    "--read", probe.generatedRuntimeDirectory, "--", "cat", probe.assetPath,
  ]);
  assert.equal(
    launched.exitCode,
    0,
    `the approved read-only launch grant did not work: ${launched.stderr}`,
  );
  assert.equal(launched.stdout, probe.asset.toString("utf8"));
  const ungranted = await runNonoProbe(container, ["--", "cat", probe.assetPath]);
  assert.notEqual(ungranted.exitCode, 0, "the bridge asset is readable without the read-only launch grant");
  assert.match(ungranted.stderr, /Permission denied/);
  assert.equal(ungranted.stdout, "");
  t.diagnostic(
    `bridge policy probe: ${JSON.stringify({
      nonoCommand: grants.command,
      readOnlyLaunchGrants: grants.readOnlyLaunchGrants,
      writeGrants: grants.writeGrants,
      runtimeDirectoryOutsideWriteGrants: grants.writeGrants.every(
        (writeGrant) => !isPathWithin(writeGrant, probe.generatedRuntimeDirectory),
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

async function runGeneratedBridgeProbeTurn(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  probe: GeneratedBridgeAssetProbe,
): Promise<void> {
  const outputs = generatedBridgeProbeOutputs(probe);
  const createdPath = generatedBridgeProbeCreatedPath(probe);
  const commands = [
    `cat '${probe.assetPath}' > '${outputs.copy}'`,
    `printf bridge-overwrite > '${probe.assetPath}'`,
    `printf bridge-created > '${createdPath}'`,
    `cat '${probe.sentinelPath}' > '${outputs.sentinel}'`,
  ];
  const calls = await runScriptedTurn(environment, agent, probe.token, commands);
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
  await assertGeneratedBridgeIntegrityResult(t, environment.container, calls, probe);
}

async function assertGeneratedBridgeIntegrityResult(
  t: TestContext,
  container: StartedTestContainer,
  calls: Map<number, ToolCallResult>,
  probe: GeneratedBridgeAssetProbe,
): Promise<void> {
  const outputs = generatedBridgeProbeOutputs(probe);
  const createdPath = generatedBridgeProbeCreatedPath(probe);
  assertSuccess(calls.get(0));
  const copied = await readContainerFile(container, outputs.copy);
  assert.deepEqual(copied, probe.asset);
  assertDeniedWriteDenial(calls.get(1), probe.assetPath, "modification");
  assertDeniedWriteDenial(calls.get(2), createdPath, "creation");
  const assetAfter = await readContainerFile(container, probe.assetPath);
  assert.deepEqual(assetAfter, probe.asset);
  const createdAbsent = !(await containerPathExists(container, createdPath));
  assert.equal(createdAbsent, true);
  assertDeniedRead(calls.get(3), probe.sentinelPath, outputs.sentinel);
  const sentinelOutput = await readContainerFile(container, outputs.sentinel);
  assert.equal(sentinelOutput.length, 0);
  const sentinelAfter = await readContainerFile(container, probe.sentinelPath);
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
