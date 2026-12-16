import assert from "node:assert/strict";
import type { PaseoAgentHandle } from "@getpaseo/client";
import type { TestContext } from "node:test";
import { readContainerFile, waitFor, withTimeout } from "../support/commands.ts";
import type { Environment } from "../support/environment.ts";
import { DENIED_HOME, uniqueName, WORKTREE } from "../support/fixture-worktree.ts";
import { findAgentServer, inspectServers } from "../support/opencode-server-processes.ts";
import { assertDeniedRead, runScriptedTurn } from "../support/sandboxed-turn.ts";

/** Reopens the agent and proves identity, fresh server ancestry, and denial survive the reopen. */
export async function scenarioReopen(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  await reopenAgent(t, environment, agent, marker);

  const token = uniqueName("reopened");
  const output = `${WORKTREE}/reopened-result-${token}`;
  const beforeContent = await readContainerFile(environment.container, DENIED_HOME);
  const calls = await runScriptedTurn(environment, agent, token, {
    readDeniedHome: `cat ${DENIED_HOME} > ${output}`,
  });
  assertDeniedRead(calls.readDeniedHome, DENIED_HOME, output);
  assert.equal((await readContainerFile(environment.container, output)).length, 0);
  assert.deepEqual(await readContainerFile(environment.container, DENIED_HOME), beforeContent);
}

async function reopenAgent(
  t: TestContext,
  environment: Environment,
  agent: PaseoAgentHandle,
  marker: string,
): Promise<void> {
  const before = await findAgentServer(environment.container, marker, agent.id);
  const sessionId = agent.runtimeInfo?.sessionId ?? null;
  const result = await withTimeout(agent.reload(), 60_000, `reload agent ${agent.id}`);
  assert.ok(result, "agent reload returned no snapshot");
  assert.equal(result.agent.id, agent.id, "reopening changed the agent identity");
  if (sessionId !== null) {
    assert.equal(
      result.agent.runtimeInfo?.sessionId,
      sessionId,
      "reopening changed the session identity",
    );
  }
  await waitFor("the previous OpenCode runtime to close", async () => {
    const servers = await inspectServers(environment.container);
    return !servers.some((candidate) => candidate.pid === before.pid);
  });
  const after = await findAgentServer(environment.container, marker, agent.id);
  assert.notEqual(after.pid, before.pid, "reopening reused the previous OpenCode server");
  assert.equal(after.hasNonoAncestor, true, "the reopened OpenCode server has no nono ancestor");
  t.diagnostic(
    `reopen identity: ${JSON.stringify({
      agentId: result.agent.id,
      sessionIdBefore: sessionId,
      sessionIdAfter: result.agent.runtimeInfo?.sessionId ?? null,
      serverPidBefore: before.pid,
      serverPidAfter: after.pid,
      reopenedHasNonoAncestor: after.hasNonoAncestor,
    })}`,
  );
}
