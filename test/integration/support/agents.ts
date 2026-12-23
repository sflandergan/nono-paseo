import type { PaseoAgentHandle } from "@getpaseo/client";
import { withTimeout } from "./commands.ts";
import type { Environment } from "./environment.ts";
import { PROVIDER, WORKTREE } from "./fixture-worktree.ts";

// Creates, archives, and tracks the sandboxed agents integration scenarios run.

/** Creates a scripted-model OpenCode agent in `cwd` and tracks it for cleanup. */
export async function createAgent(
  environment: Environment,
  marker: string,
  title: string,
  cwd: string = WORKTREE,
): Promise<PaseoAgentHandle> {
  const agent = await environment.client.agents.create({
    config: { provider: PROVIDER },
    cwd,
    env: { PASEO_NONO_TEST_MARKER: marker },
    title,
  });
  environment.agents.add(agent.id);
  return agent;
}

export async function archiveAgent(environment: Environment, agentId: string): Promise<void> {
  await withTimeout(
    environment.client.agents.ref(agentId).archive(),
    30_000,
    `archive agent ${agentId}`,
  );
  environment.agents.delete(agentId);
}

export async function archiveAllAgents(environment: Environment): Promise<void> {
  for (const agentId of [...environment.agents]) {
    await archiveAgent(environment, agentId);
  }
}
