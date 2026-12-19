import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { readContainerFile, writeContainerFile } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { uniqueName, WORKTREE } from "../support/fixture-worktree.ts";
import { assertSuccess, runScriptedTurn } from "../support/sandboxed-turn.ts";

/** Proves an allowed workspace write through the sandboxed shell and the trusted driver. */
export async function scenarioAllowedWorktree(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
): Promise<void> {
  const token = uniqueName("allowed");
  const content = Buffer.from(`inside-${token}\n`, "utf8");
  await writeContainerFile(
    environment.container,
    `${WORKTREE}/inside.txt`,
    content.toString("utf8"),
  );
  const output = `${WORKTREE}/allowed-result-${token}`;
  const calls = await runScriptedTurn(environment, agent, token, {
    readInsideFile: `cat ${WORKTREE}/inside.txt > ${output}`,
  });
  const sample = calls.readInsideFile;
  t.diagnostic(
    `timeline tool call sample: ${JSON.stringify({
      name: sample?.name ?? null,
      detailKeys: sample?.detailKeys ?? [],
      metadataKeys: sample?.metadataKeys ?? [],
      exitCode: sample?.exitCode ?? null,
      error: sample?.error ?? null,
    })}`,
  );
  assertSuccess(sample);
  assert.deepEqual(await readContainerFile(environment.container, output), content);
}
